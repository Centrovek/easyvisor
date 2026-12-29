package com.centrovek.easyvisor;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.cert.X509Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONException;
import org.json.JSONObject;

/** The first screen: the servers, adding one, and trusting its certificate. */
public class ServersActivity extends Activity {
    private LinearLayout list;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout page = column();
        int m = Ui.dp(this, 16);
        page.setPadding(m, m, m, m);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.first_look);
        page.addView(icon, new LinearLayout.LayoutParams(Ui.dp(this, 72), Ui.dp(this, 72)));
        page.addView(Ui.text(this, getString(R.string.app_name), 26, R.color.text));
        page.addView(Ui.text(this, getString(R.string.intro), 14, R.color.mute));
        page.addView(Ui.text(this, getString(R.string.alpha), 14, R.color.text));
        list = column();
        page.addView(list);
        Button add = new Button(this);
        add.setText(R.string.add_server);
        add.setAllCaps(false);
        add.setOnClickListener(v -> askAddress("", ""));
        page.addView(add);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
        Ui.keepClearOfBars(scroll);
        // straight to the server used last; "Servers" in the user menu comes back here
        Server last = state == null ? Server.find(this, Server.last(this)) : null;
        if (last != null) open(last);
    }

    @Override
    protected void onResume() {
        super.onResume();
        show();
    }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private void show() {
        list.removeAllViews();
        int gap = Ui.dp(this, 12);
        for (Server s : Server.all(this)) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setBackground(Ui.card(this));
            LinearLayout words = column();
            words.setPadding(gap, gap, 0, gap);
            words.addView(Ui.text(this, s.title(), 17, R.color.text));
            words.addView(Ui.text(this, s.authority(), 13, R.color.mute));
            row.addView(words, new LinearLayout.LayoutParams(0, -2, 1));
            Button more = new Button(this, null, android.R.attr.borderlessButtonStyle);
            more.setText("⋮");
            more.setTextSize(20);
            more.setContentDescription(getString(R.string.more_for, s.title()));
            more.setOnClickListener(v -> menu(v, s));
            row.addView(more, new LinearLayout.LayoutParams(Ui.dp(this, 52), Ui.dp(this, 52)));
            row.setOnClickListener(v -> open(s));
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
            p.topMargin = gap;
            list.addView(row, p);
        }
        list.setPadding(0, 0, 0, gap);
    }

    private void menu(View at, Server s) {
        PopupMenu m = new PopupMenu(this, at);
        m.getMenu().add(R.string.rename).setOnMenuItemClickListener(i -> {
            EditText in = field(R.string.name_hint, s.name, InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            new AlertDialog.Builder(this).setTitle(R.string.rename).setView(box(in)).setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> {
                    s.name = in.getText().toString().trim();
                    s.save(this);
                    show();
                }).show();
            return true;
        });
        m.getMenu().add(R.string.remove).setOnMenuItemClickListener(i -> {
            new AlertDialog.Builder(this).setTitle(getString(R.string.remove_title, s.title())).setMessage(R.string.remove_text)
                .setNegativeButton(R.string.cancel, null).setPositiveButton(R.string.remove, (d, w) -> {
                    s.remove(this);
                    CookieManager.getInstance().setCookie(s.origin(), "PVEAuthCookie=; Path=/; Max-Age=0; Secure");
                    WebStorage.getInstance().deleteOrigin(s.origin());
                    show();
                }).show();
            return true;
        });
        m.show();
    }

    private EditText field(int hint, String text, int type) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setText(text);
        e.setSingleLine();
        e.setInputType(InputType.TYPE_CLASS_TEXT | type);
        return e;
    }

    private LinearLayout box(View... views) {
        LinearLayout b = column();
        int m = Ui.dp(this, 20);
        b.setPadding(m, m / 2, m, 0);
        for (View v : views) b.addView(v);
        return b;
    }

    private void askAddress(String address, String name) {
        EditText a = field(R.string.address_hint, address, InputType.TYPE_TEXT_VARIATION_URI);
        EditText n = field(R.string.name_hint, name, InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        new AlertDialog.Builder(this).setTitle(R.string.add_server).setView(box(a, n)).setNegativeButton(R.string.cancel, null)
            .setPositiveButton(R.string.connect, (d, w) -> {
                Server s = Server.parse(a.getText().toString());
                if (s == null) {
                    problem(getString(R.string.bad_address), a.getText().toString(), n.getText().toString());
                    return;
                }
                s.name = n.getText().toString().trim();
                connect(s);
            }).show();
        a.requestFocus();
    }

    private void problem(String text, String address, String name) {
        if (isDestroyed()) return;
        new AlertDialog.Builder(this).setTitle(R.string.not_added).setMessage(text)
            .setPositiveButton(R.string.back, (d, w) -> askAddress(address, name)).show();
    }

    /** Looks at the node without a login: its certificate first, then whether it is Proxmox VE. */
    private void connect(Server s) {
        AlertDialog wait = new AlertDialog.Builder(this).setMessage(getString(R.string.connecting, s.authority())).setCancelable(false).show();
        new Thread(() -> {
            X509Certificate unknown = null;
            String wrong = null;
            try {
                if (!isProxmox(s)) wrong = getString(R.string.not_proxmox, s.authority());
            } catch (SSLException e) {
                // the phone doesn't know this certificate, which is usual: ask the person
                try {
                    unknown = Certs.look(s);
                } catch (IOException | GeneralSecurityException e2) {
                    wrong = getString(R.string.no_https, s.authority());
                }
            } catch (IOException | GeneralSecurityException e) {
                wrong = getString(R.string.no_answer, s.authority());
            }
            X509Certificate cert = unknown;
            String text = wrong;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                wait.dismiss();
                if (cert != null) Ui.askTrust(this, s, cert, () -> connect(s), null);
                else if (text != null) problem(text, s.authority(), s.name);
                else {
                    s.save(this);
                    open(s);
                }
            });
        }).start();
    }

    /** The list of realms answers without a login, and only Proxmox VE has it at this address. */
    private static boolean isProxmox(Server s) throws IOException, GeneralSecurityException {
        HttpsURLConnection c = Certs.open(s, s.origin() + "/api2/json/access/domains");
        try {
            if (c.getResponseCode() != 200) return false;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0 && out.size() < 1 << 20; ) out.write(b, 0, n);
            }
            JSONArray realms = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8)).getJSONArray("data");
            return realms.length() > 0 && realms.getJSONObject(0).has("realm");
        } catch (JSONException e) {
            return false;
        } finally {
            c.disconnect();
        }
    }

    private void open(Server s) {
        Server.setLast(this, s.authority());
        startActivity(new Intent(this, ServerActivity.class).setData(Uri.parse(s.origin())));
    }
}
