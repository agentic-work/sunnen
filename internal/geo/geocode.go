package geo

import (
	"container/list"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	userAgent       = "Sunnen/1.2 (+https://github.com/agentic-work/sunnen)"
	maxQueryRunes   = 200
	maxBodyBytes    = 2 << 20
	errBodySnippet  = 200
	nominatimBase   = "https://nominatim.openstreetmap.org"
	mapTilerBase    = "https://api.maptiler.com"
	cacheCapacity   = 256
	cacheTTL        = time.Hour
	redactedMarker  = "REDACTED"
	defaultHTTPTime = 15 * time.Second
)

// MapTilerKey returns the user's own MapTiler key from
// SUNNEN_MAPTILER_KEY, trimmed, or "" when none is set.
func MapTilerKey() string {
	return strings.TrimSpace(os.Getenv("SUNNEN_MAPTILER_KEY"))
}

// ValidTileKey reports whether key is safe to place in a map tile URL: 8 to
// 64 URL-safe letters, digits, '-' or '_'. The geocoder escapes its key, but
// tile URL templates are built by the map, so anything else is refused.
func ValidTileKey(key string) bool {
	if len(key) < 8 || len(key) > 64 {
		return false
	}
	for _, r := range key {
		ok := r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_'
		if !ok {
			return false
		}
	}
	return true
}

// NewFromEnv returns a MapTiler geocoder when SUNNEN_MAPTILER_KEY holds a
// well-formed key, otherwise a keyless Nominatim geocoder. The key rule is
// the one the map tiles use (ValidTileKey), so a mistyped value (quotes kept
// by the shell, some other secret pasted in) is never sent to MapTiler, and
// an accepted key reads the same raw and URL-encoded.
func NewFromEnv() Geocoder {
	if key := MapTilerKey(); ValidTileKey(key) {
		return newMapTiler(mapTilerBase, key, nil)
	}
	return newNominatim(nominatimBase, nil)
}

// NewWithKey returns a MapTiler geocoder for a non-empty key, otherwise the
// keyless Nominatim geocoder. The caller decides where the key comes from
// (the environment override or the system key store).
func NewWithKey(mapTilerKey string) Geocoder {
	if mapTilerKey != "" {
		return newMapTiler(mapTilerBase, mapTilerKey, nil)
	}
	return newNominatim(nominatimBase, nil)
}

// normQuery trims q and caps it at maxQueryRunes runes.
func normQuery(q string) string {
	q = strings.TrimSpace(q)
	if r := []rune(q); len(r) > maxQueryRunes {
		q = strings.TrimSpace(string(r[:maxQueryRunes]))
	}
	return q
}

func clampLimit(n, max int) int {
	if n <= 0 {
		return 5
	}
	if n > max {
		return max
	}
	return n
}

func fmtCoord(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

// validCoord reports whether lat/lon is a real place on Earth: both finite,
// latitude within [-90, 90] and longitude within [-180, 180]. A geocoder row
// that fails it is dropped: NaN and Inf cannot be encoded as JSON for the
// frontend, and the map rejects an out-of-range centre.
func validCoord(lat, lon float64) bool {
	return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 // false for NaN
}

// validBBox reports whether b = [west, south, east, north] is usable.
func validBBox(b [4]float64) bool {
	return validCoord(b[1], b[0]) && validCoord(b[3], b[2])
}

func defaultClient(hc *http.Client) *http.Client {
	if hc != nil {
		return hc
	}
	return &http.Client{Timeout: defaultHTTPTime, CheckRedirect: sameHostRedirect}
}

// sameHostRedirect follows a redirect only when it stays on the host and
// scheme of the original request. Go sets Referer to the previous URL, query
// string included, so a redirect to another host would hand it the MapTiler
// key. Anything else stops at the 3xx answer, which getJSON reports as an
// error.
func sameHostRedirect(req *http.Request, via []*http.Request) error {
	if len(via) == 0 {
		return nil
	}
	if len(via) >= 5 || req.URL.Host != via[0].URL.Host || req.URL.Scheme != via[0].URL.Scheme {
		return http.ErrUseLastResponse
	}
	return nil
}

// getJSON performs a GET and decodes a 2xx JSON body into out. Non-2xx
// responses produce an error that includes the status and a body snippet.
// scrub (may be nil) removes secrets from any text placed in an error.
func getJSON(ctx context.Context, hc *http.Client, provider, rawURL string, hdr map[string]string, scrub func(string) string, out any) error {
	if scrub == nil {
		scrub = func(s string) string { return s }
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return fmt.Errorf("%s: build request: %w", provider, err)
	}
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	resp, err := hc.Do(req)
	if err != nil {
		// A *url.Error prints the whole request URL, which may hold a key in
		// its query string: keep the cause, drop the URL.
		var ue *url.Error
		if errors.As(err, &ue) && ue.Err != nil {
			err = ue.Err
		}
		return fmt.Errorf("%s: request: %w", provider, err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	if err != nil {
		return fmt.Errorf("%s: read body: %w", provider, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		snip := scrub(strings.TrimSpace(string(body)))
		if r := []rune(snip); len(r) > errBodySnippet {
			snip = string(r[:errBodySnippet]) + "…"
		}
		return fmt.Errorf("%s: HTTP %d %s: %s", provider, resp.StatusCode, http.StatusText(resp.StatusCode), snip)
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("%s: decode response: %w", provider, err)
	}
	return nil
}

// ---------------------------------------------------------------------------
// Rate limiter: global minimum gap between requests (mutex + last time).

type limiter struct {
	mu    sync.Mutex
	last  time.Time // start time of the most recently reserved request slot
	gap   time.Duration
	now   func() time.Time
	sleep func(ctx context.Context, d time.Duration) error
}

func newLimiter(gap time.Duration) *limiter {
	return &limiter{gap: gap, now: time.Now, sleep: ctxSleep}
}

func ctxSleep(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// wait reserves the next request slot and sleeps until it, honoring ctx.
// The mutex is not held while sleeping, so concurrent callers queue up on
// successive slots and each can be cancelled independently.
func (l *limiter) wait(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	l.mu.Lock()
	now := l.now()
	slot := now
	if !l.last.IsZero() {
		if next := l.last.Add(l.gap); next.After(slot) {
			slot = next
		}
	}
	prev := l.last
	l.last = slot
	l.mu.Unlock()

	if err := l.sleep(ctx, slot.Sub(now)); err != nil {
		// Give the slot back if nobody queued behind us.
		l.mu.Lock()
		if l.last.Equal(slot) {
			l.last = prev
		}
		l.mu.Unlock()
		return err
	}
	return nil
}

// ---------------------------------------------------------------------------
// LRU cache with TTL. Values are copied on put and get so callers cannot
// corrupt cached data.

type lruEntry struct {
	key     string
	val     []Place
	expires time.Time
}

type lru struct {
	mu  sync.Mutex
	cap int
	ttl time.Duration
	now func() time.Time
	ll  *list.List
	m   map[string]*list.Element
}

func newLRU(capacity int) *lru {
	return &lru{cap: capacity, ttl: cacheTTL, now: time.Now, ll: list.New(), m: map[string]*list.Element{}}
}

func clonePlaces(p []Place) []Place {
	if p == nil {
		return nil
	}
	return append(make([]Place, 0, len(p)), p...)
}

func (c *lru) get(key string) ([]Place, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.m[key]
	if !ok {
		return nil, false
	}
	e := el.Value.(*lruEntry)
	if c.ttl > 0 && c.now().After(e.expires) {
		c.ll.Remove(el)
		delete(c.m, key)
		return nil, false
	}
	c.ll.MoveToFront(el)
	return clonePlaces(e.val), true
}

func (c *lru) put(key string, val []Place) {
	if c.cap <= 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	exp := c.now().Add(c.ttl)
	if el, ok := c.m[key]; ok {
		e := el.Value.(*lruEntry)
		e.val, e.expires = clonePlaces(val), exp
		c.ll.MoveToFront(el)
		return
	}
	c.m[key] = c.ll.PushFront(&lruEntry{key: key, val: clonePlaces(val), expires: exp})
	for c.ll.Len() > c.cap {
		old := c.ll.Back()
		c.ll.Remove(old)
		delete(c.m, old.Value.(*lruEntry).key)
	}
}

// ---------------------------------------------------------------------------
// Nominatim (OpenStreetMap). Usage policy: max 1 req/s, identifying UA, cache.

type nominatim struct {
	base  string
	hc    *http.Client
	lim   *limiter
	cache *lru
}

func newNominatim(base string, hc *http.Client) *nominatim {
	return &nominatim{
		base:  strings.TrimRight(base, "/"),
		hc:    defaultClient(hc),
		lim:   newLimiter(time.Second),
		cache: newLRU(cacheCapacity),
	}
}

func (n *nominatim) Provider() string { return "nominatim" }

type nomPlace struct {
	Lat         string   `json:"lat"`
	Lon         string   `json:"lon"`
	Name        string   `json:"name"`
	DisplayName string   `json:"display_name"`
	AddressType string   `json:"addresstype"`
	Type        string   `json:"type"`
	BoundingBox []string `json:"boundingbox"` // south, north, west, east
	Address     struct {
		Country string `json:"country"`
	} `json:"address"`
	Error string `json:"error"`
}

func (p nomPlace) toPlace() (Place, error) {
	lat, err := strconv.ParseFloat(p.Lat, 64)
	if err != nil {
		return Place{}, fmt.Errorf("nominatim: bad lat %q", p.Lat)
	}
	lon, err := strconv.ParseFloat(p.Lon, 64)
	if err != nil {
		return Place{}, fmt.Errorf("nominatim: bad lon %q", p.Lon)
	}
	if !validCoord(lat, lon) {
		return Place{}, fmt.Errorf("nominatim: coordinates out of range: %q, %q", p.Lat, p.Lon)
	}
	out := Place{
		Name:        p.Name,
		DisplayName: p.DisplayName,
		Lat:         lat,
		Lon:         lon,
		Kind:        p.AddressType,
		Country:     p.Address.Country,
	}
	if out.Kind == "" {
		out.Kind = p.Type
	}
	if out.Name == "" {
		out.Name = strings.TrimSpace(strings.SplitN(p.DisplayName, ",", 2)[0])
	}
	if len(p.BoundingBox) == 4 {
		var v [4]float64
		ok := true
		for i, s := range p.BoundingBox {
			f, err := strconv.ParseFloat(s, 64)
			if err != nil {
				ok = false
				break
			}
			v[i] = f
		}
		// [s,n,w,e] -> [w,s,e,n]
		if box := [4]float64{v[2], v[0], v[3], v[1]}; ok && validBBox(box) {
			out.BBox = box
		}
	}
	return out, nil
}

func (n *nominatim) headers() map[string]string {
	return map[string]string{"User-Agent": userAgent, "Accept-Language": "en", "Accept": "application/json"}
}

func (n *nominatim) Search(ctx context.Context, query string, limit int) ([]Place, error) {
	q := normQuery(query)
	if q == "" {
		return nil, nil
	}
	limit = clampLimit(limit, 40)
	key := strconv.Itoa(limit) + "|" + strings.ToLower(q)
	if v, ok := n.cache.get(key); ok {
		return v, nil
	}
	if err := n.lim.wait(ctx); err != nil {
		return nil, fmt.Errorf("nominatim: rate-limit wait: %w", err)
	}
	vals := url.Values{
		"format":         {"jsonv2"},
		"q":              {q},
		"limit":          {strconv.Itoa(limit)},
		"addressdetails": {"1"},
	}
	var raw []nomPlace
	if err := getJSON(ctx, n.hc, "nominatim", n.base+"/search?"+vals.Encode(), n.headers(), nil, &raw); err != nil {
		return nil, err
	}
	out := make([]Place, 0, len(raw))
	for _, r := range raw {
		p, err := r.toPlace()
		if err != nil {
			continue // skip malformed entries rather than failing the whole search
		}
		out = append(out, p)
	}
	n.cache.put(key, out)
	return clonePlaces(out), nil
}

func (n *nominatim) Reverse(ctx context.Context, lat, lon float64) (Place, error) {
	if err := n.lim.wait(ctx); err != nil {
		return Place{}, fmt.Errorf("nominatim: rate-limit wait: %w", err)
	}
	vals := url.Values{
		"format":         {"jsonv2"},
		"lat":            {fmtCoord(lat)},
		"lon":            {fmtCoord(lon)},
		"zoom":           {"14"},
		"addressdetails": {"1"},
	}
	var raw nomPlace
	if err := getJSON(ctx, n.hc, "nominatim", n.base+"/reverse?"+vals.Encode(), n.headers(), nil, &raw); err != nil {
		return Place{}, err
	}
	if raw.Error != "" {
		return Place{}, fmt.Errorf("nominatim: reverse %s,%s: %s", fmtCoord(lat), fmtCoord(lon), raw.Error)
	}
	return raw.toPlace()
}

// ---------------------------------------------------------------------------
// MapTiler geocoding. The API key must never appear in logs or errors.

type mapTiler struct {
	base string
	key  string
	hc   *http.Client
}

func newMapTiler(base, key string, hc *http.Client) *mapTiler {
	return &mapTiler{base: strings.TrimRight(base, "/"), key: key, hc: defaultClient(hc)}
}

func (m *mapTiler) Provider() string { return "maptiler" }

type mtCollection struct {
	Features []mtFeature `json:"features"`
}

type mtFeature struct {
	ID        string     `json:"id"`
	Text      string     `json:"text"`
	PlaceName string     `json:"place_name"`
	PlaceType []string   `json:"place_type"`
	Center    []float64  `json:"center"` // lon, lat
	BBox      []float64  `json:"bbox"`   // w, s, e, n
	Context   []mtCtxRef `json:"context"`
}

type mtCtxRef struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

func (f mtFeature) toPlace() (Place, bool) {
	if len(f.Center) < 2 || !validCoord(f.Center[1], f.Center[0]) {
		return Place{}, false
	}
	p := Place{Name: f.Text, DisplayName: f.PlaceName, Lon: f.Center[0], Lat: f.Center[1]}
	if len(f.PlaceType) > 0 {
		p.Kind = f.PlaceType[0]
	}
	if len(f.BBox) == 4 {
		if box := [4]float64{f.BBox[0], f.BBox[1], f.BBox[2], f.BBox[3]}; validBBox(box) {
			p.BBox = box
		}
	}
	for _, c := range f.Context {
		if strings.HasPrefix(c.ID, "country") {
			p.Country = c.Text
			break
		}
	}
	if p.Country == "" && p.Kind == "country" {
		p.Country = p.Name
	}
	return p, true
}

// scrub replaces the API key with a REDACTED marker, in its raw form and in
// the two forms it takes inside a URL.
func (m *mapTiler) scrub(s string) string {
	if m.key == "" {
		return s
	}
	for _, form := range []string{m.key, url.QueryEscape(m.key), url.PathEscape(m.key)} {
		s = strings.ReplaceAll(s, form, redactedMarker)
	}
	return s
}

func (m *mapTiler) get(ctx context.Context, path string, limit int) (mtCollection, error) {
	vals := url.Values{"key": {m.key}}
	if limit > 0 {
		vals.Set("limit", strconv.Itoa(limit))
	}
	var fc mtCollection
	err := getJSON(ctx, m.hc, "maptiler", m.base+path+"?"+vals.Encode(),
		map[string]string{"User-Agent": userAgent, "Accept": "application/json"}, m.scrub, &fc)
	if err != nil {
		// Belt and braces: never let the key escape, even at the cost of wrapping.
		if msg := err.Error(); m.scrub(msg) != msg {
			return fc, errors.New(m.scrub(msg))
		}
	}
	return fc, err
}

func (m *mapTiler) Search(ctx context.Context, query string, limit int) ([]Place, error) {
	q := normQuery(query)
	if q == "" {
		return nil, nil
	}
	fc, err := m.get(ctx, "/geocoding/"+url.PathEscape(q)+".json", clampLimit(limit, 10))
	if err != nil {
		return nil, err
	}
	out := make([]Place, 0, len(fc.Features))
	for _, f := range fc.Features {
		if p, ok := f.toPlace(); ok {
			out = append(out, p)
		}
	}
	return out, nil
}

func (m *mapTiler) Reverse(ctx context.Context, lat, lon float64) (Place, error) {
	fc, err := m.get(ctx, "/geocoding/"+fmtCoord(lon)+","+fmtCoord(lat)+".json", 0)
	if err != nil {
		return Place{}, err
	}
	for _, f := range fc.Features {
		if p, ok := f.toPlace(); ok {
			return p, nil
		}
	}
	return Place{}, fmt.Errorf("maptiler: reverse %s,%s: no result", fmtCoord(lat), fmtCoord(lon))
}
