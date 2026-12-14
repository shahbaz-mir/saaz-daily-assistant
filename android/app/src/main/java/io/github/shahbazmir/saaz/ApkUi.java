package io.github.shahbazmir.saaz;

import android.content.Context;
import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import androidx.webkit.WebViewAssetLoader;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** The bridge WebView serves one local document. It must never fall through to a remote page. */
final class ApkUi {
    // Keep Build 51's HTTPS origin so its WebView localStorage remains in place.
    // This private path is outside the old /saaz-daily-assistant/ service worker scope.
    private static final String HOST = "shahbaz-mir.github.io";
    private static final String PREFIX = "/__saaz_apk__/";
    static final String ENTRY = "https://" + HOST + PREFIX + "index.html?app=android";

    private final WebViewAssetLoader loader;

    ApkUi(Context context) {
        AssetManager assets = context.getApplicationContext().getAssets();
        loader = new WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .setHttpAllowed(false)
            .addPathHandler(PREFIX, path -> read(assets, path))
            .build();
    }

    static boolean sameOrigin(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && HOST.equals(uri.getEncodedAuthority());
    }

    static boolean externalReaderUrl(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && uri.getHost() != null
            && !HOST.equalsIgnoreCase(uri.getHost());
    }

    static boolean isPage(String url) {
        return ENTRY.equals(url);
    }

    WebResourceResponse intercept(WebResourceRequest request) {
        Uri uri = request.getUrl();
        String method = request.getMethod();
        // Only opt-in text chat needs POST. WebView may expose a CORS preflight.
        if (!"GET".equals(method)) {
            if (!request.isForMainFrame() && ("POST".equals(method) || "OPTIONS".equals(method))
                && isChatEndpoint(uri.toString())) return null;
            return blocked();
        }
        if (request.isForMainFrame() && !isPage(uri.toString())) return blocked();
        if (sameOrigin(uri)) {
            String path = uri.getEncodedPath();
            if (path == null || !path.startsWith(PREFIX) || path.contains("%")) return blocked();
            WebResourceResponse result = loader.shouldInterceptRequest(uri);
            return result != null ? result : blocked();
        }

        // Only these optional data requests may reach the network. Navigation,
        // remote scripts and frames are also blocked by the packaged HTML policy.
        if (!request.isForMainFrame() && "https".equals(uri.getScheme())) {
            String endpoint = uri.getEncodedAuthority() + uri.getEncodedPath();
            if ("api.bigdatacloud.net/data/reverse-geocode-client".equals(endpoint)
                || "geocoding-api.open-meteo.com/v1/search".equals(endpoint)
                || "api.open-meteo.com/v1/forecast".equals(endpoint)) return null;
        }
        return blocked();
    }

    static boolean isChatEndpoint(String url) {
        return "https://api.groq.com/openai/v1/chat/completions".equals(url)
            || "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent".equals(url)
            || "https://openrouter.ai/api/v1/chat/completions".equals(url);
    }

    private static WebResourceResponse read(AssetManager assets, String path) {
        if (!path.matches("[A-Za-z0-9_./-]+") || path.contains("..") || path.startsWith("/")) {
            return blocked();
        }
        String type = mime(path);
        if (type == null) return blocked();
        try {
            InputStream stream = assets.open("ui/" + path);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            boolean text = type.startsWith("text/") || "application/json".equals(type);
            return new WebResourceResponse(type, text ? "UTF-8" : null, 200, "OK", headers, stream);
        } catch (IOException missing) {
            return blocked();
        }
    }

    private static String mime(String name) {
        if ("index.html".equals(name)) return "text/html";
        if (name.endsWith(".js") || name.endsWith(".mjs")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".json")) return "application/json";
        if (name.endsWith(".wasm")) return "application/wasm";
        if (name.endsWith(".bin") || name.endsWith(".tflite") || name.endsWith(".task")) {
            return "application/octet-stream";
        }
        return null;
    }

    private static WebResourceResponse blocked() {
        byte[] error = "Resource unavailable in this APK.".getBytes(StandardCharsets.UTF_8);
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(error));
    }
}
