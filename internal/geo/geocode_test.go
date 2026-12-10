package geo

import (
	"context"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func readFixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func near(a, b, tol float64) bool { return math.Abs(a-b) <= tol }

// fixtureServer serves body for every request and records requests.
type fixtureServer struct {
	*httptest.Server
	hits atomic.Int32
	mu   sync.Mutex
	reqs []*http.Request
}

func newFixtureServer(t *testing.T, status int, body []byte) *fixtureServer {
	t.Helper()
	fs := &fixtureServer{}
	fs.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fs.hits.Add(1)
		fs.mu.Lock()
		fs.reqs = append(fs.reqs, r.Clone(context.Background()))
		fs.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		w.Write(body)
	}))
	t.Cleanup(fs.Close)
	return fs
}

func (fs *fixtureServer) last() *http.Request {
	fs.mu.Lock()
	defer fs.mu.Unlock()
	return fs.reqs[len(fs.reqs)-1]
}

// testNominatim returns a client with no rate-limit gap (for non-limiter tests).
func testNominatim(base string) *nominatim {
	c := newNominatim(base, http.DefaultClient)
	c.lim.gap = 0
	return c
}

func TestValidTileKey(t *testing.T) {
	for key, want := range map[string]bool{
		"AbCd1234efGH5678ijkl":  true,
		"abc-DEF_123":           true,
		"":                      false,
		"short":                 false,
		"has space 12345":       false,
		"key&style=x1234":       false,
		"key/../../etc12":       false,
		"kéy12345678":           false,
		strings.Repeat("a", 65): false,
	} {
		if got := ValidTileKey(key); got != want {
			t.Errorf("ValidTileKey(%q) = %v, want %v", key, got, want)
		}
	}
	t.Setenv("SUNNEN_MAPTILER_KEY", "  AbCd1234efGH5678ijkl	")
	if got := MapTilerKey(); got != "AbCd1234efGH5678ijkl" {
		t.Errorf("MapTilerKey() = %q, want it trimmed", got)
	}
}

func TestGeocodeNewFromEnv(t *testing.T) {
	t.Setenv("SUNNEN_MAPTILER_KEY", "")
	if p := NewFromEnv().Provider(); p != "nominatim" {
		t.Fatalf("no key: provider=%q want nominatim", p)
	}
	t.Setenv("SUNNEN_MAPTILER_KEY", "abcd1234")
	if p := NewFromEnv().Provider(); p != "maptiler" {
		t.Fatalf("key: provider=%q want maptiler", p)
	}
}

func TestGeocodeNominatimSearchParsesRecordedDenver(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "nominatim_search_denver.json"))
	c := testNominatim(srv.URL)
	got, err := c.Search(context.Background(), "  Denver ", 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 {
		t.Fatalf("len=%d want 3", len(got))
	}
	p := got[0]
	if p.Name != "Denver" || p.DisplayName != "Denver, Colorado, United States" ||
		p.Kind != "city" || p.Country != "United States" {
		t.Errorf("fields: %+v", p)
	}
	if !near(p.Lat, 39.7392364, 1e-9) || !near(p.Lon, -104.984862, 1e-9) {
		t.Errorf("latlon: %v,%v", p.Lat, p.Lon)
	}
	// Nominatim [south,north,west,east] -> contract [west,south,east,north].
	want := [4]float64{-105.1098845, 39.6143008, -104.5996997, 39.9142087}
	if p.BBox != want {
		t.Errorf("bbox=%v want %v", p.BBox, want)
	}
	if got[1].Kind != "village" {
		t.Errorf("kind[1]=%q", got[1].Kind)
	}

	r := srv.last()
	q := r.URL.Query()
	if r.URL.Path != "/search" || q.Get("format") != "jsonv2" || q.Get("q") != "Denver" ||
		q.Get("limit") != "3" || q.Get("addressdetails") != "1" {
		t.Errorf("request: %s", r.URL)
	}
	if ua := r.Header.Get("User-Agent"); ua != "Sunnen/1.2 (+https://github.com/agentic-work/sunnen)" {
		t.Errorf("UA=%q", ua)
	}
	if al := r.Header.Get("Accept-Language"); al != "en" {
		t.Errorf("Accept-Language=%q", al)
	}
}

func TestGeocodeNominatimReverse(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "nominatim_reverse_denver.json"))
	c := testNominatim(srv.URL)
	p, err := c.Reverse(context.Background(), 39.7392, -104.9849)
	if err != nil {
		t.Fatal(err)
	}
	if p.Name != "Capitol Hill" || p.Kind != "suburb" || p.Country != "United States" {
		t.Errorf("fields: %+v", p)
	}
	if !near(p.Lat, 39.7358754, 1e-9) || !near(p.Lon, -104.9799213, 1e-9) {
		t.Errorf("latlon: %v,%v", p.Lat, p.Lon)
	}
	if p.BBox != [4]float64{-104.9873799, 39.7256076, -104.9729658, 39.7400264} {
		t.Errorf("bbox=%v", p.BBox)
	}
	q := srv.last().URL.Query()
	if srv.last().URL.Path != "/reverse" || q.Get("zoom") != "14" || q.Get("format") != "jsonv2" ||
		q.Get("lat") != "39.7392" || q.Get("lon") != "-104.9849" || q.Get("addressdetails") != "1" {
		t.Errorf("request: %s", srv.last().URL)
	}
}

func TestGeocodeNominatimReverseNoResult(t *testing.T) {
	srv := newFixtureServer(t, 200, []byte(`{"error":"Unable to geocode"}`))
	_, err := testNominatim(srv.URL).Reverse(context.Background(), 0, -150)
	if err == nil || !strings.Contains(err.Error(), "Unable to geocode") {
		t.Fatalf("err=%v", err)
	}
}

func TestGeocodeNominatimCacheHit(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "nominatim_search_denver.json"))
	c := testNominatim(srv.URL)
	for _, q := range []string{"Denver", "  denver", "DENVER  "} {
		if _, err := c.Search(context.Background(), q, 3); err != nil {
			t.Fatal(err)
		}
	}
	if n := srv.hits.Load(); n != 1 {
		t.Fatalf("server hits=%d want 1", n)
	}
	// Mutating a returned slice must not corrupt the cache.
	a, _ := c.Search(context.Background(), "denver", 3)
	a[0].Name = "x"
	b, _ := c.Search(context.Background(), "denver", 3)
	if b[0].Name != "Denver" {
		t.Fatal("cache aliasing")
	}
}

func TestGeocodeLRUEvicts(t *testing.T) {
	l := newLRU(2)
	l.put("a", []Place{{Name: "a"}})
	l.put("b", []Place{{Name: "b"}})
	l.get("a") // a is now most recent
	l.put("c", []Place{{Name: "c"}})
	if _, ok := l.get("b"); ok {
		t.Error("b should be evicted")
	}
	if _, ok := l.get("a"); !ok {
		t.Error("a should remain")
	}
	if _, ok := l.get("c"); !ok {
		t.Error("c should remain")
	}
	if newNominatim("x", nil).cache.cap != 256 {
		t.Error("cache capacity must be 256")
	}
}

func TestGeocodeNominatimRateLimitFakeClock(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "nominatim_search_denver.json"))
	c := newNominatim(srv.URL, http.DefaultClient)
	now := time.Unix(1_700_000_000, 0)
	var slept time.Duration
	c.lim.now = func() time.Time { return now }
	c.lim.sleep = func(ctx context.Context, d time.Duration) error {
		slept += d
		now = now.Add(d)
		return nil
	}
	start := now
	if _, err := c.Search(context.Background(), "a", 1); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Search(context.Background(), "b", 1); err != nil {
		t.Fatal(err)
	}
	if el := now.Sub(start); el < time.Second {
		t.Fatalf("two calls took %v (fake), want >= 1s", el)
	}
	if slept != time.Second {
		t.Fatalf("slept %v want 1s", slept)
	}
}

func TestGeocodeNominatimRateLimitRealWait(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "nominatim_search_denver.json"))
	c := newNominatim(srv.URL, http.DefaultClient) // default 1s gap
	start := time.Now()
	c.Search(context.Background(), "a", 1)
	c.Search(context.Background(), "b", 1)
	if el := time.Since(start); el < time.Second {
		t.Fatalf("two calls took %v, want >= 1s", el)
	}
	if srv.hits.Load() != 2 {
		t.Fatalf("hits=%d", srv.hits.Load())
	}
}

func TestGeocodeNominatimCtxCancelWhileWaiting(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "nominatim_search_denver.json"))
	c := newNominatim(srv.URL, http.DefaultClient)
	c.lim.gap = time.Hour
	if _, err := c.Search(context.Background(), "a", 1); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := c.Search(ctx, "b", 1)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err=%v want deadline exceeded", err)
	}
	if time.Since(start) > 2*time.Second {
		t.Fatal("did not honor ctx promptly")
	}
	if srv.hits.Load() != 1 {
		t.Fatalf("hits=%d want 1", srv.hits.Load())
	}
}

func TestGeocodeEmptyQueryNoNetwork(t *testing.T) {
	srv := newFixtureServer(t, 200, []byte(`[]`))
	for _, g := range []Geocoder{testNominatim(srv.URL), newMapTiler(srv.URL, "k", http.DefaultClient)} {
		got, err := g.Search(context.Background(), "   \t ", 5)
		if got != nil || err != nil {
			t.Errorf("%s: got %v, %v; want nil, nil", g.Provider(), got, err)
		}
	}
	if srv.hits.Load() != 0 {
		t.Fatalf("hits=%d want 0", srv.hits.Load())
	}
}

func TestGeocodeQueryTruncatedTo200(t *testing.T) {
	srv := newFixtureServer(t, 200, []byte(`[]`))
	c := testNominatim(srv.URL)
	long := strings.Repeat("é", 300)
	if _, err := c.Search(context.Background(), long, 1); err != nil {
		t.Fatal(err)
	}
	if q := srv.last().URL.Query().Get("q"); len([]rune(q)) != 200 {
		t.Fatalf("query runes=%d want 200", len([]rune(q)))
	}
}

func TestGeocodeNominatimNon2xx(t *testing.T) {
	srv := newFixtureServer(t, 503, []byte(`overloaded`))
	_, err := testNominatim(srv.URL).Search(context.Background(), "x", 1)
	if err == nil || !strings.Contains(err.Error(), "503") {
		t.Fatalf("err=%v want status 503", err)
	}
}

func TestGeocodeMapTilerSearch(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "maptiler_search_denver.json"))
	c := newMapTiler(srv.URL, "SECRETKEY", http.DefaultClient)
	if c.Provider() != "maptiler" {
		t.Fatal(c.Provider())
	}
	got, err := c.Search(context.Background(), "Denver CO/USA", 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("len=%d", len(got))
	}
	p := got[0]
	if p.Name != "Denver" || p.DisplayName != "Denver, Colorado, United States" ||
		p.Kind != "municipality" || p.Country != "United States" {
		t.Errorf("fields: %+v", p)
	}
	if !near(p.Lat, 39.7392364, 1e-9) || !near(p.Lon, -104.984862, 1e-9) {
		t.Errorf("latlon %v,%v", p.Lat, p.Lon)
	}
	if p.BBox != [4]float64{-105.1098845, 39.6143008, -104.5996997, 39.9142087} {
		t.Errorf("bbox=%v", p.BBox)
	}
	r := srv.last()
	if r.URL.EscapedPath() != "/geocoding/Denver%20CO%2FUSA.json" {
		t.Errorf("path=%q", r.URL.EscapedPath())
	}
	if r.URL.Query().Get("key") != "SECRETKEY" || r.URL.Query().Get("limit") != "2" {
		t.Errorf("query=%q", r.URL.RawQuery)
	}
}

func TestGeocodeMapTilerReverse(t *testing.T) {
	srv := newFixtureServer(t, 200, readFixture(t, "maptiler_reverse_denver.json"))
	p, err := newMapTiler(srv.URL, "K", http.DefaultClient).Reverse(context.Background(), 39.7392, -104.9849)
	if err != nil {
		t.Fatal(err)
	}
	if p.Name != "Capitol Hill" || p.Kind != "neighbourhood" || p.Country != "United States" {
		t.Errorf("fields %+v", p)
	}
	if path := srv.last().URL.Path; path != "/geocoding/-104.9849,39.7392.json" {
		t.Errorf("path=%q", path)
	}
}

func TestGeocodeMapTilerKeyRedacted(t *testing.T) {
	const key = "SECRETKEY123"
	// Non-2xx whose body echoes the key.
	srv := newFixtureServer(t, 403, []byte(`{"message":"Invalid key SECRETKEY123"}`))
	c := newMapTiler(srv.URL, key, http.DefaultClient)
	_, err := c.Search(context.Background(), "x", 1)
	if err == nil || !strings.Contains(err.Error(), "403") {
		t.Fatalf("err=%v want 403", err)
	}
	if strings.Contains(err.Error(), key) {
		t.Fatalf("key leaked: %v", err)
	}
	// Transport error (url.Error contains the full URL incl. key).
	dead := httptest.NewServer(http.NotFoundHandler())
	dead.Close()
	c2 := newMapTiler(dead.URL, key, http.DefaultClient)
	_, err = c2.Reverse(context.Background(), 1, 2)
	if err == nil {
		t.Fatal("expected error")
	}
	if strings.Contains(err.Error(), key) {
		t.Fatalf("key leaked: %v", err)
	}
	// The request URL is left out of transport errors altogether.
	if strings.Contains(err.Error(), "key=") || strings.Contains(err.Error(), "/geocoding/") {
		t.Errorf("request URL in the error: %v", err)
	}
}

func TestGeocodeLive(t *testing.T) {
	if os.Getenv("SUNNEN_LIVE") != "1" {
		t.Skip("set SUNNEN_LIVE=1 to hit the real geocoding API")
	}
	g := NewFromEnv()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	got, err := g.Search(ctx, "Eiffel Tower", 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) == 0 {
		t.Fatal("no results")
	}
	p := got[0]
	t.Logf("provider=%s first=%+v", g.Provider(), p)
	if !near(p.Lat, 48.858, 0.002) || !near(p.Lon, 2.294, 0.002) {
		t.Fatalf("got %v,%v want ~48.858,2.294", p.Lat, p.Lon)
	}
}

func TestGeocodeLRUTTLExpires(t *testing.T) {
	l := newLRU(4)
	now := time.Unix(1_700_000_000, 0)
	l.now = func() time.Time { return now }
	l.put("a", []Place{{Name: "a"}})
	now = now.Add(l.ttl - time.Second)
	if _, ok := l.get("a"); !ok {
		t.Fatal("entry should be live before TTL")
	}
	now = now.Add(2 * time.Second)
	if _, ok := l.get("a"); ok {
		t.Fatal("entry should expire after TTL")
	}
}

func TestGeocodeNominatimKindFallsBackToType(t *testing.T) {
	body := []byte(`[{"lat":"1","lon":"2","name":"X","display_name":"X","type":"peak","address":{"country":"Nepal"},"boundingbox":["0","1","2","3"]}]`)
	srv := newFixtureServer(t, 200, body)
	got, err := testNominatim(srv.URL).Search(context.Background(), "x", 1)
	if err != nil || len(got) != 1 {
		t.Fatalf("got %v, %v", got, err)
	}
	if got[0].Kind != "peak" || got[0].Country != "Nepal" || got[0].BBox != [4]float64{2, 0, 3, 1} {
		t.Fatalf("%+v", got[0])
	}
}
