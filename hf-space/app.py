"""Saaz voice server: AI4Bharat Indic Parler-TTS behind a tiny HTTP API (runs on a free Hugging Face CPU Space)."""
import functools, io, os, threading, time

import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

MODEL_ID = "ai4bharat/indic-parler-tts"
TOKEN = os.environ.get("HF_TOKEN") or None
KEY = os.environ.get("SAAZ_KEY", "")
DEFAULT_DESC = "Divya speaks in a sweet, warm and friendly voice at a moderate pace. Very clear audio, close-sounding recording with no background noise."
torch.set_num_threads(max(1, os.cpu_count() or 2))

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"], expose_headers=["x-gen-seconds"])
state = {"model": None, "error": None, "started": time.time()}
lock = threading.Lock()


def load():
    try:
        from parler_tts import ParlerTTSForConditionalGeneration
        from transformers import AutoTokenizer
        m = ParlerTTSForConditionalGeneration.from_pretrained(MODEL_ID, token=TOKEN).eval()
        state.update(tok=AutoTokenizer.from_pretrained(MODEL_ID, token=TOKEN),
                     dtok=AutoTokenizer.from_pretrained(m.config.text_encoder._name_or_path, token=TOKEN),
                     sr=m.config.sampling_rate, model=m)
        synth("नमस्ते", DEFAULT_DESC)  # warm up
    except Exception as e:  # shown on the health page
        state["error"] = repr(e)


# Divya/Rohit (Parler, big and slow) load only when first asked for, so Tara/Veer get the whole free CPU.
_parler_started = threading.Event()


def start_parler():
    if not _parler_started.is_set():
        _parler_started.set()
        threading.Thread(target=load, daemon=True).start()


if os.environ.get("LOAD_PARLER_AT_START") == "1":
    start_parler()


@functools.lru_cache(maxsize=64)
def synth(text: str, desc: str) -> bytes:
    with lock, torch.inference_mode():
        d = state["dtok"](desc, return_tensors="pt")
        p = state["tok"](text, return_tensors="pt")
        g = state["model"].generate(input_ids=d.input_ids, attention_mask=d.attention_mask,
                                    prompt_input_ids=p.input_ids, prompt_attention_mask=p.attention_mask)
    audio = g.cpu().numpy().squeeze().astype(np.float32)
    buf = io.BytesIO()
    sf.write(buf, audio, state["sr"], format="WAV", subtype="PCM_16")
    return buf.getvalue()


@app.get("/")
def health():
    return {"ready": state["model"] is not None or bool(linked.get("ready")), "parler": state["model"] is not None, "linked": bool(linked.get("ready")), "error": state["error"], "up_seconds": int(time.time() - state["started"])}


@app.post("/tts")
async def tts(req: Request):
    if KEY and req.headers.get("x-saaz-key") != KEY:
        raise HTTPException(401, "wrong key")
    if state["model"] is None:
        start_parler()
        return JSONResponse({"error": state["error"] or "still loading, try again in a minute"}, status_code=503)
    j = await req.json()
    text = (j.get("text") or "").strip()[:400]
    desc = (j.get("description") or DEFAULT_DESC).strip()[:500]
    if not text:
        raise HTTPException(400, "no text")
    t0 = time.time()
    wav = await run_in_threadpool(synth, text, desc)
    return Response(wav, media_type="audio/wav", headers={"x-gen-seconds": f"{time.time() - t0:.1f}"})


# ---------- Saaz Linked voices (Tara / Veer): Kokoro-82M with Saaz's own pitch & loudness shaping ----------
linked = {"error": None}


def warm_linked():
    try:
        import linked_voice
        linked_voice.render("नमस्ते।", "tara")  # downloads Kokoro once and warms it up
        linked["ready"] = True
    except Exception as e:
        linked["error"] = repr(e)


threading.Thread(target=warm_linked, daemon=True).start()


@functools.lru_cache(maxsize=128)
def linked_synth(text: str, voice: str) -> bytes:
    import linked_voice
    return linked_voice.render(text, voice)


@app.get("/warm")
@app.get("/linked")
def linked_health():
    return {"ready": bool(linked.get("ready")), "error": linked["error"]}


@app.post("/linked")
async def linked_tts(req: Request):
    if KEY and req.headers.get("x-saaz-key") != KEY:
        raise HTTPException(401, "wrong key")
    j = await req.json()
    text = (j.get("text") or "").strip()[:1200]
    voice = (j.get("voice") or "tara").lower()
    if not text:
        raise HTTPException(400, "no text")
    t0 = time.time()
    try:
        wav = await run_in_threadpool(linked_synth, text, voice)
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=422)
    return Response(wav, media_type="audio/wav", headers={"x-gen-seconds": f"{time.time() - t0:.1f}"})
