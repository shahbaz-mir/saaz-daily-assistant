package io.github.shahbazmir.saaz;

import com.k2fsa.sherpa.onnx.OfflineTts;
import java.nio.file.Path;

/** Local Linux JNI smoke test. See README for setup. Uses the APK's Kotlin bridge. */
public final class VoiceSmoke {
    private static final String HINDI = "नमस्ते, मैं साज़ हूँ। आपका नोट सेव हो गया है।";
    private static final String ENGLISH = "Welcome to the app.";

    private static double speak(OfflineTts tts, int sid, String label, String text) {
        int rate = tts.sampleRate();
        if (rate <= 0) throw new AssertionError("Invalid sample rate");
        long frames = 0;
        for (String part : text.split("(?<=[.!?।])\\s+")) {
            float[] samples = sid < 0
                ? PiperKt.generate(tts, part, 1f).getSamples()
                : PiperKt.generateSid(tts, part, sid, 1f).getSamples();
            if (samples.length == 0) throw new AssertionError(label + " produced no audio");
            if (sid >= 0) samples = Polish.apply(samples, rate);
            double energy = 0;
            for (float x : samples) energy += x * x;
            if (!Double.isFinite(energy) || energy / samples.length < 1e-6)
                throw new AssertionError(label + " produced invalid or silent audio");
            frames += samples.length;
        }
        double seconds = (double) frames / rate;
        System.out.printf("%s %.2f s%n", label, seconds);
        return seconds;
    }

    public static void main(String[] args) {
        if (args.length < 1) throw new IllegalArgumentException("Expected Kokoro directory [Piper directories...]");
        Path dir = Path.of(args[0]).toAbsolutePath();
        OfflineTts tts = PiperKt.createKokoro(dir.resolve("model.onnx").toString(),
            dir.resolve("voices.bin").toString(), dir.resolve("tokens.txt").toString(),
            dir.resolve("espeak-ng-data").toString(),
            dir.resolve("lexicon-us-en.txt") + "," + dir.resolve("lexicon-zh.txt"));
        try {
            for (int sid : new int[]{32, 34}) {
                String name = sid == 32 ? "Tara" : "Veer";
                double hi = speak(tts, sid, name + " Hindi", HINDI);
                double en = speak(tts, sid, name + " English", ENGLISH);
                double mixed = speak(tts, sid, name + " Hinglish", "हाय बॉस! मैं साज़ हूँ। " + ENGLISH);
                // A broken frontend can speak just the punctuation and English.
                if (hi < 2 || en < 0.5 || mixed < en + 1)
                    throw new AssertionError(name + " appears to skip words");
            }
        } finally {
            tts.release();
        }
        for (int i = 1; i < args.length; i++) {
            Path p = Path.of(args[i]).toAbsolutePath();
            String name = p.getFileName().toString();
            OfflineTts voice = PiperKt.create(p.resolve("model.onnx").toString(),
                p.resolve("tokens.txt").toString(), p.resolve("espeak-ng-data").toString());
            try {
                if (speak(voice, -1, name, name.startsWith("hi_") ? HINDI : ENGLISH) < 0.5)
                    throw new AssertionError(name + " generated a truncated response");
            } finally {
                voice.release();
            }
        }
    }
}
