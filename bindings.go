package main

import (
	"context"
	"math"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/agentic-work/solar"
	"github.com/agentic-work/sunnen/internal/geo"
)

// buildStamp is set by the release scripts (-ldflags "-X main.buildStamp=...").
// Two builds of the same version are told apart by it in Settings > About.
var buildStamp = "dev"

const (
	appVersion    = "1.2.1"
	searchLimit   = 8
	geocodeTimout = 10 * time.Second
)

// The geocoder is process-wide: App has no field for it. It is
// created once, lazily, with the MapTiler key in use (if any); tests swap it
// with setGeocoder, and a key or switch change resets it to nil.
var (
	gcMu sync.Mutex
	gc   geo.Geocoder
)

func geocoder() geo.Geocoder {
	gcMu.Lock()
	defer gcMu.Unlock()
	if gc == nil {
		gc = geo.NewWithKey(mapTilerKey())
	}
	return gc
}

// setGeocoder replaces the geocoder and returns the previous one (test seam).
func setGeocoder(g geo.Geocoder) geo.Geocoder {
	gcMu.Lock()
	defer gcMu.Unlock()
	prev := gc
	gc = g
	return prev
}

func clampLat(lat float64) float64 {
	if math.IsNaN(lat) {
		return 0
	}
	return math.Max(-90, math.Min(90, lat))
}

// wrapLon maps lon into [-180,180]; values already in range are unchanged.
func wrapLon(lon float64) float64 {
	if math.IsNaN(lon) || math.IsInf(lon, 0) {
		return 0
	}
	if lon >= -180 && lon <= 180 {
		return lon
	}
	x := math.Mod(lon+180, 360)
	if x < 0 {
		x += 360
	}
	r := x - 180
	if r == -180 && lon > 0 {
		r = 180
	}
	return r
}

func norm(lat, lon float64) (float64, float64) { return clampLat(lat), wrapLon(lon) }

// toMs converts a time to Unix ms; the zero time (missing event) maps to 0.
func toMs(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.UnixMilli()
}

func (a *App) context() context.Context {
	if a == nil || a.ctx == nil {
		return context.Background()
	}
	return a.ctx
}

func samplesDTO(in []solar.Sample) []SampleDTO {
	out := make([]SampleDTO, len(in))
	for i, s := range in {
		out[i] = SampleDTO{UnixMs: toMs(s.Time), Azimuth: s.Azimuth, Elevation: s.Elevation}
	}
	return out
}

func placeDTO(p geo.Place) PlaceDTO {
	_, tz := geo.TimeZoneAt(p.Lat, p.Lon)
	return PlaceDTO{
		Name: p.Name, DisplayName: p.DisplayName, Lat: p.Lat, Lon: p.Lon,
		Kind: p.Kind, Country: p.Country, BBox: p.BBox, TimeZone: tz,
	}
}

// SunAt returns the sun position at lat/lon at the instant unixMs.
func (a *App) SunAt(lat, lon float64, unixMs int64) SunDTO {
	lat, lon = norm(lat, lon)
	p := solar.Compute(time.UnixMilli(unixMs).UTC(), lat, lon)
	return SunDTO{
		UnixMs: unixMs, Azimuth: p.Azimuth, Elevation: p.Elevation,
		GeometricElevation: p.GeometricElevation, Declination: p.Declination,
		EquationOfTime: p.EquationOfTime, HourAngle: p.HourAngle,
		SubsolarLat: p.SubsolarLat, SubsolarLon: p.SubsolarLon,
		DistanceAU: p.DistanceAU, Obliquity: p.ObliquityDeg,
	}
}

// DayAt returns the sun events of the local calendar day (in the point's
// timezone) that contains unixMs.
func (a *App) DayAt(lat, lon float64, unixMs int64) DayDTO {
	lat, lon = norm(lat, lon)
	loc, tz := geo.TimeZoneAt(lat, lon)
	day := time.UnixMilli(unixMs).In(loc)
	ev := solar.DayEvents(day, lat, lon)
	return DayDTO{
		DateISO: day.Format("2006-01-02"), TimeZone: tz,
		SolarNoon: toMs(ev.SolarNoon), Sunrise: toMs(ev.Sunrise), Sunset: toMs(ev.Sunset),
		CivilDawn: toMs(ev.CivilDawn), CivilDusk: toMs(ev.CivilDusk),
		NauticalDawn: toMs(ev.NauticalDawn), NauticalDusk: toMs(ev.NauticalDusk),
		AstroDawn: toMs(ev.AstroDawn), AstroDusk: toMs(ev.AstroDusk),
		GoldenAmEnd: toMs(ev.GoldenAM), GoldenPmStart: toMs(ev.GoldenPM),
		DayLengthSec: ev.DayLength.Seconds(), NoonElevation: ev.NoonElevation,
		NoonAzimuth: ev.NoonAzimuth, PolarDay: ev.PolarDay, PolarNight: ev.PolarNight,
	}
}

// SunPath samples the sun over the local day containing unixMs; stepMin is
// clamped to [1,60].
func (a *App) SunPath(lat, lon float64, unixMs int64, stepMin int) []SampleDTO {
	lat, lon = norm(lat, lon)
	if stepMin < 1 {
		stepMin = 1
	} else if stepMin > 60 {
		stepMin = 60
	}
	loc, _ := geo.TimeZoneAt(lat, lon)
	day := time.UnixMilli(unixMs).In(loc)
	return samplesDTO(solar.Path(day, lat, lon, time.Duration(stepMin)*time.Minute))
}

// Analemma returns one sample per day of unixMs's local year, every 24 hours
// at unixMs's time of day. The clock is held at the UTC offset the point's
// timezone has at unixMs for the whole year: an analemma is the sun at the
// same instant of each day, and following daylight time instead would move
// that instant by an hour twice a year and split the figure in two.
func (a *App) Analemma(lat, lon float64, unixMs int64) []SampleDTO {
	lat, lon = norm(lat, lon)
	loc, _ := geo.TimeZoneAt(lat, lon)
	clock := time.UnixMilli(unixMs).In(loc)
	_, off := clock.Zone()
	fixed := clock.In(time.FixedZone("", off))
	return samplesDTO(solar.Analemma(fixed.Year(), lat, lon, fixed))
}

// YearDaylight returns one row per local day of year in the point's timezone.
// A calendar day the zone skipped altogether (Pacific/Apia 2011-12-30) has no
// row.
//
// The days are counted here, each anchored at its local noon, instead of
// calling solar.Year: at the pinned library version solar.Year never returns
// for a zone whose daylight time starts at local midnight west of UTC
// (mainland Chile, Cuba, the Azores), because it derives each day from the
// end of the one before. This loop is bounded by the calendar and gives the
// same rows as solar.Year wherever that function works.
func (a *App) YearDaylight(lat, lon float64, year int) []DaySummaryDTO {
	lat, lon = norm(lat, lon)
	loc, _ := geo.TimeZoneAt(lat, lon)
	out := make([]DaySummaryDTO, 0, 366)
	for d := 1; d <= 366; d++ {
		want := time.Date(year, 1, d, 12, 0, 0, 0, time.UTC) // the calendar date, zone-free
		if want.Year() != year {
			break
		}
		noon := time.Date(year, 1, d, 12, 0, 0, 0, loc)
		if noon.YearDay() != want.YearDay() || noon.Year() != year {
			continue // this date does not exist in the zone
		}
		ev := solar.DayEvents(noon, lat, lon)
		out = append(out, DaySummaryDTO{
			DateISO: noon.Format("2006-01-02"),
			Sunrise: toMs(ev.Sunrise), Sunset: toMs(ev.Sunset), SolarNoon: toMs(ev.SolarNoon),
			DayLengthSec: ev.DayLength.Seconds(), NoonElevation: ev.NoonElevation,
			PolarDay: ev.PolarDay, PolarNight: ev.PolarNight,
		})
	}
	return out
}

// latest returns a context for a geocoder call and cancels the call that last
// used the same slot. The frontend already ignores a superseded answer; this
// also stops the superseded request, so it gives back its place in the
// one-per-second queue instead of delaying the newest call.
func (a *App) latest(slot *context.CancelFunc) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithTimeout(a.context(), geocodeTimout)
	a.geoMu.Lock()
	if *slot != nil {
		(*slot)()
	}
	*slot = cancel
	a.geoMu.Unlock()
	return ctx, cancel
}

// Search geocodes query (up to 8 results), each tagged with its timezone.
// A newer Search cancels one still in flight.
func (a *App) Search(query string) ([]PlaceDTO, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return []PlaceDTO{}, nil
	}
	ctx, cancel := a.latest(&a.searchCancel)
	defer cancel()
	places, err := geocoder().Search(ctx, query, searchLimit)
	if err != nil {
		return nil, err
	}
	if len(places) > searchLimit {
		places = places[:searchLimit]
	}
	out := make([]PlaceDTO, len(places))
	for i, p := range places {
		out[i] = placeDTO(p)
	}
	return out, nil
}

// Reverse returns the place nearest lat/lon, tagged with its timezone.
// A newer Reverse cancels one still in flight.
func (a *App) Reverse(lat, lon float64) (PlaceDTO, error) {
	lat, lon = norm(lat, lon)
	ctx, cancel := a.latest(&a.reverseCancel)
	defer cancel()
	p, err := geocoder().Reverse(ctx, lat, lon)
	if err != nil {
		return PlaceDTO{}, err
	}
	return placeDTO(p), nil
}

// TimeZoneAt returns the IANA zone at lat/lon with its offset and abbreviation
// at the instant unixMs.
func (a *App) TimeZoneAt(lat, lon float64, unixMs int64) TimeZoneDTO {
	lat, lon = norm(lat, lon)
	loc, name := geo.TimeZoneAt(lat, lon)
	abbrev, off := time.UnixMilli(unixMs).In(loc).Zone()
	return TimeZoneDTO{Name: name, OffsetMinutes: off / 60, Abbrev: abbrev}
}

// AppInfo reports version, geocoder provider, Go runtime version and which
// satellite imagery the map uses.
func (a *App) AppInfo() AppInfoDTO {
	info := AppInfoDTO{
		Version: appVersion, Build: buildStamp, GeocoderProvider: geocoder().Provider(), Go: runtime.Version(),
		ImageryProvider: "gibs",
	}
	if key := mapTilerKey(); geo.ValidTileKey(key) {
		info.ImageryProvider, info.ImageryKey = "maptiler", key
	}
	return info
}
