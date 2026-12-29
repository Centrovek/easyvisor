// Command easyvisor-web is the dedicated Easyvisor web server.
//
// People open it instead of the Proxmox web interface. It serves Easyvisor's
// pages and answers the same /api2/json addresses as Proxmox, so the pages work
// unchanged. The answers come from easyvisor-runner, which runs Proxmox's own
// code on this node, not from Proxmox's API service.
//
// This part faces the network, so it runs as www-data and decides nothing: it
// passes the user's ticket on, and the runner has Proxmox's code check it.
package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// version is set when the package is built.
var version = "0.0.0-dev"

const (
	maxBody    = 512 << 10 // a request the runner takes; uploads never go there
	runnerWait = 90 * time.Second
	actionWait = 200 * time.Second // the pages wait up to 180 seconds for the slowest
	// Proxmox answers a refused login this late, against guessing passwords.
	refusedDelay = 3 * time.Second
	// A sender that goes quiet for this long is cut off.
	bodyWait = time.Minute
	// The runner takes a few seconds to load Proxmox's code when it starts.
	startWait = 10 * time.Second
)

func main() {
	listen := flag.String("listen", "127.0.0.1:8011", "address to listen on")
	runnerSock := flag.String("runner", "/run/easyvisor-web/runner.sock", "socket of easyvisor-runner")
	appDir := flag.String("app", "/opt/easyvisor/web", "Easyvisor's pages: the client's web build (client/dist/web)")
	certDir := flag.String("node-certs", "", "folder with the node's certificates, /etc/pve/local; uses the same one as Proxmox's web service")
	certFile := flag.String("tls-cert", "", "TLS certificate file (PEM); on a node, /etc/pve/local/pve-ssl.pem")
	keyFile := flag.String("tls-key", "", "TLS key file (PEM); on a node, /etc/pve/local/pve-ssl.key")
	limitsFile := flag.String("limits", "/etc/default/pveproxy", "Proxmox's settings for who may connect (ALLOW_FROM, DENY_FROM, POLICY)")
	icons := flag.String("icons", "/etc/pve/easyvisor/icons", "where installing a community script keeps the app's icon")
	fallback := flag.String("fallback", "", "Proxmox's own web address on this node, https://127.0.0.1:8006, for what the runner can't do yet; empty to refuse it")
	flag.Parse()
	if *listen == "" {
		*listen = ":8011" // set to nothing in /etc/default/easyvisor
	}

	lim, err := readLimits(*limitsFile)
	if err != nil {
		log.Fatal(err)
	}
	s := &server{runner: &runner{sock: *runnerSock, wait: startWait}, app: http.FileServer(http.Dir(*appDir)), delay: refusedDelay, icons: *icons}
	if *fallback != "" {
		p, err := newFallback(*fallback, lim.realIPHeader)
		if err != nil {
			log.Fatal(err)
		}
		s.fallback = p
	}
	srv := &http.Server{Addr: *listen, Handler: s, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute,
		TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12}}
	var pairs [][2]string
	if *certFile != "" || *keyFile != "" {
		pairs = [][2]string{{*certFile, *keyFile}}
	} else if *certDir != "" {
		pairs = nodeCerts(*certDir)
	}
	if pairs == nil && !isLoopback(*listen) {
		log.Fatal("plain HTTP is only allowed on 127.0.0.1 or localhost; use -node-certs, or -tls-cert and -tls-key")
	}
	l, err := net.Listen("tcp", *listen)
	if err != nil {
		log.Fatal(err)
	}
	l = limitedListener{l, lim}
	if pairs != nil {
		c := &certs{pairs: pairs, every: 10 * time.Second}
		if err := c.load(); err != nil {
			log.Fatal(err)
		}
		srv.TLSConfig.GetCertificate = c.get
		log.Printf("Easyvisor web %s: https://%s", version, *listen)
		log.Fatal(srv.ServeTLS(l, "", ""))
	}
	log.Printf("Easyvisor web %s (plain HTTP, for development): http://%s", version, *listen)
	log.Fatal(srv.Serve(l))
}

// newFallback passes requests to Proxmox's own web service, unchanged. Only on
// this machine: its certificate is usually self-signed and isn't checked.
func newFallback(addr, realIPHeader string) (http.Handler, error) {
	u, err := url.Parse(addr)
	if err != nil || u.Host == "" {
		return nil, fmt.Errorf("bad -fallback address %q", addr)
	}
	if h := u.Hostname(); h != "localhost" && !net.ParseIP(h).IsLoopback() {
		return nil, fmt.Errorf("-fallback must be on this machine, not %q", h)
	}
	return &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(u)
			r.Out.Host = u.Host
			ip, _, _ := net.SplitHostPort(r.In.RemoteAddr)
			setRealIP(r.Out.Header, realIPHeader, ip)
		},
		ModifyResponse: func(r *http.Response) error {
			r.Header.Set(viaHeader, "proxmox")
			return nil
		},
		Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}, //nolint:gosec // loopback only, checked above
	}, nil
}

// ---- Requests -------------------------------------------------------------------

// viaHeader says who answered: "runner", or "proxmox" for the fallback.
const viaHeader = "X-Easyvisor-Via"

type server struct {
	runner   *runner
	app      http.Handler
	fallback http.Handler // nil: refuse what the runner can't do
	delay    time.Duration
	icons    string
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	if r.Body != nil && r.Body != http.NoBody {
		r.Body = &patientBody{r.Body, http.NewResponseController(w), bodyWait}
	}
	path, isAPI := strings.CutPrefix(r.URL.Path, "/api2/json/")
	switch {
	case r.URL.Path == "/easyvisor/v1/hello" && r.Method == http.MethodGet:
		s.hello(w, r)
	case r.URL.Path == "/easyvisor/v1/do" && r.Method == http.MethodPost:
		s.action(w, r)
	case strings.HasPrefix(r.URL.Path, iconPath) && r.Method == http.MethodGet:
		s.icon(w, r)
	case isAPI:
		s.api(w, r, "/"+path)
	case s.isStock(r):
		s.fallback.ServeHTTP(w, r)
	case r.Method == http.MethodGet || r.Method == http.MethodHead:
		// Names of built files change with their contents; the page that names them must not be kept.
		if !strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "no-cache")
		}
		s.app.ServeHTTP(w, r)
	default:
		refuse(w, http.StatusMethodNotAllowed, "Easyvisor only serves pages here.")
	}
}

// isStock reports whether a request is for Proxmox's console pages and the
// files they load, which the dock shows until Easyvisor has its own.
func (s *server) isStock(r *http.Request) bool {
	if s.fallback == nil {
		return false
	}
	if r.URL.Path == "/" && r.URL.Query().Has("console") {
		return true
	}
	for _, p := range []string{"/api2/", "/pve2/", "/novnc/", "/xtermjs/", "/proxmoxlib.js", "/pwt/"} {
		if strings.HasPrefix(r.URL.Path, p) {
			return true
		}
	}
	return false
}

func (s *server) api(w http.ResponseWriter, r *http.Request, path string) {
	q, ok, bad := fromHTTP(r, path)
	if bad != 0 {
		refuse(w, bad, "That request is too large, or didn't arrive whole.")
		return
	}
	if ok {
		a, err := s.runner.ask(r.Context(), q, runnerWait)
		if err != nil {
			// Not passed on to the fallback: a change may already have been made.
			noAnswer(w, r.Method+" "+path, err)
			return
		}
		if a.Status != 0 {
			s.pass(w, r, a)
			return
		}
		if a.Elsewhere != "" && s.fallback == nil {
			refuse(w, http.StatusNotImplemented, "That is on "+a.Elsewhere+", and Easyvisor's web server can't reach other nodes yet.")
			return
		}
	}
	if s.fallback == nil {
		refuse(w, http.StatusNotImplemented, "Easyvisor's web server can't do that yet.")
		return
	}
	if bad := setLength(r); bad != 0 {
		refuse(w, bad, "That request didn't say how long it is, which Proxmox needs for one this large.")
		return
	}
	s.fallback.ServeHTTP(w, r)
}

// pass sends the runner's answer to the browser, a refused login after a moment.
func (s *server) pass(w http.ResponseWriter, r *http.Request, a *answer) {
	if a.Status == http.StatusUnauthorized {
		select {
		case <-time.After(s.delay):
		case <-r.Context().Done():
			return
		}
	}
	w.Header().Set(viaHeader, "runner")
	replyRaw(w, a.Status, a.Body)
}

func noAnswer(w http.ResponseWriter, what string, err error) {
	log.Printf("runner: %s: %v", what, err)
	refuse(w, http.StatusBadGateway, "Easyvisor's runner gave no answer. Check easyvisor-runner on the node.")
}

// hello says what this server is and what it does besides Proxmox's own calls.
// It needs no login, so it holds nothing that Proxmox's sign-in page doesn't show.
func (s *server) hello(w http.ResponseWriter, r *http.Request) {
	out := map[string]any{"mode": "replacement", "version": version, "features": []string{}}
	a, err := s.runner.ask(r.Context(), request{Hello: true}, runnerWait)
	if err != nil {
		log.Printf("runner: hello: %v", err)
	} else if a.Status == http.StatusOK {
		var more struct {
			Node    string   `json:"node"`
			Agent   *string  `json:"agent"`
			Actions []string `json:"actions"`
		}
		if json.Unmarshal(a.Body, &more) == nil && more.Agent != nil {
			out["node"], out["agent"], out["actions"] = more.Node, *more.Agent, more.Actions
		}
	}
	reply(w, http.StatusOK, out)
}

// action passes on a request for something Proxmox doesn't offer, such as
// unlocking a container. The runner decides whether this user may.
func (s *server) action(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Do     string         `json:"do"`
		Node   string         `json:"node"`
		Params map[string]any `json:"params"`
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil || len(b) > maxBody || json.Unmarshal(b, &in) != nil || in.Do == "" || in.Node == "" {
		refuse(w, http.StatusBadRequest, "That isn't a request Easyvisor knows.")
		return
	}
	q := request{Do: in.Do, Node: in.Node, Params: in.Params}
	q.from(r)
	a, err := s.runner.ask(r.Context(), q, actionWait)
	if err != nil || a.Status == 0 {
		noAnswer(w, in.Do, err)
		return
	}
	s.pass(w, r, a)
}

const iconPath = "/easyvisor/v1/icon/"

var iconName = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,84}\.(webp|png)$`)

// icon sends the copy of an app's icon that was made when it was installed. The
// names tell which apps run here, so it is only for those who are signed in.
func (s *server) icon(w http.ResponseWriter, r *http.Request) {
	m := iconName.FindStringSubmatch(strings.TrimPrefix(r.URL.Path, iconPath))
	if m == nil {
		refuse(w, http.StatusNotFound, "There is no such icon.")
		return
	}
	q := request{Method: http.MethodGet, Path: "/version"}
	q.from(r)
	a, err := s.runner.ask(r.Context(), q, runnerWait)
	if err != nil {
		noAnswer(w, "icon", err)
		return
	}
	if a.Status != http.StatusOK {
		refuse(w, http.StatusUnauthorized, "Sign in first.")
		return
	}
	b, err := os.ReadFile(filepath.Join(s.icons, m[0]))
	if err != nil {
		refuse(w, http.StatusNotFound, "There is no such icon.")
		return
	}
	w.Header().Set("Content-Type", "image/"+m[1])
	w.Header().Set("Cache-Control", "private, max-age=86400")
	_, _ = w.Write(b)
}

// putBack makes a body that was read whole readable again. Its length goes with
// it: Proxmox refuses requests sent in pieces ("chunked"), and that is how one
// without a length would be passed on.
func putBack(r *http.Request, b []byte) {
	r.Body, r.ContentLength, r.TransferEncoding = io.NopCloser(bytes.NewReader(b)), int64(len(b)), nil
	if len(b) == 0 {
		r.Body = http.NoBody
	}
}

// setLength finds the length of a request that came without one, as reverse
// proxies send them. It returns the status to refuse with when that isn't possible.
func setLength(r *http.Request) (bad int) {
	if r.ContentLength >= 0 || r.Header.Get("Upgrade") != "" {
		return 0
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil {
		return http.StatusBadRequest
	}
	if len(b) > maxBody {
		return http.StatusLengthRequired
	}
	putBack(r, b)
	return 0
}

// fromHTTP makes a request for the runner. ok is false for what the runner never
// takes: consoles, uploads, and API tokens. The body stays readable for the fallback.
// bad is the status to refuse with when the request can't be used at all.
func fromHTTP(r *http.Request, path string) (q request, ok bool, bad int) {
	if r.Header.Get("Upgrade") != "" || r.Header.Get("Authorization") != "" {
		return q, false, 0
	}
	values := r.URL.Query()
	if r.Method != http.MethodGet && r.Body != nil {
		ct := r.Header.Get("Content-Type")
		if ct != "" && !strings.HasPrefix(ct, "application/x-www-form-urlencoded") {
			return q, false, 0
		}
		b, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
		if err != nil {
			return q, false, http.StatusBadRequest // part of it is gone, so not for the fallback either
		}
		if len(b) > maxBody {
			return q, false, http.StatusRequestEntityTooLarge
		}
		putBack(r, b)
		form, err := url.ParseQuery(string(b))
		if err != nil {
			return q, false, 0
		}
		for k, v := range form {
			values[k] = append(values[k], v...)
		}
	}
	q = request{Method: r.Method, Path: path, Params: map[string]any{}}
	for k, v := range values {
		if len(v) == 1 {
			q.Params[k] = v[0]
		} else {
			q.Params[k] = v // the same name several times is Proxmox's way to send a list
		}
	}
	q.from(r)
	return q, true, 0
}

// from fills in who is asking. The runner checks it.
func (q *request) from(r *http.Request) {
	q.Token = r.Header.Get("CSRFPreventionToken")
	if c, err := r.Cookie("PVEAuthCookie"); err == nil {
		if t, err := url.PathUnescape(c.Value); err == nil {
			q.Ticket = t
		}
	}
	q.IP, _, _ = net.SplitHostPort(r.RemoteAddr)
}

func reply(w http.ResponseWriter, status int, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		status, b = http.StatusInternalServerError, []byte(`{"data":null}`)
	}
	replyRaw(w, status, b)
}

func replyRaw(w http.ResponseWriter, status int, body []byte) {
	if status < 200 || status > 599 {
		status = http.StatusInternalServerError
	}
	w.Header().Set("Content-Type", "application/json;charset=UTF-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func refuse(w http.ResponseWriter, status int, why string) {
	reply(w, status, map[string]any{"data": nil, "message": why})
}

// ---- The runner -----------------------------------------------------------------

type request struct {
	Hello  bool           `json:"hello,omitempty"`
	Do     string         `json:"do,omitempty"`   // an action, instead of a call of Proxmox's
	Node   string         `json:"node,omitempty"` // where the action should happen
	Method string         `json:"method,omitempty"`
	Path   string         `json:"path,omitempty"`
	Params map[string]any `json:"params,omitempty"`
	Ticket string         `json:"ticket"`
	Token  string         `json:"token"`
	IP     string         `json:"ip"`
}

type answer struct {
	Status    int             `json:"status"`
	Body      json.RawMessage `json:"body"`
	Unlisted  bool            `json:"unlisted"`
	Elsewhere string          `json:"elsewhere"`
}

type runner struct {
	sock string
	wait time.Duration // for a runner that is starting
}

// ask sends one request on a connection of its own and waits for the answer.
func (c *runner) ask(ctx context.Context, q request, wait time.Duration) (*answer, error) {
	conn, err := c.dial(ctx)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	// Stop waiting when the browser has gone.
	defer context.AfterFunc(ctx, func() { conn.Close() })()
	if err := conn.SetDeadline(time.Now().Add(wait)); err != nil {
		return nil, err
	}
	b, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	if _, err := conn.Write(append(b, '\n')); err != nil {
		return nil, err
	}
	out, err := io.ReadAll(conn)
	if err != nil {
		return nil, err
	}
	var a answer
	if err := json.Unmarshal(out, &a); err != nil {
		return nil, fmt.Errorf("unreadable answer: %w", err)
	}
	if a.Status == 0 && !a.Unlisted && a.Elsewhere == "" {
		return nil, fmt.Errorf("empty answer")
	}
	return &a, nil
}

// dial connects to the runner, and waits a little for one that is just starting.
// Nothing has been sent yet, so trying again can't do anything twice.
func (c *runner) dial(ctx context.Context) (net.Conn, error) {
	d := net.Dialer{Timeout: 5 * time.Second}
	for end := time.Now().Add(c.wait); ; {
		conn, err := d.DialContext(ctx, "unix", c.sock)
		if err == nil || time.Now().After(end) {
			return conn, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
}

// isLoopback reports whether a listen address only accepts local connections.
func isLoopback(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	return host == "localhost" || net.ParseIP(host).IsLoopback()
}
