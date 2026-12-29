package main

import (
	"crypto/tls"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// certs serves a certificate from files, and reads them again when they have
// changed, so a renewed certificate counts without a restart. Of several pairs,
// the first whose files are both there is used.
type certs struct {
	pairs [][2]string // certificate, key
	every time.Duration

	mu     sync.Mutex
	looked time.Time
	seen   [4]int64 // which pair, and its files' times: what was read, or failed to
	cert   *tls.Certificate
}

// nodeCerts are the ones Proxmox's own web service uses: a certificate of the
// person's own, or from an authority such as Let's Encrypt, before the node's.
func nodeCerts(dir string) [][2]string {
	var out [][2]string
	for _, name := range []string{"pveproxy-ssl", "pve-ssl"} {
		p := filepath.Join(dir, name)
		out = append(out, [2]string{p + ".pem", p + ".key"})
	}
	return out
}

// load reads the certificate if it is new. After a failure the old one stays.
func (c *certs) load() error {
	for i, p := range c.pairs {
		a, err1 := os.Stat(p[0])
		b, err2 := os.Stat(p[1])
		if errors.Is(err1, fs.ErrNotExist) || errors.Is(err2, fs.ErrNotExist) {
			continue
		}
		if err := errors.Join(err1, err2); err != nil {
			return err
		}
		now := [4]int64{int64(i) + 1, a.ModTime().UnixNano(), b.ModTime().UnixNano(), a.Size()}
		if now == c.seen {
			return nil
		}
		cert, err := tls.LoadX509KeyPair(p[0], p[1])
		if err != nil {
			return err // perhaps only half replaced: looked at again next time
		}
		c.seen, c.cert = now, &cert
		log.Printf("certificate: %s", p[0])
		return nil
	}
	return errors.New("no certificate found")
}

func (c *certs) get(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if time.Since(c.looked) >= c.every {
		c.looked = time.Now()
		if err := c.load(); err != nil {
			log.Printf("certificate: %v", err)
		}
	}
	if c.cert == nil {
		return nil, errors.New("no certificate")
	}
	return c.cert, nil
}
