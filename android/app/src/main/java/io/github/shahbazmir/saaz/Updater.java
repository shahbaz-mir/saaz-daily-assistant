package io.github.shahbazmir.saaz;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Checks GitHub for a newer Saaz build and offers a one-tap download. (The screens update by themselves from the web.) */
final class Updater {
    static final String API = "https://api.github.com/repos/shahbaz-mir/saaz-daily-assistant/releases/tags/android-latest";
    static final String APK = "https://github.com/shahbaz-mir/saaz-daily-assistant/releases/download/android-latest/Saaz.apk";
    private static long lastCheck = 0;

    static long myBuild(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).getLongVersionCode(); } catch (Exception e) { return 0; }
    }

    /** From an activity shows a dialog; from the background service posts a notification. */
    static void check(Context c, boolean dialog) {
        long now = System.currentTimeMillis();
        if (!dialog && now - lastCheck < 6 * 3600_000L) return;
        lastCheck = now;
        new Thread(() -> {
            try {
                HttpURLConnection con = (HttpURLConnection) new URL(API).openConnection();
                con.setRequestProperty("Accept", "application/vnd.github+json");
                con.setConnectTimeout(10000); con.setReadTimeout(10000);
                StringBuilder sb = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(con.getInputStream()))) { String l; while ((l = r.readLine()) != null) sb.append(l); }
                Matcher m = Pattern.compile("Build (\\d+)").matcher(sb);
                if (!m.find()) return;
                long latest = Long.parseLong(m.group(1));
                if (latest <= myBuild(c)) return;
                if (dialog && c instanceof Activity) {
                    Activity a = (Activity) c;
                    a.runOnUiThread(() -> {
                        if (a.isFinishing()) return;
                        new AlertDialog.Builder(a)
                            .setTitle("Saaz update available")
                            .setMessage("A new version of Saaz is ready. Download it now? After it downloads, tap it and choose Install.")
                            .setPositiveButton("Update", (d, w) -> open(a))
                            .setNegativeButton("Later", null)
                            .show();
                    });
                } else notifyUpdate(c);
            } catch (Exception ignored) {}
        }).start();
    }

    static void open(Context c) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(APK)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { c.startActivity(i); } catch (Exception ignored) {}
    }

    static void notifyUpdate(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("update", "App updates", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent pi = PendingIntent.getActivity(c, 7, new Intent(Intent.ACTION_VIEW, Uri.parse(APK)), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(c, "update")
                .setSmallIcon(R.drawable.ic_saaz)
                .setContentTitle("Saaz update available")
                .setContentText("Tap to download the new version, then tap Install.")
                .setContentIntent(pi).setAutoCancel(true).build();
        nm.notify(3, n);
    }
}
