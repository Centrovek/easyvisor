package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestInject(t *testing.T) {
	cases := []struct {
		name, in, want string
	}{
		{"before head", "<html><head><title>x</title></head><body></body></html>",
			"<html><head><title>x</title>" + injection + "</head><body></body></html>"},
		{"uppercase head", "<HEAD></HEAD>", "<HEAD>" + injection + "</HEAD>"},
		{"no head left alone", "<html><body></body></html>", "<html><body></body></html>"},
	}
	for _, c := range cases {
		if got := string(inject([]byte(c.in))); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

func TestIsUIPage(t *testing.T) {
	cases := map[string]bool{
		"/":                                true,
		"/?console=shell&xtermjs=1&vmid=0": false,
		"/?console=kvm&novnc=1&vmid=100":   false,
		"/api2/json/version":               false,
		"/pve2/js/pvemanagerlib.js":        false,
	}
	for target, want := range cases {
		if got := isUIPage(httptest.NewRequest(http.MethodGet, target, nil)); got != want {
			t.Errorf("%s: got %v, want %v", target, got, want)
		}
	}
}

func TestInjectOnlyOnce(t *testing.T) {
	got := string(inject([]byte("<head></head><head></head>")))
	if strings.Count(got, injection) != 1 {
		t.Errorf("injected %d times, want 1", strings.Count(got, injection))
	}
}

func TestIsLoopback(t *testing.T) {
	for addr, want := range map[string]bool{
		"127.0.0.1:8010": true, "localhost:8010": true, "[::1]:8010": true,
		"0.0.0.0:8010": false, ":8010": false, "192.0.2.5:8010": false,
	} {
		if got := isLoopback(addr); got != want {
			t.Errorf("isLoopback(%q) = %v, want %v", addr, got, want)
		}
	}
}

func TestInjectConsole(t *testing.T) {
	got := string(injectConsole([]byte("<html><head>\n<title>x</title></head></html>")))
	want := "<html><head>" + consoleInjection + "\n<title>x</title></head></html>"
	if got != want {
		t.Errorf("injectConsole = %q, want %q", got, want)
	}
	if string(injectConsole([]byte("no head"))) != "no head" {
		t.Error("page without <head> should be unchanged")
	}
}

func TestCheckTheme(t *testing.T) {
	ok := []string{
		`{"name":"Light","tokens":{"bg":"#fff","font":"system-ui, sans-serif"}}`,
		`{"name":"x","description":"d","tokens":{}}`,
	}
	for _, s := range ok {
		if _, err := checkTheme([]byte(s)); err != nil {
			t.Errorf("%s: %v", s, err)
		}
	}
	bad := []string{
		`{"name":"","tokens":{}}`,
		`{"name":"x","tokens":{"bg":"red;}</style><script>"}}`,
		`{"name":"x","tokens":{"BG":"#fff"}}`,
		`{"name":"x","tokens":{},"extra":1}`,
		`not json`,
	}
	for _, s := range bad {
		if _, err := checkTheme([]byte(s)); err == nil {
			t.Errorf("accepted %s", s)
		}
	}
}
