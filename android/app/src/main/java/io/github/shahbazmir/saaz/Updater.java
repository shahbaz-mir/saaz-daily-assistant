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

/** Checks GitHub for a newer Saaz build and offers a one-tap download. The APK includes its screens. */
final class Updater {
    private static final String REPO = "shahbaz-mir/saaz-daily-assistant";
    private static final String TAG = BuildConfig.PERSONAL ? "android-personal-latest" : "android-latest";
    private static final String FILE = BuildConfig.PERSONAL ? "Saaz-Personal.apk" : "Saaz.apk";
    private static final String BASE = "https://github.com/" + REPO + "/releases/download/" + TAG + "/";
    static final String API = "https://api.github.com/repos/" + REPO + "/releases/tags/" + TAG;
    static final String VER = BASE + "version.txt";
    static final String APK = BASE + FILE;
    private static volatile boolean personalAvailable;
    private static long lastCheck = 0;

    @SuppressWarnings("deprecation")
    static long versionCode(android.content.pm.PackageInfo info) {
        return android.os.Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    static long myBuild(Context c) {
        try { return versionCode(c.getPackageManager().getPackageInfo(c.getPackageName(), 0)); } catch (Exception e) { return 0; }
    }

    /** From an activity shows a dialog; from the background service posts a notification. */
    interface Result { void done(String status); }

    static void check(Context c, boolean dialog) { check(c, dialog, null); }

    /** status: "update:<build>", "latest", or "error" */
    static synchronized void check(Context c, boolean dialog, Result cb) {
        long now = System.currentTimeMillis();
        if ((!dialog || BuildConfig.PERSONAL) && cb == null && now - lastCheck < 6 * 3600_000L) return;
        lastCheck = now;
        new Thread(() -> {
            try {
                // version.txt is a plain file (no API rate limit, which mobile networks often hit); the API is the fallback.
                String sb;
                if (BuildConfig.PERSONAL) {
                    // A Personal release must explicitly list our APK. Never offer the legacy APK.
                    try {
                        org.json.JSONObject release = new org.json.JSONObject(get(API));
                        org.json.JSONArray assets = release.getJSONArray("assets");
                        boolean present = false;
                        for (int n = 0; n < assets.length(); n++) {
                            org.json.JSONObject asset = assets.getJSONObject(n);
                            if (APK.equals(asset.optString("browser_download_url")) && asset.optLong("size") > 0) present = true;
                        }
                        if (!present || !TAG.equals(release.optString("tag_name"))) throw new java.io.IOException();
                        sb = release.getString("body");
                    } catch (java.io.FileNotFoundException notPublished) {
                        personalAvailable = false;
                        if (cb != null) cb.done("unpublished");
                        return;
                    }
                } else {
                    try { sb = get(VER); } catch (Exception e) { sb = get(API); }
                }
                Matcher m = Pattern.compile("Build (\\d+)").matcher(sb);
                if (!m.find()) { if (cb != null) cb.done("error"); return; }
                long latest = Long.parseLong(m.group(1));
                if (BuildConfig.PERSONAL) personalAvailable = latest > myBuild(c);
                if (latest <= myBuild(c)) { if (cb != null) cb.done("latest"); return; }
                if (cb != null) cb.done("update:" + latest);
                if (dialog && c instanceof Activity) {
                    Activity a = (Activity) c;
                    a.runOnUiThread(() -> {
                        if (a.isFinishing() || a.isDestroyed()) return;
                        new AlertDialog.Builder(a)
                            .setTitle("Saaz update available")
                            .setMessage("A new version of Saaz is ready. Download it now? After it downloads, tap it and choose Install.")
                            .setPositiveButton("Update", (d, w) -> download(a))
                            .setNegativeButton("Later", null)
                            .show();
                    });
                } else notifyUpdate(c);
            } catch (Exception e) { if (cb != null) cb.done("error"); }
        }).start();
    }

    /** Download inside Saaz, then open Android's installer directly (one tap on Install). */
    static void download(Context c) {
        if (BuildConfig.PERSONAL && !personalAvailable) return;
        try {
            android.app.DownloadManager dm = c.getSystemService(android.app.DownloadManager.class);
            android.app.DownloadManager.Request r = new android.app.DownloadManager.Request(Uri.parse(APK))
                    .setTitle("Saaz update")
                    .setMimeType("application/vnd.android.package-archive")
                    .setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalFilesDir(c, android.os.Environment.DIRECTORY_DOWNLOADS, "Saaz-" + System.currentTimeMillis() + ".apk");
            long id = dm.enqueue(r);
            android.content.BroadcastReceiver done = new android.content.BroadcastReceiver() {
                @Override public void onReceive(Context ctx, Intent i) {
                    if (!android.app.DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(i.getAction())) return;
                    if (i.getLongExtra(android.app.DownloadManager.EXTRA_DOWNLOAD_ID, -1) != id) return;
                    try { ctx.getApplicationContext().unregisterReceiver(this); } catch (Exception ignored) {}
                    Uri file = dm.getUriForDownloadedFile(id);
                    if (file == null) { open(ctx); return; }
                    Intent install = new Intent(Intent.ACTION_VIEW).setDataAndType(file, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    try { ctx.startActivity(install); } catch (Exception e) { open(ctx); }
                }
            };
            android.content.IntentFilter f = new android.content.IntentFilter(android.app.DownloadManager.ACTION_DOWNLOAD_COMPLETE);
            // DownloadManager runs outside our app. Only handle the ID we enqueued above.
            int flags = android.os.Build.VERSION.SDK_INT >= 33 ? Context.RECEIVER_EXPORTED : 0;
            c.getApplicationContext().registerReceiver(done, f, flags);
        } catch (Exception e) { open(c); }
    }

    static String get(String url) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url + (url.contains("?") ? "&" : "?") + "t=" + System.currentTimeMillis()).openConnection();
        con.setRequestProperty("Accept", BuildConfig.PERSONAL ? "application/vnd.github+json" : "application/vnd.github+json, text/plain");
        con.setRequestProperty("User-Agent", "Saaz-Android");
        con.setUseCaches(false);
        con.setConnectTimeout(15000); con.setReadTimeout(15000);
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(con.getInputStream()))) {
            String l;
            while ((l = r.readLine()) != null) sb.append(l);
        } finally { con.disconnect(); }
        return sb.toString();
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
