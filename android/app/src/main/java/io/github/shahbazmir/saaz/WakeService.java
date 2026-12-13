package io.github.shahbazmir.saaz;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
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
import java.util.regex.Pattern;

/**
 * Listens for the wake word "Saaz" with Vosk, fully offline and free, and keeps running with the
 * screen off. When it hears the word it opens Saaz (over the lock screen) and hands over the mic.
 */
public class WakeService extends Service implements RecognitionListener {
    static final String TAG = "SaazWake";
    static final String EXTRA_WAKE = "saaz_wake";
    static final String EXTRA_STOP = "saaz_stop";
    static final String ACTION_PAUSE = "pause", ACTION_RESUME = "resume";
    static final String CH_LISTEN = "listen", CH_WAKE = "wake";
    static final int NOTE_ID = 1, WAKE_NOTE_ID = 2;

    // Words the small Indian-English model knows that "Saaz" is usually heard as.
    static final String GRAMMAR = "[\"saas\", \"sauce\", \"sass\", \"sars\", \"saz\", \"sas\", \"sauz\", \"saj\", \"saaj\", \"hey\", \"stop\", \"cancel\", \"enough\", \"quiet\", \"[unk]\"]";
    static final Pattern STOP = Pattern.compile("\\b(stop|cancel|enough|quiet)\\b");
    static final Pattern WAKE = Pattern.compile("\\b(saas|sauce|sass|sars|saz|sas|sauz|saj|saaj)\\b");

    private static boolean running = false;
    private Model model;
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
                .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        else startForeground(NOTE_ID, n);

        // Check for app updates in the background every few hours while Saaz is running.
        handler.post(new Runnable() { public void run() { Updater.check(WakeService.this, false); handler.postDelayed(this, 6 * 3600_000L); } });
        LibVosk.setLogLevel(LogLevel.WARNINGS);
        StorageService.unpack(this, "model-en-in", "model", m -> { model = m; startRecognizer(); },
                e -> Log.e(TAG, "model unpack failed", e));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? null : intent.getAction();
        if (ACTION_PAUSE.equals(a)) doPause(90_000);
        else if (ACTION_RESUME.equals(a)) doResume();
        return START_STICKY;
    }

    private void startRecognizer() {
        if (model == null || speech != null) return;
        try {
            Recognizer rec = new Recognizer(model, 16000.0f, GRAMMAR);
            rec.setWords(true);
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
            if (!"text".equals(key) || !WAKE.matcher(text).find()) return;
            double best = 0;
            org.json.JSONArray words = new JSONObject(json).optJSONArray("result");
            if (words != null) for (int k = 0; k < words.length(); k++) {
                JSONObject w = words.getJSONObject(k);
                if (WAKE.matcher(w.optString("word")).find()) best = Math.max(best, w.optDouble("conf", 0));
            }
            if (best < Prefs.wakeConf(this)) { Log.i(TAG, "weak wake ignored: " + text + " " + best); return; }
            if (MainActivity.visible && MainActivity.speakingNow()) return; // Saaz's own voice, not the user
            long now = System.currentTimeMillis();
            if (now - lastWake < 3000) return;
            lastWake = now;
            Log.i(TAG, "wake word: " + text);
            onWake();
        } catch (Exception ignored) {}
    }

    private void onWake() {
        doPause(90_000);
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
    @Override public void onError(Exception e) { Log.e(TAG, "vosk error", e); }
    @Override public void onTimeout() {}

    @Override
    public void onDestroy() {
        running = false;
        handler.removeCallbacksAndMessages(null);
        if (speech != null) { speech.stop(); speech.shutdown(); speech = null; }
        if (model != null) model.close();
        super.onDestroy();
    }
}
