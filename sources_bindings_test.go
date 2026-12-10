package main

import (
	"context"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/agentic-work/sunnen/internal/sources"
)

type cannedRT func(*http.Request) (*http.Response, error)

func (f cannedRT) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Tests never touch the real system key store or the network: every test in
// this package runs against an in-memory key store and a canned transport.
func TestMain(m *testing.M) {
	installTestSources(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	})
	os.Exit(m.Run())
}

func installTestSources(rt cannedRT) *sources.MemoryKeyStore {
	store := &sources.MemoryKeyStore{}
	keys := sources.NewKeys(sources.Default(), store, nil)
	setSourceServices(keys, sources.NewFetcher(sources.Default(), keys, rt))
	setGeocoder(nil)
	return store
}

const testKey = "AbCd1234efGH5678ijkl"

func TestSourceKeyLifecycle(t *testing.T) {
	t.Setenv("SUNNEN_MAPTILER_KEY", "")
	t.Setenv("SUNNEN_ACCUWEATHER_KEY", "")
	store := installTestSources(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	})
	a := NewApp()

	rows := a.SourceKeys()
	if len(rows) != 2 {
		t.Fatalf("SourceKeys() = %+v, want the two keyed sources", rows)
	}
	for _, r := range rows {
		if r.HasKey || r.From != "" || r.Env == "" {
			t.Errorf("fresh state: %+v", r)
		}
	}

	if err := a.SetSourceKey("maptiler", "bad key&x=1"); err == nil || strings.Contains(err.Error(), "bad key") {
		t.Fatalf("invalid key: err = %v", err)
	}
	if err := a.SetSourceKey("maptiler", testKey); err != nil {
		t.Fatal(err)
	}
	if v, _ := store.Get("source-key:maptiler"); v != testKey {
		t.Fatalf("key store holds %q", v)
	}
	// A saved key drives the imagery and the geocoder exactly as the
	// environment variable does.
	if info := a.AppInfo(); info.ImageryProvider != "maptiler" || info.ImageryKey != testKey || info.GeocoderProvider != "maptiler" {
		t.Fatalf("AppInfo with a saved key = %+v", info)
	}
	for _, r := range a.SourceKeys() {
		if r.ID == "maptiler" && (!r.HasKey || r.From != "keystore") {
			t.Errorf("after save: %+v", r)
		}
	}

	// Switching MapTiler off stops using the key without deleting it.
	a.SetSourcesEnabled([]string{})
	if info := a.AppInfo(); info.ImageryProvider != "gibs" || info.ImageryKey != "" || info.GeocoderProvider != "nominatim" {
		t.Fatalf("AppInfo with MapTiler off = %+v", info)
	}
	a.SetSourcesEnabled([]string{"maptiler"})
	if info := a.AppInfo(); info.ImageryProvider != "maptiler" {
		t.Fatalf("AppInfo with MapTiler back on = %+v", info)
	}

	// The environment variable overrides the saved key.
	t.Setenv("SUNNEN_MAPTILER_KEY", "EnvKey1234567890")
	if info := a.AppInfo(); info.ImageryKey != "EnvKey1234567890" {
		t.Fatalf("env override: %+v", info)
	}
	t.Setenv("SUNNEN_MAPTILER_KEY", "")

	if err := a.ClearSourceKey("maptiler"); err != nil {
		t.Fatal(err)
	}
	if info := a.AppInfo(); info.ImageryProvider != "gibs" || info.GeocoderProvider != "nominatim" {
		t.Fatalf("AppInfo after clearing = %+v", info)
	}
	if err := a.SetSourceKey("usgs", testKey); err == nil {
		t.Error("a keyless source accepted a key")
	}
}

func TestFetchSourceAndTestSourceKey(t *testing.T) {
	var seen []*http.Request
	installTestSources(func(r *http.Request) (*http.Response, error) {
		seen = append(seen, r)
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"activeStorms":[]}`))}, nil
	})
	a := NewApp()

	if _, err := a.FetchSource("https://services.swpc.noaa.gov/x"); err == nil || !strings.Contains(err.Error(), "switched off") {
		t.Fatalf("off by default: err = %v", err)
	}
	a.SetSourcesEnabled([]string{"swpc", "nhc"})
	r, err := a.FetchSource("https://services.swpc.noaa.gov/x")
	if err != nil || r.Status != 200 || r.Body != `{"activeStorms":[]}` {
		t.Fatalf("FetchSource = %+v, %v", r, err)
	}
	if _, err := a.FetchSource("https://example.com/x"); err == nil {
		t.Fatal("a host off the allow-list was fetched")
	}
	if len(seen) != 1 {
		t.Fatalf("%d requests reached the transport, want 1", len(seen))
	}

	res := a.TestSourceKey("accuweather", testKey)
	if !res.OK || strings.Contains(res.Message, testKey) {
		t.Fatalf("TestSourceKey = %+v", res)
	}
	last := seen[len(seen)-1]
	if last.Header.Get("Authorization") != "Bearer "+testKey || strings.Contains(last.URL.String(), testKey) {
		t.Fatalf("the key must travel in the header only: %v", last.URL)
	}
}

func TestOpenSourceLinkOnlyOpensRegistryLinks(t *testing.T) {
	var opened []string
	prev := openURL
	openURL = func(_ context.Context, u string) { opened = append(opened, u) }
	t.Cleanup(func() { openURL = prev })

	a := NewApp()
	if err := a.OpenSourceLink("maptiler", "signup"); err == nil {
		t.Fatal("opened a link before the window exists")
	}
	a.startup(context.Background())
	if err := a.OpenSourceLink("maptiler", "signup"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range [][2]string{{"maptiler", "https://example.com"}, {"nope", "docs"}, {"usgs", "signup"}} {
		if err := a.OpenSourceLink(bad[0], bad[1]); err == nil {
			t.Errorf("OpenSourceLink(%q, %q) succeeded", bad[0], bad[1])
		}
	}
	if len(opened) != 1 || opened[0] != "https://cloud.maptiler.com/account/keys/" {
		t.Fatalf("opened = %v", opened)
	}
}
