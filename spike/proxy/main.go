// Command proxy serves Easyvisor next to Proxmox VE's own page, on another port.
//
// It reverse-proxies every request to a Proxmox VE node's pveproxy, unchanged,
// and adds Easyvisor's script and stylesheet to the UI page on the way through.
// Logins, tickets, CSRF tokens and permissions stay Proxmox's: the proxy never
// looks at them.
package main

import (
	"bytes"
	"compress/gzip"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"embed"
	"flag"
	"io"
	"io/fs"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

//go:embed static
var static embed.FS

// injection is added just before </head> on the Proxmox UI page.
const injection = `<link rel="stylesheet" href="/easyvisor/easyvisor.css">` +
	`<script src="/easyvisor/easyvisor.js"></script>`

func main() {
	listen := flag.String("listen", "127.0.0.1:8010", "address to listen on")
	upstream := flag.String("upstream", "", "pveproxy URL, for example https://pve.example.lan:8006 (required)")
	insecure := flag.Bool("insecure", true, "skip TLS verification of the upstream (self-signed node certificate)")
	certFile := flag.String("tls-cert", "", "TLS certificate file (PEM); on a node, /etc/pve/local/pve-ssl.pem")
	keyFile := flag.String("tls-key", "", "TLS key file (PEM); on a node, /etc/pve/local/pve-ssl.key")
	selfSigned := flag.Bool("self-signed", false, "serve HTTPS with a self-signed certificate made at startup")
	appDir := flag.String("app", "", "directory served at /easyvisor/app/: the Svelte client's web build (client/dist/web)")
	themesDir := flag.String("themes", "", "folder of theme files shared by everyone using this node (docs/THEMES.md); on a node, /var/lib/easyvisor/themes")
	uiDir := flag.String("ui", "", "directory served at /easyvisor/ui/, read from disk on every request")
	flag.Parse()

	if *upstream == "" {
		log.Fatal("-upstream is required, for example -upstream https://pve.example.lan:8006")
	}
	target, err := url.Parse(*upstream)
	if err != nil {
		log.Fatalf("bad upstream: %v", err)
	}

	proxy := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(target)
			r.Out.Host = target.Host
			// The caller's address, for the node's log. Rewrite has dropped any that the caller sent.
			// pveproxy uses it when /etc/default/pveproxy says so.
			if ip, _, err := net.SplitHostPort(r.In.RemoteAddr); err == nil {
				r.Out.Header.Set("X-Forwarded-For", ip)
			}
			// Only the UI page is rewritten; ask for it uncompressed so it can be edited.
			if isUIPage(r.In) || isConsolePage(r.In) {
				r.Out.Header.Set("Accept-Encoding", "identity")
			}
		},
		Transport: &http.Transport{
			TLSClientConfig:   &tls.Config{InsecureSkipVerify: *insecure}, //nolint:gosec // spike against a self-signed test node
			ForceAttemptHTTP2: false,
		},
		ModifyResponse: injectIntoUIPage,
	}

	staticFS, err := fs.Sub(static, "static")
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	if *uiDir != "" {
		mux.Handle("/easyvisor/ui/", http.StripPrefix("/easyvisor/ui/", noCache(http.FileServer(http.Dir(*uiDir)))))
		log.Printf("serving %s at /easyvisor/ui/", *uiDir)
	}
	if *appDir != "" {
		mux.Handle("/easyvisor/app/", http.StripPrefix("/easyvisor/app/", appFiles(*appDir)))
		log.Printf("serving %s at /easyvisor/app/", *appDir)
	}
	if *themesDir != "" {
		mux.Handle("/easyvisor/v1/themes", newThemes(*themesDir, target, *insecure))
		mux.Handle("/easyvisor/v1/themes/", newThemes(*themesDir, target, *insecure))
		log.Printf("themes folder %s at /easyvisor/v1/themes", *themesDir)
	}
	mux.Handle("/easyvisor/", http.StripPrefix("/easyvisor/", http.FileServer(http.FS(staticFS))))
	mux.Handle("/", proxy)

	// Only the headers have a time limit: uploads and consoles take as long as they take.
	srv := &http.Server{Addr: *listen, Handler: logRequests(mux), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	switch {
	case *certFile != "" || *keyFile != "":
		log.Printf("Easyvisor spike: https://%s -> %s", *listen, target)
		certs := &certLoader{certFile: *certFile, keyFile: *keyFile}
		if _, err := certs.get(nil); err != nil {
			log.Fatal(err)
		}
		srv.TLSConfig = &tls.Config{GetCertificate: certs.get, MinVersion: tls.VersionTLS12}
		log.Fatal(srv.ListenAndServeTLS("", ""))
	case *selfSigned:
		cert, err := selfSignedCert()
		if err != nil {
			log.Fatal(err)
		}
		srv.TLSConfig = &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}
		log.Printf("Easyvisor spike: https://%s (self-signed) -> %s", *listen, target)
		log.Fatal(srv.ListenAndServeTLS("", ""))
	default:
		// Plain HTTP is only for local debugging: it must not reach the network.
		if !isLoopback(*listen) {
			log.Fatal("plain HTTP is only allowed on 127.0.0.1/localhost; use -tls-cert/-tls-key or -self-signed")
		}
		log.Printf("Easyvisor spike (debug, plain HTTP): http://%s -> %s", *listen, target)
		log.Fatal(srv.ListenAndServe())
	}
}

// consoleInjection is added right after <head> on console pages, so it runs
// before Proxmox's console scripts open their websocket.
const consoleInjection = `<script src="/easyvisor/console.js"></script>`

// isConsolePage reports whether the request is for a stock console page
// (xterm.js or noVNC), which Easyvisor shows inside an iframe.
func isConsolePage(r *http.Request) bool {
	return r.Method == http.MethodGet && r.URL.Path == "/" && r.URL.Query().Has("console")
}

// isUIPage reports whether the request is for the Proxmox UI's main HTML page.
// Consoles (shell, noVNC, xterm.js) are served from the same path with a
// "console" query parameter inside an iframe; those are left alone.
func isUIPage(r *http.Request) bool {
	return r.Method == http.MethodGet && r.URL.Path == "/" && !r.URL.Query().Has("console")
}

// injectIntoUIPage adds Easyvisor's files to the UI page and leaves every other response alone.
func injectIntoUIPage(resp *http.Response) error {
	ui, console := isUIPage(resp.Request), isConsolePage(resp.Request)
	if (!ui && !console) || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/html") {
		return nil
	}
	body, err := readBody(resp)
	if err != nil {
		return err
	}
	var out []byte
	if ui {
		out = inject(body)
	} else {
		out = injectConsole(body)
	}
	resp.Body = io.NopCloser(bytes.NewReader(out))
	resp.ContentLength = int64(len(out))
	resp.Header.Set("Content-Length", strconv.Itoa(len(out)))
	resp.Header.Del("Content-Encoding")
	return nil
}

func readBody(resp *http.Response) ([]byte, error) {
	defer resp.Body.Close()
	var r io.Reader = resp.Body
	if resp.Header.Get("Content-Encoding") == "gzip" {
		gz, err := gzip.NewReader(resp.Body)
		if err != nil {
			return nil, err
		}
		defer gz.Close()
		r = gz
	}
	return io.ReadAll(r)
}

// inject puts the Easyvisor tags before the first </head>, or leaves the page
// unchanged if there is none, so a changed Proxmox page degrades to the stock UI.
func inject(page []byte) []byte {
	i := bytes.Index(bytes.ToLower(page), []byte("</head>"))
	if i < 0 {
		return page
	}
	out := make([]byte, 0, len(page)+len(injection))
	out = append(out, page[:i]...)
	out = append(out, injection...)
	return append(out, page[i:]...)
}

// noCache makes the browser fetch the page again on every reload, so edits show up at once.
func noCache(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Upgrade") != "" {
			log.Printf("%s %s (upgrade: %s)", r.Method, r.URL.Path, r.Header.Get("Upgrade"))
		}
		next.ServeHTTP(w, r)
	})
}

// isLoopback reports whether a listen address only accepts local connections.
func isLoopback(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// selfSignedCert makes a throwaway certificate for this hostname, valid for a year.
func selfSignedCert() (tls.Certificate, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	host, _ := os.Hostname()
	serial, _ := rand.Int(rand.Reader, big.NewInt(1<<62))
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: host, Organization: []string{"Easyvisor self-signed"}},
		DNSNames:     []string{host, "localhost"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().AddDate(1, 0, 0),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, err
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, nil
}

// injectConsole puts the console watcher right after the opening <head> tag, or
// leaves the page unchanged if there is none.
func injectConsole(page []byte) []byte {
	lower := bytes.ToLower(page)
	i := bytes.Index(lower, []byte("<head"))
	if i < 0 {
		return page
	}
	j := bytes.IndexByte(page[i:], '>')
	if j < 0 {
		return page
	}
	at := i + j + 1
	out := make([]byte, 0, len(page)+len(consoleInjection))
	out = append(out, page[:at]...)
	out = append(out, consoleInjection...)
	return append(out, page[at:]...)
}
