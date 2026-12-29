package main

import (
	"compress/gzip"
	"crypto/tls"
	"log"
	"net/http"
	"os"
	"path"
	"strings"
	"sync"
	"time"
)

// appFiles serves the client's web build. Files in assets/ have their content's
// hash in their name, so the browser may keep them; the page that names them is
// fetched again every time. Text goes out compressed: the script is over 1 MB.
func appFiles(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := path.Clean("/" + r.URL.Path)
		st, err := os.Stat(dir + p)
		if strings.HasPrefix(p, "/assets/") && err == nil && !st.IsDir() {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-store")
		}
		switch path.Ext(p) {
		case ".js", ".css", ".svg":
			w.Header().Add("Vary", "Accept-Encoding")
			if err != nil || r.Method != http.MethodGet || r.Header.Get("Range") != "" || !acceptsGzip(r) {
				break
			}
			gz := &gzipWriter{ResponseWriter: w}
			defer gz.close()
			w = gz
		}
		files.ServeHTTP(w, r)
	})
}

func acceptsGzip(r *http.Request) bool {
	for _, e := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, q, _ := strings.Cut(strings.TrimSpace(e), ";")
		if name == "gzip" {
			q = strings.ReplaceAll(q, " ", "")
			return !strings.HasPrefix(q, "q=0") || strings.Trim(q, "q=0.") != ""
		}
	}
	return false
}

// gzipWriter compresses a 200 answer and leaves the others (not modified, not found) alone.
type gzipWriter struct {
	http.ResponseWriter
	gz      *gzip.Writer
	started bool
}

func (g *gzipWriter) WriteHeader(code int) {
	if !g.started && code == http.StatusOK {
		g.Header().Del("Content-Length")
		g.Header().Del("Accept-Ranges")
		g.Header().Set("Content-Encoding", "gzip")
		g.gz = gzip.NewWriter(g.ResponseWriter)
	}
	g.started = true
	g.ResponseWriter.WriteHeader(code)
}

func (g *gzipWriter) Write(b []byte) (int, error) {
	if !g.started {
		g.WriteHeader(http.StatusOK)
	}
	if g.gz != nil {
		return g.gz.Write(b)
	}
	return g.ResponseWriter.Write(b)
}

func (g *gzipWriter) close() {
	if g.gz != nil {
		_ = g.gz.Close()
	}
}

// certLoader reads the certificate again when its file changes, so a renewed
// node certificate is used without a restart. While the new pair can't be read
// (half written, say), the old one stays in use.
type certLoader struct {
	certFile, keyFile string

	mu      sync.Mutex
	cert    *tls.Certificate
	changed time.Time // of the certificate file, when it was read
	looked  time.Time
}

func (c *certLoader) get(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.cert != nil && time.Since(c.looked) < time.Minute {
		return c.cert, nil
	}
	c.looked = time.Now()
	st, err := os.Stat(c.certFile)
	if err == nil && c.cert != nil && st.ModTime().Equal(c.changed) {
		return c.cert, nil
	}
	if err == nil {
		var pair tls.Certificate
		if pair, err = tls.LoadX509KeyPair(c.certFile, c.keyFile); err == nil {
			c.cert, c.changed = &pair, st.ModTime()
			return c.cert, nil
		}
	}
	if c.cert != nil {
		log.Printf("keeping the certificate in use: %v", err)
		return c.cert, nil
	}
	return nil, err
}
