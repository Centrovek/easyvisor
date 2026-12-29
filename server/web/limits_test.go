package main

import (
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func limitsFrom(t *testing.T, text string) (*limits, error) {
	t.Helper()
	f := filepath.Join(t.TempDir(), "pveproxy")
	if err := os.WriteFile(f, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	return readLimits(f)
}

func TestLimits(t *testing.T) {
	for _, c := range []struct {
		text, in, out string // out: addresses that must be refused
	}{
		{"", "192.0.2.1 2001:db8::1", ""},
		{"ALLOW_FROM=\"10.0.0.1-10.0.0.5,192.168.0.0/22\"\nDENY_FROM=\"all\"\nPOLICY=\"allow\"\n", "10.0.0.1 10.0.0.5 192.168.3.255 ::ffff:10.0.0.2", "10.0.0.6 192.168.4.0 2001:db8::1"},
		{"ALLOW_FROM='192.0.2.7'\nPOLICY=deny\n", "192.0.2.7", "192.0.2.8 ::1"},
		{"DENY_FROM=2001:db8::/32,192.0.2.9\n", "192.0.2.8 2001:db9::1", "2001:db8:ffff::1 192.0.2.9"},
		{"NET=10.1.0.0/16\nALLOW_FROM=$NET\nPOLICY=deny\necho noise\n", "10.1.2.3", "10.2.0.0"},
	} {
		l, err := limitsFrom(t, c.text)
		if err != nil {
			t.Errorf("%q: %v", c.text, err)
			continue
		}
		for _, ip := range strings.Fields(c.in) {
			if !l.allows(net.JoinHostPort(ip, "1234")) {
				t.Errorf("%q refuses %s", c.text, ip)
			}
		}
		for _, ip := range strings.Fields(c.out) {
			if l.allows(net.JoinHostPort(ip, "1234")) {
				t.Errorf("%q lets %s in", c.text, ip)
			}
		}
	}
	for _, bad := range []string{"ALLOW_FROM=lan", "DENY_FROM=10.0.0.1/8", "ALLOW_FROM=10.0.0.5-10.0.0.1", "POLICY=maybe", "ALLOW_FROM=10.0.0.1,,", "exit 3"} {
		if _, err := limitsFrom(t, bad); err == nil {
			t.Errorf("%q is accepted", bad)
		}
	}
	if l, err := readLimits("/nonexistent"); err != nil || !l.allows("192.0.2.1:1") {
		t.Errorf("without the file: %v", err)
	}
}

func TestLimitedListener(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	lim, _ := newLimits(map[string]string{"DENY_FROM": "127.0.0.1"})
	srv := &http.Server{Handler: http.NotFoundHandler()}
	go func() { _ = srv.Serve(limitedListener{l, lim}) }()
	defer srv.Close()
	if r, err := http.Get("http://" + l.Addr().String()); err == nil {
		t.Errorf("answered %d", r.StatusCode)
	}
}

func TestRealIPHeader(t *testing.T) {
	var got http.Header
	up := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { got = r.Header }))
	defer up.Close()
	f, err := newFallback(up.URL, "X-Real-IP")
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/x", nil)
	r.Header["X-Real-Ip"] = []string{"203.0.113.1"}
	r.Header["x_real_ip"] = []string{"203.0.113.2"}
	f.ServeHTTP(httptest.NewRecorder(), r)
	if v := got.Values("X-Real-IP"); len(v) != 1 || v[0] != "192.0.2.1" {
		t.Errorf("X-Real-IP: %q", v)
	}
	if _, ok := got["X_real_ip"]; ok || len(got["x_real_ip"]) > 0 {
		t.Errorf("passed on: %v", got)
	}
}

func TestPatientBody(t *testing.T) {
	result := make(chan error, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, err := io.ReadAll(&patientBody{r.Body, http.NewResponseController(w), 200 * time.Millisecond})
		result <- err
	}))
	defer srv.Close()
	send := func(parts int) error {
		c, err := net.Dial("tcp", srv.Listener.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		_, _ = io.WriteString(c, "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 4\r\n\r\n")
		for range parts {
			time.Sleep(100 * time.Millisecond)
			_, _ = io.WriteString(c, "a")
		}
		return <-result
	}
	if err := send(4); err != nil {
		t.Errorf("a slow sender that goes on: %v", err)
	}
	if err := send(1); !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Errorf("a sender that stops: %v", err)
	}
}
