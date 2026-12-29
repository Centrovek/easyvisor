package com.centrovek.easyvisor;

import android.annotation.SuppressLint;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Trusting a node. Proxmox signs its own certificates, which no phone knows, so the person compares the
 * fingerprint once and from then on exactly that certificate is accepted, for that node only.
 */
final class Certs {
    static final int WAIT = 10000;

    private Certs() {}

    /** SHA-256 as Proxmox shows it: "AB:CD:…". */
    static String fingerprint(X509Certificate c) throws CertificateException {
        try {
            StringBuilder b = new StringBuilder();
            for (byte x : MessageDigest.getInstance("SHA-256").digest(c.getEncoded())) b.append(b.length() > 0 ? ":" : "").append(String.format("%02X", x));
            return b.toString();
        } catch (GeneralSecurityException e) {
            throw new CertificateException(e);
        }
    }

    /** The certificate a node shows. Only looks: nothing is sent over this connection. */
    static X509Certificate look(Server s) throws IOException, GeneralSecurityException {
        X509Certificate[] seen = new X509Certificate[1];
        SSLContext any = context(c -> seen[0] = c);
        try (Socket plain = new Socket()) {
            plain.connect(new InetSocketAddress(s.host, s.port), WAIT);
            plain.setSoTimeout(WAIT);
            try (SSLSocket tls = (SSLSocket) any.getSocketFactory().createSocket(plain, s.host, s.port, true)) {
                tls.startHandshake();
            }
        }
        return seen[0];
    }

    /** A connection to a node: the certificate has to be the accepted one, or without one, pass the phone's own checks. */
    static HttpsURLConnection open(Server s, String url) throws IOException, GeneralSecurityException {
        HttpsURLConnection c = (HttpsURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(WAIT);
        c.setReadTimeout(60000);
        c.setInstanceFollowRedirects(false);
        if (!s.pin.isEmpty()) {
            c.setSSLSocketFactory(context(x -> {
                if (!fingerprint(x).equals(s.pin)) throw new CertificateException("another certificate than the accepted one");
            }).getSocketFactory());
            // the accepted certificate says who it is, whatever name it carries
            c.setHostnameVerifier((h, session) -> h.replaceAll("[\\[\\]]", "").equalsIgnoreCase(s.host));
        }
        return c;
    }

    private interface Check {
        void of(X509Certificate c) throws CertificateException;
    }

    private static SSLContext context(Check check) throws GeneralSecurityException {
        SSLContext c = SSLContext.getInstance("TLS");
        c.init(null, new TrustManager[] {manager(check)}, null);
        return c;
    }

    @SuppressLint("CustomX509TrustManager")
    private static X509TrustManager manager(Check check) {
        return new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException {
                throw new CertificateException();
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                check.of(chain[0]);
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        };
    }
}
