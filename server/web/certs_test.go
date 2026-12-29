package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func writeCert(t *testing.T, dir, file, name string, at time.Time) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	c := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: name}, NotAfter: time.Now().Add(time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, c, c, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	k, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	for ext, b := range map[string]*pem.Block{".pem": {Type: "CERTIFICATE", Bytes: der}, ".key": {Type: "PRIVATE KEY", Bytes: k}} {
		p := filepath.Join(dir, file+ext)
		if err := os.WriteFile(p, pem.EncodeToMemory(b), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, at, at); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCertificateChanges(t *testing.T) {
	dir := t.TempDir()
	c := &certs{pairs: nodeCerts(dir)}
	name := func() string {
		t.Helper()
		got, err := c.get(nil)
		if err != nil {
			return err.Error()
		}
		return got.Leaf.Subject.CommonName
	}
	t0 := time.Now().Add(-time.Hour)
	steps := []struct {
		what string
		do   func()
		want string
	}{
		{"none", func() {}, "no certificate"},
		{"the node's own", func() { writeCert(t, dir, "pve-ssl", "node", t0) }, "node"},
		{"renewed", func() { writeCert(t, dir, "pve-ssl", "node2", t0.Add(time.Minute)) }, "node2"},
		{"the person's own", func() { writeCert(t, dir, "pveproxy-ssl", "own", t0) }, "own"},
		{"a broken one", func() { _ = os.WriteFile(filepath.Join(dir, "pveproxy-ssl.pem"), []byte("x"), 0o600) }, "own"},
		{"repaired", func() { writeCert(t, dir, "pveproxy-ssl", "own2", t0.Add(time.Minute)) }, "own2"},
		{"removed", func() { _ = os.Remove(filepath.Join(dir, "pveproxy-ssl.key")) }, "node2"},
	}
	for _, s := range steps {
		s.do()
		if got := name(); got != s.want {
			t.Errorf("%s: %q, want %q", s.what, got, s.want)
		}
	}
}
