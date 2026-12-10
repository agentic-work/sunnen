package sources

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	userAgent = "Sunnen/1.2 (+https://github.com/agentic-work/sunnen)"
	// FetchTimeout bounds one request, redirects and body included.
	FetchTimeout = 20 * time.Second
	// MaxBodyBytes is the largest response the fetcher will hand back.
	MaxBodyBytes = 8 << 20
	maxURLLength = 8192 // a forecast grid of points is the longest the app builds
	maxRedirects = 3
	// A runaway caller is stopped here: a burst of 40 requests, then 4 a second.
	rateBurst     = 40
	ratePerSecond = 4

	accuWeatherHost = "dataservice.accuweather.com"
	mapTilerHost    = "api.maptiler.com"
)

// Response is what a fetch hands back: the HTTP status, and the body when the
// status is 2xx.
type Response struct {
	Status int
	Body   []byte
}

// Fetcher is the only HTTP client that talks to data sources. It refuses any
// URL whose host is not on the registry's allow-list, follows redirects only
// to allow-listed hosts, bounds time and size, and adds the user's key where a
// source needs one, so keys never have to leave the Go side.
type Fetcher struct {
	reg  *Registry
	keys *Keys
	hc   *http.Client

	mu     sync.Mutex
	tokens float64
	last   time.Time
	now    func() time.Time
	on     map[string]bool // source id -> switched on
}

// SetEnabled records which sources the user has switched on. Get refuses the
// hosts of every other source, so a source that is off makes no requests.
func (f *Fetcher) SetEnabled(ids []string) {
	on := make(map[string]bool, len(ids))
	for _, id := range ids {
		if s := f.reg.ByID(id); s != nil && !s.Planned {
			on[id] = true
		}
	}
	f.mu.Lock()
	f.on = on
	f.mu.Unlock()
}

// Enabled reports whether a source is switched on.
func (f *Fetcher) Enabled(id string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.on[id]
}

// hostEnabled reports whether some switched-on source lists host.
func (f *Fetcher) hostEnabled(host string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := range f.reg.Sources {
		s := &f.reg.Sources[i]
		if !f.on[s.ID] {
			continue
		}
		for _, h := range s.Hosts {
			if strings.EqualFold(h, host) {
				return true
			}
		}
	}
	return false
}

// NewFetcher builds a fetcher. transport may be nil (the default transport).
func NewFetcher(reg *Registry, keys *Keys, transport http.RoundTripper) *Fetcher {
	f := &Fetcher{reg: reg, keys: keys, tokens: rateBurst, now: time.Now, on: map[string]bool{}}
	for i := range reg.Sources {
		if reg.Sources[i].DefaultOn {
			f.on[reg.Sources[i].ID] = true
		}
	}
	f.hc = &http.Client{
		Transport: transport,
		Timeout:   FetchTimeout,
		// A redirect may only stay on the host that was asked. Go sends the
		// previous URL, query included, as the Referer of a redirected
		// request, so following one to another host (even an allow-listed
		// one) would hand a key carried in the query to that host, and would
		// let one source's answer start a request to a source that is off.
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > maxRedirects {
				return errors.New("too many redirects")
			}
			if err := f.checkURL(req.URL); err != nil {
				return fmt.Errorf("redirect refused: %w", err)
			}
			if !strings.EqualFold(req.URL.Hostname(), via[0].URL.Hostname()) {
				return errors.New("redirect refused: it leaves the host that was asked")
			}
			req.Header.Del("Referer")
			return nil
		},
	}
	return f
}

func (f *Fetcher) checkURL(u *url.URL) error {
	switch {
	case u.Scheme != "https":
		return errors.New("only https is allowed")
	case u.User != nil:
		return errors.New("credentials in a URL are not allowed")
	case u.Port() != "" && u.Port() != "443":
		return errors.New("only the standard https port is allowed")
	case !f.reg.AllowedHost(u.Hostname()):
		return fmt.Errorf("%s is not an allowed data source host", safeHost(u))
	}
	return nil
}

func safeHost(u *url.URL) string {
	h := u.Hostname()
	if len(h) > 80 {
		h = h[:80]
	}
	return fmt.Sprintf("%q", h)
}

func (f *Fetcher) take() bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	t := f.now()
	if !f.last.IsZero() {
		f.tokens += t.Sub(f.last).Seconds() * ratePerSecond
		if f.tokens > rateBurst {
			f.tokens = rateBurst
		}
	}
	f.last = t
	if f.tokens < 1 {
		return false
	}
	f.tokens--
	return true
}

// Get fetches an allow-listed https URL. Errors name the host and the reason
// and never contain a key or a query string.
func (f *Fetcher) Get(ctx context.Context, rawURL string) (Response, error) {
	if len(rawURL) > maxURLLength {
		return Response{}, errors.New("request refused: the URL is too long")
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return Response{}, errors.New("request refused: not a valid URL")
	}
	if err := f.checkURL(u); err != nil {
		return Response{}, fmt.Errorf("request refused: %w", err)
	}
	if !f.hostEnabled(u.Hostname()) {
		return Response{}, fmt.Errorf("request refused: the source behind %s is switched off", safeHost(u))
	}
	hdr := http.Header{}
	if strings.EqualFold(u.Hostname(), accuWeatherHost) {
		key, _ := f.keys.Get("accuweather")
		if key == "" {
			return Response{}, errors.New("AccuWeather needs your key")
		}
		hdr.Set("Authorization", "Bearer "+key)
	}
	return f.do(ctx, u, hdr)
}

func (f *Fetcher) do(ctx context.Context, u *url.URL, hdr http.Header) (Response, error) {
	host := u.Hostname()
	if !f.take() {
		return Response{}, fmt.Errorf("%s: too many requests from the app, slow down", host)
	}
	ctx, cancel := context.WithTimeout(ctx, FetchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return Response{}, fmt.Errorf("%s: could not build the request", host)
	}
	for k, v := range hdr {
		req.Header[k] = v
	}
	req.Header.Set("User-Agent", userAgent)
	if req.Header.Get("Accept") == "" {
		req.Header.Set("Accept", "application/json, text/plain;q=0.9, */*;q=0.5")
	}
	resp, err := f.hc.Do(req)
	if err != nil {
		return Response{}, fmt.Errorf("%s: %s", host, f.reason(ctx, err))
	}
	defer resp.Body.Close()
	out := Response{Status: resp.StatusCode}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
		return out, nil
	}
	if ct := resp.Header.Get("Content-Type"); !dataContentType(ct) {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
		return Response{}, fmt.Errorf("%s: the answer is not data (it may be a sign-in page from the network you are on)", host)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, MaxBodyBytes+1))
	if err != nil {
		return Response{}, fmt.Errorf("%s: %s", host, f.reason(ctx, err))
	}
	if len(body) > MaxBodyBytes {
		return Response{}, fmt.Errorf("%s: the response is larger than %d MB", host, MaxBodyBytes>>20)
	}
	out.Body = body
	return out, nil
}

// dataContentType reports whether a 2xx answer may be handed to the page as
// data. Every source answers with JSON, XML or plain text. A web page is
// refused: that is what a captive portal or a filtering proxy sends in place
// of the real answer. So are images and other binary types, which the page
// never asks the fetcher for. An answer with no Content-Type is let through;
// the callers parse strictly.
func dataContentType(header string) bool {
	if strings.TrimSpace(header) == "" {
		return true
	}
	mt, _, err := mime.ParseMediaType(header)
	if err != nil {
		return false
	}
	switch {
	case mt == "application/json", mt == "application/xml", mt == "text/xml", mt == "text/plain", mt == "text/csv":
		return true
	case strings.HasPrefix(mt, "application/") && (strings.HasSuffix(mt, "+json") || strings.HasSuffix(mt, "+xml")):
		return true
	case mt == "application/vnd.geo+json", mt == "application/geo+json":
		return true
	}
	return false
}

// reason turns a transport error into a short message with no URL in it.
func (f *Fetcher) reason(ctx context.Context, err error) string {
	var ue *url.Error
	if errors.As(err, &ue) {
		if ue.Timeout() {
			return "timed out"
		}
		err = ue.Err // drop the URL (and any key in its query)
	}
	if errors.Is(err, context.DeadlineExceeded) || ctx.Err() == context.DeadlineExceeded {
		return "timed out"
	}
	if errors.Is(err, context.Canceled) {
		return "cancelled"
	}
	msg := f.keys.Scrub(err.Error())
	if len(msg) > 160 {
		msg = msg[:160] + "…"
	}
	return msg
}

// KeyTest is the outcome of checking a key against its provider.
type KeyTest struct {
	OK      bool
	Message string
}

// TestKey makes one small request with the key and says whether the provider
// accepted it. An empty key tests the one already in use. The message never
// contains the key.
func (f *Fetcher) TestKey(ctx context.Context, id, key string) KeyTest {
	s := f.reg.ByID(id)
	if s == nil || s.Key == nil {
		return KeyTest{Message: "This source does not take a key."}
	}
	key = strings.TrimSpace(key)
	if key == "" {
		key, _ = f.keys.Get(id)
		if key == "" {
			return KeyTest{Message: "No key is saved yet."}
		}
	}
	if !f.reg.ValidKey(id, key) {
		return KeyTest{Message: ErrInvalidKey.Error()}
	}
	var (
		u   *url.URL
		hdr = http.Header{}
	)
	switch id {
	case "maptiler":
		u = &url.URL{Scheme: "https", Host: mapTilerHost, Path: "/tiles/satellite-v2/tiles.json", RawQuery: url.Values{"key": {key}}.Encode()}
	case "accuweather":
		// Greenwich: a neutral, fixed place.
		u = &url.URL{Scheme: "https", Host: accuWeatherHost, Path: "/locations/v1/cities/geoposition/search", RawQuery: url.Values{"q": {"51.4779,0"}}.Encode()}
		hdr.Set("Authorization", "Bearer "+key)
	default:
		return KeyTest{Message: "There is no check for this source yet."}
	}
	if err := f.checkURL(u); err != nil {
		return KeyTest{Message: "The check was refused: " + err.Error()}
	}
	resp, err := f.do(ctx, u, hdr)
	if err != nil {
		return KeyTest{Message: "Could not reach " + s.Provider + ": " + strings.ReplaceAll(err.Error(), key, "REDACTED")}
	}
	switch {
	case resp.Status >= 200 && resp.Status <= 299:
		return KeyTest{OK: true, Message: s.Provider + " accepted the key."}
	case resp.Status == http.StatusUnauthorized, resp.Status == http.StatusForbidden && id == "maptiler":
		return KeyTest{Message: s.Provider + " did not accept this key."}
	case resp.Status == http.StatusForbidden:
		return KeyTest{Message: s.Provider + " knows the key, but its plan does not include this request."}
	case resp.Status == http.StatusTooManyRequests:
		return KeyTest{Message: s.Provider + " says the key is over its request limit."}
	default:
		return KeyTest{Message: fmt.Sprintf("%s answered HTTP %d.", s.Provider, resp.Status)}
	}
}
