package com.centrovek.easyvisor;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Insets;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.widget.TextView;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.text.DateFormat;

/** Small pieces both screens use. */
final class Ui {
    private Ui() {}

    static int dp(Context c, int n) {
        return Math.round(n * c.getResources().getDisplayMetrics().density);
    }

    static TextView text(Context c, String s, int size, int color) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(c.getColor(color));
        return t;
    }

    static GradientDrawable card(Context c) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(c.getColor(R.color.panel));
        d.setStroke(dp(c, 1), c.getColor(R.color.line));
        d.setCornerRadius(dp(c, 10));
        return d;
    }

    /** Apps draw under the status bar, the navigation bar and the keyboard: keep what is on screen out from under them. */
    static void keepClearOfBars(View v) {
        v.setOnApplyWindowInsetsListener((x, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                x.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            return oldInsets(x, in);
        });
    }

    @SuppressWarnings("deprecation")
    private static WindowInsets oldInsets(View v, WindowInsets in) {
        v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
        return in.consumeSystemWindowInsets();
    }

    /** Shows a node's certificate and asks whether it is the right one. Accepting it keeps it, then runs `then`. */
    static void askTrust(Activity a, Server s, X509Certificate cert, Runnable then, Runnable no) {
        String print;
        try {
            print = Certs.fingerprint(cert);
        } catch (CertificateException e) {
            return;
        }
        boolean changed = !s.pin.isEmpty();
        String until = DateFormat.getDateInstance().format(cert.getNotAfter());
        // 16 pairs a line are too many for a phone; 8 are easy to compare
        String lines = print.replaceAll("((?:..:){8})", "$1\n");
        String text = a.getString(changed ? R.string.changed_text : R.string.trust_text, s.host) + "\n\n" + lines + "\n\n" + a.getString(R.string.cert_until, until);
        AlertDialog d = new AlertDialog.Builder(a).setTitle(changed ? R.string.changed_title : R.string.trust_title).setMessage(text).setCancelable(false)
            .setNegativeButton(R.string.cancel, (x, w) -> { if (no != null) no.run(); })
            .setPositiveButton(R.string.trust, (x, w) -> {
                s.pin = print;
                then.run();
            }).create();
        d.show();
        TextView body = d.findViewById(android.R.id.message);
        if (body != null) body.setTextIsSelectable(true);
    }
}
