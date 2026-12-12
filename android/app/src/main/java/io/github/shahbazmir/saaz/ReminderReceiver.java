package io.github.shahbazmir.saaz;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String id = i.getStringExtra("id"), text = i.getStringExtra("text");
        if (id == null) return;
        Reminders.show(c, id, text == null ? "Reminder" : text);
        Reminders.cancel(c, id);
    }
}
