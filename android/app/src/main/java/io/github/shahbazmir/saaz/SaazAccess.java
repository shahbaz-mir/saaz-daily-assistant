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
    static volatile long captureUntil = 0;
    private long lastMailEvent = 0;
    private final Handler h = new Handler(Looper.getMainLooper());

    static boolean enabled(Context c) {
        String s = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        return s != null && s.contains(c.getPackageName() + "/");
    }

    static volatile boolean mediaSend = false;
    static volatile String expectText = null; // the exact draft he approved: Send is pressed only when the box holds it
    static volatile long armedAt = 0;
    static void armSend() { armSend(false); }
    static void armSend(boolean media) { armSend(media, null); }
    static void armSend(boolean media, String text) {
        mediaSend = media; expectText = text == null ? null : norm(text); long at = System.currentTimeMillis(); armedAt = at; sendUntil = at + 25_000;
        // Nothing pressed in time? Tell Saaz it was NOT sent, so it never says "sent" for a message that is still waiting.
        new Handler(Looper.getMainLooper()).postDelayed(() -> { if (armedAt == at && sendUntil != 0) { sendUntil = 0; report(false, "timeout"); } }, 26_000);
    }
    static String norm(String t) { return t.replaceAll("\\s+", " ").trim(); }
    /** Tell the web app the real outcome (and bring Saaz back on success). */
    static void report(boolean ok, String why) {
        MainActivity m = MainActivity.inst;
        if (m != null) m.js(ok ? "window.saazSendDone && window.saazSendDone(true)" : "window.saazSendDone && window.saazSendDone(false," + org.json.JSONObject.quote(why) + ")");
    }

    static volatile String capturePkg = "";
    static volatile long captureSettle = 1500;
    static void armCapture() { capturePkg = ""; captureSettle = 1500; captureUntil = System.currentTimeMillis() + 12_000; }
    /** Read the screen of one app (e.g. its Orders page) once it has loaded, then come back to Saaz. */
    static volatile int navSteps = 0;
    private static AccessibilityNodeInfo findTap(AccessibilityNodeInfo n, String re) {
        if (n == null) return null;
        CharSequence t = n.getText(), d = n.getContentDescription();
        String s = (t != null ? t : d != null ? d : "").toString().trim();
        if (!s.isEmpty() && s.length() < 30 && s.matches(re)) { AccessibilityNodeInfo c = n; while (c != null && !c.isClickable()) c = c.getParent(); if (c != null) return c; }
        for (int i = 0; i < n.getChildCount(); i++) { AccessibilityNodeInfo r = findTap(n.getChild(i), re); if (r != null) return r; }
        return null;
    }
    static void armCapture(String pkg) { navSteps = 0; capturePkg = pkg == null ? "" : pkg; captureSettle = 3000; captureUntil = System.currentTimeMillis() + 20_000; }

    private final Runnable doCapture = new Runnable() { public void run() {
        if (System.currentTimeMillis() > captureUntil) return;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        String rp = root == null ? "" : String.valueOf(root.getPackageName());
        boolean browser = rp.matches("com\\.android\\.chrome|com\\.mi\\.globalbrowser|com\\.android\\.browser|org\\.mozilla\\..*|com\\.opera\\..*|com\\.brave\\.browser|com\\.sec\\.android\\.app\\.sbrowser|com\\.microsoft\\.emmx");
        if (root == null || rp.startsWith("com.whatsapp") || rp.equals(getPackageName()) || (!capturePkg.isEmpty() && !rp.startsWith(capturePkg) && !browser)) return;
        StringBuilder sb = new StringBuilder();
        java.util.Set<String> seen = new java.util.HashSet<>();
        collect(root, sb, seen, 0);
        if (sb.length() < 40) return; // still loading
        // Landed on the home page? Tap "Orders" / "My orders" / "Account" (up to 3 steps), then read again.
        String all = sb.toString().toLowerCase(java.util.Locale.ROOT);
        boolean ordersShown = all.matches("(?s).*(delivered|arriving|shipped|out for delivery|order placed|order id|ordered on|cancelled|refund|डिलीवर|ऑर्डर).*");
        if (!ordersShown && navSteps < 3) {
            AccessibilityNodeInfo hit = findTap(root, navSteps == 0 ? "(?i)^(your |my )?orders?( history)?$|^order history$|^ऑर्डर" : "(?i)^(your |my )?orders?( history)?$|^order history$|^ऑर्डर|^(account|my account|profile|you|me)$");
            if (hit != null) { navSteps++; hit.performAction(AccessibilityNodeInfo.ACTION_CLICK); captureUntil = System.currentTimeMillis() + 12_000; h.postDelayed(this, 2500); return; }
        }
        captureUntil = 0;
        MainActivity m = MainActivity.inst;
        if (m != null) m.js("window.saazCaptured && window.saazCaptured(" + org.json.JSONObject.quote(sb.length() > 6000 ? sb.substring(0, 6000) : sb.toString()) + ")");
        Intent i = new Intent(SaazAccess.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try { startActivity(i); } catch (Exception ignored) {}
    } };

    private static void collect(AccessibilityNodeInfo n, StringBuilder sb, java.util.Set<String> seen, int depth) {
        if (n == null || depth > 40 || sb.length() > 7000) return;
        if (n.isVisibleToUser()) {
            CharSequence t = n.getText();
            if (t != null) { String s = t.toString().trim(); if (s.length() > 1 && seen.add(s)) sb.append(s).append('\n'); }
        }
        for (int i = 0; i < n.getChildCount(); i++) collect(n.getChild(i), sb, seen, depth + 1);
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent e) {
        if (System.currentTimeMillis() < captureUntil && e.getPackageName() != null && !String.valueOf(e.getPackageName()).startsWith("com.whatsapp")) {
            h.removeCallbacks(doCapture); h.postDelayed(doCapture, captureSettle); // read once the page finished loading
            return;
        }
        if (System.currentTimeMillis() > sendUntil) return;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        String pkg = String.valueOf(root.getPackageName());
        if (!pkg.startsWith("com.whatsapp")) return;
        AccessibilityNodeInfo send = first(root.findAccessibilityNodeInfosByViewId(pkg + ":id/send"));
        // Sharing an audio file shows a "Send to X?" dialog: its button is android:id/button1 (text SEND/भेजें).
        if (send == null && mediaSend) send = first(root.findAccessibilityNodeInfosByViewId("android:id/button1"));
        if (send == null) { // only a button whose whole label is Send, never the dialog title "Send to X?"
            List<AccessibilityNodeInfo> l = root.findAccessibilityNodeInfosByText("Send");
            List<AccessibilityNodeInfo> l2 = root.findAccessibilityNodeInfosByText("भेजें");
            if (l2 != null) { if (l == null) l = l2; else l.addAll(l2); }
            if (l != null) for (AccessibilityNodeInfo n : l) {
                CharSequence t = n.getText(), d = n.getContentDescription();
                String s = (t != null ? t : d != null ? d : "").toString().trim();
                if (s.equalsIgnoreCase("send") || s.equals("भेजें")) { send = n; break; }
            }
        }
        AccessibilityNodeInfo entry = first(root.findAccessibilityNodeInfosByViewId(pkg + ":id/entry"));
        if (send == null) return;
        if (!mediaSend && (entry == null || entry.getText() == null || entry.getText().length() == 0)) return;
        // Only press Send when the box holds exactly the draft he said yes to (not an old draft in some other chat).
        if (!mediaSend && expectText != null && !norm(entry.getText().toString()).equals(expectText)) return;
        AccessibilityNodeInfo target = send;
        while (target != null && !target.isClickable()) target = target.getParent();
        if (target == null) return;
        sendUntil = 0;
        if (!target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) { report(false, "click"); return; }
        final String sentPkg = pkg;
        // Confirm it went: the typed box empties after a real send (media: the share dialog closes).
        h.postDelayed(() -> {
            AccessibilityNodeInfo r2 = getRootInActiveWindow();
            boolean ok;
            if (mediaSend) ok = r2 == null || first(r2.findAccessibilityNodeInfosByViewId("android:id/button1")) == null;
            else { AccessibilityNodeInfo e2 = r2 == null ? null : first(r2.findAccessibilityNodeInfosByViewId(sentPkg + ":id/entry"));
                   ok = e2 == null || e2.getText() == null || e2.getText().length() == 0 || !norm(e2.getText().toString()).equals(expectText == null ? "" : expectText); }
            if (!ok) { report(false, "not confirmed"); return; }
            report(true, "");
            if (backToSaaz) h.postDelayed(() -> {
            Intent i = new Intent(this, MainActivity.class).putExtra("saaz_sent", true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            try { startActivity(i); } catch (Exception ignored) {}
        }, 400);
        }, 700);
    }

    private static AccessibilityNodeInfo first(List<AccessibilityNodeInfo> l) { return l == null || l.isEmpty() ? null : l.get(0); }

    @Override public void onInterrupt() {}
}
