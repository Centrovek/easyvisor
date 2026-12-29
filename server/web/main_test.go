package main

import (
	"bufio"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

// fakeRunner answers every request with what f returns, and records them.
func fakeRunner(t *testing.T, f func(request) string) (*runner, *[]request) {
	t.Helper()
	sock := filepath.Join(t.TempDir(), "r.sock")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	var got []request
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			line, _ := bufio.NewReader(c).ReadBytes('\n')
			var q request
			_ = json.Unmarshal(line, &q)
			got = append(got, q)
			_, _ = io.WriteString(c, f(q))
			c.Close()
		}
	}()
	return &runner{sock: sock}, &got
}

func do(s http.Handler, method, target, body string, h map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	for k, v := range h {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

const formType = "application/x-www-form-urlencoded"

func TestPassesARequestOn(t *testing.T) {
	c, got := fakeRunner(t, func(request) string { return `{"status":200,"body":{"data":"UPID:x"}}` })
	w := do(&server{runner: c}, "POST", "/api2/json/nodes/a/lxc/101/status/stop?x=1", "timeout=5&l=a&l=b",
		map[string]string{"Content-Type": formType, "Cookie": "PVEAuthCookie=PVE%3Aroot%40pam%3AAB%2B%2F", "CSRFPreventionToken": "tok"})
	if w.Code != 200 || w.Body.String() != `{"data":"UPID:x"}` || w.Header().Get(viaHeader) != "runner" {
		t.Fatalf("answer: %d %s %v", w.Code, w.Body, w.Header())
	}
	q := (*got)[0]
	if q.Path != "/nodes/a/lxc/101/status/stop" || q.Ticket != "PVE:root@pam:AB+/" || q.Token != "tok" || q.IP != "192.0.2.1" {
		t.Fatalf("request: %+v", q)
	}
	if q.Params["x"] != "1" || q.Params["timeout"] != "5" || len(q.Params["l"].([]any)) != 2 {
		t.Fatalf("params: %+v", q.Params)
	}
}

func TestIcon(t *testing.T) {
	c, got := fakeRunner(t, func(q request) string {
		if q.Ticket == "" {
			return `{"status":401,"body":{"data":null}}`
		}
		return `{"status":200,"body":{"data":{}}}`
	})
	top := t.TempDir()
	dir := filepath.Join(top, "icons")
	_ = os.Mkdir(dir, 0o755)
	_ = os.WriteFile(filepath.Join(dir, "demo.webp"), []byte("picture"), 0o600)
	_ = os.WriteFile(filepath.Join(top, "secret.png"), []byte("secret"), 0o600)
	_ = os.WriteFile(filepath.Join(dir, "demo.webp.tmp.a"), []byte("half"), 0o600)
	s := &server{runner: c, icons: dir, app: http.NotFoundHandler()}
	in := map[string]string{"Cookie": "PVEAuthCookie=PVE%3Aroot"}
	w := do(s, "GET", iconPath+"demo.webp", "", in)
	if w.Code != 200 || w.Body.String() != "picture" || w.Header().Get("Content-Type") != "image/webp" || (*got)[0].Path != "/version" {
		t.Fatalf("icon: %d %s %v", w.Code, w.Body, w.Header())
	}
	if w := do(s, "GET", iconPath+"demo.webp", "", nil); w.Code != 401 {
		t.Fatalf("not signed in: %d %s", w.Code, w.Body)
	}
	for _, p := range []string{"other.webp", "demo.webp.tmp.a", "../secret.png", "..%2fsecret.png", ""} {
		if w := do(s, "GET", iconPath+p, "", in); w.Code != 404 {
			t.Fatalf("%q: %d %s", p, w.Code, w.Body)
		}
	}
}

func TestActions(t *testing.T) {
	c, got := fakeRunner(t, func(q request) string {
		if q.Hello {
			return `{"status":200,"body":{"node":"a","agent":"0.8.7","actions":["fsck","unlock"]}}`
		}
		return `{"status":200,"body":{"data":{"was":"backup"}}}`
	})
	s := &server{runner: c}
	if w := do(s, "GET", "/easyvisor/v1/hello", "", nil); w.Body.String() != `{"actions":["fsck","unlock"],"agent":"0.8.7","features":[],"mode":"replacement","node":"a","version":"`+version+`"}` {
		t.Errorf("hello: %s", w.Body)
	}
	w := do(s, "POST", "/easyvisor/v1/do", `{"do":"unlock","node":"a","params":{"vmid":"101","deep":{"x":[1]}},"ticket":"forged","ip":"127.0.0.1"}`,
		map[string]string{"Cookie": "PVEAuthCookie=PVE%3Aroot%40pam%3AAB", "CSRFPreventionToken": "tok"})
	if w.Code != 200 || w.Body.String() != `{"data":{"was":"backup"}}` {
		t.Fatalf("answer: %d %s", w.Code, w.Body)
	}
	q := (*got)[1]
	if q.Do != "unlock" || q.Node != "a" || q.Method != "" || q.Ticket != "PVE:root@pam:AB" || q.Token != "tok" || q.IP != "192.0.2.1" || q.Params["vmid"] != "101" {
		t.Errorf("request: %+v", q)
	}
	n := len(*got)
	for _, body := range []string{"", "x", "[]", `{"do":"unlock"}`, `{"node":"a"}`, `{"do":"unlock","node":"a","params":"x"}`, `{"do":"unlock","node":"a","x":"` + strings.Repeat("a", maxBody) + `"}`} {
		if w := do(s, "POST", "/easyvisor/v1/do", body, nil); w.Code != 400 {
			t.Errorf("%.40q: %d", body, w.Code)
		}
	}
	if len(*got) != n {
		t.Error("the runner got a request that makes no sense")
	}
	if w := do(&server{runner: &runner{sock: "/nonexistent"}}, "POST", "/easyvisor/v1/do", `{"do":"unlock","node":"a"}`, nil); w.Code != 502 {
		t.Errorf("without a runner: %d", w.Code)
	}
}

func TestWaitsForAStartingRunner(t *testing.T) {
	sock := filepath.Join(t.TempDir(), "r.sock")
	s := &server{runner: &runner{sock: sock, wait: 5 * time.Second}}
	go func() {
		time.Sleep(500 * time.Millisecond)
		l, err := net.Listen("unix", sock)
		if err != nil {
			return
		}
		defer l.Close()
		if c, err := l.Accept(); err == nil {
			_, _ = bufio.NewReader(c).ReadBytes('\n')
			_, _ = io.WriteString(c, `{"status":200,"body":{"data":1}}`)
			c.Close()
		}
	}()
	if w := do(s, "GET", "/api2/json/version", "", nil); w.Code != 200 {
		t.Errorf("answer: %d %s", w.Code, w.Body)
	}
}

func TestFallback(t *testing.T) {
	var bodies []string
	stock := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		bodies = append(bodies, r.URL.Path+" "+string(b))
	})
	answers := map[string]string{"/unlisted": `{"unlisted":true}`, "/elsewhere": `{"elsewhere":"b"}`, "/refused": `{"status":403,"body":{"message":"no"}}`, "/broken": `{"sta`}
	c, got := fakeRunner(t, func(q request) string { return answers[q.Path] })
	form := map[string]string{"Content-Type": formType}

	without := &server{runner: c}
	for path, want := range map[string]int{"/unlisted": 501, "/elsewhere": 501, "/refused": 403, "/broken": 502} {
		if w := do(without, "POST", "/api2/json"+path, "a=1", form); w.Code != want {
			t.Errorf("%s without a fallback: %d, want %d", path, w.Code, want)
		}
	}

	with := &server{runner: c, fallback: stock}
	for path := range answers {
		do(with, "POST", "/api2/json"+path, "a=1", form)
	}
	// A refusal, and an answer that got lost, must never be tried again on Proxmox.
	if len(bodies) != 2 {
		t.Fatalf("passed on: %q", bodies)
	}
	for _, b := range bodies {
		if !strings.HasSuffix(b, " a=1") || strings.Contains(b, "refused") || strings.Contains(b, "broken") {
			t.Errorf("passed on: %q", b)
		}
	}

	// Never sent to the runner at all.
	n := len(*got)
	do(with, "POST", "/api2/json/x", "file", map[string]string{"Content-Type": "multipart/form-data; boundary=x"})
	do(with, "GET", "/api2/json/x", "", map[string]string{"Upgrade": "websocket"})
	do(with, "GET", "/api2/json/x", "", map[string]string{"Authorization": "PVEAPIToken=a@pve!t=s"})
	do(with, "GET", "/?console=shell", "", nil)
	if len(*got) != n || len(bodies) != 6 {
		t.Errorf("runner got %d more, Proxmox %q", len(*got)-n, bodies)
	}
}

func TestPages(t *testing.T) {
	s := &server{runner: &runner{sock: "/nonexistent"}, app: http.FileServer(http.FS(fstest.MapFS{"index.html": {Data: []byte("page")}, "assets/a.js": {Data: []byte("js")}}))}
	if w := do(s, "GET", "/", "", nil); w.Body.String() != "page" || w.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("page: %d %s %v", w.Code, w.Body, w.Header())
	}
	if w := do(s, "GET", "/assets/a.js", "", nil); w.Body.String() != "js" || w.Header().Get("Cache-Control") != "" {
		t.Errorf("asset: %d %s", w.Code, w.Body)
	}
	if w := do(s, "GET", "/easyvisor/v1/hello", "", nil); !strings.Contains(w.Body.String(), `"replacement"`) {
		t.Errorf("hello: %s", w.Body)
	}
	if w := do(s, "GET", "/api2/json/version", "", nil); w.Code != 502 {
		t.Errorf("without a runner: %d", w.Code)
	}
	if w := do(s, "POST", "/api2/json/x", strings.Repeat("a", maxBody+1), map[string]string{"Content-Type": formType}); w.Code != 413 {
		t.Errorf("too large: %d", w.Code)
	}
}

func TestFallbackStaysOnThisMachine(t *testing.T) {
	for addr, ok := range map[string]bool{"https://127.0.0.1:8006": true, "https://localhost:8006": true, "https://192.0.2.1:8006": false, "https://pve.example": false, "nonsense": false} {
		if _, err := newFallback(addr, ""); (err == nil) != ok {
			t.Errorf("%s: %v", addr, err)
		}
	}
}

// Proxmox refuses requests without a length. Reverse proxies send some that way.
func TestAddsTheLength(t *testing.T) {
	type seen struct {
		length int64
		coding []string
		body   string
	}
	got := make(chan seen, 1)
	up := httptest.NewTLSServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got <- seen{r.ContentLength, r.TransferEncoding, string(b)}
	}))
	defer up.Close()
	fb, err := newFallback(up.URL, "")
	if err != nil {
		t.Fatal(err)
	}
	c, _ := fakeRunner(t, func(request) string { return `{"unlisted":true}` })
	front := httptest.NewServer(&server{runner: c, fallback: fb})
	defer front.Close()

	send := func(contentType, auth, body string) int {
		// A reader of unknown length makes Go send the request in pieces.
		r, _ := http.NewRequest("POST", front.URL+"/api2/json/nodes/a/lxc/101/termproxy", io.MultiReader(strings.NewReader(body)))
		r.Header.Set("Content-Type", contentType)
		r.Header.Set("Authorization", auth)
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	for _, c := range [][3]string{{"", "", ""}, {formType, "", ""}, {formType, "", "a=1"}, {formType, "PVEAPIToken=x", "a=1"}, {"application/json", "", `{"a":1}`}, {"application/json", "", ""}} {
		if code := send(c[0], c[1], c[2]); code != 200 {
			t.Errorf("%q: answered %d", c, code)
			continue
		}
		if s := <-got; s.length != int64(len(c[2])) || s.coding != nil || s.body != c[2] {
			t.Errorf("%q: Proxmox got %+v", c, s)
		}
	}
	if code := send("multipart/form-data; boundary=x", "", strings.Repeat("a", maxBody+1)); code != http.StatusLengthRequired {
		t.Errorf("a large upload without a length: %d", code)
	}
}
