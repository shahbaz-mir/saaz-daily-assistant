package io.github.shahbazmir.saaz;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.List;

/** Presses WhatsApp's Send button once, right after the user confirmed a message in Saaz. Does nothing otherwise. */
public class SaazAccess extends AccessibilityService {
    static volatile long captureUntil = 0;
    private long lastMailEvent = 0;
    private final Handler h = new Handler(Looper.getMainLooper());

    static boolean enabled(Context c) {
        String s = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        return s != null && s.contains(c.getPackageName() + "/");
    }

    // All state transitions are on the main thread. Old timeouts cannot complete a later send.
    private static final class Pending {
        final String pkg, phone, name, text;
        final long deadline = android.os.SystemClock.elapsedRealtime() + 25000;
        boolean clicked;
        Pending(String pkg, String phone, String name, String text) {
            this.pkg = pkg; this.phone = phone; this.name = name; this.text = text;
        }
    }
    private static Pending pending;

    static void armSend(String pkg, String phone, String name, String text) {
        Pending draft = new Pending(pkg, phone, name, text);
        pending = draft;
        new Handler(Looper.getMainLooper()).postDelayed(() -> finish(draft, false, "timeout"), 25000);
    }

    static void cancelSend() {
        if (pending != null) finish(pending, false, "cancelled");
    }

    private static void finish(Pending draft, boolean ok, String why) {
        if (pending != draft) return;
        pending = null;
        report(ok, why);
    }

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
    private static AccessibilityNodeInfo findTap(AccessibilityNodeInfo n, String re) { return findTap(n, re, 30); }
    private static AccessibilityNodeInfo findTap(AccessibilityNodeInfo n, String re, int maxLen) {
        if (n == null) return null;
        CharSequence t = n.getText(), d = n.getContentDescription();
        String s = (t != null && t.length() > 0 ? t : d != null ? d : "").toString().trim();
        if (!s.isEmpty() && s.length() < maxLen && s.matches(re) && n.isVisibleToUser()) return n; // tap() finds the clickable parent or taps its centre
        for (int i = 0; i < n.getChildCount(); i++) { AccessibilityNodeInfo r = findTap(n.getChild(i), re, maxLen); if (r != null) return r; }
        return null;
    }
    // Labels shops use (CityMall, BigBasket, Blinkit, Zepto, Amazon, Flipkart, Meesho, Myntra, JioMart, Swiggy...).
    static final String ORDERS_RE = "(?i)^(your |my |past |all )?orders?( history| & returns| and returns| list)?$|^order history$|^track (my )?orders?$|^my bookings$|^(मेरे |आपके )?ऑर्डर(्स)?$";
    static final String ACCOUNT_RE = "(?i)^(account|my account|your account|profile|my profile|you|me|menu|more|settings & more|hi,? .{1,20})$|^(अकाउंट|प्रोफाइल|मेरा खाता)$";
    // Step-by-step log of what the order reader saw and tapped (shown in Saaz so a stuck step is easy to spot).
    static final StringBuilder navLog = new StringBuilder();
    static volatile boolean openedOrder = false; static volatile String listText = "";
    static void nlog(String m) { if (navLog.length() < 1500) navLog.append(navLog.length() > 0 ? " → " : "").append(m); android.util.Log.i("SaazAccess", m); }
    static final String STATUS_RE = "(?i).*(arriving|out for delivery|on the way|on its way|shipped|order placed|placed|processing|packed|preparing|confirmed|delivered|expected|delivery by|arrives|आ रहा|डिलीवर).*";
    static void armCapture(String pkg) { navLog.setLength(0); openedOrder = false; listText = ""; nlog("open " + (pkg == null || pkg.isEmpty() ? "app" : pkg)); navSteps = 0; capturePkg = pkg == null ? "" : pkg; captureSettle = 3000; captureUntil = System.currentTimeMillis() + 30_000; } // shopping apps can be slow to open

    private final Runnable doCapture = new Runnable() { public void run() {
        if (System.currentTimeMillis() > captureUntil) return;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        String rp = root == null ? "" : String.valueOf(root.getPackageName());
        boolean browser = rp.matches("com\\.android\\.chrome|com\\.mi\\.globalbrowser|com\\.android\\.browser|org\\.mozilla\\..*|com\\.opera\\..*|com\\.brave\\.browser|com\\.sec\\.android\\.app\\.sbrowser|com\\.microsoft\\.emmx");
        boolean system = rp.matches("(?i).*(launcher|\\.home|systemui|com\\.android\\.settings|packageinstaller|permissioncontroller).*"); // home screen / pop-ups while the app opens
        if (root == null || system || rp.startsWith("com.whatsapp") || rp.equals(getPackageName()) || (!capturePkg.isEmpty() && !rp.startsWith(capturePkg) && !browser)) return;
        StringBuilder sb = new StringBuilder();
        java.util.Set<String> seen = new java.util.HashSet<>();
        collect(root, sb, seen, 0);
        if (sb.length() < 40) { nlog("loading " + rp); return; } // still loading
        // Landed on the home page? Tap "Orders" / "My orders" / "Account" (up to 3 steps), then read again.
        String all = sb.toString().toLowerCase(java.util.Locale.ROOT);
        // An orders list, not a home page that only says "delivered in 10 mins": order ids, order dates, delivery dates, statuses with a date.
        boolean ordersShown = all.matches("(?s).*(order id|order #|order no|ordered on|order placed on|placed on|delivered on|delivered \\d|arriving|out for delivery|shipped|cancelled on|refund (initiated|processed)|ऑर्डर आईडी|डिलीवर हो गया).*");
        if (!ordersShown && navSteps < 5) {
            // 1) an Orders button if one is on screen; 2) otherwise the Account / Profile / Menu tab where shops keep "My Orders"
            AccessibilityNodeInfo hit = findTap(root, ORDERS_RE);
            String what = "orders";
            if (hit == null) { hit = findTap(root, ACCOUNT_RE); what = "account"; }
            if (hit != null && tap(hit)) { navSteps++; nlog("tap " + what + " (" + label(hit) + ")"); captureUntil = System.currentTimeMillis() + 15_000; h.postDelayed(this, 2800); return; }
            nlog("no Orders/Account button on " + rp);
        }
        // On the orders list: open the newest order once, to read its delivery time ("kab tak aayega").
        if (ordersShown && !openedOrder) {
            AccessibilityNodeInfo card = findTap(root, STATUS_RE, 80);
            if (card != null && tap(card)) { openedOrder = true; listText = sb.toString(); nlog("open latest order (" + label(card) + ")"); captureUntil = System.currentTimeMillis() + 12_000; h.postDelayed(this, 2800); return; }
            nlog("orders list read");
        } else if (openedOrder) nlog("order details read");
        captureUntil = 0;
        String text = (openedOrder && !listText.isEmpty() ? "ORDER DETAILS:\n" + sb + "\n\nORDERS LIST:\n" + listText : sb.toString());
        MainActivity m = MainActivity.inst;
        if (m != null) {
            m.js("window.saazOrderLog && window.saazOrderLog(" + org.json.JSONObject.quote(navLog.toString()) + ")");
            m.js("window.saazCaptured && window.saazCaptured(" + org.json.JSONObject.quote(text.length() > 7000 ? text.substring(0, 7000) : text) + ")");
        }
        Intent i = new Intent(SaazAccess.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try { startActivity(i); } catch (Exception ignored) {}
    } };

    private static String label(AccessibilityNodeInfo n) { CharSequence t = n.getText(), d = n.getContentDescription(); String s = (t != null && t.length() > 0 ? t : d != null ? d : "").toString(); return s.length() > 30 ? s.substring(0, 30) : s; }
    /** Tap a node: its own click, else the nearest clickable parent, else a gesture tap on its centre (Compose / React Native screens). */
    private boolean tap(AccessibilityNodeInfo n) {
        for (AccessibilityNodeInfo c = n; c != null; c = c.getParent()) if (c.isClickable() && c.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
        android.graphics.Rect r = new android.graphics.Rect(); n.getBoundsInScreen(r);
        if (r.isEmpty() || Build.VERSION.SDK_INT < 24) return false;
        android.graphics.Path path = new android.graphics.Path(); path.moveTo(r.exactCenterX(), r.exactCenterY());
        return dispatchGesture(new android.accessibilityservice.GestureDescription.Builder().addStroke(new android.accessibilityservice.GestureDescription.StrokeDescription(path, 0, 60)).build(), null, null);
    }
    private static void collect(AccessibilityNodeInfo n, StringBuilder sb, java.util.Set<String> seen, int depth) {
        if (n == null || depth > 50 || sb.length() > 7000) return;
        if (n.isVisibleToUser()) {
            CharSequence t = n.getText(); if (t == null || t.length() == 0) t = n.getContentDescription(); // Compose / React Native often only set a description
            if (t != null) { String s = t.toString().trim(); if (s.length() > 1 && seen.add(s)) sb.append(s).append('\n'); }
        }
        for (int i = 0; i < n.getChildCount(); i++) collect(n.getChild(i), sb, seen, depth + 1);
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent e) {
        if (System.currentTimeMillis() < captureUntil && e.getPackageName() != null && !String.valueOf(e.getPackageName()).startsWith("com.whatsapp")) {
            h.removeCallbacks(doCapture); h.postDelayed(doCapture, captureSettle); // read once the page finished loading
            return;
        }
        Pending draft = pending;
        if (draft == null || draft.clicked || android.os.SystemClock.elapsedRealtime() >= draft.deadline) return;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        AccessibilityNodeInfo entry = verifiedEntry(root, draft);
        if (entry == null || entry.isShowingHintText() || entry.getText() == null
                || !draft.text.equals(entry.getText().toString())) return;
        AccessibilityNodeInfo send = visibleNode(root, draft.pkg, "send");
        if (send == null || !send.isEnabled() || !send.isClickable()) return;
        draft.clicked = true; // consume before clicking, even if more accessibility events arrive
        if (!send.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            finish(draft, false, "click");
            return;
        }
        final int window = root.getWindowId();
        h.postDelayed(() -> {
            if (pending != draft) return;
            AccessibilityNodeInfo current = getRootInActiveWindow();
            AccessibilityNodeInfo after = verifiedEntry(current, draft);
            // Missing window, switched chat, changed text or lost entry is an unknown outcome.
            if (after == null || current.getWindowId() != window ||
                    !(after.isShowingHintText() || (after.getText() != null && after.getText().length() == 0))) {
                finish(draft, false, "not confirmed");
                return;
            }
            finish(draft, true, "");
            Intent i = new Intent(this, MainActivity.class).putExtra("saaz_sent", true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            try { startActivity(i); } catch (Exception ignored) {}
        }, 700);
    }

    private static AccessibilityNodeInfo visibleNode(AccessibilityNodeInfo root, String pkg, String id) {
        List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(pkg + ":id/" + id);
        return nodes != null && nodes.size() == 1 && nodes.get(0).isVisibleToUser() ? nodes.get(0) : null;
    }

    private static AccessibilityNodeInfo verifiedEntry(AccessibilityNodeInfo root, Pending d) {
        if (root == null || !d.pkg.contentEquals(String.valueOf(root.getPackageName()))) return null;
        AccessibilityNodeInfo title = visibleNode(root, d.pkg, "conversation_contact_name");
        if (title == null || title.getText() == null) return null;
        String chat = title.getText().toString();
        if (!chat.equals(d.name) && !d.phone.equals(Contacts.whatsappNumber(chat))) return null;
        AccessibilityNodeInfo entry = visibleNode(root, d.pkg, "entry");
        return entry != null && entry.isEditable() ? entry : null;
    }

    @Override public void onInterrupt() { cancelSend(); }
}
