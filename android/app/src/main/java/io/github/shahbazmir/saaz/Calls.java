package io.github.shahbazmir.saaz;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.telecom.TelecomManager;
import android.telephony.TelephonyManager;

/** Answer or decline a ringing call: phone calls through Android, WhatsApp-style calls through their notification buttons. */
final class Calls {
    static boolean phoneRinging(Context c) {
        try {
            if (c.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) return false;
            return c.getSystemService(TelephonyManager.class).getCallState() == TelephonyManager.CALL_STATE_RINGING;
        } catch (Exception e) { return false; }
    }

    static boolean anyRinging(Context c) { return phoneRinging(c) || NotifService.callRinging(); }

    static boolean canAnswer(Context c) {
        return c.checkSelfPermission(Manifest.permission.ANSWER_PHONE_CALLS) == PackageManager.PERMISSION_GRANTED;
    }

    /** "ok", "NO_PERMISSION" or a message. */
    static String answer(Context c) {
        if (phoneRinging(c) && canAnswer(c)) {
            try { c.getSystemService(TelecomManager.class).acceptRingingCall(); return "ok"; } catch (SecurityException e) { return "NO_PERMISSION"; }
        }
        if ("ok".equals(NotifService.pressCallAction(true))) return "ok";
        return phoneRinging(c) && !canAnswer(c) ? "NO_PERMISSION" : "No call is ringing right now.";
    }

    static String decline(Context c) {
        if ("ok".equals(NotifService.pressCallAction(false))) return "ok";
        // endCall can otherwise hang up a conversation in progress.
        if (!phoneRinging(c)) return "No call is ringing right now.";
        if (!canAnswer(c)) return "NO_PERMISSION";
        if (android.os.Build.VERSION.SDK_INT < 28) return "Ending calls needs Android 9 or newer.";
        try { return c.getSystemService(TelecomManager.class).endCall() ? "ok" : "No call to end."; }
        catch (SecurityException e) { return "NO_PERMISSION"; }
        catch (Exception e) { return "Could not end the call."; }
    }
}
