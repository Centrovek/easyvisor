package com.centrovek.easyvisor;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/** A Proxmox VE node the app connects to, and the list of them. Never a password: only the web view holds the login. */
final class Server {
    static final int PORT = 8006;

    final String host;
    final int port;
    String name;
    /** SHA-256 of the certificate the person accepted; empty when the phone trusts the node's certificate by itself. */
    String pin;

    Server(String name, String host, int port, String pin) {
        this.name = name;
        this.host = host;
        this.port = port;
        this.pin = pin;
    }

    /** From what the person typed: "10.0.0.10", "pve1.lan:443", "https://pve1.lan:8006/#v1". Null when it isn't an address. */
    static Server parse(String typed) {
        String t = typed.trim();
        if (t.isEmpty() || t.regionMatches(true, 0, "http://", 0, 7)) return null;
        boolean link = t.regionMatches(true, 0, "https://", 0, 8);
        // a bare IPv6 address has several colons and no brackets
        if (!link && t.indexOf(':') != t.lastIndexOf(':') && !t.startsWith("[")) t = "[" + t + "]";
        Uri u = Uri.parse(link ? t : "https://" + t);
        String h = u.getHost();
        if (h != null && h.startsWith("[")) h = h.substring(1, h.length() - 1);
        if (h == null || !h.matches("[A-Za-z0-9._:-]+") || u.getUserInfo() != null) return null;
        int p = u.getPort();
        if (p == 0 || p > 65535) return null;
        return new Server("", h.toLowerCase(java.util.Locale.ROOT), p < 0 ? PORT : p, "");
    }

    /** As it stands in an address: without the port when it is the usual one, as browsers do. */
    String authority() {
        String h = host.contains(":") ? "[" + host + "]" : host;
        return port == 443 ? h : h + ":" + port;
    }

    String origin() {
        return "https://" + authority();
    }

    /** Whether an address is on this server, the port included. */
    boolean owns(Uri u) {
        return u != null && "https".equals(u.getScheme()) && sameHost(u) && (u.getPort() < 0 ? 443 : u.getPort()) == port;
    }

    boolean sameHost(Uri u) {
        String h = u.getHost();
        return h != null && h.replaceAll("[\\[\\]]", "").equalsIgnoreCase(host);
    }

    String title() {
        return name.isEmpty() ? host : name;
    }

    // ---- the list, kept on this phone

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("servers", Context.MODE_PRIVATE);
    }

    static List<Server> all(Context c) {
        List<Server> l = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(prefs(c).getString("list", "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                l.add(new Server(o.getString("name"), o.getString("host"), o.getInt("port"), o.getString("pin")));
            }
        } catch (JSONException e) {
            // unreadable: start over
        }
        return l;
    }

    static Server find(Context c, String authority) {
        for (Server s : all(c)) if (s.authority().equals(authority)) return s;
        return null;
    }

    /** Adds this server, or replaces the one with the same address. */
    void save(Context c) {
        List<Server> l = all(c);
        int at = -1;
        for (int i = 0; i < l.size(); i++) if (l.get(i).authority().equals(authority())) at = i;
        if (at < 0) l.add(this);
        else l.set(at, this);
        write(c, l);
    }

    void remove(Context c) {
        List<Server> l = all(c);
        l.removeIf(s -> s.authority().equals(authority()));
        write(c, l);
    }

    private static void write(Context c, List<Server> l) {
        JSONArray a = new JSONArray();
        try {
            for (Server s : l) a.put(new JSONObject().put("name", s.name).put("host", s.host).put("port", s.port).put("pin", s.pin));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        prefs(c).edit().putString("list", a.toString()).apply();
    }

    /** The server to open when the app starts. */
    static String last(Context c) {
        return prefs(c).getString("last", "");
    }

    static void setLast(Context c, String authority) {
        prefs(c).edit().putString("last", authority).apply();
    }
}
