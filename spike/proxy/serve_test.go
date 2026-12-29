package main

import (
	"compress/gzip"
	"crypto/x509"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestAppFiles(t *testing.T) {
	dir := t.TempDir()
	js := strings.Repeat("let a = 1;\n", 1000)
	_ = os.Mkdir(filepath.Join(dir, "assets"), 0o755)
	_ = os.WriteFile(filepath.Join(dir, "assets", "index-abc.js"), []byte(js), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html></html>"), 0o644)
	get := func(path, accept string) *http.Response {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("Accept-Encoding", accept)
		w := httptest.NewRecorder()
		appFiles(dir).ServeHTTP(w, r)
		return w.Result()
	}

	r := get("/assets/index-abc.js", "gzip, br")
	if r.Header.Get("Content-Encoding") != "gzip" || r.Header.Get("Content-Length") != "" || !strings.Contains(r.Header.Get("Cache-Control"), "immutable") {
		t.Errorf("script: headers %v", r.Header)
	}
	gz, err := gzip.NewReader(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := io.ReadAll(gz); string(b) != js {
		t.Error("script: not the same after unpacking")
	}
	for _, accept := range []string{"", "gzip;q=0", "br"} {
		r = get("/assets/index-abc.js", accept)
		if b, _ := io.ReadAll(r.Body); r.Header.Get("Content-Encoding") != "" || string(b) != js {
			t.Errorf("Accept-Encoding %q: compressed anyway", accept)
		}
	}
	if r = get("/", "gzip"); r.StatusCode != 200 || r.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("page: %d %v", r.StatusCode, r.Header)
	}
	if r = get("/assets/gone.js", "gzip"); r.StatusCode != 404 || r.Header.Get("Cache-Control") == "public, max-age=31536000, immutable" || r.Header.Get("Content-Encoding") != "" {
		t.Errorf("missing file: %d %v", r.StatusCode, r.Header)
	}
}

func TestCertLoader(t *testing.T) {
	dir := t.TempDir()
	c := &certLoader{certFile: filepath.Join(dir, "c.pem"), keyFile: filepath.Join(dir, "k.pem")}
	if _, err := c.get(nil); err == nil {
		t.Fatal("no certificate, but no error")
	}
	put := func(at time.Time) []byte {
		pair, err := selfSignedCert()
		if err != nil {
			t.Fatal(err)
		}
		key, _ := x509.MarshalPKCS8PrivateKey(pair.PrivateKey)
		_ = os.WriteFile(c.certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: pair.Certificate[0]}), 0o600)
		_ = os.WriteFile(c.keyFile, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: key}), 0o600)
		_ = os.Chtimes(c.certFile, at, at)
		return pair.Certificate[0]
	}
	is := func(want []byte, what string) {
		t.Helper()
		c.looked = time.Time{} // as if a minute had passed
		got, err := c.get(nil)
		if err != nil || string(got.Certificate[0]) != string(want) {
			t.Errorf("%s: wrong certificate (%v)", what, err)
		}
	}
	now := time.Now()
	first := put(now.Add(-time.Hour))
	is(first, "first")
	second := put(now)
	is(second, "renewed")
	_ = os.WriteFile(c.certFile, []byte("half"), 0o600)
	is(second, "broken file")
}

func TestThemesAllowed(t *testing.T) {
	answer := ""
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, answer) }))
	defer up.Close()
	u, _ := url.Parse(up.URL)
	s := newThemes(t.TempDir(), u, false)
	r := httptest.NewRequest(http.MethodPut, "/easyvisor/v1/themes/x", nil)
	r.Header.Set("CSRFPreventionToken", "x")
	r.AddCookie(&http.Cookie{Name: "PVEAuthCookie", Value: "x"})
	for body, want := range map[string]int{
		`{"data":{"/":{"Sys.Modify":1}}}`: 0,
		`{"data":{"/":{"Sys.Modify":0}}}`: 0, // on / itself, not passed down
		`{"data":{"/":{"Sys.Audit":1}}}`:  http.StatusForbidden,
		`{"data":{}}`:                     http.StatusForbidden,
	} {
		answer = body
		if _, code := s.allowed(r); code != want {
			t.Errorf("%s: got %d, want %d", body, code, want)
		}
	}
}

func TestThemesCors(t *testing.T) {
	s := &themes{}
	for _, c := range []struct {
		host, origin string
		ok           bool
	}{
		{"pve.example.com:8010", "https://pve.example.com:8006", true},
		{"[2001:db8::1]:8010", "https://[2001:db8::1]:8006", true},
		{"[2001:db8::1]:8010", "https://[2001:db8::2]:8006", false},
		{"pve.example.com:8010", "https://evil.example.com", false},
		{"pve.example.com:8010", "http://pve.example.com:8006", false},
	} {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Host = c.host
		r.Header.Set("Origin", c.origin)
		w := httptest.NewRecorder()
		s.cors(w, r)
		if got := w.Header().Get("Access-Control-Allow-Origin") != ""; got != c.ok {
			t.Errorf("%s from %s: allowed %v, want %v", c.host, c.origin, got, c.ok)
		}
	}
}
