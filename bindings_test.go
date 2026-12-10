package main

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"runtime"
	"testing"
	"time"

	"github.com/agentic-work/sunnen/internal/geo"
)

const (
	denLat, denLon = 39.7392, -104.9903
	lyrLat, lyrLon = 78.2232, 15.6267 // Longyearbyen, Svalbard
)

// The version the app reports must be the one the installers are stamped with.
func TestAppVersionMatchesWailsJSON(t *testing.T) {
	raw, err := os.ReadFile("wails.json")
	if err != nil {
		t.Fatal(err)
	}
	var cfg struct {
		Info struct {
			ProductVersion string `json:"productVersion"`
		} `json:"info"`
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Info.ProductVersion != appVersion {
		t.Errorf("wails.json productVersion %q != appVersion %q", cfg.Info.ProductVersion, appVersion)
	}
}

func ms(y int, m time.Month, d, hh, mm int) int64 {
	return time.Date(y, m, d, hh, mm, 0, 0, time.UTC).UnixMilli()
}

func TestSunAt(t *testing.T) {
	a := NewApp()
	at := ms(2026, 6, 21, 18, 0)
	s := a.SunAt(denLat, denLon, at)
	if s.UnixMs != at {
		t.Errorf("UnixMs = %d, want %d", s.UnixMs, at)
	}
	if math.Abs(s.SubsolarLat-s.Declination) > 1e-9 {
		t.Errorf("subsolarLat %v != decl %v", s.SubsolarLat, s.Declination)
	}
	if math.Abs(s.Declination-23.43) > 0.05 {
		t.Errorf("June solstice decl = %v", s.Declination)
	}
	if s.Obliquity < 23.4 || s.Obliquity > 23.45 {
		t.Errorf("obliquity = %v", s.Obliquity)
	}
	// Directly under the sun the elevation is ~90.
	if e := a.SunAt(s.SubsolarLat, s.SubsolarLon, at).Elevation; e < 89.9 {
		t.Errorf("elevation at subsolar point = %v", e)
	}
}

func TestLatLonNormalisation(t *testing.T) {
	a := NewApp()
	at := ms(2026, 3, 1, 12, 0)
	base := a.SunAt(denLat, denLon, at)
	for _, lon := range []float64{denLon + 360, denLon - 360, denLon + 720} {
		got := a.SunAt(denLat, lon, at)
		if math.Abs(got.Azimuth-base.Azimuth) > 1e-6 || math.Abs(got.Elevation-base.Elevation) > 1e-6 {
			t.Errorf("lon %v: az/el %v/%v, want %v/%v", lon, got.Azimuth, got.Elevation, base.Azimuth, base.Elevation)
		}
	}
	if tz := a.TimeZoneAt(denLat, denLon+360, at); tz.Name != "America/Denver" {
		t.Errorf("wrapped lon tz = %q", tz.Name)
	}
	// lat clamped to the pole: same result as lat=90.
	if a.SunAt(120, 0, at).Elevation != a.SunAt(90, 0, at).Elevation {
		t.Error("lat not clamped to 90")
	}
	if a.SunAt(-120, 0, at).Elevation != a.SunAt(-90, 0, at).Elevation {
		t.Error("lat not clamped to -90")
	}
	for in, want := range map[float64]float64{0: 0, 180: 180, -180: -180, 190: -170, -190: 170, 540: 180, 360: 0} {
		if got := wrapLon(in); math.Abs(got-want) > 1e-9 {
			t.Errorf("wrapLon(%v) = %v, want %v", in, got, want)
		}
	}
}

func TestDayAt(t *testing.T) {
	a := NewApp()
	cases := []struct {
		name     string
		lat, lon float64
		at       int64
		date     string
		tz       string
		polarN   bool
		polarD   bool
	}{
		// 12:00 MDT
		{"Denver noon", denLat, denLon, ms(2026, 6, 21, 18, 0), "2026-06-21", "America/Denver", false, false},
		// 21:00 MDT on the 21st is already the 22nd in UTC: must still be the local 21st.
		{"Denver evening", denLat, denLon, ms(2026, 6, 22, 3, 0), "2026-06-21", "America/Denver", false, false},
		// 07:00 UTC on the 22nd is 01:00 MDT on the 22nd: local 22nd.
		{"Denver after midnight", denLat, denLon, ms(2026, 6, 22, 7, 0), "2026-06-22", "America/Denver", false, false},
		{"Svalbard polar night", lyrLat, lyrLon, ms(2026, 12, 21, 12, 0), "2026-12-21", "Arctic/Longyearbyen", true, false},
		{"Svalbard polar day", lyrLat, lyrLon, ms(2026, 6, 21, 12, 0), "2026-06-21", "Arctic/Longyearbyen", false, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			d := a.DayAt(c.lat, c.lon, c.at)
			if d.DateISO != c.date {
				t.Errorf("dateISO = %q, want %q", d.DateISO, c.date)
			}
			if d.TimeZone != c.tz {
				t.Errorf("timeZone = %q, want %q", d.TimeZone, c.tz)
			}
			if d.PolarNight != c.polarN || d.PolarDay != c.polarD {
				t.Errorf("polarNight/Day = %v/%v, want %v/%v", d.PolarNight, d.PolarDay, c.polarN, c.polarD)
			}
			if c.polarN || c.polarD {
				if d.Sunrise != 0 || d.Sunset != 0 {
					t.Errorf("polar: sunrise/sunset = %d/%d, want 0/0", d.Sunrise, d.Sunset)
				}
				return
			}
			if !(d.Sunrise > 0 && d.Sunrise < d.SolarNoon && d.SolarNoon < d.Sunset) {
				t.Errorf("want 0 < sunrise < noon < sunset, got %d %d %d", d.Sunrise, d.SolarNoon, d.Sunset)
			}
			loc, _ := time.LoadLocation(c.tz)
			if got := time.UnixMilli(d.SolarNoon).In(loc).Format("2006-01-02"); got != c.date {
				t.Errorf("solar noon on local %s, want %s", got, c.date)
			}
			if math.Abs(d.DayLengthSec-float64(d.Sunset-d.Sunrise)/1000) > 1 {
				t.Errorf("dayLengthSec %v vs sunset-sunrise %v", d.DayLengthSec, float64(d.Sunset-d.Sunrise)/1000)
			}
		})
	}
	// Denver solstice sanity: sunrise ~05:32 MDT, sunset ~20:31 MDT.
	d := a.DayAt(denLat, denLon, ms(2026, 6, 21, 18, 0))
	loc, _ := time.LoadLocation("America/Denver")
	if s := time.UnixMilli(d.Sunrise).In(loc).Format("15:04"); s < "05:28" || s > "05:36" {
		t.Errorf("Denver sunrise %s", s)
	}
	if s := time.UnixMilli(d.Sunset).In(loc).Format("15:04"); s < "20:27" || s > "20:35" {
		t.Errorf("Denver sunset %s", s)
	}
}

func TestSunPath(t *testing.T) {
	a := NewApp()
	at := ms(2026, 6, 21, 18, 0)
	for _, c := range []struct{ in, want int }{{0, 1}, {-5, 1}, {1, 1}, {15, 15}, {60, 60}, {1000, 60}} {
		p := a.SunPath(denLat, denLon, at, c.in)
		if len(p) < 2 {
			t.Fatalf("stepMin %d: %d samples", c.in, len(p))
		}
		if step := p[1].UnixMs - p[0].UnixMs; step != int64(c.want)*60000 {
			t.Errorf("stepMin %d: step = %dms, want %d min", c.in, step, c.want)
		}
	}
	p := a.SunPath(denLat, denLon, at, 60)
	loc, _ := time.LoadLocation("America/Denver")
	if s := time.UnixMilli(p[0].UnixMs).In(loc).Format("2006-01-02 15:04"); s != "2026-06-21 00:00" {
		t.Errorf("path starts at %s, want local midnight", s)
	}
}

func TestAnalemma(t *testing.T) {
	a := NewApp()
	at := ms(2026, 6, 21, 18, 0) // 12:00 MDT
	p := a.Analemma(denLat, denLon, at)
	if len(p) != 365 {
		t.Fatalf("len = %d, want 365", len(p))
	}
	// 12:00 at the offset in force on the requested day (MDT), all year.
	mdt := time.FixedZone("MDT", -6*3600)
	for _, s := range []SampleDTO{p[0], p[180], p[364]} {
		if c := time.UnixMilli(s.UnixMs).In(mdt).Format("15:04"); c != "12:00" {
			t.Errorf("sample at %s UTC-6, want 12:00", c)
		}
	}
}

func TestYearDaylight(t *testing.T) {
	a := NewApp()
	rows := a.YearDaylight(denLat, denLon, 2026)
	if len(rows) != 365 {
		t.Fatalf("2026 rows = %d, want 365", len(rows))
	}
	if rows[0].DateISO != "2026-01-01" || rows[364].DateISO != "2026-12-31" {
		t.Errorf("first/last = %s/%s", rows[0].DateISO, rows[364].DateISO)
	}
	if n := len(a.YearDaylight(denLat, denLon, 2024)); n != 366 {
		t.Errorf("2024 rows = %d, want 366", n)
	}
	// Local-day check: noon of Jan 1 falls on Jan 1 in Denver time.
	loc, _ := time.LoadLocation("America/Denver")
	if got := time.UnixMilli(rows[0].SolarNoon).In(loc).Format("2006-01-02"); got != "2026-01-01" {
		t.Errorf("row0 noon local date %s", got)
	}
	for _, r := range a.YearDaylight(lyrLat, lyrLon, 2026) {
		if r.PolarNight && r.Sunrise != 0 {
			t.Fatalf("%s polar night has sunrise %d", r.DateISO, r.Sunrise)
		}
	}
}

func TestTimeZoneAtBinding(t *testing.T) {
	a := NewApp()
	cases := []struct {
		name     string
		lat, lon float64
		at       int64
		tz       string
		off      int
		abbrev   string
	}{
		{"Denver winter", denLat, denLon, ms(2026, 1, 15, 12, 0), "America/Denver", -420, "MST"},
		{"Denver summer", denLat, denLon, ms(2026, 7, 15, 12, 0), "America/Denver", -360, "MDT"},
		{"Sydney summer", -33.8688, 151.2093, ms(2026, 1, 15, 12, 0), "Australia/Sydney", 660, "AEDT"},
		{"Sydney winter", -33.8688, 151.2093, ms(2026, 7, 15, 12, 0), "Australia/Sydney", 600, "AEST"},
		{"Kathmandu", 27.7172, 85.3240, ms(2026, 7, 15, 12, 0), "Asia/Kathmandu", 345, "+0545"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := a.TimeZoneAt(c.lat, c.lon, c.at)
			want := TimeZoneDTO{Name: c.tz, OffsetMinutes: c.off, Abbrev: c.abbrev}
			if got != want {
				t.Errorf("got %+v, want %+v", got, want)
			}
		})
	}
}

type fakeGeocoder struct {
	places   []geo.Place
	limit    int
	hadDL    bool
	revLat   float64
	revLon   float64
	provider string
}

func (f *fakeGeocoder) Search(ctx context.Context, q string, limit int) ([]geo.Place, error) {
	f.limit = limit
	_, f.hadDL = ctx.Deadline()
	if len(f.places) > limit {
		return f.places[:limit], nil
	}
	return f.places, nil
}

func (f *fakeGeocoder) Reverse(ctx context.Context, lat, lon float64) (geo.Place, error) {
	_, f.hadDL = ctx.Deadline()
	f.revLat, f.revLon = lat, lon
	return geo.Place{Name: "Denver", Lat: lat, Lon: lon, Country: "United States", BBox: [4]float64{1, 2, 3, 4}}, nil
}

func (f *fakeGeocoder) Provider() string { return f.provider }

func withFake(t *testing.T) *fakeGeocoder {
	t.Helper()
	f := &fakeGeocoder{provider: "fake"}
	for i := 0; i < 12; i++ {
		f.places = append(f.places, geo.Place{Name: "Denver", DisplayName: "Denver, CO", Lat: denLat, Lon: denLon, Kind: "city", Country: "US", BBox: [4]float64{-105.1, 39.6, -104.6, 39.9}})
	}
	f.places[1] = geo.Place{Name: "Tokyo", Lat: 35.6762, Lon: 139.6503}
	prev := setGeocoder(f)
	t.Cleanup(func() { setGeocoder(prev) })
	return f
}

func TestSearchAndReverse(t *testing.T) {
	f := withFake(t)
	a := NewApp() // ctx nil: must not panic
	res, err := a.Search("denver")
	if err != nil {
		t.Fatal(err)
	}
	if len(res) != 8 || f.limit != 8 {
		t.Fatalf("len = %d, limit = %d, want 8/8", len(res), f.limit)
	}
	if !f.hadDL {
		t.Error("search ctx has no deadline")
	}
	want0 := PlaceDTO{Name: "Denver", DisplayName: "Denver, CO", Lat: denLat, Lon: denLon, Kind: "city", Country: "US", BBox: [4]float64{-105.1, 39.6, -104.6, 39.9}, TimeZone: "America/Denver"}
	if res[0] != want0 {
		t.Errorf("res[0] = %+v", res[0])
	}
	if res[1].TimeZone != "Asia/Tokyo" {
		t.Errorf("res[1].TimeZone = %q", res[1].TimeZone)
	}
	if empty, err := a.Search("   "); err != nil || len(empty) != 0 || empty == nil {
		t.Errorf("blank query: %v %v (want empty non-nil slice)", empty, err)
	}

	a.startup(context.Background())
	p, err := a.Reverse(denLat, denLon+360)
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(f.revLon-denLon) > 1e-9 || p.TimeZone != "America/Denver" || p.Country != "United States" {
		t.Errorf("reverse = %+v (geocoder saw lon %v)", p, f.revLon)
	}
	t.Setenv("SUNNEN_MAPTILER_KEY", "")
	want := AppInfoDTO{Version: "1.2.0", Build: "dev", GeocoderProvider: "fake", Go: runtime.Version(), ImageryProvider: "gibs"}
	if info := a.AppInfo(); info != want {
		t.Errorf("AppInfo = %+v, want %+v", info, want)
	}
	// The user's own key switches the imagery; a key that is not URL-safe never reaches a tile URL.
	t.Setenv("SUNNEN_MAPTILER_KEY", " AbCd1234efGH5678ijkl ")
	if info := a.AppInfo(); info.ImageryProvider != "maptiler" || info.ImageryKey != "AbCd1234efGH5678ijkl" {
		t.Errorf("AppInfo with a key = %+v", info)
	}
	t.Setenv("SUNNEN_MAPTILER_KEY", "bad key&x=1")
	if info := a.AppInfo(); info.ImageryProvider != "gibs" || info.ImageryKey != "" {
		t.Errorf("AppInfo with an unsafe key = %+v", info)
	}
}
