package io.github.shahbazmir.saaz;

import android.content.Context;

final class Prefs {
    private static final String FILE = "saaz";
    static boolean wakeOn(Context c) { return c.getSharedPreferences(FILE, 0).getBoolean("wake", !BuildConfig.PERSONAL); }
    static double wakeConf(Context c) { return c.getSharedPreferences(FILE, 0).getFloat("wakeConf", 0.7f); }
    static void setWakeConf(Context c, double v) { c.getSharedPreferences(FILE, 0).edit().putFloat("wakeConf", (float) v).apply(); }
    static boolean voiceMatch(Context c) { return c.getSharedPreferences(FILE, 0).getBoolean("vm", false); }
    static void setVoiceMatch(Context c, boolean on) { c.getSharedPreferences(FILE, 0).edit().putBoolean("vm", on).apply(); }
    static double voiceMatchMin(Context c) { return c.getSharedPreferences(FILE, 0).getFloat("vmMin", 0.45f); }
    static void setVoiceMatchMin(Context c, double v) { c.getSharedPreferences(FILE, 0).edit().putFloat("vmMin", (float) v).apply(); }
    static void setVoiceprint(Context c, String v) { c.getSharedPreferences(FILE, 0).edit().putString("vp", v).apply(); }
    static double[] voiceprint(Context c) {
        String s = c.getSharedPreferences(FILE, 0).getString("vp", "");
        if (s.isEmpty()) return null;
        String[] p = s.split(","); double[] v = new double[p.length];
        for (int i = 0; i < p.length; i++) v[i] = Double.parseDouble(p[i]);
        return v;
    }
    static boolean driving(Context c) { return c.getSharedPreferences(FILE, 0).getBoolean("drive", false); }
    static void setDriving(Context c, boolean on) { c.getSharedPreferences(FILE, 0).edit().putBoolean("drive", on).apply(); }
    static void setWakeOn(Context c, boolean on) { c.getSharedPreferences(FILE, 0).edit().putBoolean("wake", on).apply(); }
}
