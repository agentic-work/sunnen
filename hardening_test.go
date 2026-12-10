package main

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/agentic-work/solar"
	"github.com/agentic-work/sunnen/internal/geo"
)

// blockingGeocoder holds every call until its context ends, like a request
// waiting for a rate-limit slot.
type blockingGeocoder struct {
	started chan string
}

func (b *blockingGeocoder) Search(ctx context.Context, q string, limit int) ([]geo.Place, error) {
	b.started <- q
	if q == "last" {
		return []geo.Place{{Name: "Denver", Lat: denLat, Lon: denLon}}, nil
	}
	<-ctx.Done()
	return nil, ctx.Err()
}

func (b *blockingGeocoder) Reverse(ctx context.Context, lat, lon float64) (geo.Place, error) {
	b.started <- "reverse"
	if lat == 1 {
		return geo.Place{Name: "Denver", Lat: lat, Lon: lon}, nil
	}
	<-ctx.Done()
	return geo.Place{}, ctx.Err()
}

func (b *blockingGeocoder) Provider() string { return "blocking" }

// A new Search or Reverse cancels the one before it, so a stale call gives
// its rate-limit slot back instead of holding the newest answer up.
func TestNewerGeocoderCallCancelsTheOlderOne(t *testing.T) {
	b := &blockingGeocoder{started: make(chan string, 8)}
	prev := setGeocoder(b)
	t.Cleanup(func() { setGeocoder(prev) })
	a := NewApp()

	wait := func(what string, ch <-chan error) error {
		t.Helper()
		select {
		case err := <-ch:
			return err
		case <-time.After(3 * time.Second):
			t.Fatalf("%s was not cancelled by the newer call", what)
			return nil
		}
	}

	first := make(chan error, 1)
	go func() { _, err := a.Search("first"); first <- err }()
	<-b.started
	// A reverse lookup is a separate stream: it must not cancel the search.
	rev := make(chan error, 1)
	go func() { _, err := a.Reverse(50, 50); rev <- err }()
	<-b.started
	select {
	case err := <-first:
		t.Fatalf("a Reverse call ended the running Search: %v", err)
	case <-time.After(50 * time.Millisecond):
	}

	if res, err := a.Search("last"); err != nil || len(res) != 1 {
		t.Fatalf("newest search: %v, %v", res, err)
	}
	if err := wait("the first Search", first); !errors.Is(err, context.Canceled) {
		t.Errorf("first search err = %v, want context.Canceled", err)
	}

	if _, err := a.Reverse(1, 1); err != nil {
		t.Fatalf("newest reverse: %v", err)
	}
	if err := wait("the first Reverse", rev); !errors.Is(err, context.Canceled) {
		t.Errorf("first reverse err = %v, want context.Canceled", err)
	}
}

// The analemma is one sample per day at the same instant of the day. In a
// zone with daylight time, "the same wall-clock time" moves that instant by
// an hour twice a year and cuts the figure-8 into two arcs.
func TestAnalemmaKeepsOneOffsetAllYear(t *testing.T) {
	a := NewApp()
	p := a.Analemma(denLat, denLon, ms(2026, 6, 21, 18, 0)) // 12:00 MDT
	if len(p) != 365 {
		t.Fatalf("len = %d, want 365", len(p))
	}
	const day = 24 * 60 * 60 * 1000
	for i := 1; i < len(p); i++ {
		if d := p[i].UnixMs - p[i-1].UnixMs; d != day {
			t.Fatalf("day %d to %d: step %d ms, want exactly 24 h (%s)", i, i+1, d,
				time.UnixMilli(p[i].UnixMs).UTC().Format(time.RFC3339))
		}
		if j := p[i].Azimuth - p[i-1].Azimuth; j > 3 || j < -3 {
			t.Fatalf("day %d to %d: azimuth jumps %.2f degrees", i, i+1, j)
		}
	}
	// The requested instant is on the curve: 18:00 UTC every day.
	if c := time.UnixMilli(p[171].UnixMs).UTC().Format("01-02 15:04"); c != "06-21 18:00" {
		t.Errorf("sample 172 at %s UTC, want 06-21 18:00", c)
	}
}

// solar.Year at the pinned version never returns for zones whose daylight
// time starts at local midnight west of UTC. YearDaylight must not depend on
// that loop: every place gets one row per calendar day.
func TestYearDaylightInMidnightGapZones(t *testing.T) {
	a := NewApp()
	for _, c := range []struct {
		name     string
		lat, lon float64
		gapDay   string // the day whose local midnight does not exist
	}{
		{"Santiago", -33.45, -70.67, "2026-09-06"},
		{"Havana", 23.13, -82.38, "2026-03-08"},
		{"Azores", 37.74, -25.67, "2026-03-29"},
	} {
		rows := a.YearDaylight(c.lat, c.lon, 2026)
		if len(rows) != 365 {
			t.Fatalf("%s: %d rows, want 365", c.name, len(rows))
		}
		seen := false
		for i, r := range rows {
			if i > 0 && r.DateISO <= rows[i-1].DateISO {
				t.Fatalf("%s: row %d date %s after %s", c.name, i, r.DateISO, rows[i-1].DateISO)
			}
			if r.DateISO == c.gapDay {
				seen = true
				if r.Sunrise == 0 || r.Sunset <= r.Sunrise || r.DayLengthSec < 8*3600 || r.DayLengthSec > 16*3600 {
					t.Errorf("%s %s: implausible row %+v", c.name, c.gapDay, r)
				}
			}
		}
		if !seen || rows[0].DateISO != "2026-01-01" || rows[364].DateISO != "2026-12-31" {
			t.Errorf("%s: first %s, last %s, gap day present %v", c.name, rows[0].DateISO, rows[364].DateISO, seen)
		}
	}
}

// Where solar.Year works, YearDaylight still returns exactly its rows.
func TestYearDaylightMatchesLibrary(t *testing.T) {
	a := NewApp()
	for _, c := range []struct {
		lat, lon float64
		year     int
	}{{denLat, denLon, 2026}, {denLat, denLon, 2024}, {lyrLat, lyrLon, 2026}, {-33.8688, 151.2093, 2026}} {
		loc, _ := geo.TimeZoneAt(c.lat, c.lon)
		want := solar.Year(c.year, c.lat, c.lon, loc)
		got := a.YearDaylight(c.lat, c.lon, c.year)
		if len(got) != len(want) {
			t.Fatalf("%v: %d rows, library has %d", c, len(got), len(want))
		}
		for i, w := range want {
			g := got[i]
			if g.DateISO != w.Date.Format("2006-01-02") || g.Sunrise != toMs(w.Sunrise) || g.Sunset != toMs(w.Sunset) ||
				g.SolarNoon != toMs(w.SolarNoon) || g.DayLengthSec != w.DayLength.Seconds() ||
				g.NoonElevation != w.NoonElevation || g.PolarDay != w.PolarDay || g.PolarNight != w.PolarNight {
				t.Fatalf("%v row %d: got %+v, library %+v", c, i, g, w)
			}
		}
	}
	// A calendar day removed by a zone change has no row (Samoa skipped 2011-12-30).
	rows := a.YearDaylight(-13.83, -171.76, 2011)
	if len(rows) != 364 {
		t.Fatalf("Apia 2011: %d rows, want 364", len(rows))
	}
	for _, r := range rows {
		if r.DateISO == "2011-12-30" {
			t.Error("Apia 2011 has a row for the deleted day 2011-12-30")
		}
	}
}
