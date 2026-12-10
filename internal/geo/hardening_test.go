package geo

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

// A key that is not URL-safe is never sent to MapTiler: the app falls back to
// the keyless geocoder, the same way the map refuses the key for tiles.
func TestNewFromEnvRefusesMalformedKey(t *testing.T) {
	for _, key := range []string{`"abcd1234efgh"`, "abc+def/ghi=", "short", "has space 12345"} {
		t.Setenv("SUNNEN_MAPTILER_KEY", key)
		if p := NewFromEnv().Provider(); p != "nominatim" {
			t.Errorf("key %q: provider = %q, want nominatim", key, p)
		}
	}
	t.Setenv("SUNNEN_MAPTILER_KEY", "AbCd1234efGH5678ijkl")
	if p := NewFromEnv().Provider(); p != "maptiler" {
		t.Errorf("valid key: provider = %q, want maptiler", p)
	}
}

// The key must not appear in an error in any form: raw, query-escaped or
// path-escaped. The transport error carries the URL, where the key is encoded.
func TestMapTilerKeyRedactedInEncodedForms(t *testing.T) {
	for _, key := range []string{"abc+def/ghi=", `"abcd1234efgh"`, "with space&x=1"} {
		dead := httptest.NewServer(http.NotFoundHandler())
		dead.Close()
		_, err := newMapTiler(dead.URL, key, http.DefaultClient).Search(context.Background(), "den", 8)
		if err == nil {
			t.Fatalf("key %q: expected a transport error", key)
		}
		msg := err.Error()
		for _, form := range []string{key, url.QueryEscape(key), url.PathEscape(key)} {
			if strings.Contains(msg, form) {
				t.Errorf("key %q leaked as %q in: %s", key, form, msg)
			}
		}
		if strings.Contains(msg, "key=") {
			t.Errorf("key %q: the request URL is still in the error: %s", key, msg)
		}

		// A body that echoes the key back in its encoded form.
		srv := newFixtureServer(t, 403, []byte("bad key "+url.QueryEscape(key)+" / "+url.PathEscape(key)))
		_, err = newMapTiler(srv.URL, key, http.DefaultClient).Search(context.Background(), "den", 8)
		if err == nil {
			t.Fatalf("key %q: expected HTTP 403", key)
		}
		for _, form := range []string{key, url.QueryEscape(key), url.PathEscape(key)} {
			if strings.Contains(err.Error(), form) {
				t.Errorf("key %q leaked from the body as %q in: %s", key, form, err)
			}
		}
	}
}

// A redirect to another host is not followed: Go would send the previous URL,
// key included, in the Referer header.
func TestDefaultClientRefusesCrossHostRedirect(t *testing.T) {
	var otherHits atomic.Int32
	var referer atomic.Value
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		otherHits.Add(1)
		referer.Store(r.Header.Get("Referer"))
		w.Write([]byte(`{"features":[]}`))
	}))
	defer other.Close()
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, other.URL+"/elsewhere", http.StatusFound)
	}))
	defer first.Close()

	_, err := newMapTiler(first.URL, "SECRETKEY123", nil).Search(context.Background(), "den", 8)
	if err == nil || !strings.Contains(err.Error(), "302") {
		t.Errorf("err = %v, want the 302 reported as an error", err)
	}
	if n := otherHits.Load(); n != 0 {
		t.Errorf("redirect target got %d request(s) (Referer %q), want none", n, referer.Load())
	}

	_, err = newNominatim(first.URL, nil).Search(context.Background(), "den", 8)
	if err == nil || otherHits.Load() != 0 {
		t.Errorf("nominatim followed a cross-host redirect (err %v, hits %d)", err, otherHits.Load())
	}
}

// A redirect that stays on the same host is still followed.
func TestDefaultClientFollowsSameHostRedirect(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/v2/") {
			http.Redirect(w, r, "/v2"+r.URL.Path+"?"+r.URL.RawQuery, http.StatusFound)
			return
		}
		w.Write([]byte(`{"features":[{"text":"Denver","center":[-104.98,39.74]}]}`))
	}))
	defer srv.Close()
	got, err := newMapTiler(srv.URL, "SECRETKEY123", nil).Search(context.Background(), "den", 8)
	if err != nil || len(got) != 1 {
		t.Errorf("same-host redirect: got %v, err %v", got, err)
	}
}

func TestValidCoord(t *testing.T) {
	nan, inf := math.NaN(), math.Inf(1)
	for _, c := range []struct {
		lat, lon float64
		want     bool
	}{
		{0, 0, true}, {90, 180, true}, {-90, -180, true}, {39.74, -104.98, true},
		{90.0001, 0, false}, {-91, 0, false}, {0, 180.5, false}, {0, -181, false},
		{nan, 0, false}, {0, nan, false}, {inf, 0, false}, {0, -inf, false}, {1e9, 0, false},
	} {
		if got := validCoord(c.lat, c.lon); got != c.want {
			t.Errorf("validCoord(%v, %v) = %v, want %v", c.lat, c.lon, got, c.want)
		}
	}
}

// One bad row from the geocoder is dropped; it must not reach the frontend
// (NaN cannot be encoded as JSON, so it would fail the whole search).
func TestNominatimDropsRowsWithImpossibleCoordinates(t *testing.T) {
	body := `[
	 {"lat":"NaN","lon":"1","display_name":"nan lat"},
	 {"lat":"1","lon":"Inf","display_name":"inf lon"},
	 {"lat":"1e9","lon":"1","display_name":"huge lat"},
	 {"lat":"95","lon":"10","display_name":"lat out of range"},
	 {"lat":"10","lon":"-200","display_name":"lon out of range"},
	 {"lat":"39.74","lon":"-104.98","display_name":"Denver, Colorado","boundingbox":["39.6","NaN","-105.1","-104.6"]},
	 {"lat":"35.68","lon":"139.65","display_name":"Tokyo, Japan","boundingbox":["35.5","35.8","139.5","139.9"]}
	]`
	srv := newFixtureServer(t, 200, []byte(body))
	got, err := testNominatim(srv.URL).Search(context.Background(), "x", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Name != "Denver" || got[1].Name != "Tokyo" {
		t.Fatalf("got %+v, want only Denver and Tokyo", got)
	}
	if got[0].BBox != ([4]float64{}) {
		t.Errorf("a box with a non-finite member must be dropped, got %v", got[0].BBox)
	}
	if got[1].BBox != ([4]float64{139.5, 35.5, 139.9, 35.8}) {
		t.Errorf("valid box changed: %v", got[1].BBox)
	}

	rev := newFixtureServer(t, 200, []byte(`{"lat":"NaN","lon":"1","display_name":"nowhere"}`))
	if p, err := testNominatim(rev.URL).Reverse(context.Background(), 1, 1); err == nil {
		t.Errorf("reverse with a NaN latitude returned %+v, want an error", p)
	}
}

func TestMapTilerDropsRowsWithImpossibleCoordinates(t *testing.T) {
	body := `{"features":[
	 {"text":"bad lat","center":[10,95]},
	 {"text":"bad lon","center":[1e9,10]},
	 {"text":"Denver","center":[-104.98,39.74],"bbox":[-105.1,39.6,720,39.9]},
	 {"text":"Tokyo","center":[139.65,35.68],"bbox":[139.5,35.5,139.9,35.8]}
	]}`
	srv := newFixtureServer(t, 200, []byte(body))
	c := newMapTiler(srv.URL, "SECRETKEY123", http.DefaultClient)
	got, err := c.Search(context.Background(), "x", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Name != "Denver" || got[1].Name != "Tokyo" {
		t.Fatalf("got %+v, want only Denver and Tokyo", got)
	}
	if got[0].BBox != ([4]float64{}) {
		t.Errorf("an impossible box must be dropped, got %v", got[0].BBox)
	}
	if got[1].BBox != ([4]float64{139.5, 35.5, 139.9, 35.8}) {
		t.Errorf("valid box changed: %v", got[1].BBox)
	}

	bad := newFixtureServer(t, 200, []byte(`{"features":[{"text":"bad","center":[10,95]}]}`))
	if p, err := newMapTiler(bad.URL, "SECRETKEY123", http.DefaultClient).Reverse(context.Background(), 1, 1); err == nil {
		t.Errorf("reverse with latitude 95 returned %+v, want an error", p)
	}
}
