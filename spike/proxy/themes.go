package main

// Themes folder: the agent keeps theme files (docs/THEMES.md) that anyone using
// this node can pick, next to the templates that ship inside the client.
//
//   GET    /easyvisor/v1/themes       every theme in the folder: [{"id","theme"}]
//   PUT    /easyvisor/v1/themes/{id}  save one (JSON body, 64 KB at most)
//   DELETE /easyvisor/v1/themes/{id}  remove one
//
// Reading is open: themes are only colours. Saving and removing need a Proxmox
// login allowed to change the system (Sys.Modify on /), which the agent asks
// pveproxy about with the caller's own ticket, plus the CSRFPreventionToken
// header (so another site can't submit a form here). Files are checked on the
// way in and again on the way out, and only safe characters reach CSS.

import (
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

var (
	themeID    = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
	tokenName  = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)
	tokenValue = regexp.MustCompile(`^[#(),.%\w\s'"+-]{1,120}$`)
)

const maxTheme = 64 << 10

type themeFile struct {
	Name        string            `json:"name"`
	Description string            `json:"description,omitempty"`
	Tokens      map[string]string `json:"tokens"`
}

func checkTheme(b []byte) (themeFile, error) {
	var t themeFile
	dec := json.NewDecoder(strings.NewReader(string(b)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&t); err != nil {
		return t, errors.New("not a theme file: " + err.Error())
	}
	t.Name = strings.TrimSpace(t.Name)
	if t.Name == "" || len(t.Name) > 60 {
		return t, errors.New(`"name" must be 1 to 60 characters`)
	}
	if len(t.Description) > 200 {
		return t, errors.New(`"description" is longer than 200 characters`)
	}
	if len(t.Tokens) > 200 {
		return t, errors.New("too many tokens")
	}
	for k, v := range t.Tokens {
		if !tokenName.MatchString(k) || !tokenValue.MatchString(v) {
			return t, errors.New("token " + quote(k) + " has a name or value that isn't allowed")
		}
	}
	return t, nil
}

func quote(s string) string { b, _ := json.Marshal(s); return string(b) }

type themes struct {
	dir      string
	upstream *url.URL
	client   *http.Client
}

func newThemes(dir string, upstream *url.URL, insecure bool) *themes {
	return &themes{dir: dir, upstream: upstream, client: &http.Client{
		Timeout:   10 * time.Second,
		Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: insecure}}, //nolint:gosec // the node's own self-signed certificate
	}}
}

func (s *themes) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.cors(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	id := strings.TrimPrefix(strings.TrimPrefix(r.URL.Path, "/easyvisor/v1/themes"), "/")
	switch {
	case id == "" && r.Method == http.MethodGet:
		s.list(w)
	case id != "" && (r.Method == http.MethodPut || r.Method == http.MethodDelete):
		if !themeID.MatchString(id) {
			http.Error(w, "A theme id is lower-case letters, digits and dashes, 40 at most.", http.StatusBadRequest)
			return
		}
		if msg, code := s.allowed(r); code != 0 {
			http.Error(w, msg, code)
			return
		}
		if r.Method == http.MethodDelete {
			s.remove(w, id)
		} else {
			s.save(w, r, id)
		}
	default:
		http.Error(w, "Not found", http.StatusNotFound)
	}
}

// cors lets the extension, running on the Proxmox page of this same host, use
// the agent on its own port. Other origins get nothing.
func (s *themes) cors(w http.ResponseWriter, r *http.Request) {
	o := r.Header.Get("Origin")
	u, err := url.Parse(o)
	if o == "" || err != nil || u.Scheme != "https" {
		return
	}
	// parsed as an address, because an IPv6 one has colons of its own
	if h, err := url.Parse("//" + r.Host); err != nil || u.Hostname() != h.Hostname() {
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", o)
	w.Header().Set("Access-Control-Allow-Credentials", "true")
	w.Header().Set("Access-Control-Allow-Methods", "GET, PUT, DELETE")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, CSRFPreventionToken")
	w.Header().Set("Vary", "Origin")
}

func (s *themes) list(w http.ResponseWriter) {
	type entry struct {
		ID    string    `json:"id"`
		Theme themeFile `json:"theme"`
	}
	out := []entry{}
	files, _ := filepath.Glob(filepath.Join(s.dir, "*.json"))
	sort.Strings(files)
	for _, f := range files {
		id := strings.TrimSuffix(filepath.Base(f), ".json")
		if !themeID.MatchString(id) {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil || len(b) > maxTheme {
			continue
		}
		if t, err := checkTheme(b); err == nil {
			out = append(out, entry{id, t})
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(out)
}

func (s *themes) save(w http.ResponseWriter, r *http.Request, id string) {
	b, err := io.ReadAll(io.LimitReader(r.Body, maxTheme+1))
	if err != nil || len(b) > maxTheme {
		http.Error(w, "A theme file is 64 KB at most.", http.StatusRequestEntityTooLarge)
		return
	}
	t, err := checkTheme(b)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		http.Error(w, "Can't create the themes folder: "+err.Error(), http.StatusInternalServerError)
		return
	}
	clean, _ := json.MarshalIndent(t, "", "  ")
	tmp := filepath.Join(s.dir, "."+id+".tmp")
	if err := os.WriteFile(tmp, append(clean, '\n'), 0o644); err != nil {
		http.Error(w, "Can't save the theme: "+err.Error(), http.StatusInternalServerError)
		return
	}
	if err := os.Rename(tmp, filepath.Join(s.dir, id+".json")); err != nil {
		_ = os.Remove(tmp)
		http.Error(w, "Can't save the theme: "+err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *themes) remove(w http.ResponseWriter, id string) {
	if err := os.Remove(filepath.Join(s.dir, id+".json")); err != nil && !os.IsNotExist(err) {
		http.Error(w, "Can't remove the theme: "+err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// allowed asks pveproxy, with the caller's own login, whether they may change
// the system. Returns a message and status when they may not.
func (s *themes) allowed(r *http.Request) (string, int) {
	if r.Header.Get("CSRFPreventionToken") == "" {
		return "Missing CSRFPreventionToken header.", http.StatusForbidden
	}
	c, err := r.Cookie("PVEAuthCookie")
	if err != nil || c.Value == "" {
		return "Sign in to Proxmox first.", http.StatusUnauthorized
	}
	u := *s.upstream
	u.Path = "/api2/json/access/permissions"
	u.RawQuery = "path=/"
	req, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, u.String(), nil)
	req.AddCookie(&http.Cookie{Name: "PVEAuthCookie", Value: c.Value})
	resp, err := s.client.Do(req)
	if err != nil {
		return "Can't reach Proxmox to check your permissions.", http.StatusBadGateway
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return "Your Proxmox login has expired; sign in again.", http.StatusUnauthorized
	}
	var body struct {
		Data map[string]map[string]int `json:"data"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(resp.Body).Decode(&body) != nil {
		return "Proxmox didn't answer the permission check.", http.StatusBadGateway
	}
	// The value says whether the right is passed down to what's below; 0 is still a right on / itself.
	if _, ok := body.Data["/"]["Sys.Modify"]; !ok {
		return "Saving themes on the node needs the Sys.Modify permission on /.", http.StatusForbidden
	}
	return "", 0
}
