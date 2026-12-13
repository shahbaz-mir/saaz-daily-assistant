package io.github.shahbazmir.saaz;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.List;

/** Presses WhatsApp's Send button once, right after the user confirmed a message in Saaz. Does nothing otherwise. */
public class SaazAccess extends AccessibilityService {
    static volatile long sendUntil = 0;
    static volatile boolean backToSaaz = true;
    private final Handler h = new Handler(Looper.getMainLooper());

    static boolean enabled(Context c) {
        String s = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        return s != null && s.contains(c.getPackageName() + "/");
    }

    static void armSend() { sendUntil = System.currentTimeMillis() + 20_000; }

    @Override public void onAccessibilityEvent(AccessibilityEvent e) {
        if (System.currentTimeMillis() > sendUntil) return;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        String pkg = String.valueOf(root.getPackageName());
        if (!pkg.startsWith("com.whatsapp")) return;
        AccessibilityNodeInfo send = first(root.findAccessibilityNodeInfosByViewId(pkg + ":id/send"));
        if (send == null) send = first(root.findAccessibilityNodeInfosByText("Send"));
        AccessibilityNodeInfo entry = first(root.findAccessibilityNodeInfosByViewId(pkg + ":id/entry"));
        if (send == null || entry == null || entry.getText() == null || entry.getText().length() == 0) return;
        AccessibilityNodeInfo target = send;
        while (target != null && !target.isClickable()) target = target.getParent();
        if (target == null) return;
        sendUntil = 0;
        target.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        if (backToSaaz) h.postDelayed(() -> {
            Intent i = new Intent(this, MainActivity.class).putExtra("saaz_sent", true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            try { startActivity(i); } catch (Exception ignored) {}
        }, 900);
    }

    private static AccessibilityNodeInfo first(List<AccessibilityNodeInfo> l) { return l == null || l.isEmpty() ? null : l.get(0); }

    @Override public void onInterrupt() {}
}
