package main

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"strings"
	"time"
)

// limits are the settings in /etc/default/pveproxy that say who may connect.
// They have to hold here too: the fallback makes every request come from this
// machine, so pveproxy can't apply them, and the runner doesn't use pveproxy.
type limits struct {
	allow, deny []addrRange
	// Whether to let in an address that is on both lists or on neither.
	otherwise bool
	// The header pveproxy takes the visitor's address from, for its log.
	realIPHeader string
}

type addrRange struct{ from, to netip.Addr }

var limitKeys = []string{"ALLOW_FROM", "DENY_FROM", "POLICY", "PROXY_REAL_IP_HEADER"}

// readLimits reads the file as pveproxy does: it is a shell script, so bash
// evaluates it. Without the file there are no limits. A value it doesn't
// understand is an error, because skipping it could let the wrong people in.
func readLimits(file string) (*limits, error) {
	if _, err := os.Stat(file); errors.Is(err, fs.ErrNotExist) {
		return newLimits(nil)
	} else if err != nil {
		return nil, err
	}
	script := `. "$1" >/dev/null || exit 1; shift; for k; do printf '%s:%s\n' "$k" "${!k}"; done`
	cmd := exec.Command("bash", append([]string{"-c", script, "bash", file}, limitKeys...)...)
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin"}
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("can't read %s: %w", file, err)
	}
	values := map[string]string{}
	for sc := bufio.NewScanner(bytes.NewReader(out)); sc.Scan(); {
		k, v, _ := strings.Cut(sc.Text(), ":")
		values[k] = v
	}
	l, err := newLimits(values)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	return l, nil
}

func newLimits(v map[string]string) (*limits, error) {
	l := &limits{realIPHeader: v["PROXY_REAL_IP_HEADER"]}
	var err error
	if l.allow, err = parseRanges(v["ALLOW_FROM"]); err != nil {
		return nil, fmt.Errorf("ALLOW_FROM: %w", err)
	}
	if l.deny, err = parseRanges(v["DENY_FROM"]); err != nil {
		return nil, fmt.Errorf("DENY_FROM: %w", err)
	}
	switch v["POLICY"] {
	case "", "allow":
		l.otherwise = true
	case "deny":
	default:
		return nil, fmt.Errorf("unknown POLICY %q", v["POLICY"])
	}
	return l, nil
}

// parseRanges takes what Proxmox documents: addresses, networks, ranges with a
// dash, and "all", separated by commas.
func parseRanges(list string) ([]addrRange, error) {
	var out []addrRange
	if list == "" {
		return nil, nil
	}
	for _, s := range strings.Split(list, ",") {
		s = strings.TrimSpace(s)
		if s == "all" {
			for _, p := range []string{"0.0.0.0/0", "::/0"} {
				out = append(out, prefixRange(netip.MustParsePrefix(p)))
			}
			continue
		}
		if a, b, ok := strings.Cut(s, "-"); ok {
			from, err1 := netip.ParseAddr(strings.TrimSpace(a))
			to, err2 := netip.ParseAddr(strings.TrimSpace(b))
			if err1 != nil || err2 != nil || from.Is4() != to.Is4() || to.Less(from) {
				return nil, fmt.Errorf("can't read the range %q", s)
			}
			out = append(out, addrRange{from.Unmap(), to.Unmap()})
			continue
		}
		if a, err := netip.ParseAddr(s); err == nil {
			out = append(out, addrRange{a.Unmap(), a.Unmap()})
			continue
		}
		p, err := netip.ParsePrefix(s)
		if err != nil || p != p.Masked() {
			return nil, fmt.Errorf("can't read the address %q", s)
		}
		out = append(out, prefixRange(p))
	}
	return out, nil
}

func prefixRange(p netip.Prefix) addrRange {
	b := p.Masked().Addr().AsSlice()
	for i := p.Bits(); i < len(b)*8; i++ {
		b[i/8] |= 0x80 >> (i % 8)
	}
	last, _ := netip.AddrFromSlice(b)
	return addrRange{p.Masked().Addr(), last}
}

// allows decides as pveproxy's check_host_access does.
func (l *limits) allows(remote string) bool {
	ap, err := netip.ParseAddrPort(remote)
	if err != nil {
		return false
	}
	ip := ap.Addr().Unmap().WithZone("")
	in := func(rs []addrRange) bool {
		for _, r := range rs {
			if r.from.Is4() == ip.Is4() && !ip.Less(r.from) && !r.to.Less(ip) {
				return true
			}
		}
		return false
	}
	a, d := in(l.allow), in(l.deny)
	if a == d {
		return l.otherwise
	}
	return a
}

// limitedListener drops connections that aren't allowed, before TLS and before
// reading anything, as pveproxy does.
type limitedListener struct {
	net.Listener
	limits *limits
}

func (l limitedListener) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil || l.limits.allows(c.RemoteAddr().String()) {
			return c, err
		}
		c.Close()
	}
}

// setRealIP tells pveproxy the visitor's address in the header it is set to
// read, and removes what the visitor sent under that name. Perl's HTTP library
// reads "_" in a header's name as "-", so those count as the same name.
func setRealIP(h http.Header, name, ip string) {
	if name == "" {
		return
	}
	norm := func(s string) string { return strings.ReplaceAll(strings.ToLower(s), "_", "-") }
	for k := range h {
		if norm(k) == norm(name) {
			delete(h, k)
		}
	}
	h.Set(name, ip)
}

// patientBody reads a request's body for as long as data keeps coming, and
// gives up when none has come for a while. Uploads can take hours, so there is
// no limit on the whole.
type patientBody struct {
	io.ReadCloser
	conn *http.ResponseController
	wait time.Duration
}

func (b *patientBody) Read(p []byte) (int, error) {
	_ = b.conn.SetReadDeadline(time.Now().Add(b.wait))
	n, err := b.ReadCloser.Read(p)
	if err != nil {
		_ = b.conn.SetReadDeadline(time.Time{}) // the answer may take longer
	}
	return n, err
}
