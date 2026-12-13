"""Saaz Linked voices (Tara / Veer) on Modal: serverless GPU, pay per second, sleeps when unused.

Same code as the Hugging Face server (hf-space/linked_voice.py + saaz_linked.py), on a T4 GPU.
Deploy: GitHub Actions -> "Deploy fast voice server (Modal)" (needs MODAL_TOKEN_ID / MODAL_TOKEN_SECRET secrets).
Endpoints:  GET /warm  (wake the GPU early)   POST /linked {"text", "voice": "tara"|"veer"} -> WAV
"""
import os

import modal

KEY = os.environ.get("SAAZ_KEY", "")  # read at deploy time from the GitHub secret (optional)

image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("numpy", "scipy", "onnx", "onnxruntime-gpu[cuda,cudnn]", "misaki", "phonemizer-fork",
                 "espeakng-loader", "pyloudnorm", "fastapi[standard]")
    .add_local_file("hf-space/saaz_linked.py", "/root/saaz_linked.py", copy=True)
    .add_local_file("hf-space/linked_voice.py", "/root/linked_voice.py", copy=True)
    # bake the Kokoro weights and Hindi voices into the image (no download at wake-up)
    .run_commands("cd /root && python -c \"import saaz_linked as L; L.asset('onnx/model.onnx'); L.asset('vocab.json'); "
                  "L.asset('voices/hf_beta.bin'); L.asset('voices/hm_psi.bin')\"")
)
app = modal.App("saaz-voice", image=image)


@app.cls(gpu="T4", scaledown_window=60, timeout=120, min_containers=0,
         secrets=[modal.Secret.from_dict({"SAAZ_KEY": KEY})])
@modal.concurrent(max_inputs=4)
class Voice:
    @modal.enter()
    def load(self):
        import onnxruntime as ort
        try:
            ort.preload_dlls()
        except Exception:
            pass
        if "CUDAExecutionProvider" in ort.get_available_providers():
            base = ort.InferenceSession

            def gpu_session(model, opt=None, providers=None, **kw):  # run every Kokoro part on the GPU
                return base(model, opt, providers=["CUDAExecutionProvider", "CPUExecutionProvider"], **kw)

            ort.InferenceSession = gpu_session
        import linked_voice
        self.lv = linked_voice
        linked_voice.render("नमस्ते।", "tara")  # warm up (CUDA kernels, caches)

    @modal.asgi_app()
    def web(self):
        import time
        from fastapi import FastAPI, HTTPException, Request
        from fastapi.middleware.cors import CORSMiddleware
        from fastapi.responses import JSONResponse, Response

        api = FastAPI()
        api.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
                           expose_headers=["x-gen-seconds"])
        cache = {}

        @api.get("/")
        @api.get("/warm")
        def warm():
            return {"ready": True}

        @api.post("/linked")
        async def linked(req: Request):
            key = os.environ.get("SAAZ_KEY", "")
            if key and req.headers.get("x-saaz-key") != key:
                raise HTTPException(401, "wrong key")
            j = await req.json()
            text = (j.get("text") or "").strip()[:1200]
            voice = (j.get("voice") or "tara").lower()
            if not text:
                raise HTTPException(400, "no text")
            t0 = time.time()
            try:
                wav = cache.get((text, voice)) or self.lv.render(text, voice)
            except ValueError as e:
                return JSONResponse({"error": str(e)}, status_code=422)
            if len(cache) > 200:
                cache.clear()
            cache[(text, voice)] = wav
            return Response(wav, media_type="audio/wav", headers={"x-gen-seconds": f"{time.time() - t0:.2f}"})

        return api
