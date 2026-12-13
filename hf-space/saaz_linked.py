"""Saaz | Hindi dialogue, local CPU synthesis.
Python 3.12: python3 -m pip install numpy scipy misaki phonemizer-fork espeakng-loader onnx onnxruntime pyloudnorm
Run the coffee dialogue and Veer solo: python3 SaazLinked.py
Custom Hindi (Devanagari) line:
    python3 SaazLinked.py --voice Tara --text "तुम भी कॉफ़ी लोगे?" --tone offer
    python3 SaazLinked.py --voice Veer --text "हाँ, बस चीनी कम रखना।" --focus कम
Add lines to the scene lists to create longer dialogues.
Research notes: The following informed these controls. The coefficients are
tuned for this demo, not fitted to participants in these studies.
Hindi emphasis: https://ojs.ub.uni-konstanz.de/jsal/index.php/jsal/article/view/3
Response timing: https://doi.org/10.1073/pnas.0903616106
Per-speaker style continuity: https://pmc.ncbi.nlm.nih.gov/articles/PMC11759097/ (B.3)
First use downloads Kokoro weights, vocabulary and Hindi voices to k/.
Later runs use these local files. No API key needed.
"""

from pathlib import Path
import hashlib, json, urllib.request, re
import numpy as np
import onnx
from onnx import helper as H, TensorProto as T
import onnxruntime as ort
from misaki.espeak import EspeakG2P
from scipy.io.wavfile import write
from scipy.signal import butter, sosfilt, sosfiltfilt, resample_poly
from scipy.ndimage import gaussian_filter1d

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "k"
CACHE.mkdir(exist_ok=True)
SR = 24000
# A short, uniform 4.5% lift preserves rhythm and gently brightens resonances.
PACE = 1.045
REPLY_GAP = .90
def asset(name):
    base = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/"
    url = (
        base + name
        if name != "vocab.json"
        else "https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/config.json"
    )
    p = CACHE / Path(name).name
    if not p.exists():
        tmp = p.with_suffix(".part")
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(p)
    return p


DUR = "/encoder/Gather_output_0"
F0 = "/encoder/Reshape_output_0"
NOISE = "/encoder/Reshape_1_output_0"
PHONES = "/encoder/MatMul_1_output_0"
RAW = "/encoder/Div_output_0"


def models():
    """Expose Kokoro's timing and melody before its own waveform decoder."""
    p = asset("onnx/model.onnx")
    with p.open("rb") as f:
        if (
            hashlib.file_digest(f, "sha256").hexdigest()
            != "8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb"
        ):
            raise ValueError("Requires the original Kokoro-82M-v1.0-ONNX model.onnx.")
    source = onnx.load(p)
    opt = ort.SessionOptions()
    opt.intra_op_num_threads = 4

    def part(ins, outs):
        # Only keep ancestors of the requested outputs.
        want = set(outs)
        nodes = []
        for node in reversed(source.graph.node):
            if want.intersection(node.output):
                nodes.append(node)
                want.update(k for k in node.input if k and k not in ins)
        weights = [v for v in source.graph.initializer if v.name in want]

        def info(d):
            return [
                H.make_tensor_value_info(k, typ, shape) for k, (typ, shape) in d.items()
            ]

        graph = H.make_graph(nodes[::-1], "Saaz", info(ins), info(outs), weights)
        m = H.make_model(
            graph, opset_imports=source.opset_import, ir_version=source.ir_version
        )
        return ort.InferenceSession(
            m.SerializeToString(), opt, providers=["CPUExecutionProvider"]
        )

    style = {"style": (T.FLOAT, [1, 256])}
    base = dict(style, input_ids=(T.INT64, [1, None]), speed=(T.FLOAT, [1]))
    f = (T.FLOAT, [1, None])
    acoustic = {F0: f, NOISE: f, PHONES: (T.FLOAT, [1, 512, None])}
    timings = part(base, {RAW: f})
    # Use hand-directed frame durations in place of the original rounding step.
    enc = part(
        {
            "style": style["style"],
            "input_ids": base["input_ids"],
            DUR: (T.INT64, [None]),
        },
        acoustic,
    )
    dec = part({**style, **acoustic}, {"waveform": f})
    return timings, enc, dec


# Each entry gives a speaker, line, response delay in ms, speed, intention,
# focus phrase and gain (dB). Use commas to keep the floor inside a thought.
STUDY = [
    ("T", "क्या हुआ शाहबाज़? आज इतने चुप क्यों हो?", 145, 1.03, "warm", "चुप", -0.45),
    ("V", "यार, कुछ याद ही नहीं हो रहा.", 270, 1.005, "tired", "याद", -1.35),
    ("T", "एक काम करो, किताब बंद कर दो.", 175, 1.05, "idea", "बंद", -0.5),
    ("V", "सच में?", 130, 1.03, "surprise", "सच", 0.25),
    (
        "T",
        "हाँ, अब बिना देखे बताओ, कल क्या सीखा था?",
        87,
        1.035,
        "tease",
        "बिना देखे",
        0.1,
    ),
    ("V", "अरे यार, तुमने तो टेस्ट ही ले लिया!", 102, 1.045, "protest", "टेस्ट", 0.35),
]
PHONE = [
    (
        "V",
        "साज़, ज़रा मेरे नंबर पे कॉल करना, फ़ोन नहीं मिल रहा.",
        130,
        1.095,
        "rush",
        "फ़ोन",
        -0.2,
    ),
    ("T", "कर तो दूँ, पर एक बात बताओ.", 215, 1.05, "hold", "एक बात", -0.45),
    ("V", "हाँ, बोलो.", 87, 1.09, "ask", "", -0.5),
    ("T", "तुम अभी मुझसे बात किस पे कर रहे हो?", 128, 1.045, "tease", "किस पे", -0.08),
    ("V", "अच्छा सुनो, ये बात किसी को बताना मत.", 390, 1.045, "secret", "किसी", -1.5),
    ("T", "कौन सी बात?", 153, 1.025, "innocent", "कौन", -0.7),
    ("V", "अरे वही, जो अभी मैंने...", 78, 1.1, "trail", "वही", 0.1),
    ("V", "अच्छा! समझ गया.", 315, 1.055, "smile", "अच्छा", 0.15),
]
# A short exchange with several different types of question.
COFFEE = [
    (
        "T",
        "शाहबाज़, मैं कॉफ़ी बना रही हूँ, तुम भी लोगे?",
        130,
        1.035,
        "offer",
        "तुम भी",
        -0.2,
    ),
    ("V", "हाँ, बस चीनी ज़रा कम रखना.", 95, 1.06, "warm", "कम", -0.15),
    ("T", "आधा चम्मच डाल दूँ?", 196, 1.045, "offer", "आधा", -0.55),
    ("V", "हाँ, इतना ठीक है.", 133, 1.055, "reply", "ठीक", -0.25),
    ("T", "और ये केक?", 165, 1.01, "offer", "केक", -0.35),
    ("V", "अरे वो तो पूरा देना!", 245, 1.06, "smile", "पूरा", 0.3),
    (
        "T",
        "अच्छा, तो बस कॉफ़ी में चीनी कम करनी है!",
        172,
        1.065,
        "tease",
        "कॉफ़ी में",
        0,
    ),
]


def setup():
    global timings, enc, dec, g2p, vocab
    timings, enc, dec = models()
    g2p = EspeakG2P("hi")
    vocab = json.loads(asset("vocab.json").read_text())["vocab"]


def pronunciation(text):
    # The Hindi front end sometimes writes a retroflex flap as r. which
    # otherwise becomes an unintended sentence boundary inside पढ़ or थोड़ी.
    ph = g2p(text.replace("।", ".").replace("…", "..."))[0].replace("...", "…")
    for src, dst in [
        ("r.hə", "ɾʰ"),
        ("r.h", "ɾʰ"),
        ("r.", "ɽ"),
        ("kːjaː", "kjaː"),
        ("sˈʌc ", "sˈəc "),
        ("ɡˈʌi", "ɡəiː"),
        ("ʃˌaːhəb", "ʃˈaːhb"),
        ("ˈʌɾeː", "əɾeː"),
        ("bˌɪnaː", "bɪnaː"),
        ("kˈɔfi", "kˈɔːfiː"),
        ("hˈã,", "hˈaː̃,"),
        ("ʌcʰcʰ", "ʌccʰ"),
    ]:
        ph = ph.replace(src, dst)
    return "".join(c for c in ph if c in vocab)


def plan(voice, line, memory):
    who, text, gap, speed, mood, focus, db = line
    # Attach the initial acknowledgement to the rest of a short answer.
    if who == "V":
        text = re.sub(r"^(हाँ|अरे|नहीं|चलो),\s+", r"\1 ", text)
    ph = pronunciation(text)
    if not 0 < len(ph) < 510:
        raise ValueError("Please supply a short Hindi line in Devanagari.")
    ids = np.array([[0, *[vocab[c] for c in ph], 0]], np.int64)
    current = np.fromfile(asset("voices/" + voice + ".bin"), np.float32).reshape(
        -1, 256
    )[[len(ph) - 1]]
    # Same-speaker continuity, adapted from StyleTTS 2 (Li et al., B.3).
    # Use only Kokoro's existing voice vectors and reset for every new scene.
    prior = memory.get(voice, current)
    carry = np.full_like(current, 0.21)
    carry[:, :128] = 0.32
    style = current * (1 - carry) + prior * carry
    memory[voice] = style
    # Keep Veer's voice identity in the waveform decoder. Use Tara's
    # phrase timing and intonation model for his full line. His delivery
    # history is kept separate, so the other speaker is unaffected.
    rhythm = style
    if who == "V":
        other = np.fromfile(asset("voices/hf_beta.bin"),np.float32).reshape(-1,256)[[len(ph)-1]]
        prior_rhythm = memory.get("veer_rhythm",other)
        rhythm = other * (1 - carry) + prior_rhythm * carry
        memory["veer_rhythm"] = rhythm
    inp = dict(style=rhythm, input_ids=ids)
    raw = timings.run(None, dict(inp, speed=np.array([speed], np.float32)))[0][0]
    d = np.maximum(1, np.rint(raw)).astype(np.int64)
    tok = "|" + ph + "|"
    words = text.split()
    spans = [m.span() for m in re.finditer("[^ |]+", tok)]
    target = None
    if len(spans) == len(words):
        tokens = [w.strip("?!.,।…") for w in words]
        n = len(focus.split())
        for i, (a, b) in enumerate(spans):
            if n and tokens[i : i + n] == focus.split():
                target = (a, spans[i + n - 1][1])
            # Keep grammatical units together instead of stressing particles.
            if i + 1 < len(spans) and tok[b - 1] not in ".,!?…":
                d[b] = min(
                    d[b],
                    (
                        2
                        if tokens[i] in ("का", "पे", "से", "ही", "तो", "में", "अभी")
                        else 3
                    ),
                )
                if tok[b - 1] in "ːiɾ" and d[b - 1] > 4:
                    d[b - 1] = min(
                        d[b - 1], 3 if tokens[i] in ("का", "से", "ही", "पे") else 5
                    )
            if tokens[i] in (
                "किताब",
                "पढ़ने",
                "पढ़ा",
                "पढ़ाई",
                "चीनी",
                "फ़ोन",
                "शाहबाज़",
            ):
                for j in range(a, b):
                    if tok[j] in "əʌɪaiʊ" and d[j] < 2:
                        d[j] = 2
            if tokens[i] == "किताब" and tok[b - 1] == "b":
                d[b - 1] = 3
    # The pause within an unfinished thought is shorter than a reply gap.
    for j, c in enumerate(tok[:-2]):
        if c in "?!,;…":
            d[j] = {"?": 6, "!": 6, "…": 7, ";": 4, ",": 4}[c]
            if c == ",":
                d[j] = {
                    "rush": 2,
                    "protest": 4,
                    "offer": 2,
                    "tease": 3,
                    "secret": 4,
                    "ask": 2,
                }.get(mood, 4)
                if d[j - 1] > 5:
                    d[j - 1] = 5
            if tok[j + 1] == " ":
                d[j + 1] = 2
    # Keep the tail of the last vowel, but avoid a long low drone.
    if tok[-2] in ".!?…" and d[-3] > 11:
        d[-3] = 11
    if who == "V":
        # Shorten blank frames and held sounds between linked words.
        # Keep articulations and any real phrase boundaries intact.
        for i, (a, b) in enumerate(spans[:-1]):
            if tok[b - 1] in ".,!?…":
                continue
            d[b] = min(d[b], 2)
            if i < len(words) and words[i] in ("बस","वो","तो","इतना","ज़रा"):
                d[b] = 1
            if tok[b-1] in "ːiɾs" and d[b-1]>3:
                d[b-1]=3
        if tok[-2] in ".!?" and tok[-3] in "ːi":
            d[-3]=min(d[-3],9)
    feats = enc.run(None, {**inp, DUR: d})
    if who == "V":
        # A single register change across the phrase. Do not restart pitch
        # or gain at each word boundary.
        pitch = feats[0][0]
        voiced = pitch[pitch>80]
        if len(voiced):
            pitch *= 141.0 / np.median(voiced)
    return tok, style, d, target, feats


def sigmoid(x):
    return 1 / (1 + np.exp(-np.clip(x, -30, 30)))


def melody(line, tok, d, focus, features):
    who, text, gap, speed, mood, stress, db = line
    pitch = features[0][0].astype(float)
    f = np.arange(len(pitch))
    voiced = (pitch > 65) & (f > 2 * d[0] - 10) & (f < len(f) - 12)
    vi = np.where(voiced)[0]
    if len(vi) < 4:
        return np.zeros_like(pitch)
    t = np.clip((f - vi[0]) / max(1, vi[-1] - vi[0]), 0, 1)
    # Work in semitones. Interpolate only for estimating the contour, never
    # use the interpolated pitch as a source of voicing for consonants.
    pitch_log = 12 * np.log2(np.interp(f, vi, pitch[vi]))
    base = gaussian_filter1d(pitch_log, 3)
    melody = np.zeros_like(t)
    gain = np.full_like(t, float(db))
    # Use Tara's gentle pitch contour on both native voices.
    melody += np.interp(
        2 ** (base / 12), [115, 156, 190, 255, 308], [1.65, 0.64, 0.03, 0, -0.75]
    )
    start_shift, mid_shift, end_shift = {
        "warm": (0.4, 0.05, 0.55),
        "tired": (-0.65, -0.25, 0.45),
        "idea": (0.18, 0.4, 0.36),
        "surprise": (0.1, 0.1, 0.3),
        "tease": (0.4, 0.2, 0.8),
        "protest": (0.5, 0.25, 0.85),
        "rush": (0.3, 0.1, 0.25),
        "ask": (0.3, 0, 0.2),
        "secret": (0.1, -0.5, -0.22),
        "hold": (-0.2, 0, 0.95),
        "innocent": (-0.25, -0.22, 0.45),
        "trail": (0.2, 0, 0.9),
        "smile": (0.6, 0.5, 0.35),
        "offer": (0.3, 0.15, 0.25),
        "reply": (0.2, 0, 0.45),
    }.get(mood, (0, 0, 0))
    melody += np.interp(t, [0, 0.52, 1], [start_shift, mid_shift, end_shift])
    # Delay the drop before a clause boundary when the speaker continues.
    for j, c in enumerate(tok[:-2]):
        if c not in ",…":
            continue
        loc = 2 * d[:j].sum() - 6
        melody += 0.9 * np.exp(-0.5 * ((f - loc + 3) / 6) ** 2)
    if focus is not None:
        # Phrase-level rise plus modest range reduction after focus, following
        # the Hindi findings in Patil et al. (2008) and Féry et al. (2016).
        l, r = focus
        a, b = 2 * d[:l].sum() - 6, 2 * d[:r].sum() - 6
        u = np.clip((f - a) / max(1, b - a), 0, 1)
        emphasis = sigmoid((f - a + 2) / 2) * sigmoid((b + 2 - f) / 2)
        melody += emphasis * (-0.34 + 1.12 * u)
        gain += emphasis * 0.9
        if b < vi[-1] - 9:
            next_break = next(
                (k for k in range(r, len(tok)) if tok[k] in ".!?,…"), len(tok)
            )
            end = min(vi[-1], 2 * d[:next_break].sum() - 5)
            if end - b > 8:
                tail = sigmoid((f - b - 2) / 2.6) * sigmoid((end + 1 - f) / 3)
                anchor = np.median(base[(f > b) & (f < end)])
                melody += tail * np.clip(0.19 * (anchor - base) - 0.4, -1.65, 1.25)
                gain -= 0.45 * tail
    gain += np.interp(t, [0, 0.13, 0.82, 1], [-0.38, 0.17, 0, -0.82])
    if mood == "secret":
        gain -= np.interp(t, [0, 0.4, 0.55, 1], [0, 0.2, 1, 1.55])
    if mood == "trail":
        gain -= np.interp(t, [0, 0.7, 1], [0, 0, 4])
    if mood == "protest":
        gain += np.interp(t, [0, 0.18, 0.4, 1], [0.12, -1.35, 0, 0.42])
    # Preserve a low-to-high final vowel for a yes/no question. Leave
    # information questions with their own melodic ending.
    if mood in ("surprise", "offer", "innocent"):
        span = min(21, round((vi[-1] - vi[0]) * 0.57))
        ramp = np.clip((f - vi[-1] + span) / max(1, span), 0, 1)
        contour = 12 * np.log2({"surprise": 212, "offer": 234, "innocent": 216}[mood])
        correction = contour - np.mean((base + melody)[vi[-6:]])
        melody += np.clip(correction, -2, 10) * 0.5 * (1 - np.cos(np.pi * ramp))
    # Keep voiceless frames intact in the original decoder input.
    delta = gaussian_filter1d(melody, 1.55) * np.clip((pitch - 37) / 41, 0, 1)
    if who=="V":
        # Reduce abrupt dips within a single thought. Keep the original
        # pitch centre and protect unvoiced consonants.
        voiced_weight=np.clip((pitch-48)/40,0,1)
        phrase = gaussian_filter1d(pitch_log, 9)
        local = gaussian_filter1d(pitch_log, 1.7)
        change = np.clip(.34*(phrase-local),-1.65,1.65)
        change += .14*(12*np.log2(145)-phrase)
        change -= np.median(change[vi])
        delta += change*voiced_weight
    # Lighten deep syllables inside the synthesizer, leaving consonants
    # and the upper end of each voice's melodic range undisturbed.
    reference = 2**(base/12)
    if who=="V":
        relief=np.interp(reference,[78,110,140,175,200],[2.50,1.58,.62,.03,-.18])
    else:
        relief=np.interp(reference,[108,140,165,205,255],[1.32,.86,.37,.03,-.32])
    delta += gaussian_filter1d(relief,2)*np.clip((pitch-38)/35,0,1)
    features[0][0] = pitch * 2 ** (delta / 12)
    return gain


def perform(voice, line, memory):
    tok, style, d, focus, mel = plan(voice, line, memory)
    who, text, gap, speed, mood, stress, db = line
    gain = melody(line, tok, d, focus, mel)
    ticks = np.arange(len(gain))
    x = dec.run(None, dict(style=style, **dict(zip((F0, NOISE, PHONES), mel))))[
        0
    ].flatten()
    x = sosfilt(butter(2, 60, "highpass", fs=SR, output="sos"), x)
    # Use short blocks so soft initial consonants survive trimming.
    blocks = np.sqrt(np.mean(x.reshape(-1, 120) ** 2, axis=1))
    live = np.flatnonzero(blocks > max(0.0006, blocks.max() * 0.006))
    ref = np.sqrt(np.mean(blocks[blocks > blocks.max() * 0.06] ** 2))
    x *= 0.15 / max(0.001, ref)
    x *= 10 ** (np.interp(np.linspace(0, len(ticks) - 1, len(x)), ticks, gain) / 20)
    x = x[max(0, 120 * live[0] - 840) : 120 * live[-1] + 1200]
    x[:240] *= np.linspace(0, 1, 240)
    x[-400:] *= np.linspace(1, 0, 400)

    return x


def link_quiet_gaps(x):
    """Trim excess silence inside one thought, preserving consonant edges."""
    block = SR // 200
    e = np.std(x[:len(x)//block*block].reshape(-1, block), axis=1)
    quiet = e < .0045
    edges = np.where(np.diff(np.r_[0, quiet.astype(int), 0]))[0].reshape(-1, 2)
    # Work backwards to keep the sample offsets valid. Only join very
    # quiet interiors. Regular short closures and full pauses stay intact.
    for i, j in edges[::-1]:
        if i < 8 or j >= len(e)-8 or not 14 <= j-i <= 39:
            continue
        keep = 11 + int(round((j-i-14)*.21))
        cut = (j-i-keep)*block
        cross = 2*block
        a = (i+j)*block//2 - (cut+cross)//2
        b = a+cut
        w = .5-.5*np.cos(np.linspace(0,np.pi,cross))
        join = x[a:a+cross]*(1-w) + x[b:b+cross]*w
        x = np.concatenate([x[:a], join, x[b+cross:]])
    return x


def bounds(x):
    # Find actual speech boundaries for this line down to five milliseconds.
    e = np.std(x[: len(x) // 120 * 120].reshape(-1, 120), axis=1)
    a = np.where(e > 0.0065)[0]
    return a[0] * 120, (a[-1] + 1) * 120



def dbamp(value):
    return np.power(10.,value / 20.)

def envelope(x,ms):
    from scipy.ndimage import uniform_filter1d
    n=max(3,round(ms*SR*.001))
    rms2=uniform_filter1d(x*x,n,mode='nearest')
    return 10*np.log10(np.maximum(rms2,1e-12))

def finish(x, role):
    """Light articulation and level control on a single recorded line."""
    def portion(signal,frequency,shape):
        return sosfiltfilt(butter(2,frequency,shape,fs=SR,output="sos"),signal)
    def bell(signal,frequency,q,gain):
        # Zero-phase bell. Half the dB shift in each direction.
        a=10**(gain/80)
        w=2*np.pi*frequency/SR
        alpha=np.sin(w)/(2*q)
        k=-2*np.cos(w)
        sos=np.array([[1+alpha*a,k,1-alpha*a,1+alpha/a,k,1-alpha/a]])
        sos/=sos[0,3]
        return sosfiltfilt(sos,signal)
    z=portion(x,91,"highpass")
    # Reduce bass and low-mid buildup without thinning quiet consonants.
    z+=portion(z,255,"lowpass")*(dbamp(-2.85 if role=="V" else -2.25)-1)
    z=bell(z,345,.84,-2.24)
    z=bell(z,710,1.15,-.66)
    z=bell(z,2850,.69,1.92)
    z+=portion(z,4900,'highpass')*(dbamp(1.9)-1)
    # Reduce edgy consonants only while they are prominent.
    top=portion(z,4950,'highpass')
    treble=envelope(top,13)
    core=envelope(portion(z,4100,'lowpass'),16)
    weight=np.clip((treble-core+19)/15,0,1)
    cut=np.clip((treble+31)*.59,0,4.75)*weight
    z+=top*(dbamp(-uniform_smooth(cut,9))-1)
    # Use a gentle, slow gain curve so the ends of quiet words stay audible.
    rms=envelope(z,72)
    level=np.clip((-19-rms)*.165,-1.55,1.8)*np.clip((rms+53)/18,0,1)
    z*=dbamp(uniform_smooth(level,55))
    return z

def uniform_smooth(x,ms):
    from scipy.ndimage import uniform_filter1d
    n=max(3,round(ms*.001*SR))
    return uniform_filter1d(uniform_filter1d(x,n),n)

def master(x):
    from scipy.ndimage import maximum_filter1d
    import pyloudnorm as pyln
    m=pyln.Meter(SR,block_size=min(.4,.8*len(x)/SR))
    loudness=m.integrated_loudness(x)
    x=x*dbamp(-16.55-loudness)
    peaks=maximum_filter1d(abs(x),size=int(.038*SR))
    x*=uniform_smooth(np.minimum(1,.834/np.maximum(peaks,1e-7)),14)
    true_peak=np.max(abs(resample_poly(x,4,1)))
    return x*min(1,.86/max(true_peak,1e-6))



def save(x,file):
    audio=master(np.pad(x,(0,round(SR*.24))))
    write(file, SR, np.rint(32767*audio).astype(np.int16))


def render(scene, voices, file, solo=None):
    solo_lines={"V":[],"T":[]}
    memory = {}
    result = np.empty(0)
    last = 0
    for line in scene:
        x = perform(voices[line[0]], line, memory)
        x = resample_poly(x, 1000, round(PACE*1000))
        if line[0] == "V" and not re.search(r"[,!?।.…]", line[1].rstrip(".?!।")):
            x = link_quiet_gaps(x)
        a, b = bounds(x)
        x = finish(x, line[0])
        parts=solo_lines[line[0]]
        parts.extend((np.zeros(round(SR*(.1 if not parts else .21))),x))
        gap = line[2] * (REPLY_GAP if last else 1)
        start = max(0, last + round(SR * gap / 1000) - a)
        print(
            line[0],
            line[1],
            round((start + a) / SR, 3),
            round((start + b) / SR, 3),
            flush=True,
        )
        result = np.pad(result, (0, max(0, start + len(x) - len(result))))
        result[start : start + len(x)] += x
        last = start + b
    save(result, ROOT / file)
    if solo:
        for role,parts in solo_lines.items():
            if parts and role in solo:
                save(np.concatenate(parts),ROOT/solo[role])


def main():
    import argparse

    cli = argparse.ArgumentParser(
        description="Hindi voices for Saaz, using local Kokoro models"
    )
    cli.add_argument(
        "--text", help="Short Hindi text in Devanagari. Omit to render the coffee scene."
    )
    cli.add_argument("--voice", choices=("Tara", "Veer"), default="Tara")
    cli.add_argument(
        "--focus", default="", help="A word or phrase in the line to emphasize."
    )
    cli.add_argument(
        "--tone",
        choices=(
            "warm",
            "smile",
            "tease",
            "offer",
            "secret",
            "surprise",
            "reply",
            "ask",
            "idea",
            "tired",
            "rush",
            "hold",
            "protest",
            "innocent",
            "trail",
        ),
        default="warm",
    )
    args = cli.parse_args()
    setup()
    if args.text:
        role = "T" if args.voice == "Tara" else "V"
        text = args.text.strip()
        if not text:
            cli.error("Enter a nonempty line")
        if text[-1] not in "!?।.":
            text += "."
        render(
            [(role, text, 120, 1.035, args.tone, args.focus, 0)],
            {"T": "hf_beta", "V": "hm_psi"},
            f"Saaz-{args.voice}-Linked-Custom.wav",
        )
        return
    render([("V","मेरे लिए भी कॉफ़ी बना देना और वो चॉकलेट वाला केक भी ले आना।",120,1.035,"warm","चॉकलेट वाला",0)],
           {"T":"hf_beta","V":"hm_psi"}, "Saaz-Veer-Sentence.wav")
    render(COFFEE, {"T": "hf_beta", "V": "hm_psi"},
           "Saaz-Coffee-Linked.wav",solo={"V":"Saaz-Veer-Linked.wav"})


if __name__ == "__main__":
    main()
