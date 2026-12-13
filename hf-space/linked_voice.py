"""Saaz Linked voices (Tara / Veer) for any reply text.

Uses shahbaz's SaazLinked pipeline (saaz_linked.py, unchanged) and adds, on top of it:
  * automatic sentence splitting, tone (mood) and focus per sentence,
  * pitch polish: smoother micro-pitch, a gentle statement fall, a clearer rise on yes/no questions,
  * amplitude polish: smoother syllable loudness, even loudness from sentence to sentence.
The flow (phone durations, pauses, PACE) is never changed: only pitch and loudness are shaped.
"""
import io, re, threading

import numpy as np
from scipy.io.wavfile import write
from scipy.ndimage import gaussian_filter1d
from scipy.signal import resample_poly

import saaz_linked as L

VOICES = {"tara": ("T", "hf_beta"), "veer": ("V", "hm_psi")}
_lock = threading.Lock()
_ready = False

# Information questions keep their own melody; yes/no questions (often starting with क्या) rise at the end.
WH = ("कौन", "कब", "कहाँ", "कहां", "क्यों", "कैसे", "कितना", "कितनी", "कितने", "किसका", "किसकी", "किसे", "किस", "क्या हुआ")
EMPH = ("बहुत", "एकदम", "बिल्कुल", "ज़रूर", "पक्का", "सच", "कभी", "सबसे", "ज़्यादा", "कम")


def ensure():
    global _ready
    if not _ready:
        L.setup()
        _ready = True


def clean(text):
    text = re.sub(r"[*_#`~>\[\]{}()\"“”]", " ", text)
    text = re.sub(r"[\U0001F000-\U0001FAFF☀-➿]", " ", text)  # emoji
    return re.sub(r"\s+", " ", text).strip()


def sentences(text):
    """Split at sentence ends; long sentences at commas so each piece fits the model."""
    out = []
    for s in re.split(r"(?<=[।.!?])\s+", clean(text)):
        s = s.strip()
        if not s:
            continue
        while len(s) > 150:
            cut = max(s.rfind(",", 0, 150), s.rfind(" ", 0, 150))
            cut = cut if cut > 40 else 150
            out.append(s[:cut].rstrip(" ,") + ",")
            s = s[cut:].lstrip(" ,")
        if s:
            out.append(s if s[-1] in "।.!?…," else s + "।")
    return out


def mood_for(s, i, n):
    if s.endswith("?"):
        return "ask" if any(s.startswith(w) or (" " + w + " ") in s for w in WH) else "offer"
    if s.endswith("!"):
        return "smile"
    if s.endswith("…"):
        return "trail"
    return "warm" if i == 0 else ("reply" if i < n - 1 else "warm")


def focus_for(s):
    words = [w.strip("?!.,।…") for w in s.split()]
    for k, w in enumerate(words[:-1]):
        if w in EMPH:
            return words[k + 1]  # "बहुत अच्छा" -> stress अच्छा
    return ""


# ---------- pitch polish (wraps the original melody; durations untouched) ----------
_orig_melody = L.melody


def _melody(line, tok, d, focus, features):
    gain = _orig_melody(line, tok, d, focus, features)
    who, text, gap, speed, mood, stress, db = line
    p = features[0][0].astype(float)
    voiced = p > 65
    if voiced.sum() > 6:
        f = np.arange(len(p))
        vi = np.where(voiced)[0]
        semis = 12 * np.log2(np.maximum(p, 1))
        # 1) remove micro-jitter (robotic wobble) inside voiced stretches, keep the melody shape
        filled = np.interp(f, vi, semis[vi])
        smooth = gaussian_filter1d(filled, 1.4)
        semis = np.where(voiced, 0.55 * smooth + 0.45 * semis, semis)
        t = np.clip((f - vi[0]) / max(1, vi[-1] - vi[0]), 0, 1)
        # 2) statements: a gentle natural fall across the sentence (declination)
        if mood in ("warm", "reply", "smile"):
            semis -= voiced * np.interp(t, [0, 1], [-0.25, 0.55])
        # 3) yes/no questions: make sure the last syllables really rise
        if mood == "offer":
            semis += voiced * 1.2 * np.clip((t - 0.78) / 0.22, 0, 1) ** 1.5
        features[0][0] = np.where(voiced, 2 ** (semis / 12), p).astype(features[0][0].dtype)
    # amplitude: no sudden loudness jumps between syllables, slightly brighter start
    gain = gaussian_filter1d(np.asarray(gain, float), 2.2)
    n = len(gain)
    gain += np.interp(np.arange(n), [0, max(1, n * 0.15), n], [0.35, 0.15, 0])
    return gain


L.melody = _melody


def _even(x, target=0.11):
    """Same loudness for every sentence (RMS of the speech part)."""
    e = np.sqrt(np.mean(x[: len(x) // 240 * 240].reshape(-1, 240) ** 2, axis=1))
    speech = e[e > e.max() * 0.1] if e.size else e
    ref = np.sqrt(np.mean(speech ** 2)) if speech.size else 0
    return x * (target / ref) if ref > 1e-5 else x


def render(text, voice="tara"):
    role, vid = VOICES.get(voice, VOICES["tara"])
    parts = sentences(text)
    if not parts:
        raise ValueError("empty text")
    with _lock:
        ensure()
        memory, out = {}, []
        for i, s in enumerate(parts):
            line = (role, s, 120, 1.035, mood_for(s, i, len(parts)), focus_for(s), 0)
            try:
                x = L.perform(vid, line, memory)
            except ValueError:
                continue  # e.g. a piece with no speakable letters
            x = resample_poly(x, 1000, round(L.PACE * 1000))
            if role == "V" and not re.search(r"[,!?।.…]", s.rstrip(".?!।")):
                x = L.link_quiet_gaps(x)
            x = _even(L.finish(x, role))
            gap = 0.12 if s.endswith(",") else 0.26
            out += [x, np.zeros(round(L.SR * gap))]
    if not out:
        raise ValueError("Nothing speakable (Linked voices read Hindi in Devanagari).")
    audio = L.master(np.concatenate(out + [np.zeros(round(L.SR * 0.2))]))
    buf = io.BytesIO()
    write(buf, L.SR, np.rint(32767 * np.clip(audio, -1, 1)).astype(np.int16))
    return buf.getvalue()


if __name__ == "__main__":  # quick local test: python linked_voice.py
    import sys
    for v in ("tara", "veer"):
        wav = render(sys.argv[1] if len(sys.argv) > 1 else "नमस्ते बॉस! आज मौसम बहुत अच्छा है। क्या आप बाहर चलेंगे?", v)
        open(f"linked-{v}.wav", "wb").write(wav)
        print(v, len(wav), "bytes")
