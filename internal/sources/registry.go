// Package sources is the data-source registry: which outside services the app
// may talk to, which of them need the user's own key, where those keys live,
// and the one guarded HTTP client that reaches them.
//
// sources.json is the single list of outbound hosts. The Go fetcher, the
// frontend guard and the page's Content-Security-Policy are all built from it;
// a host that is not in that file cannot be reached.
package sources

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"
)

//go:embed sources.json
var registryJSON []byte

// KeySpec describes a key a source needs.
type KeySpec struct {
	Pattern   string   `json:"pattern"`
	Env       string   `json:"env"`
	SignupURL string   `json:"signupUrl"`
	Allowance string   `json:"allowance"`
	Steps     []string `json:"steps"`

	re *regexp.Regexp
}

// Source is one row of the registry.
type Source struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Provider       string `json:"provider"`
	Feature        string `json:"feature"`
	Attribution    string `json:"attribution"`
	AttributionURL string `json:"attributionUrl"`
	DocsURL        string `json:"docsUrl"`
	DefaultOn      bool   `json:"defaultOn"`
	// Planned marks a source that is listed for the user but not built yet:
	// its hosts are not on the allow-list and it cannot be switched on.
	Planned bool     `json:"planned"`
	Hosts   []string `json:"hosts"`
	Key     *KeySpec `json:"key,omitempty"`
}

// Registry is the parsed sources.json.
type Registry struct {
	CoreHosts []string `json:"coreHosts"`
	// CorePaths narrows a shared core host to one folder ("/folder/"). The
	// page's Content-Security-Policy and the map's request guard apply it;
	// the Go fetcher never talks to a core host at all.
	CorePaths map[string]string `json:"corePaths"`
	Sources   []Source          `json:"sources"`

	byID  map[string]*Source
	hosts map[string]bool
}

var hostRE = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)

var corePathRE = regexp.MustCompile(`^/([A-Za-z0-9][A-Za-z0-9._-]*/)+$`)

// Parse reads and validates a registry document.
func Parse(raw []byte) (*Registry, error) {
	var r Registry
	if err := json.Unmarshal(raw, &r); err != nil {
		return nil, fmt.Errorf("sources: parse registry: %w", err)
	}
	r.byID = make(map[string]*Source, len(r.Sources))
	r.hosts = make(map[string]bool)
	addHost := func(h string) error {
		if !hostRE.MatchString(h) {
			return fmt.Errorf("sources: %q is not a plain lower-case host name", h)
		}
		r.hosts[h] = true
		return nil
	}
	for _, h := range r.CoreHosts {
		if err := addHost(h); err != nil {
			return nil, err
		}
	}
	for h, p := range r.CorePaths {
		core := false
		for _, c := range r.CoreHosts {
			core = core || c == h
		}
		if !core || !corePathRE.MatchString(p) {
			return nil, fmt.Errorf("sources: corePaths entry %q is not a core host with a plain folder path", h)
		}
	}
	for i := range r.Sources {
		s := &r.Sources[i]
		if s.ID == "" || r.byID[s.ID] != nil {
			return nil, fmt.Errorf("sources: missing or duplicate id %q", s.ID)
		}
		if len(s.Hosts) == 0 {
			return nil, fmt.Errorf("sources: %s lists no hosts", s.ID)
		}
		for _, h := range s.Hosts {
			if s.Planned {
				if !hostRE.MatchString(h) {
					return nil, fmt.Errorf("sources: %q is not a plain lower-case host name", h)
				}
				continue
			}
			if err := addHost(h); err != nil {
				return nil, err
			}
		}
		if s.Planned && s.DefaultOn {
			return nil, fmt.Errorf("sources: %s is planned and cannot be on by default", s.ID)
		}
		for _, link := range []string{s.AttributionURL, s.DocsURL} {
			if !httpsURL(link) {
				return nil, fmt.Errorf("sources: %s has a link that is not https", s.ID)
			}
		}
		if k := s.Key; k != nil {
			re, err := regexp.Compile(k.Pattern)
			if err != nil || !strings.HasPrefix(k.Pattern, "^") || !strings.HasSuffix(k.Pattern, "$") {
				return nil, fmt.Errorf("sources: %s has a bad key pattern", s.ID)
			}
			k.re = re
			if !httpsURL(k.SignupURL) || len(k.Steps) == 0 {
				return nil, fmt.Errorf("sources: %s needs a sign-up link and instructions", s.ID)
			}
		}
		r.byID[s.ID] = s
	}
	return &r, nil
}

func httpsURL(s string) bool {
	u, err := url.Parse(s)
	return err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil
}

var def = func() *Registry {
	r, err := Parse(registryJSON)
	if err != nil {
		panic(err) // the embedded file is checked by the tests
	}
	return r
}()

// Default is the registry built into the app.
func Default() *Registry { return def }

// ByID returns a source, or nil.
func (r *Registry) ByID(id string) *Source { return r.byID[id] }

// AllowedHost reports whether host (no port, any case) is on the allow-list.
func (r *Registry) AllowedHost(host string) bool {
	return r.hosts[strings.ToLower(host)]
}

// Hosts returns the allow-list, sorted.
func (r *Registry) Hosts() []string {
	out := make([]string, 0, len(r.hosts))
	for h := range r.hosts {
		out = append(out, h)
	}
	sort.Strings(out)
	return out
}

// ValidKey reports whether key has the shape the source's keys have. Anything
// else is refused before it is stored or sent anywhere.
func (r *Registry) ValidKey(id, key string) bool {
	s := r.byID[id]
	return s != nil && s.Key != nil && s.Key.re.MatchString(key)
}

// Link returns one of a source's outside links: "signup", "docs" or
// "attribution". Only these can be opened in the system browser.
func (r *Registry) Link(id, kind string) (string, bool) {
	s := r.byID[id]
	if s == nil {
		return "", false
	}
	switch kind {
	case "signup":
		if s.Key != nil {
			return s.Key.SignupURL, true
		}
	case "docs":
		return s.DocsURL, true
	case "attribution":
		return s.AttributionURL, true
	}
	return "", false
}
