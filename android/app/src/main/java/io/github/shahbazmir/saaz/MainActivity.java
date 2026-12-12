package io.github.shahbazmir.saaz;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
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
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Locale;

/** Shows the Saaz web app and gives it native voice: speech recognition, text to speech and the wake-word service. */
public class MainActivity extends Activity {
    static final String APP_URL = "https://shahbaz-mir.github.io/saaz-daily-assistant/?app=android";
    static final String APP_HOST = "shahbaz-mir.github.io";

    private WebView web;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private SpeechRecognizer recognizer;
    private boolean pageReady = false;
    private boolean wakePending = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0F172A"));
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0F172A"));
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        fitToScreen(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setTextZoom(100); // keep the layout stable when the phone uses a large font size
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        web.addJavascriptInterface(new Bridge(), "SaazNative");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (APP_HOST.equals(u.getHost())) return false;
                openExternal(u.toString());
                return true;
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                if (wakePending) { wakePending = false; js("window.saazWake && window.saazWake()"); }
            }
        });

        tts = new TextToSpeech(this, status -> ttsReady = status == TextToSpeech.SUCCESS);
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); }
            @Override public void onError(String id) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); }
        });

        askPermissions();
        handleIntent(getIntent());
        web.loadUrl(APP_URL);
    }

    /** Keep the app between the status bar, notch, navigation bar and keyboard on every Android version. */
    @SuppressWarnings("deprecation")
    private void fitToScreen(View root) {
        getWindow().setStatusBarColor(Color.parseColor("#0F172A"));
        getWindow().setNavigationBarColor(Color.parseColor("#0F172A"));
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
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.POST_NOTIFICATIONS);
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), 1);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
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
        boolean wake = intent.getBooleanExtra(WakeService.EXTRA_WAKE, false) || Intent.ACTION_ASSIST.equals(intent.getAction());
        if (!wake) return;
        if (pageReady) js("window.saazWake && window.saazWake()"); else wakePending = true;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (Prefs.wakeOn(this) && hasMic()) WakeService.start(this);
    }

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

    void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

    static String q(String s) { return JSONObject.quote(s == null ? "" : s); }

    void openExternal(String url) {
        runOnUiThread(() -> {
            try {
                Intent i;
                if (url.startsWith("tel:")) i = new Intent(Intent.ACTION_DIAL, Uri.parse(url));
                else i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                js("window.saazNativeToast && window.saazNativeToast(" + q("Could not open: " + url) + ")");
            }
        });
    }

    void startListening(String lang) {
        runOnUiThread(() -> {
            if (!hasMic()) { askPermissions(); js("window.saazNativeEnd && window.saazNativeEnd('no-mic')"); return; }
            WakeService.pause(this); // free the microphone for the command
            if (tts != null) tts.stop();
            if (recognizer != null) recognizer.destroy();
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(new RecognitionListener() {
                boolean done = false;
                @Override public void onReadyForSpeech(Bundle b) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] b) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onEvent(int t, Bundle b) {}
                @Override public void onError(int error) {
                    if (done) return; done = true;
                    js("window.saazNativeEnd && window.saazNativeEnd(" + q("error-" + error) + ")");
                }
                @Override public void onPartialResults(Bundle b) {
                    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (r != null && !r.isEmpty()) js("window.saazNativePartial && window.saazNativePartial(" + q(r.get(0)) + ")");
                }
                @Override public void onResults(Bundle b) {
                    if (done) return; done = true;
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
            recognizer.startListening(i);
        });
    }

    /** Methods the web app can call as window.SaazNative.*  */
    class Bridge {
        @JavascriptInterface public boolean isApp() { return true; }
        @JavascriptInterface public void listen(String lang) { startListening(lang); }
        @JavascriptInterface public void stopListening() { runOnUiThread(() -> { if (recognizer != null) recognizer.cancel(); }); }
        @JavascriptInterface public void speak(String text, String lang) {
            runOnUiThread(() -> {
                if (!ttsReady) { js("window.saazNativeSpoken && window.saazNativeSpoken()"); return; }
                tts.setLanguage(Locale.forLanguageTag(lang));
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "saaz");
            });
        }
        @JavascriptInterface public void stopSpeaking() { runOnUiThread(() -> { if (tts != null) tts.stop(); }); }
        @JavascriptInterface public void openUrl(String url) { openExternal(url); }
        @JavascriptInterface public boolean wakeOn() { return Prefs.wakeOn(MainActivity.this); }
        @JavascriptInterface public void setWake(boolean on) {
            Prefs.setWakeOn(MainActivity.this, on);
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
        @JavascriptInterface public boolean canPopUp() { return Settings.canDrawOverlays(MainActivity.this); }
    }
}
