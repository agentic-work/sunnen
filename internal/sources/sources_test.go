package sources

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

const goodKey = "AbCd1234efGH5678ijkl"

// rt is a canned transport: no test here touches the network.
type rt func(*http.Request) (*http.Response, error)

func (f rt) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func reply(status int, body string, hdr ...string) *http.Response {
	h := http.Header{}
	for i := 0; i+1 < len(hdr); i += 2 {
		h.Set(hdr[i], hdr[i+1])
	}
	return &http.Response{StatusCode: status, Header: h, Body: io.NopCloser(strings.NewReader(body))}
}

func newTestFetcher(t *testing.T, env map[string]string, transport rt) (*Fetcher, *Keys, *MemoryKeyStore) {
	t.Helper()
	store := &MemoryKeyStore{}
	keys := NewKeys(Default(), store, func(k string) string { return env[k] })
	f := NewFetcher(Default(), keys, transport)
	all := []string{}
	for _, s := range Default().Sources {
		all = append(all, s.ID)
	}
	f.SetEnabled(all)
	return f, keys, store
}

func TestRegistryEmbeddedIsValid(t *testing.T) {
	r := Default()
	if len(r.Sources) < 10 {
		t.Fatalf("only %d sources", len(r.Sources))
	}
	for _, id := range []string{"maptiler", "gibs-imerg", "gibs-overlays", "iem", "rainviewer", "openmeteo", "accuweather", "usgs", "swpc", "nhc", "celestrak"} {
		if r.ByID(id) == nil {
			t.Errorf("source %q is missing", id)
		}
	}
	for _, s := range r.Sources {
		if s.Name == "" || s.Attribution == "" || s.Feature == "" {
			t.Errorf("%s: name, attribution and feature are required", s.ID)
		}
		if (s.Key != nil) != (s.ID == "maptiler" || s.ID == "accuweather") {
			t.Errorf("%s: unexpected key requirement", s.ID)
		}
	}
	// AccuWeather has a small allowance and strict terms: it must start off.
	if r.ByID("accuweather").DefaultOn {
		t.Error("accuweather must be off by default")
	}
}

func TestRegistryAllowList(t *testing.T) {
	r := Default()
	for _, h := range []string{"gibs.earthdata.nasa.gov", "GIBS.earthdata.nasa.gov", "earthquake.usgs.gov", "services.swpc.noaa.gov", "nominatim.openstreetmap.org"} {
		if !r.AllowedHost(h) {
			t.Errorf("%s should be allowed", h)
		}
	}
	for _, h := range []string{"", "example.com", "evil.gibs.earthdata.nasa.gov", "earthdata.nasa.gov", "celestrak.org.example.com", "localhost", "127.0.0.1", "celestrak.org", "mapservices.weather.noaa.gov"} {
		if r.AllowedHost(h) {
			t.Errorf("%q must not be allowed", h)
		}
	}
	hosts := r.Hosts()
	for i := 1; i < len(hosts); i++ {
		if hosts[i-1] >= hosts[i] {
			t.Fatalf("Hosts() not sorted and unique: %v", hosts)
		}
	}
}

func TestParseRejectsBadRegistries(t *testing.T) {
	for name, doc := range map[string]string{
		"not json":      `{`,
		"duplicate id":  `{"sources":[{"id":"a","hosts":["a.example"],"attributionUrl":"https://a.example/","docsUrl":"https://a.example/"},{"id":"a","hosts":["a.example"],"attributionUrl":"https://a.example/","docsUrl":"https://a.example/"}]}`,
		"no hosts":      `{"sources":[{"id":"a","hosts":[],"attributionUrl":"https://a.example/","docsUrl":"https://a.example/"}]}`,
		"host with url": `{"sources":[{"id":"a","hosts":["https://a.example"],"attributionUrl":"https://a.example/","docsUrl":"https://a.example/"}]}`,
		"wildcard host": `{"sources":[{"id":"a","hosts":["*.example"],"attributionUrl":"https://a.example/","docsUrl":"https://a.example/"}]}`,
		"http link":     `{"sources":[{"id":"a","hosts":["a.example"],"attributionUrl":"http://a.example/","docsUrl":"https://a.example/"}]}`,
		"loose pattern": `{"sources":[{"id":"a","hosts":["a.example"],"attributionUrl":"https://a.example/","docsUrl":"https://a.example/","key":{"pattern":"[a-z]+","signupUrl":"https://a.example/","steps":["x"]}}]}`,
		"no steps":      `{"sources":[{"id":"a","hosts":["a.example"],"attributionUrl":"https://a.example/","docsUrl":"https://a.example/","key":{"pattern":"^[a-z]+$","signupUrl":"https://a.example/","steps":[]}}]}`,
	} {
		if _, err := Parse([]byte(doc)); err == nil {
			t.Errorf("%s: Parse accepted it", name)
		}
	}
}

func TestValidKey(t *testing.T) {
	r := Default()
	good := []string{goodKey, "abcdefgh", strings.Repeat("a", 64), "a-b_c-d_e"}
	bad := []string{"", "short", strings.Repeat("a", 65), "has space1", "amp&x=1234", "slash/1234", "quote\"1234", "nl\n12345678", "ünïcödé12"}
	for _, k := range good {
		if !r.ValidKey("maptiler", k) {
			t.Errorf("maptiler key %q should be valid", k)
		}
	}
	for _, k := range bad {
		if r.ValidKey("maptiler", k) || (len(k) != 65 && r.ValidKey("accuweather", k)) {
			t.Errorf("key %q should be invalid", k)
		}
	}
	if !r.ValidKey("accuweather", strings.Repeat("a", 100)) || r.ValidKey("accuweather", strings.Repeat("a", 129)) {
		t.Error("accuweather keys are 8 to 128 characters")
	}
	if r.ValidKey("usgs", goodKey) || r.ValidKey("nope", goodKey) {
		t.Error("a source without a key spec has no valid key")
	}
}

func TestLinks(t *testing.T) {
	r := Default()
	if u, ok := r.Link("maptiler", "signup"); !ok || u != "https://cloud.maptiler.com/account/keys/" {
		t.Errorf("maptiler signup = %q %v", u, ok)
	}
	if _, ok := r.Link("usgs", "signup"); ok {
		t.Error("usgs has no sign-up link")
	}
	if _, ok := r.Link("usgs", "docs"); !ok {
		t.Error("usgs has a docs link")
	}
	if _, ok := r.Link("usgs", "https://example.com"); ok {
		t.Error("an arbitrary kind must not resolve")
	}
	if _, ok := r.Link("nope", "docs"); ok {
		t.Error("an unknown source must not resolve")
	}
}

func TestKeysStoreAndEnvOverride(t *testing.T) {
	env := map[string]string{}
	_, keys, store := newTestFetcher(t, env, nil)

	if k, from := keys.Get("maptiler"); k != "" || from != OriginNone {
		t.Fatalf("empty store gave %q %q", k, from)
	}
	if err := keys.Set("maptiler", "bad key&x=1"); !errors.Is(err, ErrInvalidKey) {
		t.Fatalf("invalid key: err = %v", err)
	}
	if strings.Contains(ErrInvalidKey.Error(), "bad key") {
		t.Fatal("the error must not echo the key")
	}
	if err := keys.Set("usgs", goodKey); err == nil {
		t.Fatal("a keyless source accepted a key")
	}
	if err := keys.Set("maptiler", "  "+goodKey+"\n"); err != nil {
		t.Fatal(err)
	}
	if k, from := keys.Get("maptiler"); k != goodKey || from != OriginStore {
		t.Fatalf("stored key = %q from %q", k, from)
	}
	if v, _ := store.Get("source-key:maptiler"); v != goodKey {
		t.Fatalf("store holds %q", v)
	}

	// The environment variable still works and wins.
	env["SUNNEN_MAPTILER_KEY"] = " EnvKey1234567890 "
	if k, from := keys.Get("maptiler"); k != "EnvKey1234567890" || from != OriginEnv {
		t.Fatalf("env override = %q from %q", k, from)
	}
	// An unusable environment value falls back to the stored key.
	env["SUNNEN_MAPTILER_KEY"] = "bad key&x=1"
	if k, from := keys.Get("maptiler"); k != goodKey || from != OriginStore {
		t.Fatalf("bad env value: %q from %q", k, from)
	}
	delete(env, "SUNNEN_MAPTILER_KEY")

	if err := keys.Clear("maptiler"); err != nil {
		t.Fatal(err)
	}
	if k, _ := keys.Get("maptiler"); k != "" {
		t.Fatalf("cleared key still returned: %q", k)
	}

	// A broken key store reads as "no key" and reports on save.
	store.Fail = errors.New("the system key store is not available")
	if k, _ := keys.Get("maptiler"); k != "" {
		t.Fatal("a failing store returned a key")
	}
	if err := keys.Set("maptiler", goodKey); err == nil {
		t.Fatal("a failing store saved a key")
	}
}

func TestScrub(t *testing.T) {
	_, keys, _ := newTestFetcher(t, nil, nil)
	if err := keys.Set("accuweather", goodKey); err != nil {
		t.Fatal(err)
	}
	if got := keys.Scrub("GET /x?apikey=" + goodKey + " failed"); strings.Contains(got, goodKey) || !strings.Contains(got, "REDACTED") {
		t.Fatalf("Scrub = %q", got)
	}
}

func TestFetchRefusals(t *testing.T) {
	called := 0
	f, _, _ := newTestFetcher(t, nil, func(*http.Request) (*http.Response, error) {
		called++
		return reply(200, "{}"), nil
	})
	for name, u := range map[string]string{
		"http":          "http://earthquake.usgs.gov/x",
		"other host":    "https://example.com/x",
		"sub of listed": "https://evil.earthquake.usgs.gov/x",
		"userinfo":      "https://user:pw@earthquake.usgs.gov/x",
		"odd port":      "https://earthquake.usgs.gov:8443/x",
		"file":          "file:///etc/passwd",
		"not a url":     "://",
		"too long":      "https://earthquake.usgs.gov/" + strings.Repeat("a", 9000),
		"ip":            "https://127.0.0.1/x",
	} {
		if _, err := f.Get(context.Background(), u); err == nil {
			t.Errorf("%s: %q was fetched", name, u)
		} else if !strings.Contains(err.Error(), "refused") {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	if called != 0 {
		t.Fatalf("a refused URL reached the network %d times", called)
	}
}

func TestFetchOffSourceMakesNoRequest(t *testing.T) {
	called := 0
	f, _, _ := newTestFetcher(t, nil, func(*http.Request) (*http.Response, error) {
		called++
		return reply(200, "{}"), nil
	})
	f.SetEnabled([]string{"usgs", "not-a-source"})
	if _, err := f.Get(context.Background(), "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json"); err == nil || !strings.Contains(err.Error(), "switched off") {
		t.Fatalf("off source: err = %v", err)
	}
	if called != 0 {
		t.Fatal("a switched-off source made a request")
	}
	if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson"); err != nil || called != 1 {
		t.Fatalf("on source: err = %v, called = %d", err, called)
	}
	if f.Enabled("not-a-source") || !f.Enabled("usgs") || f.Enabled("swpc") {
		t.Fatal("Enabled() is wrong")
	}
}

func TestFetchSuccessHeadersAndStatus(t *testing.T) {
	var seen *http.Request
	f, _, _ := newTestFetcher(t, nil, func(r *http.Request) (*http.Response, error) {
		seen = r
		if strings.Contains(r.URL.Path, "missing") {
			return reply(404, "<html>not here</html>"), nil
		}
		return reply(200, `{"ok":true}`), nil
	})
	r, err := f.Get(context.Background(), "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json")
	if err != nil || r.Status != 200 || string(r.Body) != `{"ok":true}` {
		t.Fatalf("Get = %+v, %v", r, err)
	}
	if ua := seen.Header.Get("User-Agent"); !strings.HasPrefix(ua, "Sunnen/") {
		t.Errorf("User-Agent = %q", ua)
	}
	if seen.Header.Get("Authorization") != "" || seen.Method != http.MethodGet {
		t.Errorf("unexpected method or credentials: %s %v", seen.Method, seen.Header)
	}
	// A non-2xx status is reported without its body.
	r, err = f.Get(context.Background(), "https://services.swpc.noaa.gov/missing")
	if err != nil || r.Status != 404 || len(r.Body) != 0 {
		t.Fatalf("404 = %+v, %v", r, err)
	}
}

func TestFetchSizeLimit(t *testing.T) {
	f, _, _ := newTestFetcher(t, nil, func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(io.LimitReader(zeros{}, MaxBodyBytes+10))}, nil
	})
	if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov/big"); err == nil || !strings.Contains(err.Error(), "larger than") {
		t.Fatalf("oversized body: err = %v", err)
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = '0'
	}
	return len(p), nil
}

func TestFetchTimeoutAndErrorsCarryNoURL(t *testing.T) {
	f, _, _ := newTestFetcher(t, nil, func(r *http.Request) (*http.Response, error) {
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	_, err := f.Get(ctx, "https://api.open-meteo.com/v1/forecast?latitude=51.48&longitude=0&secret=zzz")
	if err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("timeout: err = %v", err)
	}
	if strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), "latitude") {
		t.Fatalf("the error leaks the query string: %v", err)
	}
	if !strings.HasPrefix(err.Error(), "api.open-meteo.com: ") {
		t.Fatalf("the error should name the host: %v", err)
	}
}

func TestFetchRedirectsStayOnTheAllowList(t *testing.T) {
	// Real redirect handling: a transport that answers 302 for the first hop.
	hops := []string{}
	f, _, _ := newTestFetcher(t, nil, func(r *http.Request) (*http.Response, error) {
		hops = append(hops, r.URL.Host)
		switch r.URL.Path {
		case "/to-listed":
			return reply(302, "", "Location", "https://services.swpc.noaa.gov/final"), nil
		case "/to-self":
			return reply(302, "", "Location", "https://earthquake.usgs.gov/final?moved=1"), nil
		case "/final":
			if r.Header.Get("Referer") != "" {
				t.Errorf("a redirected request carried a Referer: %q", r.Header.Get("Referer"))
			}
		case "/to-unlisted":
			return reply(302, "", "Location", "https://example.com/final"), nil
		case "/to-http":
			return reply(302, "", "Location", "http://earthquake.usgs.gov/final"), nil
		}
		return reply(200, "done"), nil
	})
	if r, err := f.Get(context.Background(), "https://earthquake.usgs.gov/to-self?key=secret"); err != nil || string(r.Body) != "done" {
		t.Fatalf("same-host redirect: %+v %v", r, err)
	}
	// Another host is refused even when it is on the allow-list: the first
	// URL (and a key in its query) would travel there as the Referer.
	for _, p := range []string{"/to-listed", "/to-unlisted", "/to-http"} {
		hops = nil
		if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov"+p); err == nil || !strings.Contains(err.Error(), "redirect refused") {
			t.Errorf("%s: err = %v", p, err)
		}
		if len(hops) != 1 {
			t.Errorf("%s: the refused hop was requested: %v", p, hops)
		}
	}
}

func TestFetchAccuWeatherKeyStaysInTheHeader(t *testing.T) {
	var seen *http.Request
	f, keys, _ := newTestFetcher(t, nil, func(r *http.Request) (*http.Response, error) {
		seen = r
		return reply(200, "[]"), nil
	})
	const u = "https://dataservice.accuweather.com/locations/v1/cities/geoposition/search?q=51.4779,0"
	if _, err := f.Get(context.Background(), u); err == nil || seen != nil {
		t.Fatalf("no key: err = %v, request sent = %v", err, seen != nil)
	}
	if err := keys.Set("accuweather", goodKey); err != nil {
		t.Fatal(err)
	}
	if _, err := f.Get(context.Background(), u); err != nil {
		t.Fatal(err)
	}
	if got := seen.Header.Get("Authorization"); got != "Bearer "+goodKey {
		t.Errorf("Authorization = %q", got)
	}
	if strings.Contains(seen.URL.String(), goodKey) {
		t.Error("the key is in the URL")
	}
	// No other host ever gets the key.
	if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov/x"); err != nil {
		t.Fatal(err)
	}
	if seen.Header.Get("Authorization") != "" {
		t.Error("the key was sent to another host")
	}
}

func TestFetchRateLimit(t *testing.T) {
	f, _, _ := newTestFetcher(t, nil, func(*http.Request) (*http.Response, error) { return reply(200, "{}"), nil })
	clock := time.Unix(1_800_000_000, 0)
	f.now = func() time.Time { return clock }
	ok := 0
	for i := 0; i < rateBurst+10; i++ {
		if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov/x"); err == nil {
			ok++
		} else if !strings.Contains(err.Error(), "too many requests") {
			t.Fatalf("err = %v", err)
		}
	}
	if ok != rateBurst {
		t.Fatalf("%d requests passed, want the burst of %d", ok, rateBurst)
	}
	clock = clock.Add(time.Second)
	if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov/x"); err != nil {
		t.Fatalf("after a second: %v", err)
	}
}

func TestTestKey(t *testing.T) {
	status := 200
	var seen *http.Request
	fail := false
	f, keys, _ := newTestFetcher(t, nil, func(r *http.Request) (*http.Response, error) {
		seen = r
		if fail {
			return nil, errors.New("dial tcp: no route to host for key " + goodKey)
		}
		return reply(status, "{}"), nil
	})
	f.SetEnabled(nil) // a key can be checked while its source is off
	ctx := context.Background()

	if r := f.TestKey(ctx, "usgs", goodKey); r.OK || !strings.Contains(r.Message, "does not take a key") {
		t.Errorf("keyless source: %+v", r)
	}
	if r := f.TestKey(ctx, "maptiler", ""); r.OK || !strings.Contains(r.Message, "No key") || seen != nil {
		t.Errorf("no key saved: %+v", r)
	}
	if r := f.TestKey(ctx, "maptiler", "bad key&x=1"); r.OK || seen != nil {
		t.Errorf("an invalid key was sent: %+v", r)
	}

	r := f.TestKey(ctx, "maptiler", goodKey)
	if !r.OK || seen.URL.Host != "api.maptiler.com" || seen.URL.Query().Get("key") != goodKey {
		t.Errorf("maptiler ok: %+v %v", r, seen.URL)
	}
	status = 403
	if r := f.TestKey(ctx, "maptiler", goodKey); r.OK || !strings.Contains(r.Message, "did not accept") {
		t.Errorf("maptiler 403: %+v", r)
	}

	status = 200
	if err := keys.Set("accuweather", goodKey); err != nil {
		t.Fatal(err)
	}
	r = f.TestKey(ctx, "accuweather", "") // the saved key
	if !r.OK || seen.URL.Host != "dataservice.accuweather.com" || seen.Header.Get("Authorization") != "Bearer "+goodKey || strings.Contains(seen.URL.String(), goodKey) {
		t.Errorf("accuweather ok: %+v %v", r, seen.URL)
	}
	for code, want := range map[int]string{401: "did not accept", 403: "plan does not include", 429: "over its request limit", 503: "HTTP 503"} {
		status = code
		if r := f.TestKey(ctx, "accuweather", goodKey); r.OK || !strings.Contains(r.Message, want) {
			t.Errorf("accuweather %d: %+v", code, r)
		}
	}
	fail = true
	r = f.TestKey(ctx, "accuweather", goodKey)
	if r.OK || !strings.Contains(r.Message, "Could not reach") || strings.Contains(r.Message, goodKey) {
		t.Errorf("network failure: %+v", r)
	}
}

func TestFetchRedirectLoopStops(t *testing.T) {
	n := 0
	f, _, _ := newTestFetcher(t, nil, func(r *http.Request) (*http.Response, error) {
		n++
		return reply(302, "", "Location", "https://earthquake.usgs.gov/again"), nil
	})
	if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov/loop"); err == nil || !strings.Contains(err.Error(), "too many redirects") {
		t.Fatalf("err = %v", err)
	}
	if n != maxRedirects+1 {
		t.Errorf("%d requests were made, want %d", n, maxRedirects+1)
	}
}

func TestFetchRefusesAnswersThatAreNotData(t *testing.T) {
	ct := ""
	f, _, _ := newTestFetcher(t, nil, func(r *http.Request) (*http.Response, error) {
		if ct == "" {
			return reply(200, "{}"), nil
		}
		return reply(200, "<html>Sign in to the hotel Wi-Fi</html>", "Content-Type", ct), nil
	})
	for _, bad := range []string{"text/html", "text/html; charset=utf-8", "image/png", "application/octet-stream", "application/javascript", "garbage;;"} {
		ct = bad
		_, err := f.Get(context.Background(), "https://earthquake.usgs.gov/feed")
		if err == nil || !strings.Contains(err.Error(), "not data") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
	for _, good := range []string{"", "application/json", "application/json; charset=utf-8", "application/geo+json", "text/xml; charset=UTF-8", "application/xml", "text/plain;charset=UTF-8"} {
		ct = good
		if _, err := f.Get(context.Background(), "https://earthquake.usgs.gov/feed"); err != nil {
			t.Errorf("%q: %v", good, err)
		}
	}
}

func TestStoreAvailable(t *testing.T) {
	store := &MemoryKeyStore{}
	keys := NewKeys(Default(), store, func(string) string { return "" })
	if !keys.StoreAvailable() {
		t.Error("an empty store is still a working store")
	}
	store.Fail = errors.New("locked")
	if keys.StoreAvailable() {
		t.Error("a store that fails every call is not available")
	}
	if k, from := keys.Get("maptiler"); k != "" || from != OriginNone {
		t.Errorf("a locked store gave a key: %q %q", k, from)
	}
	if err := keys.Set("maptiler", goodKey); err == nil {
		t.Error("saving to a locked store must fail")
	}
	// The environment override still works with no store.
	env := NewKeys(Default(), store, func(k string) string {
		if k == "SUNNEN_MAPTILER_KEY" {
			return goodKey
		}
		return ""
	})
	if k, from := env.Get("maptiler"); k != goodKey || from != OriginEnv {
		t.Errorf("env key with a locked store: %q %q", k, from)
	}
}
