package com.centrovek.easyvisor;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Easyvisor on one server. The pages are in the app, but the web view shows them at an address on the node
 * itself (/easyvisor-app/), which is answered here and never reaches the node. So for Proxmox and for the
 * page nothing is different from a browser: the same login cookie, API, uploads and consoles.
 */
public class ServerActivity extends Activity {
    static final String PAGES = "/easyvisor-app/";
    private static final int CHOOSE_FILE = 1, SAVE_FILE = 2;

    private Server server;
    private FrameLayout frame;
    WebView web;
    private boolean asking;
    private ValueCallback<Uri[]> chosen;
    /** What to write to the file the person is choosing a place for. */
    private Source saving;

    private interface Source {
        InputStream open() throws IOException, GeneralSecurityException;
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri at = getIntent().getData();
        server = at == null ? null : Server.find(this, at.getEncodedAuthority());
        if (server == null) {
            finish();
            return;
        }
        frame = new FrameLayout(this);
        frame.setBackgroundColor(getColor(R.color.panel));
        setContentView(frame);
        Ui.keepClearOfBars(frame);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            frame.addView(Ui.text(this, getString(R.string.old_webview), 16, R.color.text));
            return;
        }
        start();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void start() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.bg));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        Set<String> here = Collections.singleton(server.origin());
        WebViewCompat.addWebMessageListener(web, "easyvisorApp", here, (view, message, origin, isMainFrame, reply) -> {
            // the consoles in the page are Proxmox's own and have no business here
            if (isMainFrame && message.getData() != null) fromPage(message.getData());
        });
        String watcher = asset("console.js");
        if (watcher != null) WebViewCompat.addDocumentStartJavaScript(web, watcher, here);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, agent, disposition, type, length) -> {
            if (!server.owns(Uri.parse(url))) return;
            String cookie = CookieManager.getInstance().getCookie(url);
            askWhere(URLUtil.guessFileName(url, disposition, type), type, () -> {
                HttpsURLConnection c = Certs.open(server, url);
                if (cookie != null) c.setRequestProperty("Cookie", cookie);
                if (c.getResponseCode() != 200) throw new IOException(c.getResponseCode() + " " + c.getResponseMessage());
                return c.getInputStream();
            });
        });
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(server.origin() + PAGES + "index.html");
    }

    private String asset(String name) {
        try (InputStream in = getAssets().open("easyvisor-app/" + name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            copy(in, out);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] b = new byte[65536];
        for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
    }

    /** What the page asks the app for (client/src/lib/inapp.ts). */
    private void fromPage(String message) {
        try {
            JSONObject o = new JSONObject(message);
            if (o.optBoolean("servers")) finish();
            else if (o.has("save")) {
                byte[] data = o.getString("text").getBytes(StandardCharsets.UTF_8);
                askWhere(o.getString("save"), o.optString("type", "text/plain"), () -> new ByteArrayInputStream(data));
            }
        } catch (JSONException e) {
            // not one of ours
        }
    }

    // ---- files

    private void askWhere(String name, String type, Source what) {
        saving = what;
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type == null || type.isEmpty() ? "application/octet-stream" : type).putExtra(Intent.EXTRA_TITLE, name);
        startOrSay(i, SAVE_FILE);
    }

    private boolean startOrSay(Intent i, int code) {
        try {
            startActivityForResult(i, code);
            return true;
        } catch (ActivityNotFoundException e) {
            say(getString(R.string.no_app));
            return false;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == CHOOSE_FILE && chosen != null) {
            chosen.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            chosen = null;
        } else if (code == SAVE_FILE) {
            Source from = saving;
            saving = null;
            if (from != null && result == RESULT_OK && data != null && data.getData() != null) save(from, data.getData());
        }
    }

    private void save(Source from, Uri to) {
        say(getString(R.string.saving));
        new Thread(() -> {
            String end = getString(R.string.saved);
            try (InputStream in = from.open(); OutputStream out = getContentResolver().openOutputStream(to)) {
                copy(in, out);
            } catch (IOException | GeneralSecurityException | SecurityException e) {
                end = getString(R.string.not_saved, String.valueOf(e.getMessage()));
            }
            String text = end;
            runOnUiThread(() -> say(text));
        }).start();
    }

    private void say(String text) {
        Toast.makeText(getApplicationContext(), text, Toast.LENGTH_LONG).show();
    }

    // ---- the web view

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            String path = u.getPath();
            if (!server.owns(u) || path == null || !path.startsWith(PAGES)) return null;
            Map<String, String> fresh = Collections.singletonMap("Cache-Control", "no-store"); // a new app version brings new pages
            try {
                return new WebResourceResponse(typeOf(path), "utf-8", 200, "OK", fresh, getAssets().open(path.substring(1)));
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", fresh, new ByteArrayInputStream(new byte[0]));
            }
        }

        private String typeOf(String path) {
            if (path.endsWith(".html")) return "text/html";
            if (path.endsWith(".js")) return "text/javascript";
            if (path.endsWith(".css")) return "text/css";
            if (path.endsWith(".json")) return "application/json";
            if (path.endsWith(".svg")) return "image/svg+xml";
            if (path.endsWith(".webp")) return "image/webp";
            return "application/octet-stream";
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (server.owns(u) || !request.isForMainFrame()) return false;
            // other sites open in the browser, where their address shows
            if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) startOrSay(new Intent(Intent.ACTION_VIEW, u), 0);
            return true;
        }

        /** The phone doesn't accept a certificate: go on only when it is the one the person accepted for this node. */
        @Override
        @SuppressLint("WebViewClientOnReceivedSslError")
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            Uri u = Uri.parse(error.getUrl());
            X509Certificate cert = error.getCertificate().getX509Certificate();
            try {
                // the port may differ: Easyvisor's own service on the node shows the same certificate
                if (cert != null && !server.pin.isEmpty() && server.sameHost(u) && Certs.fingerprint(cert).equals(server.pin)) {
                    handler.proceed();
                    return;
                }
            } catch (CertificateException e) {
                // unreadable: refuse
            }
            handler.cancel();
            // a websocket's address starts with wss, but it is the same node
            boolean node = server.sameHost(u) && (u.getPort() < 0 ? 443 : u.getPort()) == server.port;
            if (cert == null || !node || asking || isFinishing()) return;
            asking = true;
            Ui.askTrust(ServerActivity.this, server, cert, () -> {
                asking = false;
                server.save(ServerActivity.this);
                web.clearSslPreferences();
                web.reload();
            }, ServerActivity.this::finish);
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // the system took the page's process, to save memory for example
            frame.removeAllViews();
            view.destroy();
            web = null;
            recreate();
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (chosen != null) chosen.onReceiveValue(null);
            chosen = callback;
            // by any type: phones often don't know what an .iso is, and would grey it out
            Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            if (startOrSay(i, CHOOSE_FILE)) return true;
            chosen = null;
            return false;
        }
    }

    // ---- the phone

    /** The page first: it closes a dialog, the menu or a console, or goes to the page before. On the first page the app goes to the background, so consoles stay open. */
    @Override
    @SuppressLint("GestureBackNavigation")
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("!!(window.evBack && evBack())", did -> {
            if (!"true".equals(did)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (web != null) web.onResume();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (web != null) web.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            frame.removeAllViews();
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
