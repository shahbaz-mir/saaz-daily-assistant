"""Builds an offline Saaz voice pack (zip: model.onnx, tokens.txt, espeak-ng-data/) for sherpa-onnx.
Usage: piper_pack.py <voice-id> <espeak-ng-data dir> <out.zip>
Tries the ready-made sherpa-onnx package first, then converts the original Piper voice."""
import json, os, shutil, subprocess, sys, tarfile, urllib.request, zipfile

vid, espeak_dir, out = sys.argv[1], sys.argv[2], sys.argv[3]
work = f"/tmp/pack-{vid}"; shutil.rmtree(work, ignore_errors=True); os.makedirs(work)

def get(url, dest):
    try:
        urllib.request.urlretrieve(url, dest); print("got", url); return True
    except Exception as e:
        print("miss", url, e); return False

src = None
tb = f"{work}/v.tar.bz2"
if get(f"https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-{vid}.tar.bz2", tb):
    with tarfile.open(tb) as t: t.extractall(work)
    d = f"{work}/vits-piper-{vid}"
    onnx = [f for f in os.listdir(d) if f.endswith(".onnx")][0]
    shutil.move(f"{d}/{onnx}", f"{work}/model.onnx"); shutil.move(f"{d}/tokens.txt", f"{work}/tokens.txt")
    src = "sherpa"
else:
    lang, rest = vid.split("_", 1)[0], vid
    loc, name, q = vid.split("-")
    base = f"https://huggingface.co/rhasspy/piper-voices/resolve/main/{lang}/{loc}/{name}/{q}/{vid}"
    if not (get(base + ".onnx", f"{work}/model.onnx") and get(base + ".onnx.json", f"{work}/cfg.json")):
        sys.exit(2)
    import onnx
    cfg = json.load(open(f"{work}/cfg.json"))
    with open(f"{work}/tokens.txt", "w", encoding="utf-8") as f:
        for s, ids in cfg["phoneme_id_map"].items(): f.write(f"{s} {ids[0]}\n")
    m = onnx.load(f"{work}/model.onnx")
    meta = {"model_type": "vits", "comment": "piper", "language": cfg["language"]["name_english"], "voice": cfg["espeak"]["voice"],
            "has_espeak": 1, "n_speakers": cfg["num_speakers"], "sample_rate": cfg["audio"]["sample_rate"]}
    for k, v in meta.items():
        p = m.metadata_props.add(); p.key = k; p.value = str(v)
    onnx.save(m, f"{work}/model.onnx")
    src = "converted"
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.write(f"{work}/model.onnx", "model.onnx"); z.write(f"{work}/tokens.txt", "tokens.txt")
    for root, _, files in os.walk(espeak_dir):
        for fn in files:
            full = os.path.join(root, fn); z.write(full, os.path.join("espeak-ng-data", os.path.relpath(full, espeak_dir)))
print("packed", vid, src, os.path.getsize(out))
