package io.github.shahbazmir.saaz;

/**
 * Loudness and tone polish for the on-phone Kokoro voices (Tara / Veer), ported from the
 * "finish" and "master" steps of shahbaz's SaazLinked.py. Timing is never changed.
 *  - EQ: cut rumble and boxiness, add presence and air (same bands as SaazLinked)
 *  - slow level riding so the quiet ends of words stay audible
 *  - every sentence at the same loudness, with a soft peak limiter
 */
final class Polish {
    private Polish() {}

    /** RBJ biquad, applied in place. type: 0 highpass, 1 peaking, 2 low shelf, 3 high shelf. */
    private static void biquad(float[] x, int sr, int type, double f, double q, double db) {
        double A = Math.pow(10, db / 40), w = 2 * Math.PI * f / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
        double b0, b1, b2, a0, a1, a2;
        switch (type) {
            case 0: b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
            case 1: b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; break;
            case 2: { double s = 2 * Math.sqrt(A) * al;
                b0 = A * ((A + 1) - (A - 1) * cs + s); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - s);
                a0 = (A + 1) + (A - 1) * cs + s; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - s; break; }
            default: { double s = 2 * Math.sqrt(A) * al;
                b0 = A * ((A + 1) + (A - 1) * cs + s); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - s);
                a0 = (A + 1) - (A - 1) * cs + s; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - s; }
        }
        b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
        double x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (int i = 0; i < x.length; i++) {
            double in = x[i], y = b0 * in + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = in; y2 = y1; y1 = y; x[i] = (float) y;
        }
    }

    /** Running RMS in dB over a window (ms). */
    private static double[] envDb(float[] x, int sr, double ms) {
        int n = Math.max(3, (int) Math.round(ms * sr / 1000)); double[] out = new double[x.length]; double acc = 0;
        for (int i = 0; i < x.length; i++) {
            acc += x[i] * x[i]; if (i >= n) acc -= x[i - n] * x[i - n];
            out[i] = 10 * Math.log10(Math.max(acc / Math.min(i + 1, n), 1e-12));
        }
        return out;
    }

    private static double[] smooth(double[] v, int n) {
        double[] o = new double[v.length]; double acc = 0;
        for (int i = 0; i < v.length; i++) { acc += v[i]; if (i >= n) acc -= v[i - n]; o[i] = acc / Math.min(i + 1, n); }
        return o;
    }

    static float[] apply(float[] in, int sr) {
        float[] x = in.clone();
        // EQ (SaazLinked "finish")
        biquad(x, sr, 0, 91, 0.707, 0);
        biquad(x, sr, 2, 255, 0.707, -2.25);
        biquad(x, sr, 1, 345, 0.84, -2.24);
        biquad(x, sr, 1, 710, 1.15, -0.66);
        biquad(x, sr, 1, 2850, 0.69, 1.92);
        biquad(x, sr, 3, 4900, 0.707, 1.9);
        // slow level riding: lift quiet word endings, tame loud syllables (dB, smoothed ~55 ms)
        double[] rms = envDb(x, sr, 72), lv = new double[x.length];
        for (int i = 0; i < x.length; i++) {
            double w = Math.max(0, Math.min(1, (rms[i] + 53) / 18));
            lv[i] = Math.max(-1.55, Math.min(1.8, (-19 - rms[i]) * 0.165)) * w;
        }
        int n = Math.max(3, sr * 55 / 1000);
        lv = smooth(smooth(lv, n), n);
        for (int i = 0; i < x.length; i++) x[i] *= (float) Math.pow(10, lv[i] / 20);
        // same loudness every sentence: RMS of the speech part to about -18 dBFS
        int blk = sr / 100; double max = 0; int nb = x.length / blk; double[] e = new double[Math.max(1, nb)];
        for (int b = 0; b < nb; b++) { double s = 0; for (int i = b * blk; i < (b + 1) * blk; i++) s += x[i] * x[i]; e[b] = Math.sqrt(s / blk); max = Math.max(max, e[b]); }
        double s2 = 0; int cnt = 0;
        for (int b = 0; b < nb; b++) if (e[b] > max * 0.1) { s2 += e[b] * e[b]; cnt++; }
        double ref = cnt > 0 ? Math.sqrt(s2 / cnt) : 0, g = ref > 1e-5 ? 0.126 / ref : 1;
        // soft limiter (peaks to ~0.89)
        for (int i = 0; i < x.length; i++) { double v = x[i] * g; x[i] = (float) (Math.abs(v) < 0.7 ? v : Math.signum(v) * (0.7 + 0.19 * Math.tanh((Math.abs(v) - 0.7) / 0.19))); }
        return x;
    }
}
