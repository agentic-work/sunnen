package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"github.com/agentic-work/sunnen/internal/sources"
)

// A key saved in Settings is a secret in Windows Credential Manager under
// "Sunnen:source-key:<id>" (go-keyring joins service and account with a
// colon). The uninstaller removes one entry for every source that takes a
// key, so adding a keyed source without its line here fails.
func TestUninstallerRemovesSavedKeys(t *testing.T) {
	text := strings.Join(uninstallSection(t), "\n")
	n := 0
	for _, s := range sources.Default().Sources {
		if s.Key == nil {
			continue
		}
		n++
		if want := `cmdkey.exe" /delete:Sunnen:source-key:` + s.ID + `'`; !strings.Contains(text, want) {
			t.Errorf("the uninstaller does not remove the saved %s key (want %s)", s.ID, want)
		}
	}
	if n == 0 {
		t.Fatal("no keyed source found in the registry")
	}
}

// The default install folder is <Program Files>\<publisher>\Sunnen. The
// publisher folder goes too, but only by name and only when empty.
func TestUninstallerRemovesTheEmptyPublisherFolderOnly(t *testing.T) {
	lines := uninstallSection(t)
	text := strings.Join(lines, "\n")
	guarded := regexp.MustCompile(`(?s)\$\{GetParent\} "\$INSTDIR" \$1.*\$\{If\} \$2 == "\$\{INFO_COMPANYNAME\}"\s+RMDir "\$1"\s+\$\{EndIf\}`)
	if !guarded.MatchString(text) {
		t.Error("the publisher folder must be removed only when it carries the publisher's name")
	}
	for _, l := range lines {
		if s := strings.TrimSpace(l); strings.HasPrefix(s, "RMDir /r") && !strings.Contains(s, "$APPDATA") {
			t.Errorf("unexpected recursive delete: %s", s)
		}
	}
}

// Upgrading in place depends on the installer writing to the same folder and
// the same uninstall entry as the builds already installed. Both are derived
// from these two values; changing either one strands the old install. The
// publisher is the legal name used everywhere else (owner, 2026-12-08); builds
// before that used "Agentic Work" and were never released.
func TestInstallIdentityIsStable(t *testing.T) {
	var cfg struct {
		Info struct {
			CompanyName string `json:"companyName"`
			ProductName string `json:"productName"`
		} `json:"info"`
	}
	if err := json.Unmarshal([]byte(readText(t, "wails.json")), &cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Info.CompanyName != "AgenticWork LLC" || cfg.Info.ProductName != "Sunnen" {
		t.Errorf("companyName %q / productName %q: changing these moves the install folder and the uninstall entry; "+
			"an installer with new values does not upgrade an existing install", cfg.Info.CompanyName, cfg.Info.ProductName)
	}
	var res struct {
		Info map[string]struct {
			CompanyName string `json:"CompanyName"`
		} `json:"info"`
	}
	if err := json.Unmarshal([]byte(readText(t, "build/windows/info.json")), &res); err != nil {
		t.Fatal(err)
	}
	if got := res.Info["0000"].CompanyName; got != cfg.Info.CompanyName {
		t.Errorf("the exe's CompanyName %q differs from the installer's publisher %q", got, cfg.Info.CompanyName)
	}
}

func TestSourceKeysReportsAMissingKeyStore(t *testing.T) {
	canned := func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	}
	store := installTestSources(canned)
	t.Cleanup(func() { installTestSources(canned) })
	t.Setenv("SUNNEN_MAPTILER_KEY", "")
	t.Setenv("SUNNEN_ACCUWEATHER_KEY", "")
	a := NewApp()
	for _, k := range a.SourceKeys() {
		if !k.StoreOK {
			t.Errorf("%s: a working store reported as unavailable", k.ID)
		}
	}
	store.Fail = errors.New("locked")
	rows := a.SourceKeys()
	if len(rows) == 0 {
		t.Fatal("no keyed sources")
	}
	for _, k := range rows {
		if k.StoreOK || k.HasKey {
			t.Errorf("%s: StoreOK=%v HasKey=%v with a locked store", k.ID, k.StoreOK, k.HasKey)
		}
	}
	if err := a.SetSourceKey("maptiler", "AbCd1234efGH5678ijkl"); err == nil || strings.Contains(err.Error(), "AbCd1234") {
		t.Errorf("saving to a locked store: err = %v", err)
	}
}

// panicStore is a key store that fails the hard way.
type panicStore struct{}

func (panicStore) Get(string) (string, error) { panic("key store exploded") }
func (panicStore) Set(string, string) error   { panic("key store exploded") }
func (panicStore) Delete(string) error        { panic("key store exploded") }

// A panic while a key is in hand must come back as an error. If it reached
// the desktop shell, the shell would log the call with its arguments.
func TestAPanicWithAKeyInHandBecomesAnError(t *testing.T) {
	canned := func(*http.Request) (*http.Response, error) { panic("transport exploded") }
	reg := sources.Default()
	keys := sources.NewKeys(reg, panicStore{}, func(string) string { return "" })
	setSourceServices(keys, sources.NewFetcher(reg, keys, cannedRT(canned)))
	t.Cleanup(func() {
		installTestSources(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("{}"))}, nil
		})
	})
	a := NewApp()
	err := a.SetSourceKey("maptiler", testKey)
	if err == nil || strings.Contains(err.Error(), testKey) {
		t.Errorf("SetSourceKey: err = %v", err)
	}
	r := a.TestSourceKey("maptiler", testKey)
	if r.OK || r.Message == "" || strings.Contains(r.Message, testKey) {
		t.Errorf("TestSourceKey: %+v", r)
	}
}
