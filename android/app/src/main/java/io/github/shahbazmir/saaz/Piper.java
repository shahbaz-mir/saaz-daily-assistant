package io.github.shahbazmir.saaz;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import com.k2fsa.sherpa.onnx.GeneratedAudio;
import com.k2fsa.sherpa.onnx.OfflineTts;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Free offline voice: Piper voices run on the phone with sherpa-onnx. Voice packs are downloaded once. */
public class Piper {
    static final String BASE = "https://github.com/shahbaz-mir/saaz-daily-assistant/releases/download/voices/";
    private static final ExecutorService speakExec = Executors.newSingleThreadExecutor();
    private static final ExecutorService netExec = Executors.newSingleThreadExecutor();
    private static OfflineTts tts; private static String loaded = "";
    private static AudioTrack track;
    static volatile boolean playing = false;
    private static volatile int gen = 0;
    private static volatile String downloading = "";

    static boolean engineOk() {
        try { Class.forName("com.k2fsa.sherpa.onnx.OfflineTts"); return true; } catch (Throwable t) { return false; }
    }
    /** "kokoro-hi:32" = voice pack "kokoro-hi", speaker 32 (one download, several voices). */
    static String pack(String id) { int k = id.indexOf(':'); return k < 0 ? id : id.substring(0, k); }
    static int sid(String id) { int k = id.indexOf(':'); try { return k < 0 ? 0 : Integer.parseInt(id.substring(k + 1)); } catch (Exception e) { return 0; } }
    static File dir(Context c, String id) { return new File(new File(c.getFilesDir(), "piper"), pack(id)); }
    static boolean installed(Context c, String id) { return new File(dir(c, id), "model.onnx").exists() && new File(dir(c, id), "tokens.txt").exists(); }

    private static void js(String code) { MainActivity m = MainActivity.inst; if (m != null) m.js(code); }
    private static String q(String s) { return org.json.JSONObject.quote(s == null ? "" : s); }

    /** Fetches the list of voice packs and marks which are already on the phone. */
    static void catalog(Context c) {
        netExec.submit(() -> {
            String out = "[]";
            try {
                org.json.JSONArray a = new org.json.JSONArray(httpText(BASE + "voices.json"));
                for (int i = 0; i < a.length(); i++) { org.json.JSONObject o = a.getJSONObject(i); o.put("installed", installed(c, o.getString("id"))); }
                out = a.toString();
            } catch (Exception e) { out = "{\"error\":" + q(e.getMessage()) + "}"; }
            js("window.saazPiper && window.saazPiper('catalog'," + q(out) + ")");
        });
    }

    static String download(Context c, String id) {
        if (!downloading.isEmpty()) return "busy";
        downloading = id;
        final String zipId = pack(id);
        new Thread(() -> {
            File tmp = new File(new File(c.getFilesDir(), "piper"), zipId + ".part");
            try {
                deleteAll(tmp); tmp.mkdirs();
                HttpURLConnection con = open(BASE + zipId + ".zip");
                long total = con.getContentLengthLong(); int lastPct = -1;
                try (InputStream raw = con.getInputStream()) {
                    CountingStream in = new CountingStream(raw);
                    ZipInputStream z = new ZipInputStream(in);
                    ZipEntry e; byte[] buf = new byte[65536];
                    while ((e = z.getNextEntry()) != null) {
                        File f = new File(tmp, e.getName());
                        if (!f.getCanonicalPath().startsWith(tmp.getCanonicalPath())) continue; // never write outside the folder
                        if (e.isDirectory()) { f.mkdirs(); continue; }
                        f.getParentFile().mkdirs();
                        try (FileOutputStream o = new FileOutputStream(f)) {
                            int n; while ((n = z.read(buf)) > 0) {
                                o.write(buf, 0, n);
                                int pct = total > 0 ? (int) (in.count * 100 / total) : -1;
                                if (pct != lastPct) { lastPct = pct; js("window.saazPiper && window.saazPiper('progress'," + q(id) + "," + pct + ")"); }
                            }
                        }
                    }
                }
                if (!new File(tmp, "model.onnx").exists()) throw new Exception("voice pack incomplete");
                File d = dir(c, id); deleteAll(d);
                if (!tmp.renameTo(d)) throw new Exception("could not save voice");
                js("window.saazPiper && window.saazPiper('installed'," + q(id) + ")");
            } catch (Exception ex) {
                deleteAll(tmp);
                js("window.saazPiper && window.saazPiper('error'," + q("download: " + ex.getMessage()) + ")");
            } finally { downloading = ""; }
        }).start();
        return "started";
    }

    static void remove(Context c, String id) { speakExec.submit(() -> { if (pack(loaded).equals(pack(id))) { try { tts.release(); } catch (Throwable ignored) {} tts = null; loaded = ""; } deleteAll(dir(c, id)); }); }

    /** Speaks text sentence by sentence so the first words start quickly. */
    static String speak(Context c, String id, String text, float speed, float pitch) {
        if (!engineOk()) return "noengine";
        if (!installed(c, id)) return "missing";
        stop();
        final int my = ++gen;
        playing = true;
        speakExec.submit(() -> {
            AudioTrack t = null;
            try {
                long t0 = System.currentTimeMillis();
                ensure(c, id);
                final boolean kokoro = isKokoro;
                long loadMs = System.currentTimeMillis() - t0;
                int rate = tts.sampleRate();
                int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT);
                t = new AudioTrack.Builder()
                        .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                        .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                        .setBufferSizeInBytes(Math.max(min, rate * 4)).setTransferMode(AudioTrack.MODE_STREAM).build();
                synchronized (Piper.class) { if (my != gen) { t.release(); return; } track = t; }
                if (pitch != 1.0f) try { t.setPlaybackParams(new android.media.PlaybackParams().setPitch(pitch).setSpeed(1.0f)); } catch (Throwable ignored) {}
                t.play();
                long frames = 0, voiced = 0; float peak = 0;
                for (String part : text.split("(?<=[.!?।|\\n])\\s+")) {
                    if (my != gen) break;
                    String s = part.trim(); if (s.isEmpty()) continue;
                    GeneratedAudio a = kokoro ? PiperKt.generateSid(tts, s, sid(id), speed) : PiperKt.generate(tts, s, speed);
                    if (my != gen) break;
                    float[] smp = a.getSamples();
                    if (smp == null || smp.length == 0) continue;
                    if (kokoro) smp = Polish.apply(smp, rate);
                    frames += smp.length; voiced += smp.length;
                    for (float f : smp) { float v = Math.abs(f); if (v > peak) peak = v; }
                    t.write(smp, 0, smp.length, AudioTrack.WRITE_BLOCKING);
                    float[] gap = new float[rate / 6]; t.write(gap, 0, gap.length, AudioTrack.WRITE_BLOCKING); frames += gap.length; // short pause between sentences
                }
                // wait until the last sound has actually played
                long until = System.currentTimeMillis() + 15000;
                while (my == gen && t.getPlaybackHeadPosition() < frames - rate / 20 && System.currentTimeMillis() < until) Thread.sleep(40);
                if (my != gen) return;
                playing = false;
                String info = "load " + loadMs + "ms, " + (voiced * 1000L / Math.max(1, rate)) + "ms audio, peak " + Math.round(peak * 100) + "%";
                if (voiced == 0 || peak < 0.01f) js("window.saazPiper && window.saazPiper('error'," + q("no sound produced (" + info + ")") + ")");
                else js("window.saazPiper && window.saazPiper('done'," + q(info) + ")");
            } catch (Throwable ex) {
                if (my == gen) { playing = false; js("window.saazPiper && window.saazPiper('error'," + q(String.valueOf(ex)) + ")"); }
            } finally {
                synchronized (Piper.class) { if (track == t) track = null; }
                if (t != null) try { t.stop(); t.release(); } catch (Throwable ignored) {}
            }
        });
        return "ok";
    }

    private static volatile boolean isKokoro = false;
    private static synchronized void ensure(Context c, String id) {
        if (pack(loaded).equals(pack(id)) && tts != null) return;
        if (tts != null) try { tts.release(); } catch (Throwable ignored) {}
        tts = null; loaded = "";
        File d = dir(c, id);
        isKokoro = new File(d, "voices.bin").exists();
        if (isKokoro) {
            StringBuilder lex = new StringBuilder();
            for (String n : new String[]{"lexicon-us-en.txt", "lexicon-zh.txt"}) if (new File(d, n).exists()) { if (lex.length() > 0) lex.append(','); lex.append(new File(d, n).getAbsolutePath()); }
            tts = PiperKt.createKokoro(new File(d, "model.onnx").getAbsolutePath(), new File(d, "voices.bin").getAbsolutePath(), new File(d, "tokens.txt").getAbsolutePath(), new File(d, "espeak-ng-data").getAbsolutePath(), lex.toString());
        } else {
            tts = PiperKt.create(new File(d, "model.onnx").getAbsolutePath(), new File(d, "tokens.txt").getAbsolutePath(), new File(d, "espeak-ng-data").getAbsolutePath());
        }
        loaded = id;
    }
    /** Loads the voice in the background so the first reply starts quickly. */
    static void warm(Context c, String id) {
        if (!engineOk() || !installed(c, id)) return;
        speakExec.submit(() -> { try { ensure(c, id); } catch (Throwable t) { js("window.saazPiper && window.saazPiper('warnload'," + q(String.valueOf(t)) + ")"); } });
    }
    /** True only while sound is really coming out (a stuck flag must never make Saaz deaf to its wake word). */
    static boolean audible() {
        if (!playing) return false;
        synchronized (Piper.class) { return track == null || track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING; }
    }
    static void stop() {
        gen++; playing = false;
        synchronized (Piper.class) { if (track != null) try { track.pause(); track.flush(); } catch (Throwable ignored) {} }
    }

    // ---- helpers ----
    private static HttpURLConnection open(String url) throws Exception {
        for (int i = 0; i < 5; i++) {
            HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
            con.setInstanceFollowRedirects(true); con.setConnectTimeout(15000); con.setReadTimeout(30000);
            con.setRequestProperty("User-Agent", "Saaz");
            int code = con.getResponseCode();
            if (code >= 300 && code < 400) { url = con.getHeaderField("Location"); con.disconnect(); continue; }
            if (code != 200) throw new Exception("HTTP " + code);
            return con;
        }
        throw new Exception("too many redirects");
    }
    private static String httpText(String url) throws Exception {
        HttpURLConnection con = open(url);
        try (InputStream in = con.getInputStream()) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) != -1;) bytes.write(buf, 0, n);
            return bytes.toString("UTF-8");
        } finally {
            con.disconnect();
        }
    }
    private static void deleteAll(File f) { if (f == null || !f.exists()) return; File[] k = f.listFiles(); if (k != null) for (File x : k) deleteAll(x); f.delete(); }
    private static class CountingStream extends java.io.FilterInputStream {
        long count = 0;
        CountingStream(InputStream in) { super(in); }
        @Override public int read() throws java.io.IOException { int b = super.read(); if (b >= 0) count++; return b; }
        @Override public int read(byte[] b, int off, int len) throws java.io.IOException { int n = super.read(b, off, len); if (n > 0) count += n; return n; }
    }
}
