package solar

import (
	"fmt"
	"math"
	"testing"
	"time"
	_ "time/tzdata"
)

// Test instants (UTC): both 2026 solstices and both equinoxes. The equinox
// instants give |decl| < 0.5 deg, which exercises the small-circle split path
// for h < 0 and the "both poles dark" path for h > 0.
var geomInstants = []struct {
	name string
	t    time.Time
}{
	{"JuneSolstice", time.Date(2026, 6, 21, 8, 24, 0, 0, time.UTC)},
	{"DecSolstice", time.Date(2026, 12, 21, 20, 50, 0, 0, time.UTC)},
	{"MarchEquinox", time.Date(2026, 3, 20, 14, 46, 0, 0, time.UTC)},
	{"SepEquinox", time.Date(2026, 9, 23, 0, 5, 0, 0, time.UTC)},
}

var geomElevs = []float64{6, 0, -6, -12, -18}

// geomElev is the geometric elevation (deg) for a sun at (decl, ssLon):
// sin h = sin phi sin decl + cos phi cos decl cos(lon - ssLon).
func geomElev(lat, lon, decl, ssLon float64) float64 {
	p, d, H := lat*deg2rad, decl*deg2rad, (lon-ssLon)*deg2rad
	s := math.Sin(p)*math.Sin(d) + math.Cos(p)*math.Cos(d)*math.Cos(H)
	return math.Asin(math.Max(-1, math.Min(1, s))) * rad2deg
}

// geomInRing is a planar even-odd ray cast in (lon, lat).
func geomInRing(ring [][2]float64, lon, lat float64) bool {
	in := false
	for i, j := 0, len(ring)-1; i < len(ring); j, i = i, i+1 {
		xi, yi := ring[i][0], ring[i][1]
		xj, yj := ring[j][0], ring[j][1]
		if (yi > lat) != (yj > lat) && lon < (xj-xi)*(lat-yi)/(yj-yi)+xi {
			in = !in
		}
	}
	return in
}

func geomInMulti(rings [][][2]float64, lon, lat float64) bool {
	for _, r := range rings {
		if geomInRing(r, lon, lat) {
			return true
		}
	}
	return false
}

func geomSignedArea(ring [][2]float64) float64 {
	a := 0.0
	for i := 0; i+1 < len(ring); i++ {
		a += ring[i][0]*ring[i+1][1] - ring[i+1][0]*ring[i][1]
	}
	return a / 2
}

// geomCheckRings asserts closure, lon range, no lon jump > 180 and a common
// (CCW) winding, which MapLibre needs to treat every ring as an outer ring.
func geomCheckRings(t *testing.T, label string, rings [][][2]float64) {
	t.Helper()
	if len(rings) == 0 {
		t.Fatalf("%s: no rings", label)
	}
	for k, r := range rings {
		if len(r) < 4 {
			t.Fatalf("%s ring %d: only %d points", label, k, len(r))
		}
		if r[0] != r[len(r)-1] {
			t.Errorf("%s ring %d: not closed: %v != %v", label, k, r[0], r[len(r)-1])
		}
		for i, p := range r {
			if math.IsNaN(p[0]) || math.IsNaN(p[1]) || p[0] < -180 || p[0] > 180 || p[1] < -90 || p[1] > 90 {
				t.Fatalf("%s ring %d pt %d out of range: %v", label, k, i, p)
			}
			if i > 0 && math.Abs(p[0]-r[i-1][0]) > 180 {
				t.Errorf("%s ring %d pt %d: lon jump %v -> %v", label, k, i, r[i-1][0], p[0])
			}
		}
		if a := geomSignedArea(r); a <= 0 {
			t.Errorf("%s ring %d: signed area %v, want CCW (>0)", label, k, a)
		}
	}
}

// geomCheckGrid compares point-in-polygon with elev < h on a 2 deg grid.
func geomCheckGrid(t *testing.T, label string, rings [][][2]float64, h float64, elev func(lat, lon float64) float64) {
	t.Helper()
	total, bad := 0, 0
	for lat := -89.0; lat < 90; lat += 2 {
		for lon := -179.0; lon < 180; lon += 2 {
			total++
			e := elev(lat, lon)
			if geomInMulti(rings, lon, lat) != (e < h) {
				bad++
				if math.Abs(e-h) > 1 {
					t.Errorf("%s: mismatch at (%v,%v) elev=%.3f h=%v, %.3f deg from boundary",
						label, lat, lon, e, h, math.Abs(e-h))
				}
			}
		}
	}
	if float64(bad) > 0.005*float64(total) {
		t.Errorf("%s: %d/%d grid mismatches (> 0.5%%)", label, bad, total)
	}
}

func TestTerminatorOnContour(t *testing.T) {
	for _, in := range geomInstants {
		for _, h := range geomElevs {
			ring := Terminator(in.t, h, 360)
			if len(ring) != 361 {
				t.Fatalf("%s h=%v: len %d, want 361", in.name, h, len(ring))
			}
			if ring[0] != ring[360] {
				t.Errorf("%s h=%v: ring not closed", in.name, h)
			}
			for i, p := range ring {
				if p[0] < -180 || p[0] > 180 {
					t.Fatalf("%s h=%v pt %d lon %v out of range", in.name, h, i, p[0])
				}
				g := Compute(in.t, p[1], p[0]).GeometricElevation
				if math.Abs(g-h) >= 0.05 {
					t.Fatalf("%s h=%v pt %d %v: elevation %.4f", in.name, h, i, p, g)
				}
			}
		}
	}
}

func TestNightPolygonGrid(t *testing.T) {
	for _, in := range geomInstants {
		for _, h := range geomElevs {
			label := fmt.Sprintf("%s h=%v", in.name, h)
			rings := NightPolygon(in.t, h, 360)
			geomCheckRings(t, label, rings)
			geomCheckGrid(t, label, rings, h, func(lat, lon float64) float64 {
				return Compute(in.t, lat, lon).GeometricElevation
			})
		}
	}
}

// TestNightPolygonExactEquinox drives the internal builder with decl == 0
// exactly (and tiny +/- values) to prove there is no divide-by-zero, for
// several subsolar longitudes including ones that put the antisolar point
// on the antimeridian.
func TestNightPolygonExactEquinox(t *testing.T) {
	for _, decl := range []float64{0, 1e-12, -1e-12, 0.3, -0.3} {
		for _, ss := range []float64{0, 37.5, 180, -180, -90.25} {
			for _, h := range geomElevs {
				label := fmt.Sprintf("decl=%v ss=%v h=%v", decl, ss, h)
				rings := nightPolygonAt(decl, ss, h, 360)
				geomCheckRings(t, label, rings)
				geomCheckGrid(t, label, rings, h, func(lat, lon float64) float64 {
					return geomElev(lat, lon, decl, ss)
				})
			}
		}
	}
}

func TestNightPolygonSplitsAtAntimeridian(t *testing.T) {
	// March equinox 14:46 UTC: antisolar lon ~ +139, so the h=-6 cap
	// (radius 84 deg) crosses +180 and must come back as two rings.
	rings := NightPolygon(geomInstants[2].t, -6, 360)
	if len(rings) != 2 {
		t.Fatalf("got %d rings, want 2", len(rings))
	}
	var touchE, touchW bool
	for _, r := range rings {
		for _, p := range r {
			touchE = touchE || p[0] == 180
			touchW = touchW || p[0] == -180
		}
	}
	if !touchE || !touchW {
		t.Errorf("split rings should touch both +180 and -180 (E=%v W=%v)", touchE, touchW)
	}
	// Sep equinox 00:05 UTC: antisolar lon ~ 0, no split.
	if n := len(NightPolygon(geomInstants[3].t, -6, 360)); n != 1 {
		t.Errorf("Sep equinox h=-6: %d rings, want 1", n)
	}
}

func TestPathSpansLocalDay(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		day  time.Time
		want int // samples at 10 min
	}{
		{time.Date(2026, 6, 21, 15, 30, 0, 0, ny), 24*6 + 1},
		{time.Date(2026, 3, 8, 12, 0, 0, 0, ny), 23*6 + 1}, // spring forward
		{time.Date(2026, 11, 1, 12, 0, 0, 0, ny), 25*6 + 1},
	}
	for _, c := range cases {
		p := Path(c.day, 40.7128, -74.006, 10*time.Minute)
		if len(p) != c.want {
			t.Errorf("%v: %d samples, want %d", c.day.Format("2006-01-02"), len(p), c.want)
			continue
		}
		y, m, d := c.day.Date()
		start := time.Date(y, m, d, 0, 0, 0, 0, ny)
		end := time.Date(y, m, d+1, 0, 0, 0, 0, ny)
		if !p[0].Time.Equal(start) || !p[len(p)-1].Time.Equal(end) {
			t.Errorf("span %v..%v, want %v..%v", p[0].Time, p[len(p)-1].Time, start, end)
		}
		for _, s := range p {
			want := Compute(s.Time, 40.7128, -74.006)
			if s.Elevation != want.Elevation || s.Azimuth != want.Azimuth {
				t.Fatalf("sample %v mismatch with Compute (refracted)", s.Time)
			}
		}
	}
	// A step that does not divide the day still ends exactly at midnight.
	p := Path(time.Date(2026, 6, 21, 0, 0, 0, 0, time.UTC), 0, 0, 7*time.Minute)
	if last := p[len(p)-1].Time; !last.Equal(time.Date(2026, 6, 22, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("last sample %v, want next midnight", last)
	}
	if Path(time.Now(), 0, 0, 0) != nil {
		t.Error("step 0 should return nil")
	}
}

func TestPathMaxNearSolarNoon(t *testing.T) {
	for _, in := range geomInstants {
		for _, loc := range []struct{ lat, lon float64 }{{40, -105}, {-33.9, 151.2}, {51.5, 0}, {0, 179}} {
			step := 5 * time.Minute
			p := Path(in.t, loc.lat, loc.lon, step)
			best := 0
			for i := range p {
				if p[i].Elevation > p[best].Elevation {
					best = i
				}
			}
			ha := Compute(p[best].Time, loc.lat, loc.lon).HourAngle
			// One 5 min step is 1.25 deg of hour angle.
			if math.Abs(ha) > 1.3 {
				t.Errorf("%s %v: max at %v with hour angle %.2f", in.name, loc, p[best].Time, ha)
			}
		}
	}
}

func TestAnalemma(t *testing.T) {
	for _, year := range []int{2026, 2028} {
		clock := time.Date(2000, 1, 1, 12, 0, 0, 0, time.UTC)
		a := Analemma(year, 40, 0, clock)
		want := 365
		if year == 2028 {
			want = 366
		}
		if len(a) != want {
			t.Fatalf("%d: %d samples, want %d", year, len(a), want)
		}
		lo, hi := 90.0, -90.0
		for i, s := range a {
			if s.Time.Year() != year || s.Time.YearDay() != i+1 || s.Time.Hour() != 12 || s.Time.Minute() != 0 {
				t.Fatalf("sample %d at %v", i, s.Time)
			}
			lo, hi = math.Min(lo, s.Elevation), math.Max(hi, s.Elevation)
		}
		// Twice the obliquity (~46.9 deg); the EoT shift barely matters at 40N.
		if r := hi - lo; math.Abs(r-47) > 1 {
			t.Errorf("%d: elevation range %.2f, want ~47", year, r)
		}
	}
	// Local clock in a DST zone: every sample keeps 12:00 local wall time.
	ny := mustLoc(t, "America/New_York")
	for _, s := range Analemma(2026, 40.7, -74, time.Date(2026, 7, 4, 12, 0, 30, 0, ny)) {
		if s.Time.Location() != ny || s.Time.Hour() != 12 || s.Time.Minute() != 0 {
			t.Fatalf("NY sample %v", s.Time)
		}
	}
}

func BenchmarkNightPolygon(b *testing.B) {
	for _, h := range []float64{0, -18} {
		b.Run(fmt.Sprintf("h=%v", h), func(b *testing.B) {
			tm := geomInstants[2].t
			for i := 0; i < b.N; i++ {
				NightPolygon(tm, h, 360)
			}
		})
	}
}

func BenchmarkTerminator(b *testing.B) {
	tm := geomInstants[0].t
	for i := 0; i < b.N; i++ {
		Terminator(tm, 0, 360)
	}
}

// A non-positive point count has no terminator to return.
func TestTerminatorNoPoints(t *testing.T) {
	for _, n := range []int{0, -1} {
		if got := Terminator(geomInstants[0].t, 0, n); got != nil {
			t.Errorf("Terminator(n=%d) = %v, want nil", n, got)
		}
	}
}

// NightPolygon raises a point count below 3 to 3, the fewest that bound an
// area, and still returns valid rings.
func TestNightPolygonRaisesPointCount(t *testing.T) {
	for _, n := range []int{-5, 0, 1, 2} {
		got := NightPolygon(geomInstants[0].t, 0, n)
		geomCheckRings(t, fmt.Sprintf("n=%d", n), got)
		if want := NightPolygon(geomInstants[0].t, 0, 3); fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("n=%d: rings differ from n=3", n)
		}
	}
}

// Within about 1e-12 rad of a meridian 90 deg from the subsolar point at an
// equinox (|decl| < 6e-11 deg), the meridian's elevation amplitude R is below
// 1e-12. The sweep's closed form still holds there, so every boundary vertex
// that is not clamped to a pole must lie on the elevation-h contour; a
// threshold that rounds sin h / R to +/-1 puts the boundary at a pole instead.
func TestNightSweepDegenerateMeridianOnContour(t *testing.T) {
	cases := []struct{ decl, h float64 }{
		{1e-13, -1e-14}, // night cap holds the south pole only
		{-1e-13, -1e-14},
		{1e-13, 1e-14}, // h > 0: still one dark pole, |decl| > h
	}
	for _, c := range cases {
		rings := nightPolygonAt(c.decl, 0, c.h, 360)
		onContour := 0
		for _, r := range rings {
			for _, p := range r {
				if math.Abs(p[1]) >= poleClamp {
					continue
				}
				onContour++
				if e := geomElev(p[1], p[0], c.decl, 0); math.Abs(e-c.h) > 1e-3*math.Abs(c.h) {
					t.Errorf("decl=%v h=%v: vertex %v has elevation %v, want %v", c.decl, c.h, p, e, c.h)
				}
			}
		}
		if onContour == 0 {
			t.Errorf("decl=%v h=%v: no boundary vertex off the poles", c.decl, c.h)
		}
	}
}

// The sampling arguments are bounded, so a caller that forwards them from a
// request cannot make the library allocate without limit. A 1 ns step used to
// panic in makeslice, a 1 us step asked for 3.5 TB, and n = math.MaxInt
// overflowed n+1.
// closedRing reports whether a ring ends where it starts. The last index is
// computed here, at run time: indexing with the constant maxRingPoints makes
// the arm64 assembler of Go 1.27.1 fail ("constant is not in pool"), and so
// does letting the compiler inline this and work the length out again.
//
//go:noinline
func closedRing(ring [][2]float64) bool {
	return len(ring) > 1 && ring[0] == ring[len(ring)-1]
}

func TestSamplingArgumentsAreBounded(t *testing.T) {
	day := time.Date(2026, 3, 20, 12, 0, 0, 0, time.UTC)
	for _, step := range []time.Duration{time.Nanosecond, time.Microsecond, time.Second - 1, 0, -time.Hour} {
		if got := Path(day, 0, 0, step); got != nil {
			t.Errorf("Path with step %v: %d samples, want nil", step, len(got))
		}
	}
	if got := Path(day, 0, 0, time.Second); len(got) != 86401 {
		t.Errorf("Path with step 1s: %d samples, want 86401", len(got))
	}
	for _, n := range []int{maxRingPoints + 1, math.MaxInt} {
		ring := Terminator(day, 0, n)
		if len(ring) != maxRingPoints+1 || !closedRing(ring) {
			t.Fatalf("Terminator(n=%d): %d points, want a closed ring of %d", n, len(ring), maxRingPoints+1)
		}
		// At a solstice the night is one ring: a boundary point per meridian
		// (n+1), the edge along the dark pole (9) and the closing point.
		rings := NightPolygon(time.Date(2026, 6, 21, 12, 0, 0, 0, time.UTC), 0, n)
		if len(rings) != 1 || len(rings[0]) != maxRingPoints+11 {
			t.Fatalf("NightPolygon(n=%d): %d rings, the first of %d points; want one of %d",
				n, len(rings), len(rings[0]), maxRingPoints+11)
		}
	}
	if ring := Terminator(day, 0, maxRingPoints); len(ring) != maxRingPoints+1 {
		t.Errorf("Terminator(n=%d): %d points; the limit itself is allowed", maxRingPoints, len(ring))
	}
}

// Nowhere is the sun lower than -90 deg, so the night polygon for that
// threshold is empty. It used to be one ring of n+1 copies of the antisolar
// point, which is not a valid GeoJSON linear ring.
func TestNightPolygonBelowTheAntisolarPointIsEmpty(t *testing.T) {
	at := time.Date(2026, 3, 20, 12, 0, 0, 0, time.UTC)
	for _, h := range []float64{-90, -90.5, -90 + 1e-10} {
		if rings := NightPolygon(at, h, 4); len(rings) != 0 {
			t.Errorf("NightPolygon(elev %v) = %v, want no rings", h, rings)
		}
	}
	// Just above it the night is a small cap around the antisolar point: a real ring.
	rings := NightPolygon(at, -89, 8)
	if len(rings) != 1 || len(rings[0]) != 9 {
		t.Fatalf("NightPolygon(elev -89) = %v, want one ring of 9 points", rings)
	}
	distinct := map[[2]float64]bool{}
	for _, p := range rings[0] {
		distinct[p] = true
	}
	if len(distinct) != 8 {
		t.Errorf("NightPolygon(elev -89): %d distinct points, want 8", len(distinct))
	}
	geomCheckRings(t, "elev -89", rings)
}
