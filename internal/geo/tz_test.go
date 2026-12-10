package geo

import (
	"strings"
	"testing"
	"time"
)

func TestTimeZoneAt(t *testing.T) {
	// Instant used to check offsets (Jan: northern standard time, southern DST).
	jan := time.Date(2026, 1, 15, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		name     string
		lat, lon float64
		want     string // exact IANA name, or "" to skip the name check
		offMin   int    // expected UTC offset (minutes) at jan
	}{
		{"Denver", 39.7392, -104.9903, "America/Denver", -7 * 60},
		{"Paris", 48.8566, 2.3522, "Europe/Paris", 60},
		{"Tokyo", 35.6762, 139.6503, "Asia/Tokyo", 9 * 60},
		{"Sydney", -33.8688, 151.2093, "Australia/Sydney", 11 * 60},
		{"Kathmandu", 27.7172, 85.3240, "Asia/Kathmandu", 5*60 + 45},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			loc, name := TimeZoneAt(c.lat, c.lon)
			if loc == nil {
				t.Fatal("nil location")
			}
			if name != c.want {
				t.Fatalf("name = %q, want %q", name, c.want)
			}
			if loc.String() != name {
				t.Errorf("loc.String() = %q, want %q", loc.String(), name)
			}
			_, off := jan.In(loc).Zone()
			if off/60 != c.offMin {
				t.Errorf("offset = %d min, want %d", off/60, c.offMin)
			}
		})
	}
}

func TestTimeZoneAtOcean(t *testing.T) {
	// Mid-Pacific, far from any land: lon -150 -> UTC-10.
	loc, name := TimeZoneAt(0, -150)
	if loc == nil || name == "" {
		t.Fatalf("got loc=%v name=%q", loc, name)
	}
	if !strings.HasPrefix(name, "Etc/") && !strings.HasPrefix(name, "UTC") {
		t.Errorf("ocean name %q, want Etc/* or UTC±H", name)
	}
	_, off := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC).In(loc).Zone()
	if off != -10*3600 {
		t.Errorf("ocean offset = %ds, want %d", off, -10*3600)
	}
}

func TestFixedZoneFallback(t *testing.T) {
	cases := []struct {
		lon  float64
		name string
		off  int
	}{
		{0, "UTC+0", 0},
		{-104.99, "UTC-7", -7 * 3600},
		{139.65, "UTC+9", 9 * 3600},
		{180, "UTC+12", 12 * 3600},
		{-180, "UTC-12", -12 * 3600},
		{7.4, "UTC+0", 0},
		{7.6, "UTC+1", 3600},
	}
	for _, c := range cases {
		loc, name := fixedZone(c.lon)
		if name != c.name || loc.String() != c.name {
			t.Errorf("fixedZone(%v) name=%q loc=%q, want %q", c.lon, name, loc.String(), c.name)
		}
		if _, off := time.Unix(0, 0).In(loc).Zone(); off != c.off {
			t.Errorf("fixedZone(%v) off=%d, want %d", c.lon, off, c.off)
		}
	}
}

func TestTimeZoneAtConcurrent(t *testing.T) {
	done := make(chan string, 8)
	for i := 0; i < 8; i++ {
		go func() { _, n := TimeZoneAt(48.8566, 2.3522); done <- n }()
	}
	for i := 0; i < 8; i++ {
		if n := <-done; n != "Europe/Paris" {
			t.Errorf("concurrent got %q", n)
		}
	}
}
