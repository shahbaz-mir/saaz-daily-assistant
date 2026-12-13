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

    static final String[] MAIL = {"com.google.android.gm", "com.microsoft.office.outlook", "com.yahoo.mobile.client.android.mail", "ch.protonmail.android", "com.samsung.android.email.provider", "com.zoho.mail", "me.bluemail.mail", "com.android.email"};
    static boolean isMail(String pkg) { for (String m : MAIL) if (m.equals(pkg)) return true; return false; }

    /** Remember emails even after their notification is cleared (kept on the phone, last 80). */
    private void archiveMail(StatusBarNotification sbn) {
        try {
            Bundle e = sbn.getNotification().extras;
            CharSequence title = e.getCharSequence(Notification.EXTRA_TITLE), text = e.getCharSequence(Notification.EXTRA_TEXT),
                    big = e.getCharSequence(Notification.EXTRA_BIG_TEXT), sub = e.getCharSequence(Notification.EXTRA_SUB_TEXT);
            if (title == null) return;
            JSONObject o = new JSONObject().put("id", sbn.getKey()).put("app", label(this, sbn.getPackageName())).put("pkg", sbn.getPackageName())
                    .put("from", title.toString()).put("subject", text == null ? "" : text.toString())
                    .put("text", big == null ? (text == null ? "" : text.toString()) : big.toString())
                    .put("account", sub == null ? "" : sub.toString()).put("time", sbn.getPostTime());
            android.content.SharedPreferences sp = getSharedPreferences("saaz_mail", 0);
            JSONArray old = new JSONArray(sp.getString("list", "[]")), out = new JSONArray();
            out.put(o);
            for (int i = 0; i < old.length() && out.length() < 80; i++) {
                JSONObject x = old.getJSONObject(i);
                if (!x.optString("id").equals(o.optString("id")) || x.optLong("time") != o.optLong("time")) out.put(x);
            }
            sp.edit().putString("list", out.toString()).apply();
        } catch (Exception ignored) {}
    }

    static final String[] CHATS = {"com.whatsapp", "com.whatsapp.w4b", "com.google.android.apps.messaging", "com.android.mms", "com.samsung.android.messaging", "org.telegram.messenger", "com.instagram.android"};
    static final String[] DIALERS = {"com.google.android.dialer", "com.android.incallui", "com.android.server.telecom", "com.samsung.android.incallui", "com.android.phone"};
    private long lastDrive = 0; private String lastDriveText = "";
    /** Driving mode: say new messages and incoming calls aloud, hands-free. */
    private void driveAnnounce(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName(); Notification n = sbn.getNotification();
            boolean chat = false, dial = false; for (String s : CHATS) if (s.equals(pkg)) chat = true; for (String s : DIALERS) if (s.equals(pkg)) dial = true;
            boolean call = Notification.CATEGORY_CALL.equals(n.category);
            if (!chat && !dial && !call) return;
            Bundle e = n.extras;
            CharSequence title = e.getCharSequence(Notification.EXTRA_TITLE), text = e.getCharSequence(Notification.EXTRA_TEXT);
            if (title == null) return;
            String app = label(this, pkg), t = title.toString(), x = text == null ? "" : text.toString();
            String say = call ? t + " ka " + (pkg.startsWith("com.whatsapp") ? "WhatsApp " : "") + "call aa raha hai. Uthana ho to bolo, Saaz call uthao."
                    : t + " ka " + app + " message: " + x + ". Reply karna ho to bolo, Saaz reply karo.";
            long now = System.currentTimeMillis();
            if (say.equals(lastDriveText) && now - lastDrive < 60_000) return;
            lastDrive = now; lastDriveText = say;
            JSONObject o = new JSONObject().put("id", sbn.getKey()).put("app", app).put("from", t).put("text", x).put("call", call).put("say", say);
            MainActivity m = MainActivity.inst;
            if (m != null && MainActivity.visible) m.js("window.saazDriveMsg && window.saazDriveMsg(" + o + ")");
            else MainActivity.sayInBackground(this, say);
        } catch (Exception ignored) {}
    }
    static final String[] SHOPS = {"in.amazon.mShop.android.shopping", "com.amazon.mShop.android.shopping", "com.flipkart.android", "com.grofers.customerapp", "com.bigbasket.mobileapp", "com.bigbasket.bb2coreModule",
            "com.zeptoconsumerapp", "com.myntra.android", "com.meesho.supply", "in.swiggy.android", "com.application.zomato", "com.jio.rilmart", "com.dmart", "com.citymall.app", "com.citymall"};
    static final java.util.regex.Pattern ORDER = java.util.regex.Pattern.compile("(?i)order|shipped|dispatched|out for delivery|delivered|delivery|arriving|arrive|track|packed|refund|return|डिलीवर|ऑर्डर|पहुँच");
    static final java.util.regex.Pattern SHOP_WORD = java.util.regex.Pattern.compile("(?i)amazon|amzn|flipkart|flpkrt|fkrt|blinkit|bigbasket|bgbskt|zepto|myntra|meesho|swiggy|instamart|jiomart|dmart|city ?ma(ll|rt)|ajio|nykaa|ekart|delhivery|bluedart|shadowfax|xpressbees");
    /** Remember order / delivery updates from shopping apps (and order SMS) even after the notification is cleared. */
    private void archiveOrder(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName(), app = label(this, pkg);
            Bundle e = sbn.getNotification().extras;
            CharSequence title = e.getCharSequence(Notification.EXTRA_TITLE), text = e.getCharSequence(Notification.EXTRA_BIG_TEXT);
            if (text == null) text = e.getCharSequence(Notification.EXTRA_TEXT);
            String t = (title == null ? "" : title.toString()), x = (text == null ? "" : text.toString()), all = t + " " + x + " " + app;
            boolean shop = false; for (String s : SHOPS) if (s.equals(pkg)) shop = true;
            if (!shop && !SHOP_WORD.matcher(all).find()) return; // other apps: only messages that name a shop or courier (e.g. order SMS)
            if (!ORDER.matcher(t + " " + x).find()) return;
            JSONObject o = new JSONObject().put("app", app).put("pkg", pkg).put("title", t).put("text", x).put("time", sbn.getPostTime());
            android.content.SharedPreferences sp = getSharedPreferences("saaz_orders", 0);
            JSONArray old = new JSONArray(sp.getString("list", "[]")), out = new JSONArray();
            out.put(o);
            for (int i = 0; i < old.length() && out.length() < 80; i++) {
                JSONObject y = old.getJSONObject(i);
                if (!(y.optString("title").equals(t) && y.optString("text").equals(x))) out.put(y);
            }
            sp.edit().putString("list", out.toString()).apply();
        } catch (Exception ignored) {}
    }
    /** Order updates newest first; app = optional shop name filter. */
    static String orders(Context c, String app) {
        JSONArray out = new JSONArray();
        try {
            JSONArray all = new JSONArray(c.getSharedPreferences("saaz_orders", 0).getString("list", "[]"));
            String f = app == null ? "" : app.toLowerCase(Locale.ROOT).trim();
            for (int i = 0; i < all.length() && out.length() < 20; i++) {
                JSONObject x = all.getJSONObject(i);
                String hay = (x.optString("app") + " " + x.optString("pkg") + " " + x.optString("title") + " " + x.optString("text")).toLowerCase(Locale.ROOT);
                if (!f.isEmpty() && !hay.contains(f)) continue;
                out.put(x);
            }
        } catch (Exception ignored) {}
        return out.toString();
    }

    /** Emails newest first; from = optional sender words (any spelling list separated by |). */
    static String emails(Context c, String from) {
        JSONArray out = new JSONArray();
        try {
            JSONArray all = new JSONArray(c.getSharedPreferences("saaz_mail", 0).getString("list", "[]"));
            String[] qs = (from == null ? "" : from.toLowerCase(Locale.ROOT)).split("[|,]");
            for (int i = 0; i < all.length() && out.length() < 15; i++) {
                JSONObject x = all.getJSONObject(i);
                String hay = (x.optString("from") + " " + x.optString("text")).toLowerCase(Locale.ROOT);
                boolean ok = from == null || from.trim().isEmpty();
                for (String q : qs) { q = q.trim(); if (q.length() >= 2 && hay.contains(q)) ok = true; }
                if (!ok) continue;
                boolean active; synchronized (recent) { active = recent.containsKey(x.optString("id")); }
                out.put(x.put("can_open", active));
            }
        } catch (Exception ignored) {}
        return out.toString();
    }

    private void keep(StatusBarNotification sbn) {
        if (sbn.getPackageName().equals(getPackageName()) || sbn.isOngoing()) return;
        Notification n = sbn.getNotification();
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        if (isMail(sbn.getPackageName())) archiveMail(sbn);
        archiveOrder(sbn);
        if (Prefs.driving(this)) driveAnnounce(sbn);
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

    /** A call notification (WhatsApp, phone…) with an Answer button is showing: something is ringing. */
    static boolean callRinging() {
        NotifService me = instance; if (me == null) return false;
        try { for (StatusBarNotification s : me.getActiveNotifications()) {
            Notification n = s.getNotification();
            if (!Notification.CATEGORY_CALL.equals(n.category) || n.actions == null) continue;
            for (Notification.Action a : n.actions) if (a.title != null && a.title.toString().matches("(?i).*(answer|accept|pick up|उठा|जवाब|स्वीकार).*")) return true;
        } } catch (Exception ignored) {}
        return false;
    }

    /** Press a button (like "Answer") on the newest notification that has one whose title matches. */
    static String pressAction(Context c, String regex) {
        ArrayList<StatusBarNotification> items;
        synchronized (recent) { items = new ArrayList<>(recent.values()); }
        NotifService me = instance;
        try { if (me != null) for (StatusBarNotification s : me.getActiveNotifications()) { if (!items.contains(s)) items.add(s); } } catch (Exception ignored) {}
        for (int i = items.size() - 1; i >= 0; i--) {
            Notification n = items.get(i).getNotification();
            if (n.actions == null) continue;
            for (Notification.Action a : n.actions) {
                if (a.title != null && a.title.toString().matches(regex) && a.actionIntent != null) {
                    try { a.actionIntent.send(); return "ok"; } catch (Exception ignored) {}
                }
            }
        }
        return "none";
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
