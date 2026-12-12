package io.github.shahbazmir.saaz;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import org.json.JSONObject;
import java.util.Iterator;

/** Reminders that ring as real Android notifications, even when Saaz is closed or the phone restarts. */
final class Reminders {
    static final String FILE = "saaz_reminders", CH = "reminders";

    static void schedule(Context c, String id, long at, String text) {
        try {
            JSONObject all = load(c);
            all.put(id, new JSONObject().put("at", at).put("text", text));
            c.getSharedPreferences(FILE, 0).edit().putString("all", all.toString()).apply();
        } catch (Exception ignored) {}
        set(c, id, at, text);
    }

    static void set(Context c, String id, long at, String text) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent pi = pending(c, id, text);
        boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        if (exact) am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, openApp(c)), pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    }

    static void cancel(Context c, String id) {
        c.getSystemService(AlarmManager.class).cancel(pending(c, id, ""));
        try {
            JSONObject all = load(c); all.remove(id);
            c.getSharedPreferences(FILE, 0).edit().putString("all", all.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** After a restart, set every future reminder again. */
    static void restoreAll(Context c) {
        try {
            JSONObject all = load(c);
            long now = System.currentTimeMillis();
            for (Iterator<String> it = all.keys(); it.hasNext(); ) {
                String id = it.next(); JSONObject r = all.getJSONObject(id);
                if (r.getLong("at") > now) set(c, id, r.getLong("at"), r.getString("text"));
            }
        } catch (Exception ignored) {}
    }

    static JSONObject load(Context c) {
        try { return new JSONObject(c.getSharedPreferences(FILE, 0).getString("all", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static PendingIntent pending(Context c, String id, String text) {
        Intent i = new Intent(c, ReminderReceiver.class).setAction("saaz.reminder." + id).putExtra("id", id).putExtra("text", text);
        return PendingIntent.getBroadcast(c, id.hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static PendingIntent openApp(Context c) {
        return PendingIntent.getActivity(c, 9, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
    }

    static void show(Context c, String id, String text) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CH, "Reminders", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
        Notification n = new Notification.Builder(c, CH)
                .setSmallIcon(R.drawable.ic_saaz)
                .setContentTitle("⏰ Reminder")
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setCategory(Notification.CATEGORY_REMINDER)
                .setContentIntent(openApp(c))
                .setAutoCancel(true)
                .build();
        nm.notify(id.hashCode(), n);
    }
}
