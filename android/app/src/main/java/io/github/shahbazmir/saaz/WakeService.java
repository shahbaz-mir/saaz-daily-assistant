package io.github.shahbazmir.saaz;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import org.json.JSONObject;
import org.vosk.LibVosk;
import org.vosk.LogLevel;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.android.RecognitionListener;
import org.vosk.android.SpeechService;
import org.vosk.android.StorageService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import java.util.ArrayList;
import java.util.regex.Pattern;

/**
 * Listens for the wake word "Saaz" with Vosk, fully offline and free, and keeps running with the
 * screen off. When it hears the word it opens Saaz (over the lock screen) and hands over the mic.
 */
public class WakeService extends Service implements RecognitionListener {
    static final String TAG = "SaazWake";
    static final String EXTRA_WAKE = "saaz_wake";
    static final String EXTRA_STOP = "saaz_stop";
    static final String ACTION_PAUSE = "pause", ACTION_RESUME = "resume", ACTION_OFF = "off", ACTION_ON = "on";
    static final int OFF_NOTE_ID = 3;
    static final String CH_LISTEN = "listen", CH_WAKE = "wake";
    static final int NOTE_ID = 1, WAKE_NOTE_ID = 2;

    // Words the small Indian-English model knows that "Saaz" is usually heard as.
    static final String GRAMMAR = "[\"saas\", \"sauce\", \"sass\", \"sars\", \"saz\", \"sas\", \"sauz\", \"saj\", \"saaj\", \"hey\", \"stop\", \"cancel\", \"enough\", \"quiet\", \"answer\", \"pick\", \"up\", \"receive\", \"call\", \"[unk]\"]";
    static final Pattern STOP = Pattern.compile("\\b(stop|cancel|enough|quiet)\\b");
    static final Pattern ANSWER = Pattern.compile("\\b(answer|pick up|receive)\\b");
    static final Pattern WAKE = Pattern.compile("\\b(saas|sauce|sass|sars|saz|sas|sauz|saj|saaj)\\b");

    private static boolean running = false;
    static WakeService instance;
    private Model model;
    private org.vosk.SpeakerModel spkModel;
    // Voice match: learn the owner's voice from a few "Saaz" samples, then wake only for that voice.
    static volatile int enrollLeft = 0;
    private double[] enrollSum;
    private int enrollN = 0;
    private SpeechService speech;
    private boolean paused = false;
    private long lastWake = 0;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable autoResume = this::doResume;

    static void start(Context c) {
        Intent i = new Intent(c, WakeService.class);
        try { c.startForegroundService(i); } catch (Exception e) { Log.w(TAG, "start failed", e); }
    }
    static void stop(Context c) { c.stopService(new Intent(c, WakeService.class)); }
    /** Saaz OFF: mic fully off until he turns it on again (notification, Quick Settings tile or the app). */
    static void turnOff(Context c) {
        Prefs.setWakeOn(c, false);
        stop(c); tellApp(false); SaazTile.refresh(c);
        Notification n = new Notification.Builder(c, CH_LISTEN)
                .setSmallIcon(R.drawable.ic_saaz).setContentTitle("Saaz is off").setContentText("Mic is off. Tap \"Saaz chalu karo\" to listen again.")
                .addAction(new Notification.Action.Builder(null, "Saaz chalu karo",
                        PendingIntent.getForegroundService(c, 12, new Intent(c, WakeService.class).setAction(ACTION_ON), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build())
                .build();
        try { c.getSystemService(NotificationManager.class).notify(OFF_NOTE_ID, n); } catch (Exception ignored) {}
    }
    static void turnOn(Context c) { Prefs.setWakeOn(c, true); start(c); tellApp(true); SaazTile.refresh(c); }
    static void tellApp(boolean on) { MainActivity m = MainActivity.inst; if (m != null) m.js("window.saazWakeChanged && window.saazWakeChanged(" + on + ")"); }
    static void pause(Context c) { if (running) send(c, ACTION_PAUSE); }
    static void resume(Context c) { if (running) send(c, ACTION_RESUME); }
    private static void send(Context c, String action) {
        Intent i = new Intent(c, WakeService.class).setAction(action);
        try { c.startService(i); } catch (Exception e) { Log.w(TAG, "send failed", e); }
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        instance = this;
        handler.postDelayed(callWatch, 3000);
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CH_LISTEN, "Listening for Saaz", NotificationManager.IMPORTANCE_LOW));
        NotificationChannel wake = new NotificationChannel(CH_WAKE, "Saaz wake up", NotificationManager.IMPORTANCE_HIGH);
        wake.setSound(null, null);
        nm.createNotificationChannel(wake);
        Notification n = new Notification.Builder(this, CH_LISTEN)
                .setSmallIcon(R.drawable.ic_saaz)
                .setContentTitle("Saaz is listening")
                .setContentText("Say \"Saaz\" to talk. Tap to open.")
                .setContentIntent(openIntent(false))
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "Saaz band karo (mic off)",
                        PendingIntent.getService(this, 11, new Intent(this, WakeService.class).setAction(ACTION_OFF), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build())
                .build();
        getSystemService(NotificationManager.class).cancel(OFF_NOTE_ID);
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        else startForeground(NOTE_ID, n);

        // Check for app updates in the background every few hours while Saaz is running.
        handler.post(new Runnable() { public void run() { Updater.check(WakeService.this, false); handler.postDelayed(this, 6 * 3600_000L); } });
        LibVosk.setLogLevel(LogLevel.WARNINGS);
        StorageService.unpack(this, "model-en-in", "model", m -> {
            model = m;
            startRecognizer();
            new Thread(() -> { // speaker model for voice match (optional)
                try {
                    String dir = StorageService.sync(this, "model-spk", "spk");
                    org.vosk.SpeakerModel sm = new org.vosk.SpeakerModel(dir);
                    handler.post(() -> {
                        spkModel = sm;
                        if (speech != null) { speech.stop(); speech.shutdown(); speech = null; }
                        startRecognizer();
                    });
                } catch (Exception ex) { Log.w(TAG, "no speaker model", ex); }
            }).start();
        }, e -> Log.e(TAG, "model unpack failed", e));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? null : intent.getAction();
        if (ACTION_OFF.equals(a)) { turnOff(this); return START_NOT_STICKY; }
        if (ACTION_ON.equals(a)) { Prefs.setWakeOn(this, true); tellApp(true); SaazTile.refresh(this); }
        if (ACTION_PAUSE.equals(a)) doPause(45_000);
        else if (ACTION_RESUME.equals(a)) doResume();
        return START_STICKY;
    }

    // During a phone or WhatsApp call the call owns the mic; give it back and start listening again when the call ends.
    private boolean callPaused = false;
    static volatile boolean camOpen = false; // Saaz's own camera (WebView) can switch the audio mode; that is not a call
    private boolean inCall() {
        try { int m = getSystemService(AudioManager.class).getMode(); return m == AudioManager.MODE_IN_CALL || (m == AudioManager.MODE_IN_COMMUNICATION && !camOpen); }
        catch (Exception e) { return false; }
    }
    // While a call rings, listen in Hindi/English for "call uthao" / "kaat do" (the wake-word engine only knows English words).
    // Same rules as src/lib/intents.js quickCall (unit-tested there): any negation does nothing, and a bare verb
    // only counts when it is the whole command, so "call mat uthana" or "pick up the groceries" never touch the call.
    static final String CALLW = "(?:call|कॉल|phone|फ़ोन|फोन)";
    static final String ANS = "(?:utha(?:o|a|\\s*lo|\\s*do)?|उठा(?:ओ|\\s*लो|\\s*दो)?|receive|recieve|रिसीव|answer|आंसर|pick(?:\\s*up)?|accept)";
    static final String DEC = "(?:kaat(?:o|\\s*do)?|kato|काट(?:ो|\\s*दो)?|cut|कट|reject|रिजेक्ट|decline)";
    static final String TAIL = "(?:\\s*(?:karo|kar\\s*do|kar\\s*lo|lo|do|please|it|करो|कर\\s*दो|लो|दो))?[\\s.!।]*$";
    static final Pattern RING_YES = Pattern.compile("(?iu)" + CALLW + "\\s*(?:ko\\s*|को\\s*)?" + ANS + "|" + ANS + "\\s*(?:kar(?:o|\\s*do)?\\s*)?(?:the\\s*|this\\s*)?" + CALLW + "|^(?:saaz[\\s,]*)?(?:haan?\\s*|हाँ\\s*)?" + ANS + TAIL);
    static final Pattern RING_NO = Pattern.compile("(?iu)" + CALLW + "\\s*(?:ko\\s*|को\\s*)?" + DEC + "|" + DEC + "\\s*(?:kar(?:o|\\s*do)?\\s*)?(?:the\\s*|this\\s*)?" + CALLW + "|^(?:saaz[\\s,]*)?" + DEC + TAIL);
    static final Pattern RING_NEG = Pattern.compile("(?iu)(?<![a-z])(mat|matt|na|nahi|nahin|nhi|nai|don'?t|dont|do\\s+not|not|never|no)(?![a-z])|मत|नहीं|नही|(?:^|\\s)ना(?=\\s|$|[.!।])");
    static String softNa(String t) { return t.trim().replaceAll("(?iu)[\\s,]+(?:na|naa|ना)[\\s.!।]*$", ""); }
    /** "answer", "decline" or "" for one final transcript heard while a call rings. */
    static String ringCommand(String raw) {
        String t = softNa(raw == null ? "" : raw);
        if (t.isEmpty() || t.length() >= 40 || RING_NEG.matcher(t).find()) return "";
        if (RING_NO.matcher(t).find()) return "decline";
        if (RING_YES.matcher(t).find()) return "answer";
        return "";
    }
    private SpeechRecognizer ringSr = null; private boolean ringing = false;
    private void ringListen() {
        if (!ringing || !SpeechRecognizer.isRecognitionAvailable(this)) return;
        try {
            if (ringSr == null) ringSr = SpeechRecognizer.createSpeechRecognizer(this);
            ringSr.setRecognitionListener(new android.speech.RecognitionListener() {
                public void onReadyForSpeech(android.os.Bundle b) {} public void onBeginningOfSpeech() {} public void onRmsChanged(float v) {}
                public void onBufferReceived(byte[] b) {} public void onEndOfSpeech() {} public void onEvent(int t, android.os.Bundle b) {}
                public void onPartialResults(android.os.Bundle b) {} // never act on a half-heard phrase ("call mat ..." would read as "call")
                public void onResults(android.os.Bundle b) { if (!handle(b)) handler.postDelayed(WakeService.this::ringListen, 200); }
                public void onError(int e) { handler.postDelayed(WakeService.this::ringListen, 400); }
                private boolean done = false;
                private boolean handle(android.os.Bundle b) {
                    if (done) return true;
                    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (r == null || r.isEmpty()) return false;
                    // If any guess carries a "mat / nahi / don't", do nothing at all.
                    for (String t : r) if (t != null && RING_NEG.matcher(softNa(t)).find()) { wakeLog("call: suna '" + t + "' (mana kiya, kuch nahi kiya)"); return false; }
                    String t = r.get(0), cmd = ringCommand(t);
                    if (cmd.equals("decline")) { done = true; Log.i(TAG, "ring: decline by voice: " + t); wakeLog("call kaata: " + t); Calls.decline(WakeService.this); stopRing(); return true; }
                    if (cmd.equals("answer")) { done = true; Log.i(TAG, "ring: answer by voice: " + t); String res = Calls.answer(WakeService.this); wakeLog("call uthaya: " + t + " (" + res + ")"); stopRing(); return true; }
                    return false;
                }
            });
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN")
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
            ringSr.startListening(i);
        } catch (Exception e) { Log.e(TAG, "ring listen failed", e); }
    }
    private void stopRing() {
        ringing = false;
        if (ringSr != null) { try { ringSr.cancel(); ringSr.destroy(); } catch (Exception ignored) {} ringSr = null; }
    }

    private final Runnable callWatch = new Runnable() { @Override public void run() {
        boolean ring = !paused && Calls.anyRinging(WakeService.this) && !inCall();
        if (ring && !ringing) { // a call is ringing: hand the mic to the Hindi listener
            ringing = true; Log.i(TAG, "call ringing: listening for 'call uthao'");
            if (speech != null) { speech.stop(); speech.shutdown(); speech = null; }
            ringListen();
        } else if (!ring && ringing) { stopRing(); if (!paused && !callPaused && !inCall()) startRecognizer(); }
        if (ringing) { handler.postDelayed(this, 1000); return; }
        boolean call = inCall();
        if (call && !callPaused) {
            callPaused = true; Log.i(TAG, "call started: mic released");
            if (speech != null) { speech.stop(); speech.shutdown(); speech = null; }
        } else if (!call && callPaused) {
            callPaused = false; Log.i(TAG, "call ended: listening again");
            handler.postDelayed(() -> { if (!paused && !callPaused) { if (speech != null) { speech.stop(); speech.shutdown(); speech = null; } startRecognizer(); } }, 1500);
            MainActivity m = MainActivity.inst;
            if (m != null) m.js("window.saazCallEnded && window.saazCallEnded()");
        }
        else if (!call && !paused && speech == null && model != null) startRecognizer(); // self-heal: never stay deaf
        handler.postDelayed(this, call ? 2000 : 3000);
    } };

    private void startRecognizer() {
        if (model == null || speech != null || callPaused || ringing) return;
        try {
            Recognizer rec = new Recognizer(model, 16000.0f, GRAMMAR);
            rec.setWords(true);
            if (spkModel != null) rec.setSpeakerModel(spkModel);
            rec.setPartialWords(true); // confidence on partial words too, so "stop" works while Saaz is talking // per-word confidence, to ignore sounds that are only close to "Saaz"
            speech = new SpeechService(rec, 16000.0f);
            speech.startListening(this);
            if (paused) speech.setPause(true);
        } catch (Exception e) {
            Log.e(TAG, "recognizer failed", e);
        }
    }

    /** Release the microphone (Android only lets one app record at a time). */
    private void doPause(long maxMs) {
        paused = true;
        if (speech != null) { speech.stop(); speech.shutdown(); speech = null; }
        handler.removeCallbacks(autoResume);
        handler.postDelayed(autoResume, maxMs); // safety net if the app never says it is idle
    }

    private void doResume() {
        handler.removeCallbacks(autoResume);
        paused = false;
        startRecognizer();
    }

    private void check(String json, String key) {
        if (paused) return;
        try {
            String text = new JSONObject(json).optString(key, "");
            // While Saaz is on screen and talking, "stop" interrupts it.
            // Only a final, clear "stop" counts (partial guesses fire on Saaz's own voice).
            // "stop" interrupts Saaz at once (from partial results, so it works mid-sentence) when heard with good confidence.
            boolean stopHeard = false;
            if (MainActivity.visible && STOP.matcher(text).find()) {
                org.json.JSONArray ws = new JSONObject(json).optJSONArray("text".equals(key) ? "result" : "partial_result");
                if (ws == null) stopHeard = text.trim().matches("(stop|cancel|enough|quiet)( (stop|cancel|enough|quiet))*");
                else for (int k = 0; k < ws.length(); k++) {
                    JSONObject w = ws.getJSONObject(k);
                    if (STOP.matcher(w.optString("word")).find() && w.optDouble("conf", 0) >= 0.75) stopHeard = true;
                }
            }
            if (stopHeard) {
                long now = System.currentTimeMillis();
                if (now - lastWake < 1500) return;
                lastWake = now;
                Intent i = new Intent(this, MainActivity.class).putExtra(EXTRA_STOP, true)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                try { startActivity(i); } catch (Exception ignored) {}
                return;
            }
            if (STOP.matcher(text).find() && MainActivity.visible) return;
            // Wake only on a finished phrase where "Saaz" was heard with high confidence (stops random activations).
            // "Saaz, answer" / "pick up" while a call is ringing answers it.
            if ("text".equals(key) && ANSWER.matcher(text).find() && voiceOk(json)) {
                if (Calls.phoneRinging(this) || NotifService.instance != null) {
                    String r = Calls.answer(this);
                    if ("ok".equals(r)) { Log.i(TAG, "answered call by voice"); return; }
                }
            }
            if (!WAKE.matcher(text).find()) return;
            boolean fin = "text".equals(key);
            if (!fin && enrollLeft > 0) return;
            if (fin && enrollLeft > 0) { enroll(json); return; } // learning the owner's voice: any clear "Saaz" counts
            double best = 0;
            org.json.JSONArray words = new JSONObject(json).optJSONArray(fin ? "result" : "partial_result");
            if (words != null) for (int k = 0; k < words.length(); k++) {
                JSONObject w = words.getJSONObject(k);
                if (WAKE.matcher(w.optString("word")).find()) best = Math.max(best, w.optDouble("conf", 0));
            }
            double need = camOpen ? Math.min(Prefs.wakeConf(this), 0.6) : Prefs.wakeConf(this); // camera on: wake even on a soft "Saaz"
            if (!fin && Prefs.voiceMatch(this) && Prefs.voiceprint(this) != null) return; // voice match needs the finished phrase
            if (!fin) { // wake while he is still talking when "Saaz" is already very clear (no wait for the pause)
                if (best < Math.max(need, 0.85)) return;
            } else if (best < need) {
                // Close but unsure: a second unsure "Saaz" within 10 s wakes up (never make him say it 3 times).
                long now = System.currentTimeMillis();
                boolean near = best >= Math.max(0.45, need - 0.35);
                wakeLog((near ? "unsure " : "weak ") + String.format(java.util.Locale.ROOT, "%.2f", best) + (near && now - lastNear < 10_000 ? ", 2nd try: waking" : ""));
                if (!near) return;
                boolean close = best >= need - 0.15; // only a little short: wake on the first call
                if (!close && now - lastNear >= 10_000) { lastNear = now; return; }
                lastNear = 0;
            }
            if (MainActivity.visible && MainActivity.speakingNow()) {
                // Barge-in (like smart speakers): a very clear "Saaz" while Saaz talks cuts it off and listens. Anything softer is Saaz's own voice.
                MainActivity m = MainActivity.inst;
                if (!fin || best < 0.92 || m == null || !voiceOk(json)) return;
                long now2 = System.currentTimeMillis(); if (now2 - lastWake < 3000) return; lastWake = now2;
                wakeLog("barge-in " + String.format(java.util.Locale.ROOT, "%.2f", best));
                doPause(12_000); m.js("window.saazWake && window.saazWake(true)"); return;
            }
            if (!voiceOk(json)) return;
            long now = System.currentTimeMillis();
            if (now - lastWake < 3000) return;
            lastWake = now;
            Log.i(TAG, "wake word: " + text);
            onWake();
        } catch (Exception ignored) {}
    }

    static double[] vec(String json) {
        try {
            org.json.JSONArray a = new JSONObject(json).optJSONArray("spk");
            if (a == null || a.length() == 0) return null;
            double[] v = new double[a.length()];
            for (int i = 0; i < v.length; i++) v[i] = a.getDouble(i);
            return v;
        } catch (Exception e) { return null; }
    }

    static double cosine(double[] a, double[] b) {
        double d = 0, na = 0, nb = 0;
        for (int i = 0; i < Math.min(a.length, b.length); i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
        return na == 0 || nb == 0 ? 0 : d / Math.sqrt(na * nb);
    }

    /** Called from the app: start learning the owner's voice from the next 4 "Saaz". */
    static void startEnroll(Context c) {
        enrollLeft = 4;
        if (!running) { start(c); }
        WakeService w = instance;
        if (w != null) { w.enrollSum = null; w.enrollN = 0; if (w.paused) w.doResume(); w.report(w.spkModel == null ? "enroll:loading" : "enroll:4"); }
    }

    private long lastNear = 0;
    private void wakeLog(String what) {
        MainActivity m = MainActivity.inst;
        if (m != null) m.js("window.saazWakeLog && window.saazWakeLog(" + JSONObject.quote(what) + ")");
    }
    private void report(String what) {
        MainActivity m = MainActivity.inst;
        if (m != null) m.js("window.saazVoiceMatch && window.saazVoiceMatch(" + JSONObject.quote(what) + ")");
    }

    private void enroll(String json) {
        double[] v = vec(json);
        if (v == null) { report(spkModel == null ? "enroll:loading" : "enroll:nospk"); return; }
        if (enrollSum == null) enrollSum = new double[v.length];
        double n = 0; for (double x : v) n += x * x; n = Math.sqrt(n);
        for (int i = 0; i < v.length; i++) enrollSum[i] += v[i] / n;
        enrollN++; enrollLeft--;
        if (enrollLeft <= 0) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < enrollSum.length; i++) sb.append(i > 0 ? "," : "").append(enrollSum[i] / enrollN);
            Prefs.setVoiceprint(this, sb.toString());
            enrollSum = null; enrollN = 0;
            report("enroll:done");
        } else report("enroll:" + enrollLeft);
    }

    /** True when voice match is off, or the speaker sounds like the enrolled owner. */
    private long lastReject = 0;
    private boolean voiceOk(String json) {
        double[] owner = Prefs.voiceprint(this);
        if (owner == null || !Prefs.voiceMatch(this)) return true;
        double[] v = vec(json);
        if (v == null) return true; // no speaker data for this phrase: don't block
        double sim = cosine(v, owner);
        boolean ok = sim >= Prefs.voiceMatchMin(this);
        long now = System.currentTimeMillis();
        // Saying "Saaz" again within 10 s gets through even if the match was unsure (a cold or a noisy room must not lock him out).
        if (!ok && now - lastReject < 10_000 && sim >= Prefs.voiceMatchMin(this) - 0.2) { lastReject = 0; report("accepted on 2nd try " + String.format(java.util.Locale.ROOT, "%.2f", sim)); return true; }
        if (!ok) lastReject = now;
        report((ok ? "match " : "other voice ") + String.format(java.util.Locale.ROOT, "%.2f", sim));
        return ok;
    }

    private void onWake() {
        doPause(12_000); // safety net: listen again after 12 s even if the app never says it is idle
        PowerManager pm = getSystemService(PowerManager.class);
        @SuppressWarnings("deprecation")
        PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "saaz:wake");
        wl.acquire(5000);
        Intent i = new Intent(this, MainActivity.class)
                .putExtra(EXTRA_WAKE, true)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try { startActivity(i); } catch (Exception e) { Log.w(TAG, "direct start blocked", e); }
        // Fallback: a full-screen notification also opens Saaz over the lock screen.
        Notification n = new Notification.Builder(this, CH_WAKE)
                .setSmallIcon(R.drawable.ic_saaz)
                .setContentTitle("Saaz")
                .setContentText("Listening…")
                .setCategory(Notification.CATEGORY_CALL)
                .setFullScreenIntent(openIntent(true), true)
                .setContentIntent(openIntent(true))
                .setAutoCancel(true)
                .setTimeoutAfter(8000)
                .build();
        getSystemService(NotificationManager.class).notify(WAKE_NOTE_ID, n);
    }

    private PendingIntent openIntent(boolean wake) {
        Intent i = new Intent(this, MainActivity.class).putExtra(EXTRA_WAKE, wake)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, wake ? 1 : 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override public void onPartialResult(String h) { check(h, "partial"); }
    @Override public void onResult(String h) { check(h, "text"); }
    @Override public void onFinalResult(String h) { check(h, "text"); }
    @Override public void onError(Exception e) {
        Log.e(TAG, "vosk error", e); // mic lost (another app took it): start again shortly
        handler.post(() -> { if (speech != null) { try { speech.stop(); speech.shutdown(); } catch (Exception ignored) {} speech = null; } });
        handler.postDelayed(() -> { if (!paused) startRecognizer(); }, 1500);
    }
    @Override public void onTimeout() {}

    /** Swiped away from recents: come straight back so "Saaz" keeps working. */
    @Override public void onTaskRemoved(Intent rootIntent) {
        if (!Prefs.wakeOn(this)) { super.onTaskRemoved(rootIntent); return; }
        try {
            Intent i = new Intent(getApplicationContext(), WakeService.class);
            PendingIntent pi = PendingIntent.getForegroundService(this, 7, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            ((android.app.AlarmManager) getSystemService(ALARM_SERVICE)).setExactAndAllowWhileIdle(android.app.AlarmManager.ELAPSED_REALTIME_WAKEUP, android.os.SystemClock.elapsedRealtime() + 1500, pi);
        } catch (Exception e) { Log.w(TAG, "restart after swipe failed", e); }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        stopRing();
        running = false;
        instance = null;
        handler.removeCallbacksAndMessages(null);
        if (speech != null) { speech.stop(); speech.shutdown(); speech = null; }
        if (model != null) model.close();
        super.onDestroy();
    }
}
