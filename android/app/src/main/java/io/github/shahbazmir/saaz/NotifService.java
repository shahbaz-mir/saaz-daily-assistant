package io.github.shahbazmir.saaz;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Lets Saaz read your notifications (messages, new emails) and reply to chats like WhatsApp.
 * Everything stays on the phone; Saaz only reads them when you ask.
 */
public class NotifService extends NotificationListenerService {
    static NotifService instance;
    static final Map<String, StatusBarNotification> recent = new LinkedHashMap<>();

    @Override public void onListenerConnected() {
        instance = this;
        try { for (StatusBarNotification sbn : getActiveNotifications()) keep(sbn); } catch (Exception ignored) {}
    }
    @Override public void onListenerDisconnected() { instance = null; }
    @Override public void onNotificationPosted(StatusBarNotification sbn) { keep(sbn); }
    @Override public void onNotificationRemoved(StatusBarNotification sbn) { synchronized (recent) { recent.remove(sbn.getKey()); } }

    private void keep(StatusBarNotification sbn) {
        if (sbn.getPackageName().equals(getPackageName()) || sbn.isOngoing()) return;
        Notification n = sbn.getNotification();
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        synchronized (recent) {
            recent.remove(sbn.getKey());
            recent.put(sbn.getKey(), sbn);
            while (recent.size() > 60) { Iterator<String> it = recent.keySet().iterator(); it.next(); it.remove(); }
        }
    }

    static String label(Context c, String pkg) {
        try { PackageManager pm = c.getPackageManager(); return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0))); }
        catch (Exception e) { return pkg; }
    }

    static Notification.Action replyAction(Notification n) {
        if (n.actions == null) return null;
        for (Notification.Action a : n.actions) {
            RemoteInput[] ri = a.getRemoteInputs();
            if (ri != null && ri.length > 0) return a;
        }
        return null;
    }

    /** Newest first. app = optional app name filter, e.g. "WhatsApp" or "Gmail". */
    static String list(Context c, String app) {
        JSONArray out = new JSONArray();
        String f = app == null ? "" : app.toLowerCase(Locale.ROOT).trim();
        ArrayList<StatusBarNotification> items;
        synchronized (recent) { items = new ArrayList<>(recent.values()); }
        for (int i = items.size() - 1; i >= 0 && out.length() < 25; i--) {
            StatusBarNotification sbn = items.get(i);
            String name = label(c, sbn.getPackageName());
            if (!f.isEmpty() && !name.toLowerCase(Locale.ROOT).contains(f) && !sbn.getPackageName().contains(f)) continue;
            Bundle e = sbn.getNotification().extras;
            CharSequence title = e.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence text = e.getCharSequence(Notification.EXTRA_BIG_TEXT);
            if (text == null) text = e.getCharSequence(Notification.EXTRA_TEXT);
            CharSequence[] lines = e.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines != null && lines.length > 0) {
                StringBuilder sb = new StringBuilder();
                for (CharSequence l : lines) sb.append(l).append("\n");
                text = sb.toString().trim();
            }
            if (title == null && text == null) continue;
            try {
                out.put(new JSONObject()
                        .put("id", sbn.getKey())
                        .put("app", name)
                        .put("title", title == null ? "" : title.toString())
                        .put("text", text == null ? "" : text.toString())
                        .put("time", sbn.getPostTime())
                        .put("can_reply", replyAction(sbn.getNotification()) != null));
            } catch (Exception ignored) {}
        }
        return out.toString();
    }

    /** Open the app/chat the notification belongs to (like tapping it). */
    static String open(Context c, String key) {
        StatusBarNotification sbn;
        synchronized (recent) { sbn = recent.get(key); }
        if (sbn == null) return "That notification is gone. Read the notifications again.";
        PendingIntent pi = sbn.getNotification().contentIntent;
        try {
            if (pi == null) {
                Intent i = c.getPackageManager().getLaunchIntentForPackage(sbn.getPackageName());
                if (i == null) return "Could not open it.";
                c.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return "ok";
            }
            if (android.os.Build.VERSION.SDK_INT >= 34) {
                android.app.ActivityOptions o = android.app.ActivityOptions.makeBasic()
                        .setPendingIntentBackgroundActivityStartMode(android.app.ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED);
                pi.send(c, 0, null, null, null, null, o.toBundle());
            } else pi.send();
            return "ok";
        } catch (Exception e) { return "Could not open it."; }
    }

    /** Reply through the notification's own reply box (works for WhatsApp, Telegram, Messages…). */
    static String reply(Context c, String key, String message) {
        StatusBarNotification sbn;
        synchronized (recent) { sbn = recent.get(key); }
        if (sbn == null) return "That message is no longer in your notifications.";
        Notification.Action a = replyAction(sbn.getNotification());
        if (a == null) return "This notification has no reply option.";
        Intent intent = new Intent();
        Bundle results = new Bundle();
        for (RemoteInput ri : a.getRemoteInputs()) results.putCharSequence(ri.getResultKey(), message);
        RemoteInput.addResultsToIntent(a.getRemoteInputs(), intent, results);
        try { a.actionIntent.send(c, 0, intent); return "ok"; }
        catch (PendingIntent.CanceledException e) { return "Could not send the reply."; }
    }
}
