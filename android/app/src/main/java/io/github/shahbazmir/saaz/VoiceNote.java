package io.github.shahbazmir.saaz;

import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Locale;

/** Speaks text in Saaz's voice into an audio file and shares it to a WhatsApp chat as an audio message. */
final class VoiceNote {
    interface Done { void result(String status); }

    static void send(Context c, String phone, String text, String lang, String voiceName, Done done) {
        final TextToSpeech[] holder = new TextToSpeech[1];
        String engine = null;
        try { c.getPackageManager().getPackageInfo("com.google.android.tts", 0); engine = "com.google.android.tts"; } catch (Exception ignored) {}
        holder[0] = new TextToSpeech(c, status -> {
            TextToSpeech t = holder[0];
            if (status != TextToSpeech.SUCCESS) { done.result("Text-to-speech is not ready."); return; }
            try {
                android.speech.tts.Voice pick = null;
                String base = lang.split("-")[0];
                if (t.getVoices() != null) for (android.speech.tts.Voice v : t.getVoices()) {
                    if (voiceName != null && !voiceName.isEmpty() && v.getName().equals(voiceName)) { pick = v; break; }
                    if (v.getLocale().getLanguage().equals(base) && (v.getFeatures() == null || !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))
                            && (pick == null || v.getQuality() > pick.getQuality())) pick = v;
                }
                if (pick != null) t.setVoice(pick); else t.setLanguage(Locale.forLanguageTag(lang));
            } catch (Exception ignored) {}
            File wav = new File(c.getCacheDir(), "saaz-note.wav");
            t.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onError(String id) { t.shutdown(); done.result("Could not make the voice note."); }
                @Override public void onDone(String id) {
                    t.shutdown();
                    new Thread(() -> {
                        try {
                            Uri uri = toM4a(c, wav);
                            share(c, phone, uri);
                            done.result("ok");
                        } catch (Exception e) { done.result("Could not make the voice note: " + e.getMessage()); }
                    }).start();
                }
            });
            t.synthesizeToFile(text, new Bundle(), wav, "note");
        }, engine);
    }

    /** WAV (16-bit PCM) to AAC in an .m4a file saved in Music/Saaz. */
    static Uri toM4a(Context c, File wav) throws Exception {
        byte[] all;
        try (FileInputStream in = new FileInputStream(wav)) { all = new byte[(int) wav.length()]; int off = 0, r; while (off < all.length && (r = in.read(all, off, all.length - off)) > 0) off += r; }
        ByteBuffer h = ByteBuffer.wrap(all).order(ByteOrder.LITTLE_ENDIAN);
        int channels = h.getShort(22), rate = h.getInt(24);
        int dataOff = 12; int dataLen = 0;
        while (dataOff + 8 <= all.length) { // find the "data" chunk
            String id = new String(all, dataOff, 4, "US-ASCII"); int len = h.getInt(dataOff + 4);
            if (id.equals("data")) { int rest = all.length - dataOff - 8; dataLen = (len <= 0 || len > rest) ? rest : len; dataOff += 8; break; } // streaming WAVs leave the length unset
            if (len < 0 || len > all.length) break;
            dataOff += 8 + len + (len & 1);
        }
        if (dataLen < 2000) throw new Exception("the voice came out empty (check the phone's text-to-speech voice)");
        File out = new File(c.getCacheDir(), "saaz-note.m4a");
        MediaFormat f = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, rate, channels);
        f.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        f.setInteger(MediaFormat.KEY_BIT_RATE, 64000);
        f.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);
        MediaCodec enc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
        enc.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE); enc.start();
        MediaMuxer mux = new MediaMuxer(out.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        int track = -1; boolean inDone = false; int pos = 0; long bytesPerSec = (long) rate * channels * 2;
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        while (true) {
            if (!inDone) {
                int ii = enc.dequeueInputBuffer(10000);
                if (ii >= 0) {
                    ByteBuffer b = enc.getInputBuffer(ii); b.clear();
                    int n = Math.min(b.remaining(), dataLen - pos);
                    long pts = pos * 1_000_000L / bytesPerSec;
                    if (n <= 0) { enc.queueInputBuffer(ii, 0, 0, pts, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inDone = true; }
                    else { b.put(all, dataOff + pos, n); pos += n; enc.queueInputBuffer(ii, 0, n, pts, 0); }
                }
            }
            int oi = enc.dequeueOutputBuffer(info, 10000);
            if (oi == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { track = mux.addTrack(enc.getOutputFormat()); mux.start(); }
            else if (oi >= 0) {
                ByteBuffer ob = enc.getOutputBuffer(oi);
                if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && info.size > 0 && track >= 0) mux.writeSampleData(track, ob, info);
                enc.releaseOutputBuffer(oi, false);
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
            }
        }
        enc.stop(); enc.release(); mux.stop(); mux.release();
        if (android.os.Build.VERSION.SDK_INT < 29) throw new Exception("needs Android 10 or newer");
        ContentValues v = new ContentValues();
        v.put(MediaStore.Audio.Media.DISPLAY_NAME, "Saaz-" + System.currentTimeMillis() + ".m4a");
        v.put(MediaStore.Audio.Media.MIME_TYPE, "audio/mp4");
        v.put(MediaStore.Audio.Media.RELATIVE_PATH, "Music/Saaz");
        Uri uri = c.getContentResolver().insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, v);
        try (OutputStream os = c.getContentResolver().openOutputStream(uri); FileInputStream in = new FileInputStream(out)) {
            byte[] buf = new byte[16384]; int r; while ((r = in.read(buf)) > 0) os.write(buf, 0, r);
        }
        return uri;
    }

    static void share(Context c, String phone, Uri uri) {
        String digits = phone.replaceAll("[^0-9]", "");
        for (String pkg : new String[]{"com.whatsapp", "com.whatsapp.w4b"}) {
            try {
                Intent i = new Intent(Intent.ACTION_SEND).setType("audio/mp4").putExtra(Intent.EXTRA_STREAM, uri)
                        .putExtra("jid", digits + "@s.whatsapp.net").setPackage(pkg)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                // A generic share-dialog button cannot verify the recipient or audio. Leave Send to the user.
                c.startActivity(i);
                return;
            } catch (Exception ignored) {}
        }
        throw new RuntimeException("WhatsApp is not installed");
    }
}
