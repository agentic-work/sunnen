package solar

import (
	"math"
	"time"
)

// poleClamp is the latitude used to close night rings toward a pole; Web
// Mercator cannot represent +/-90.
const poleClamp = 89.9

// Bounds on the sampling arguments, so that a caller who forwards them from a
// request cannot make the library allocate without limit. A day at
// minPathStep is 86,401 samples; maxRingPoints puts ring points 38 m apart on
// the equator and costs 16 MB a ring.
const (
	minPathStep   = time.Second
	maxRingPoints = 1 << 20
)

// minCapRadius is the smallest night cap, in degrees of arc around the
// antisolar point, that is drawn. The sun is nowhere lower than -90 deg, so a
// threshold of -90 leaves a cap of radius 0: a ring of identical points.
const minCapRadius = 1e-9

// Path samples the sun every step from the start of day's calendar date (in
// day.Location()) through the start of the next, inclusive: the same local
// day DayEvents searches. Elevation is refraction-corrected. A step shorter
// than one second, zero and negative steps included, returns nil.
func Path(day time.Time, lat, lon float64, step time.Duration) []Sample {
	if step < minPathStep {
		return nil
	}
	start, end := dayBounds(day)
	out := make([]Sample, 0, int(end.Sub(start)/step)+2)
	for t := start; t.Before(end); t = t.Add(step) {
		out = append(out, sample(t, lat, lon))
	}
	return append(out, sample(end, lat, lon))
}

// Analemma returns one sample per day of year, each at clock's hour:minute
// wall time in clock.Location(). In a zone with DST the wall clock shifts
// against the sun by an hour twice a year, which cuts the figure into two
// arcs; pass a clock in a fixed-offset zone (time.FixedZone) for the familiar
// closed figure of eight.
func Analemma(year int, lat, lon float64, clock time.Time) []Sample {
	loc := clock.Location()
	hh, mm := clock.Hour(), clock.Minute()
	days := time.Date(year, 12, 31, 0, 0, 0, 0, time.UTC).YearDay()
	out := make([]Sample, days)
	for i := range out {
		out[i] = sample(time.Date(year, 1, i+1, hh, mm, 0, 0, loc), lat, lon)
	}
	return out
}

func sample(t time.Time, lat, lon float64) Sample {
	p := Compute(t, lat, lon)
	return Sample{Time: t, Azimuth: p.Azimuth, Elevation: p.Elevation}
}

// Terminator returns a closed ring of n+1 [lon,lat] points on which the
// geometric sun elevation equals elevationDeg: the small circle of angular
// radius 90+elevationDeg around the antisolar point. A non-positive n returns
// nil, and n above 1<<20 is lowered to it.
func Terminator(t time.Time, elevationDeg float64, n int) [][2]float64 {
	p := Compute(t, 0, 0)
	return terminatorAt(p.Declination, p.SubsolarLon, elevationDeg, n)
}

func terminatorAt(decl, ssLon, h float64, n int) [][2]float64 {
	if n <= 0 {
		return nil
	}
	n = min(n, maxRingPoints)
	lat1 := -decl * deg2rad
	lon1 := ssLon + 180
	r := (90 + h) * deg2rad
	sl, cl := math.Sincos(lat1)
	sr, cr := math.Sincos(r)
	ring := make([][2]float64, n+1)
	for i := 0; i < n; i++ {
		sb, cb := math.Sincos(2 * math.Pi * float64(i) / float64(n))
		sLat2 := sl*cr + cl*sr*cb
		sLat2 = math.Max(-1, math.Min(1, sLat2))
		lat2 := math.Asin(sLat2)
		dLon := math.Atan2(sb*sr*cl, cr-sl*sLat2) * rad2deg
		ring[i] = [2]float64{normLon(lon1 + dLon), lat2 * rad2deg}
	}
	ring[n] = ring[0]
	return ring
}

// normLon maps lon to [-180,180].
func normLon(lon float64) float64 { return math.Remainder(lon, 360) }

// NightPolygon returns closed, counter-clockwise outer rings ([lon,lat], lon
// in [-180,180]) of a GeoJSON MultiPolygon covering every point whose
// geometric sun elevation is below elevationDeg. Rings never jump across the
// antimeridian, so they render in both Web Mercator and globe projections.
// n is the number of meridians (or circle points) sampled; values below 3 are
// raised to 3 and values above 1<<20 lowered to it. No point has the sun
// below -90 deg, so an elevationDeg of -90 or less returns no rings.
func NightPolygon(t time.Time, elevationDeg float64, n int) [][][2]float64 {
	p := Compute(t, 0, 0)
	return nightPolygonAt(p.Declination, p.SubsolarLon, elevationDeg, n)
}

func nightPolygonAt(decl, ssLon, h float64, n int) [][][2]float64 {
	if 90+h <= minCapRadius {
		return nil
	}
	n = max(3, min(n, maxRingPoints))
	// The night cap (radius 90+h around the antisolar point) contains the
	// dark pole iff |decl| > -h, and the sunlit pole too iff |decl| < h.
	// For h >= 0 the sweep is used even at decl == 0 (great circle through
	// both poles), where it degrades gracefully.
	if math.Abs(decl) > -h || h >= 0 {
		return nightSweep(decl, ssLon, h, n)
	}
	return nightCap(decl, ssLon, h, n)
}

// nightSweep solves sin h = sin phi sin d + cos phi cos d cos H for phi on
// each meridian. Writing the RHS as R cos(phi - a) with a = atan2(A, B),
// A = sin d, B = cos d cos H, the crossings are phi = a +/- acos(sin h / R).
func nightSweep(decl, ssLon, h float64, n int) [][][2]float64 {
	sd, cd := math.Sincos(decl * deg2rad)
	sh := math.Sin(h * deg2rad)
	bothPoles := math.Abs(decl) < h
	southDark := decl >= 0

	lower := make([][2]float64, n+1) // boundary below which it is night
	upper := make([][2]float64, n+1) // boundary above which it is night
	for i := 0; i <= n; i++ {
		lon := -180 + 360*float64(i)/float64(n)
		A, B := sd, cd*math.Cos((lon-ssLon)*deg2rad)
		// R > 0: B is cd times the cosine of a float, which is never exactly
		// 0, and cd > 0 because |decl| < 90. So s is finite, however small R.
		R := math.Hypot(A, B)
		s := sh / R
		c := math.Acos(math.Max(-1, math.Min(1, s))) * rad2deg
		var lo, up float64
		if bothPoles {
			// Day cap contains no pole and only meets meridians with B > 0,
			// where atan2(A,|B|) is the latitude of maximum elevation; it is
			// continuous elsewhere, so the two rings meet seamlessly.
			// On [-90,90] the meridian's elevation peaks at R only when
			// B > 0; otherwise its max is at a pole (+/-decl < h): no day.
			m := math.Atan2(A, math.Abs(B)) * rad2deg
			if B <= 0 || s >= 1 {
				c = 0
			}
			lo, up = m-c, m+c
		} else {
			a := math.Atan2(A, B) * rad2deg
			lo = normLon(a - c) // up-crossing heading north
			up = normLon(a + c) // down-crossing heading north
		}
		lower[i] = [2]float64{lon, clampLat(lo)}
		upper[i] = [2]float64{lon, clampLat(up)}
	}

	var rings [][][2]float64
	if bothPoles || !southDark { // north pole dark: night above upper
		r := make([][2]float64, 0, n+4)
		r = append(r, upper...)
		r = appendPolarEdge(r, 180, -180, poleClamp)
		r = append(r, upper[0])
		rings = append(rings, r)
	}
	if bothPoles || southDark { // south pole dark: night below lower
		r := make([][2]float64, 0, n+4)
		r = appendPolarEdge(r, -180, 180, -poleClamp)
		for i := n; i >= 0; i-- {
			r = append(r, lower[i])
		}
		r = append(r, r[0])
		rings = append(rings, r)
	}
	return rings
}

// appendPolarEdge appends points along latitude lat from lon `from` to `to`
// in 45 deg steps, so no segment spans more than 180 deg of longitude.
func appendPolarEdge(r [][2]float64, from, to, lat float64) [][2]float64 {
	const steps = 8
	for k := 0; k <= steps; k++ {
		r = append(r, [2]float64{from + (to-from)*float64(k)/steps, lat})
	}
	return r
}

func clampLat(lat float64) float64 { return math.Max(-poleClamp, math.Min(poleClamp, lat)) }

// nightCap handles a night cap that contains no pole: the small circle
// itself, split at the antimeridian into two rings when it crosses it.
func nightCap(decl, ssLon, h float64, n int) [][][2]float64 {
	ring := terminatorAt(decl, ssLon, h, n)
	pts := ring[:n] // open ring
	// Unwrap longitudes so the ring is continuous; with no pole enclosed the
	// net winding is zero and the lon span is < 180.
	un := make([][2]float64, n)
	un[0] = pts[0]
	minLon, maxLon := pts[0][0], pts[0][0]
	for i := 1; i < n; i++ {
		lon := pts[i][0]
		prev := un[i-1][0]
		lon += 360 * math.Round((prev-lon)/360)
		un[i] = [2]float64{lon, pts[i][1]}
		minLon, maxLon = math.Min(minLon, lon), math.Max(maxLon, lon)
	}
	var rings [][][2]float64
	switch {
	case maxLon > 180:
		rings = [][][2]float64{clipX(un, 180, true, 0), clipX(un, 180, false, -360)}
	case minLon < -180:
		rings = [][][2]float64{clipX(un, -180, false, 0), clipX(un, -180, true, 360)}
	default:
		rings = [][][2]float64{closeRing(un)}
	}
	for _, r := range rings {
		makeCCW(r)
	}
	return rings
}

// clipX clips an open ring to x <= X (keepBelow) or x >= X (Sutherland-
// Hodgman against one line), shifts lon by shift, and closes the result.
func clipX(pts [][2]float64, X float64, keepBelow bool, shift float64) [][2]float64 {
	inside := func(p [2]float64) bool {
		if keepBelow {
			return p[0] <= X
		}
		return p[0] >= X
	}
	out := make([][2]float64, 0, len(pts)+3)
	for i := range pts {
		p, q := pts[i], pts[(i+1)%len(pts)]
		pin, qin := inside(p), inside(q)
		if pin != qin {
			f := (X - p[0]) / (q[0] - p[0])
			out = append(out, [2]float64{X, p[1] + f*(q[1]-p[1])})
		}
		if qin {
			out = append(out, q)
		}
	}
	// No clamp is needed after the shift: the ring spans less than 360 deg of
	// longitude, so every shifted point is in [180, 540) - 360 or (-540, -180]
	// + 360, and Sterbenz's lemma makes each of those subtractions exact.
	for i := range out {
		out[i][0] += shift
	}
	return closeRing(out)
}

func closeRing(pts [][2]float64) [][2]float64 {
	r := make([][2]float64, len(pts), len(pts)+1)
	copy(r, pts)
	return append(r, r[0])
}

// makeCCW reverses a closed ring in place if its planar signed area is
// negative (RFC 7946 exterior rings are counter-clockwise).
func makeCCW(r [][2]float64) {
	a := 0.0
	for i := 0; i+1 < len(r); i++ {
		a += r[i][0]*r[i+1][1] - r[i+1][0]*r[i][1]
	}
	if a < 0 {
		for i, j := 0, len(r)-1; i < j; i, j = i+1, j-1 {
			r[i], r[j] = r[j], r[i]
		}
	}
}
