package io.github.shahbazmir.saaz;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.graphics.Color;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Locale;

/** Shows the Saaz web app and gives it native voice: speech recognition, text to speech and the wake-word service. */
public class MainActivity extends Activity {
    private android.webkit.ValueCallback<Uri[]> fileCb = null;
    private static final int FILE_REQ = 4711;
    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == FILE_REQ) {
            Uri[] out = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null) { int n = data.getClipData().getItemCount(); out = new Uri[n]; for (int k = 0; k < n; k++) out[k] = data.getClipData().getItemAt(k).getUri(); }
                else if (data.getData() != null) out = new Uri[]{ data.getData() };
            }
            if (fileCb != null) fileCb.onReceiveValue(out);
            fileCb = null; return;
        }
        super.onActivityResult(req, res, data);
    }
    static boolean visible = false;
    static MainActivity inst;
    static volatile TextToSpeech ttsRef;
    /** Speak even while Saaz is in the background (driving mode). */
    static void sayInBackground(Context c, String text) {
        TextToSpeech t = ttsRef;
        if (t != null) { t.speak(text, TextToSpeech.QUEUE_ADD, null, "drive" + System.currentTimeMillis()); return; }
        final TextToSpeech[] holder = new TextToSpeech[1];
        holder[0] = new TextToSpeech(c.getApplicationContext(), st -> { if (st == TextToSpeech.SUCCESS) { holder[0].setLanguage(new Locale("hi", "IN")); holder[0].speak(text, TextToSpeech.QUEUE_ADD, null, "drive"); } });
    }
    static boolean speakingNow() { TextToSpeech t = ttsRef; return Piper.audible() || (t != null && t.isSpeaking()); }
    private WebView web;
    private FrameLayout rootView;
    private WebView reader;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private SpeechRecognizer recognizer;
    private boolean pageReady = false;
    private boolean wakePending = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        inst = this;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        ApkUi ui = new ApkUi(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#FBF6F1"));
        FrameLayout root = new FrameLayout(this);
        rootView = root;
        root.setBackgroundColor(Color.parseColor("#FBF6F1"));
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        fitToScreen(root);
        WebSettings s = web.getSettings();
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setTextZoom(100); // keep the layout stable when the phone uses a large font size
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        web.addJavascriptInterface(new Bridge(), "SaazNative");
        s.setGeolocationEnabled(true);
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, android.webkit.GeolocationPermissions.Callback cb) {
                if (origin == null || !ApkUi.sameOrigin(Uri.parse(origin)) || !ApkUi.isPage(web.getUrl())) {
                    cb.invoke(origin, false, false);
                    return;
                }
                boolean ok = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                cb.invoke(origin, ok, false);
                if (!ok) askPermissions();
            }
            /** Camera for "Saaz, dekho": only for this app's own page. */
            @Override
            public void onPermissionRequest(android.webkit.PermissionRequest req) {
                runOnUiThread(() -> {
                    boolean own = ApkUi.sameOrigin(req.getOrigin()) && ApkUi.isPage(web.getUrl())
                        && java.util.Arrays.asList(req.getResources()).contains(android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE);
                    if (!own) { req.deny(); return; }
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) req.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    else { req.deny(); requestPermissions(new String[]{Manifest.permission.CAMERA}, 9); }
                });
            }
            /** <input type=file>: open the phone's photo picker (several photos at once) for the face database. */
            @Override
            public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (!ApkUi.isPage(view.getUrl())) { cb.onReceiveValue(null); return true; }
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(Intent.createChooser(i, "Photos chuno"), FILE_REQ); return true; }
                catch (Exception e) { fileCb = null; return false; }
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return ui.intercept(req);
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                if (!req.isForMainFrame()) return true;
                Uri uri = req.getUrl();
                if (ApkUi.isPage(uri.toString())) return false;
                if (req.hasGesture() && "https".equals(uri.getScheme())) openExternal(uri.toString());
                return true;
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                if (!ApkUi.isPage(url)) return;
                pageReady = true;
                if (wakePending) { wakePending = false; js("window.saazWake && window.saazWake()"); }
            }
        });

        // Google's speech engine has far better Hindi voices than most phone makers' own engines.
        String engine = null;
        try { getPackageManager().getPackageInfo("com.google.android.tts", 0); engine = "com.google.android.tts"; } catch (Exception ignored) {}
        tts = new TextToSpeech(this, status -> ttsReady = status == TextToSpeech.SUCCESS, engine);
        ttsRef = tts;
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); }
            @Override public void onError(String id) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); }
        });

        askPermissions();
        handleIntent(getIntent());
        web.loadUrl(ApkUi.ENTRY);
    }

    /** Keep the app between the status bar, notch, navigation bar and keyboard on every Android version. */
    @SuppressWarnings("deprecation")
    private void fitToScreen(View root) {
        getWindow().setStatusBarColor(Color.parseColor("#FBF6F1"));
        if (Build.VERSION.SDK_INT >= 26) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        getWindow().setNavigationBarColor(Color.parseColor("#FFFDFB"));
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                l = i.left; t = i.top; r = i.right; b = i.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft(); t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight(); b = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return insets;
        });
        root.requestApplyInsets();
    }

    private void askPermissions() {
        ArrayList<String> need = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO);
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) { need.add(Manifest.permission.ACCESS_FINE_LOCATION); need.add(Manifest.permission.ACCESS_COARSE_LOCATION); }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 1);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        js("window.saazPermsChanged && window.saazPermsChanged()");
        if (Prefs.wakeOn(this) && hasMic()) WakeService.start(this);
    }

    private boolean hasMic() { return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED; }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        if (intent.getBooleanExtra("saaz_sent", false)) { js("window.saazSent && window.saazSent()"); return; }
        if (intent.getBooleanExtra(WakeService.EXTRA_STOP, false)) { js("window.saazStop && window.saazStop('final')"); return; }
        boolean wake = intent.getBooleanExtra(WakeService.EXTRA_WAKE, false) || Intent.ACTION_ASSIST.equals(intent.getAction());
        if (!wake) return;
        if (pageReady) js("window.saazWake && window.saazWake()"); else wakePending = true;
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Personal checks even if the wake service is off. No install without a tap.
        if (BuildConfig.PERSONAL) Updater.check(this, true);
        visible = true;
        showPill(false);
        if (pageReady) js("window.saazPermsChanged && window.saazPermsChanged(); window.saazResume && window.saazResume()");
        if (Prefs.wakeOn(this) && hasMic()) WakeService.start(this);
    }

    @Override
    protected void onPause() { visible = false; super.onPause(); }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); // keep running so the wake word stays on
    }

    @Override
    protected void onDestroy() {
        if (recognizer != null) recognizer.destroy();
        if (tts != null) tts.shutdown();
        super.onDestroy();
    }

    // Small "Saaz is listening" pill shown over other apps during follow-up listening.
    android.widget.TextView pill;
    void showPill(boolean on) {
        runOnUiThread(() -> {
            try {
                android.view.WindowManager wm = getSystemService(android.view.WindowManager.class);
                if (!on) { if (pill != null) { wm.removeView(pill); pill = null; } return; }
                if (pill != null || visible || !Settings.canDrawOverlays(this)) return;
                pill = new android.widget.TextView(this);
                pill.setText("🎙  Saaz sun raha hai…  (tap = stop)");
                pill.setTextColor(0xFFFFFFFF); pill.setTextSize(15);
                pill.setPadding(40, 22, 40, 22);
                android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable(
                        android.graphics.drawable.GradientDrawable.Orientation.LEFT_RIGHT, new int[]{0xEE38BDF8, 0xEEA78BFA});
                bg.setCornerRadius(80); pill.setBackground(bg);
                pill.setOnClickListener(v -> { js("window.saazStop && window.saazStop('final')"); showPill(false); });
                android.view.WindowManager.LayoutParams lp = new android.view.WindowManager.LayoutParams(
                        android.view.WindowManager.LayoutParams.WRAP_CONTENT, android.view.WindowManager.LayoutParams.WRAP_CONTENT,
                        android.view.WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                        android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, android.graphics.PixelFormat.TRANSLUCENT);
                lp.gravity = android.view.Gravity.TOP | android.view.Gravity.CENTER_HORIZONTAL; lp.y = 120;
                wm.addView(pill, lp);
            } catch (Exception ignored) { pill = null; }
        });
    }

    // Hidden page reader: loads train availability sites behind the Saaz screen and returns their visible text.
    void readPages(String urlsJson, String pattern, int perPageMs) {
        runOnUiThread(() -> {
            try {
                org.json.JSONArray urls = new org.json.JSONArray(urlsJson);
                java.util.regex.Pattern pat = java.util.regex.Pattern.compile(pattern, java.util.regex.Pattern.CASE_INSENSITIVE);
                if (reader != null) { rootView.removeView(reader); reader.destroy(); }
                reader = new WebView(this);
                WebSettings rs = reader.getSettings(); rs.setJavaScriptEnabled(true); rs.setDomStorageEnabled(true); rs.setLoadsImagesAutomatically(false);
                rs.setAllowFileAccess(false);
                rs.setAllowContentAccess(false);
                // This WebView never receives SaazNative or access to the assistant origin.
                reader.setWebViewClient(new WebViewClient() {
                    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                        if (ApkUi.externalReaderUrl(req.getUrl())) return null;
                        return new WebResourceResponse("text/plain", "UTF-8", null);
                    }
                });
                rootView.addView(reader, 0, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)); // underneath the Saaz screen
                final WebView rv = reader;
                final android.os.Handler hh = new android.os.Handler(android.os.Looper.getMainLooper());
                final int[] idx = {0}; final long[] started = {0}; final String[] best = {"", ""};
                final Runnable[] next = new Runnable[1], poll = new Runnable[1];
                final Runnable finish = () -> {
                    hh.removeCallbacksAndMessages(null);
                    js("window.saazPage && window.saazPage(" + org.json.JSONObject.quote(best[0]) + "," + org.json.JSONObject.quote(best[1]) + ")");
                    if (reader == rv) { rootView.removeView(rv); rv.destroy(); reader = null; }
                };
                next[0] = () -> {
                    if (reader != rv) return;
                    if (idx[0] >= urls.length()) { finish.run(); return; }
                    String u = urls.optString(idx[0]++); started[0] = System.currentTimeMillis();
                    if (!ApkUi.externalReaderUrl(Uri.parse(u))) { hh.post(next[0]); return; }
                    rv.loadUrl(u); hh.postDelayed(poll[0], 2500);
                };
                poll[0] = () -> {
                    if (reader != rv) return;
                    rv.evaluateJavascript("(function(){try{window.scrollBy(0,700);}catch(e){}return document.body?document.body.innerText:''})()", v -> {
                        String txt = "";
                        try { txt = new org.json.JSONTokener(v).nextValue().toString(); } catch (Exception ignored) {}
                        boolean hit = pat.matcher(txt).find();
                        if (hit && txt.length() > best[0].length()) { best[0] = txt.length() > 12000 ? txt.substring(0, 12000) : txt; best[1] = rv.getUrl(); }
                        long el = System.currentTimeMillis() - started[0];
                        if (hit && el > 6000) { finish.run(); return; } // give lazy-loaded rows a few seconds, then stop
                        if (el > perPageMs) { if (best[0].length() > 0) finish.run(); else next[0].run(); return; }
                        hh.postDelayed(poll[0], 1500);
                    });
                };
                next[0].run();
            } catch (Exception e) { js("window.saazPage && window.saazPage('','')"); }
        });
    }
    void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

    static String q(String s) { return JSONObject.quote(s == null ? "" : s); }

    void openExternal(String url) {
        runOnUiThread(() -> {
            try {
                if (url.startsWith("app:")) { openApp(Uri.decode(url.substring(4))); return; }
                Uri u = Uri.parse(url);
                if ("wa.me".equals(u.getHost()) || url.startsWith("whatsapp:")) { openWhatsApp(u); return; }
                Intent i = url.startsWith("tel:") ? new Intent(Intent.ACTION_DIAL, u) : new Intent(Intent.ACTION_VIEW, u);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                toast("Could not open that on this phone.");
            }
        });
    }

    void toast(String t) { js("window.saazNativeToast && window.saazNativeToast(" + q(t) + ")"); }

    /** Open WhatsApp directly (chat with a number and/or a ready message), not via the browser. */
    void openWhatsApp(Uri u) { openWhatsApp(u, false, null); }

    void openWhatsApp(Uri u, boolean verified, String contactName) {
        String phone = "wa.me".equals(u.getHost()) ? u.getPath().replace("/", "") : u.getQueryParameter("phone");
        String text = u.getQueryParameter("text");
        for (String pkg : new String[]{"com.whatsapp", "com.whatsapp.w4b"}) {
            try {
                Intent i;
                if ((phone == null || phone.isEmpty()) && (text == null || text.isEmpty())) {
                    i = getPackageManager().getLaunchIntentForPackage(pkg);
                    if (i == null) continue;
                } else if (phone == null || phone.isEmpty()) {
                    i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).setPackage(pkg);
                } else {
                    String link = "https://api.whatsapp.com/send?phone=" + phone + (text != null ? "&text=" + Uri.encode(text) : "");
                    i = new Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(pkg);
                }
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                if (verified) SaazAccess.armSend(pkg, phone, contactName, text);
                return;
            } catch (Exception ignored) {}
        }
        if (verified) SaazAccess.report(false, "could not open WhatsApp");
        toast("WhatsApp is not installed.");
    }

    /** Open an installed app by its name, e.g. "Instagram", "Camera", "Settings". */
    String findPackage(String name) {
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT).trim();
        if (n.isEmpty()) return null;
        android.content.pm.PackageManager pm = getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        String best = null;
        for (android.content.pm.ResolveInfo ri : pm.queryIntentActivities(main, 0)) {
            String label = String.valueOf(ri.loadLabel(pm)).toLowerCase(Locale.ROOT);
            if (label.equals(n)) return ri.activityInfo.packageName;
            if (best == null && (label.contains(n) || n.contains(label))) best = ri.activityInfo.packageName;
        }
        return best;
    }

    void openApp(String name) {
        String n = name.toLowerCase(Locale.ROOT).trim();
        if (n.length() < 2) { toast("Kaunsa app kholun, boss?"); return; } // an empty name used to match the first app (often Contacts)
        android.content.pm.PackageManager pm = getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        android.content.pm.ResolveInfo best = null;
        for (android.content.pm.ResolveInfo ri : pm.queryIntentActivities(main, 0)) {
            String label = String.valueOf(ri.loadLabel(pm)).toLowerCase(Locale.ROOT);
            if (label.equals(n)) { best = ri; break; }
            if (best == null && label.length() >= 3 && (label.contains(n) || n.contains(label))) best = ri;
        }
        if (best == null) { toast("I couldn't find an app called " + name + "."); return; }
        Intent i = pm.getLaunchIntentForPackage(best.activityInfo.packageName);
        if (i == null) { toast("I couldn't open " + name + "."); return; }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
    }

    void startListening(String lang) {
        runOnUiThread(() -> {
            if (!hasMic()) { askPermissions(); js("window.saazNativeEnd && window.saazNativeEnd('no-mic')"); return; }
            WakeService.pause(this); // free the microphone for the command
            if (tts != null) tts.stop();
            if (recognizer != null) { try { recognizer.cancel(); recognizer.destroy(); } catch (Exception ignored) {} recognizer = null; }
            if (!SpeechRecognizer.isRecognitionAvailable(this)) { toast("Speech recognition is not available. Install/enable the Google app."); js("window.saazNativeEnd && window.saazNativeEnd('unavailable')"); return; }
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            showPill(true);
            recognizer.setRecognitionListener(new RecognitionListener() {
                boolean done = false;
                @Override public void onReadyForSpeech(Bundle b) {}
                @Override public void onBeginningOfSpeech() {}
                long lastRms = 0;
                @Override public void onRmsChanged(float v) {
                    long now = System.currentTimeMillis();
                    if (now - lastRms < 70) return; lastRms = now;
                    js("window.saazNativeRms && window.saazNativeRms(" + v + ")");
                }
                @Override public void onBufferReceived(byte[] b) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onEvent(int t, Bundle b) {}
                @Override public void onError(int error) {
                    if (done) return; done = true; showPill(false); focusOff();
                    js("window.saazNativeEnd && window.saazNativeEnd(" + q("error-" + error) + ")");
                }
                @Override public void onPartialResults(Bundle b) {
                    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (r != null && !r.isEmpty()) js("window.saazNativePartial && window.saazNativePartial(" + q(r.get(0)) + ")");
                }
                @Override public void onResults(Bundle b) {
                    if (done) return; done = true; showPill(false); focusOff();
                    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    String text = (r != null && !r.isEmpty()) ? r.get(0) : "";
                    if (text.isEmpty()) js("window.saazNativeEnd && window.saazNativeEnd('empty')");
                    else js("window.saazNativeResult && window.saazNativeResult(" + q(text) + ")");
                }
            });
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
            i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
            // Wait less after he stops talking (quicker replies), a little more in the middle of a sentence.
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 900L);
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 700L);
            focusOn(); // pause music while he speaks, like a smart speaker
            final SpeechRecognizer r = recognizer;
            // Small delay so the mic is free after the wake-word service / text-to-speech let go of audio.
            web.postDelayed(() -> { if (recognizer == r) try { r.startListening(i); } catch (Exception e) { js("window.saazNativeEnd && window.saazNativeEnd('start')"); } }, 150);
        });
    }

    private android.media.AudioFocusRequest focusReq = null;
    void focusOn() {
        try {
            if (focusReq == null) focusReq = new android.media.AudioFocusRequest.Builder(android.media.AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ASSISTANT).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build()).build();
            getSystemService(android.media.AudioManager.class).requestAudioFocus(focusReq);
        } catch (Exception ignored) {}
    }
    void focusOff() { try { if (focusReq != null) getSystemService(android.media.AudioManager.class).abandonAudioFocusRequest(focusReq); } catch (Exception ignored) {} }

    java.util.List<android.speech.tts.Voice> sortedVoices(String lang) {
        String base = lang.split("-")[0].toLowerCase(Locale.ROOT);
        java.util.List<android.speech.tts.Voice> list = new ArrayList<>();
        java.util.Set<android.speech.tts.Voice> all = tts.getVoices();
        if (all == null) return list;
        for (android.speech.tts.Voice v : all) {
            if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
            if (v.getLocale().getLanguage().equals(base)) list.add(v);
        }
        // Prefer the exact region (e.g. India), then the most natural quality, then online voices.
        list.sort((a, b) -> {
            int ra = a.getLocale().toLanguageTag().equalsIgnoreCase(lang) ? 1 : 0, rb = b.getLocale().toLanguageTag().equalsIgnoreCase(lang) ? 1 : 0;
            if (ra != rb) return rb - ra;
            if (a.getQuality() != b.getQuality()) return b.getQuality() - a.getQuality();
            return Boolean.compare(b.isNetworkConnectionRequired(), a.isNetworkConnectionRequired());
        });
        return list;
    }

    android.speech.tts.Voice pickVoice(String lang, String name) {
        java.util.List<android.speech.tts.Voice> list = sortedVoices(lang);
        if (name != null && !name.isEmpty()) for (android.speech.tts.Voice v : list) if (v.getName().equals(name)) return v;
        return list.isEmpty() ? null : list.get(0);
    }

    boolean getPackageManagerSafe(String pkg) { try { getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Exception e) { return false; } }

    /** Methods the web app can call as window.SaazNative.*  */
    class Bridge {
        @JavascriptInterface public boolean isApp() { return true; }
        @JavascriptInterface public void listen(String lang) { startListening(lang); }
        @JavascriptInterface public void stopListening() { showPill(false); runOnUiThread(() -> { if (recognizer != null) recognizer.cancel(); }); }
        @JavascriptInterface public void speak(String text, String lang) {
            runOnUiThread(() -> {
                if (!ttsReady) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); return; }
                tts.setPitch(1.0f); tts.setSpeechRate(1.0f);
                int ok = tts.setLanguage(Locale.forLanguageTag(lang));
                if (ok < 0) tts.setLanguage(Locale.ENGLISH);
                if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "saaz") != TextToSpeech.SUCCESS)
                    js("window.saazNativeSpoken && window.saazNativeSpoken()");
            });
        }
        /** Speak with a chosen phone voice; empty name = best quality voice for the language. */
        @JavascriptInterface public void speakWith(String text, String lang, String voiceName) {
            runOnUiThread(() -> {
                if (!ttsReady) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); return; }
                tts.setPitch(1.0f); tts.setSpeechRate(1.0f);
                android.speech.tts.Voice v = pickVoice(lang, voiceName);
                if (v != null) tts.setVoice(v);
                else if (tts.setLanguage(Locale.forLanguageTag(lang)) < 0) tts.setLanguage(Locale.ENGLISH);
                if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "saaz") != TextToSpeech.SUCCESS)
                    js("window.saazNativeSpoken && window.saazNativeSpoken()");
            });
        }
        /** Phone voice with a changed pitch and speed (used for the cartoon voice). */
        @JavascriptInterface public void speakPitched(String text, String lang, String voiceName, float pitch, float rate) {
            runOnUiThread(() -> {
                if (!ttsReady) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); return; }
                android.speech.tts.Voice v = pickVoice(lang, voiceName);
                if (v != null) tts.setVoice(v);
                else if (tts.setLanguage(Locale.forLanguageTag(lang)) < 0) tts.setLanguage(Locale.ENGLISH);
                tts.setPitch(pitch); tts.setSpeechRate(rate);
                if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "saaz") != TextToSpeech.SUCCESS)
                    js("window.saazNativeSpoken && window.saazNativeSpoken()");
            });
        }
        /** JSON list of installed voices for a language, best first. */
        @JavascriptInterface public String voices(String lang) {
            org.json.JSONArray out = new org.json.JSONArray();
            if (!ttsReady) return out.toString();
            try {
                for (android.speech.tts.Voice v : sortedVoices(lang)) {
                    org.json.JSONObject o = new org.json.JSONObject();
                    String tag = v.getLocale().toLanguageTag();
                    o.put("name", v.getName());
                    o.put("label", tag + " · " + v.getName().replaceAll("^[a-z]{2,3}-[a-z]{2,3}-x-", "").replace("-network", " (online, most natural)").replace("-local", " (offline)") );
                    out.put(o);
                }
            } catch (Exception ignored) {}
            return out.toString();
        }
        @JavascriptInterface public String ttsEngine() { return tts == null ? "" : String.valueOf(tts.getDefaultEngine()) + (ttsReady ? "" : " (starting)") + " | using " + (getPackageManagerSafe("com.google.android.tts") ? "Google" : "phone default"); }
        @JavascriptInterface public void installVoices() {
            runOnUiThread(() -> {
                Intent i = new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).setPackage("com.google.android.tts").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try { startActivity(i); } catch (Exception e) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.tts")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
                }
            });
        }
        @JavascriptInterface public void stopSpeaking() { Piper.stop(); runOnUiThread(() -> { if (tts != null) tts.stop(); }); }
        // ---- free offline voice (Piper / sherpa-onnx) ----
        @JavascriptInterface public boolean piperEngine() { return Piper.engineOk(); }
        @JavascriptInterface public void piperCatalog() { Piper.catalog(MainActivity.this); }
        @JavascriptInterface public String piperDownload(String id) { return Piper.download(MainActivity.this, id); }
        @JavascriptInterface public boolean piperInstalled(String id) { return Piper.installed(MainActivity.this, id); }
        /** Status and navigation bar colour, so the dark home screen and the light screens both look right. */
        @JavascriptInterface public void setBars(String color, boolean light) {
            runOnUiThread(() -> {
                try {
                    int c = Color.parseColor(color);
                    getWindow().setStatusBarColor(c); getWindow().setNavigationBarColor(c);
                    web.setBackgroundColor(c); rootView.setBackgroundColor(c);
                    if (Build.VERSION.SDK_INT >= 26) getWindow().getDecorView().setSystemUiVisibility(light ? (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR) : 0);
                } catch (Exception ignored) {}
            });
        }
        @JavascriptInterface public void piperWarm(String id) { Piper.warm(MainActivity.this, id); }
        @JavascriptInterface public void piperRemove(String id) { Piper.remove(MainActivity.this, id); }
        @JavascriptInterface public String piperSpeak(String id, String text, float speed) { if (tts != null) runOnUiThread(() -> tts.stop()); return Piper.speak(MainActivity.this, id, text, speed, 1.0f); }
        @JavascriptInterface public String piperSpeakPitch(String id, String text, float speed, float pitch) { if (tts != null) runOnUiThread(() -> tts.stop()); return Piper.speak(MainActivity.this, id, text, speed, pitch); }
        @JavascriptInterface public void openUrl(String url) { openExternal(url); }
        /** Open a page or app quietly and read its screen (accessibility), then return to Saaz. */
        @JavascriptInterface public String openAndRead(String url, String pkg) {
            if (!SaazAccess.enabled(MainActivity.this)) return "noaccess";
            SaazAccess.armCapture(pkg);
            runOnUiThread(() -> openExternal(url));
            return "reading";
        }
        @JavascriptInterface public void setCamOpen(boolean on) { WakeService.camOpen = on; }
        /** The live camera can leave the phone audio in "call" mode (quiet earpiece); put it back to normal before Saaz speaks. */
        @JavascriptInterface public void audioNormal() {
            runOnUiThread(() -> { try { android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
                if (am.getMode() != android.media.AudioManager.MODE_NORMAL && am.getMode() != android.media.AudioManager.MODE_IN_CALL) am.setMode(android.media.AudioManager.MODE_NORMAL); } catch (Exception ignored) {} });
        }
        @JavascriptInterface public void setDriving(boolean on) { Prefs.setDriving(MainActivity.this, on); }
        @JavascriptInterface public boolean drivingOn() { return Prefs.driving(MainActivity.this); }
        /** Bank / UPI SMS since a time (needs the SMS permission). Kept on the phone; only the matching texts are returned. */
        @JavascriptInterface public String smsSince(long sinceMs) {
            org.json.JSONArray out = new org.json.JSONArray();
            if (checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) return "NO_PERMISSION";
            try (android.database.Cursor cur = getContentResolver().query(Uri.parse("content://sms/inbox"), new String[]{"address", "body", "date"}, "date >= ?", new String[]{String.valueOf(sinceMs)}, "date DESC")) {
                java.util.regex.Pattern money = java.util.regex.Pattern.compile("(?i)(rs\\.?|inr|₹)\\s?[0-9]");
                while (cur != null && cur.moveToNext() && out.length() < 400) {
                    String body = cur.getString(1);
                    if (body == null || !money.matcher(body).find()) continue;
                    out.put(new org.json.JSONObject().put("from", cur.getString(0)).put("text", body).put("time", cur.getLong(2)));
                }
            } catch (Exception e) { return "ERROR " + e.getMessage(); }
            return out.toString();
        }
        @JavascriptInterface public void startVoiceEnroll() { Prefs.setWakeOn(MainActivity.this, true); WakeService.startEnroll(MainActivity.this); }
        @JavascriptInterface public void setVoiceMatch(boolean on, double min) { Prefs.setVoiceMatch(MainActivity.this, on); Prefs.setVoiceMatchMin(MainActivity.this, min); }
        @JavascriptInterface public boolean voiceEnrolled() { return Prefs.voiceprint(MainActivity.this) != null; }
        @JavascriptInterface public void setWakeStrict(double conf) { Prefs.setWakeConf(MainActivity.this, conf); }
        @JavascriptInterface public boolean wakeOn() { return Prefs.wakeOn(MainActivity.this); }
        @JavascriptInterface public void setWake(boolean on) {
            Prefs.setWakeOn(MainActivity.this, on);
            SaazTile.refresh(MainActivity.this);
            if (on) try { getSystemService(android.app.NotificationManager.class).cancel(WakeService.OFF_NOTE_ID); } catch (Exception ignored) {}
            runOnUiThread(() -> {
                if (on) {
                    if (!hasMic()) { askPermissions(); return; }
                    WakeService.start(MainActivity.this);
                    if (!Settings.canDrawOverlays(MainActivity.this)) {
                        // Needed so Saaz can pop up from the background / lock screen when it hears its name.
                        Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                        try { startActivity(i); } catch (Exception ignored) {}
                    }
                } else WakeService.stop(MainActivity.this);
            });
        }
        /** The web app is idle again: the wake-word service can take the microphone back. */
        @JavascriptInterface public void idle() { WakeService.resume(MainActivity.this); }
        // ---- phone actions ----
        @JavascriptInterface public boolean setAlarm(int hour, int minute, String label, String days) {
            Intent i = new Intent(android.provider.AlarmClock.ACTION_SET_ALARM)
                    .putExtra(android.provider.AlarmClock.EXTRA_HOUR, hour)
                    .putExtra(android.provider.AlarmClock.EXTRA_MINUTES, minute)
                    .putExtra(android.provider.AlarmClock.EXTRA_MESSAGE, label == null || label.isEmpty() ? "Saaz alarm" : label)
                    .putExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (days != null && !days.isEmpty()) {
                ArrayList<Integer> list = new ArrayList<>();
                for (String d : days.split(",")) try { list.add(Integer.parseInt(d.trim())); } catch (Exception ignored) {}
                if (!list.isEmpty()) i.putExtra(android.provider.AlarmClock.EXTRA_DAYS, list);
            }
            try { startActivity(i); return true; } catch (Exception e) { return false; }
        }
        @JavascriptInterface public boolean setTimer(int seconds, String label) {
            Intent i = new Intent(android.provider.AlarmClock.ACTION_SET_TIMER)
                    .putExtra(android.provider.AlarmClock.EXTRA_LENGTH, seconds)
                    .putExtra(android.provider.AlarmClock.EXTRA_MESSAGE, label == null || label.isEmpty() ? "Saaz timer" : label)
                    .putExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, true)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { startActivity(i); return true; } catch (Exception e) { return false; }
        }
        /** Android lets no app cancel a Clock timer that is still counting: a ringing one can be dismissed, otherwise open the Clock's timers. */
        @JavascriptInterface public String stopClockTimer(boolean ringing) {
            if (ringing && Build.VERSION.SDK_INT >= 28) {
                try { startActivity(new Intent(android.provider.AlarmClock.ACTION_DISMISS_TIMER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return "requested"; } catch (Exception ignored) {}
            }
            try { startActivity(new Intent(android.provider.AlarmClock.ACTION_SHOW_TIMERS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return "opened"; } catch (Exception e) { return "none"; }
        }
        @JavascriptInterface public void showAlarms() {
            try { startActivity(new Intent(android.provider.AlarmClock.ACTION_SHOW_ALARMS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
        }
        @JavascriptInterface public void scheduleReminder(String id, double at, String text) { Reminders.schedule(MainActivity.this, id, (long) at, text); }
        @JavascriptInterface public void cancelReminder(String id) { Reminders.cancel(MainActivity.this, id); }
        /** Android doesn't let apps close other apps. Best effort: go to the home screen, then stop the app's background work. */
        @JavascriptInterface public String closeApp(String name) {
            runOnUiThread(() -> {
                startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                String pkg = findPackage(name);
                if (pkg != null) web.postDelayed(() -> {
                    try { ((android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE)).killBackgroundProcesses(pkg); } catch (Exception ignored) {}
                }, 800);
            });
            return "ok";
        }
        // ---- permissions setup ----
        @JavascriptInterface public String permStatus() {
            try {
                org.json.JSONObject o = new org.json.JSONObject();
                o.put("mic", hasMic());
                o.put("autosend", SaazAccess.enabled(MainActivity.this));
                o.put("contacts", checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED);
                o.put("autostart", !(Build.MANUFACTURER.toLowerCase(Locale.ROOT).matches(".*(xiaomi|redmi|poco|oppo|vivo|realme|oneplus).*")) || getSharedPreferences("saaz", 0).getBoolean("autostartSeen", false));
                o.put("camera", checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED);
                o.put("sms", checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED);
                o.put("call", checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED);
                o.put("answer", Calls.canAnswer(MainActivity.this) && checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED);
                String enabled = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
                o.put("notifread", enabled != null && enabled.contains(getPackageName()));
                o.put("notifications", Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
                o.put("location", checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED);
                o.put("popup", Settings.canDrawOverlays(MainActivity.this));
                android.app.AlarmManager am = getSystemService(android.app.AlarmManager.class);
                o.put("alarms", Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms());
                o.put("battery", ((android.os.PowerManager) getSystemService(POWER_SERVICE)).isIgnoringBatteryOptimizations(getPackageName()));
                android.app.NotificationManager nm = getSystemService(android.app.NotificationManager.class);
                o.put("install", Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls());
                o.put("fullscreen", Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent());
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }
        @JavascriptInterface public void requestPerm(String which) {
            runOnUiThread(() -> {
                try {
                    Uri pkg = Uri.parse("package:" + getPackageName());
                    switch (which) {
                        case "mic": requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 2); break;
                        case "notifications": if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 3); break;
                        case "location": requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 4); break;
                        case "popup": startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg)); break;
                        case "alarms": if (Build.VERSION.SDK_INT >= 31) startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg)); break;
                        case "battery": startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)); break;
                        case "fullscreen": if (Build.VERSION.SDK_INT >= 34) startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg)); break;
                        case "contacts": requestPermissions(new String[]{Manifest.permission.READ_CONTACTS}, 5); break;
                        case "autostart": {
                            getSharedPreferences("saaz", 0).edit().putBoolean("autostartSeen", true).apply();
                            Intent[] tries = {
                                new Intent().setComponent(new android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
                                new Intent().setComponent(new android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
                                new Intent().setComponent(new android.content.ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")),
                                new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg) };
                            for (Intent t : tries) { try { startActivity(t); break; } catch (Exception ignored) {} }
                            break;
                        }
                        case "camera": requestPermissions(new String[]{Manifest.permission.CAMERA}, 9); break;
                        case "sms": requestPermissions(new String[]{Manifest.permission.READ_SMS}, 8); break;
                        case "call": requestPermissions(new String[]{Manifest.permission.CALL_PHONE}, 6); break;
                        case "answer": requestPermissions(new String[]{Manifest.permission.ANSWER_PHONE_CALLS, Manifest.permission.READ_PHONE_STATE}, 7); break;
                        case "notifread": startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); break;
                        case "autosend": startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); break;
                        case "install": startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, pkg)); break;
                        case "app": startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)); break;
                    }
                } catch (Exception e) {
                    try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
                }
            });
        }
        // ---- contacts & calls ----
        /** Only arm a text send on builds that can verify both the chat and the approved draft. */
        @JavascriptInterface public boolean whatsappSendVerified(String phone, String text) {
            if (!SaazAccess.enabled(MainActivity.this) || phone == null || !phone.matches("[0-9]{7,15}")
                    || text == null || text.trim().isEmpty()) return false;
            String name = Contacts.uniqueName(MainActivity.this, phone);
            Uri uri = Uri.parse("https://wa.me/" + phone + "?text=" + Uri.encode(text));
            runOnUiThread(() -> openWhatsApp(uri, true, name));
            return true;
        }
        @JavascriptInterface public void cancelSend() { runOnUiThread(SaazAccess::cancelSend); }
        @JavascriptInterface public String answerCall() { return Calls.answer(MainActivity.this); }
        @JavascriptInterface public String declineCall() { return Calls.decline(MainActivity.this); }
        @JavascriptInterface public boolean callRinging() { return Calls.anyRinging(MainActivity.this); }
        /** Audio previews need a final tap because the share dialog does not identify the file reliably. */
        @JavascriptInterface public void shareVoiceNote(String phone, String text, String lang, String voice) {
            voiceNote(phone, text, lang, voice);
        }
        @JavascriptInterface public void voiceNote(String phone, String text, String lang, String voice) {
            VoiceNote.send(MainActivity.this, phone, text, lang, voice, st -> js("window.saazVoiceNote && window.saazVoiceNote(" + JSONObject.quote(st) + ")"));
        }
        @JavascriptInterface public String contactCount() {
            if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return "no permission";
            return String.valueOf(Contacts.count(MainActivity.this));
        }
        @JavascriptInterface public String findContacts(String q) {
            if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return "NO_PERMISSION";
            return Contacts.find(MainActivity.this, q);
        }
        @JavascriptInterface public String call(String number) {
            String n = number.replaceAll("[^0-9+]", "");
            boolean direct = checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED;
            runOnUiThread(() -> {
                try { startActivity(new Intent(direct ? Intent.ACTION_CALL : Intent.ACTION_DIAL, Uri.parse("tel:" + n)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                catch (Exception e) { toast("Could not start the call."); }
            });
            return direct ? "calling" : "dialer";
        }
        @JavascriptInterface public boolean whatsappCall(String number, boolean video) {
            if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return false;
            return Contacts.whatsappCall(MainActivity.this, number, video);
        }
        // ---- notifications (read / reply) ----
        @JavascriptInterface public String notifications(String app) { return NotifService.list(MainActivity.this, app); }
        @JavascriptInterface public String emails(String from) { return NotifService.emails(MainActivity.this, from); }
        @JavascriptInterface public String orders(String app) { return NotifService.orders(MainActivity.this, app); }
        /** Open an email from its notification and (with the accessibility helper on) read its text back to Saaz. */
        @JavascriptInterface public String openEmailAndRead(String id) {
            boolean can = SaazAccess.enabled(MainActivity.this);
            if (can) SaazAccess.armCapture();
            String r = NotifService.open(MainActivity.this, id);
            return "ok".equals(r) ? (can ? "reading" : "opened") : r;
        }
        @JavascriptInterface public void readPages(String urlsJson, String pattern, int perPageMs) { MainActivity.this.readPages(urlsJson, pattern, perPageMs); }
        @JavascriptInterface public String openNotification(String id) { return NotifService.open(MainActivity.this, id); }
        @JavascriptInterface public boolean isSpeaking() { return Piper.playing || (tts != null && tts.isSpeaking()); }
        @JavascriptInterface public String replyNotification(String id, String text) { return NotifService.reply(MainActivity.this, id, text); }
        // ---- updates ----
        @JavascriptInterface public boolean personalEdition() { return BuildConfig.PERSONAL; }
        @JavascriptInterface public String appVersion() {
            try { android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0); return pi.versionName + " (build " + Updater.versionCode(pi) + ")"; }
            catch (Exception e) { return "?"; }
        }
        @JavascriptInterface public void checkUpdate() {
            Updater.check(MainActivity.this, true, status -> js("window.saazUpdateStatus && window.saazUpdateStatus(" + q(status) + ")"));
        }
        @JavascriptInterface public void downloadUpdate() { runOnUiThread(() -> Updater.download(MainActivity.this)); }
        @JavascriptInterface public boolean canPopUp() { return Settings.canDrawOverlays(MainActivity.this); }
    }
}
