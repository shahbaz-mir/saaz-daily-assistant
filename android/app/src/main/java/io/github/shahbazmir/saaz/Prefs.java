package io.github.shahbazmir.saaz;

import android.content.Context;

final class Prefs {
    private static final String FILE = "saaz";
    static boolean wakeOn(Context c) { return c.getSharedPreferences(FILE, 0).getBoolean("wake", true); }
    static double wakeConf(Context c) { return c.getSharedPreferences(FILE, 0).getFloat("wakeConf", 0.9f); }
    static void setWakeConf(Context c, double v) { c.getSharedPreferences(FILE, 0).edit().putFloat("wakeConf", (float) v).apply(); }
    static void setWakeOn(Context c, boolean on) { c.getSharedPreferences(FILE, 0).edit().putBoolean("wake", on).apply(); }
}
