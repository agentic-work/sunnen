package solar

import (
	"math"
	"math/rand"
	"testing"
	"time"
)

func mustUTC(t *testing.T, s string) time.Time {
	t.Helper()
	tt, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatal(err)
	}
	return tt
}

// angDiff returns |a-b| on the circle, in degrees.
func angDiff(a, b float64) float64 {
	d := math.Mod(math.Abs(a-b), 360)
	if d > 180 {
		d = 360 - d
	}
	return d
}

func fromJD(jd float64) time.Time {
	return time.Unix(0, int64(math.Round((jd-2440587.5)*86400e9))).UTC()
}

// Meeus, Astronomical Algorithms (2nd ed.), Example 25.a: 1992 Oct 13.0 TD,
// JDE 2448908.5 -> apparent RA 198.38083 deg, apparent decl -7.78507 deg.
// TD-UT was ~59 s in 1992. sunEphemeris treats its argument as TD (it ignores
// Delta-T, ~69 s in 2026 = ~0.0008 deg of solar motion), so we feed JDE directly.
func TestSolarMeeus25a(t *testing.T) {
	p := Compute(fromJD(2448908.5), 0, 0)
	ra := p.RightAscension // compared as printed, not modulo 360: Meeus gives it in [0, 360)
	if d := math.Abs(ra - 198.38083); d > 0.01 {
		t.Errorf("RA %.5f, want 198.38083 (diff %.5f)", ra, d)
	}
	if d := math.Abs(p.Declination - -7.78507); d > 0.01 {
		t.Errorf("decl %.5f, want -7.78507 (diff %.5f)", p.Declination, d)
	}
	t.Logf("Meeus 25.a: RA %.5f (err %.5f) decl %.5f (err %.5f)",
		ra, angDiff(ra, 198.38083), p.Declination, math.Abs(p.Declination+7.78507))
}

func TestJulianDay(t *testing.T) {
	cases := []struct {
		t  time.Time
		jd float64
	}{
		{time.Date(2000, 1, 1, 12, 0, 0, 0, time.UTC), 2451545.0},
		{time.Date(1987, 4, 10, 0, 0, 0, 0, time.UTC), 2446895.5}, // Meeus Example 12.a
		// Outside UnixNano's 1678-2262 range (Meeus ch. 7 table).
		{time.Date(1600, 1, 1, 0, 0, 0, 0, time.UTC), 2305447.5},
		{time.Date(2400, 1, 1, 0, 0, 0, 0, time.UTC), 2597641.5},
		// Non-UTC location must give the same instant.
		{time.Date(2000, 1, 1, 7, 0, 0, 0, time.FixedZone("EST", -5*3600)), 2451545.0},
	}
	for _, c := range cases {
		if got := JulianDay(c.t); math.Abs(got-c.jd) > 1e-6 {
			t.Errorf("JulianDay(%v) = %.6f, want %.6f", c.t, got, c.jd)
		}
	}
}

// 2026 season instants (UT) from USNO, https://aa.usno.navy.mil/api/seasons?year=2026:
// March equinox 03-20 14:46, June solstice 06-21 08:24, December solstice 12-21 20:50.
// Reference declinations at those minutes from JPL Horizons (QUANTITIES='2',
// apparent, geocentric-site 0,0,0): +0.00009, +23.43846, -23.43677.
func TestSolarSeasonsDeclination(t *testing.T) {
	cases := []struct {
		ts   string
		decl float64
	}{
		{"2026-03-20T14:46:00Z", 0.00009},
		{"2026-06-21T08:24:00Z", 23.43846},
		{"2026-12-21T20:50:00Z", -23.43677},
	}
	for _, c := range cases {
		p := Compute(mustUTC(t, c.ts), 0, 0)
		if d := math.Abs(p.Declination - c.decl); d > 0.01 {
			t.Errorf("%s decl %.5f, want %.5f (diff %.5f)", c.ts, p.Declination, c.decl, d)
		}
	}
}

// Equation of time. Reference: Horizons local apparent hour angle at
// Greenwich (SITE_COORD='0,0,0', QUANTITIES='42') at 12:00 UT, EoT = LHA*60 min:
// 2026-11-03: 0.274108601 h = +16.447 min; 2026-02-11: -0.236244828 h = -14.175 min.
func TestSolarEquationOfTime(t *testing.T) {
	cases := []struct {
		ts  string
		eot float64
	}{
		{"2026-11-03T12:00:00Z", 16.447},
		{"2026-02-11T12:00:00Z", -14.175},
	}
	for _, c := range cases {
		p := Compute(mustUTC(t, c.ts), 0, 0)
		if d := math.Abs(p.EquationOfTime - c.eot); d > 0.1 {
			t.Errorf("%s EoT %.3f min, want %.3f (diff %.3f)", c.ts, p.EquationOfTime, c.eot, d)
		}
	}
}

// Mean obliquity in 2026 is ~23.4360 deg; ObliquityDeg is the true obliquity
// (mean + nutation in obliquity, |dEps| <= 0.0026 deg).
func TestSolarObliquity(t *testing.T) {
	p := Compute(mustUTC(t, "2026-07-01T00:00:00Z"), 0, 0)
	if d := math.Abs(p.ObliquityDeg - 23.436); d > 0.005 {
		t.Errorf("obliquity %.5f, want ~23.436", p.ObliquityDeg)
	}
}

// Subsolar point at 2026-06-21 12:00 UT. Horizons LHA at Greenwich at that
// instant is -0.030292451 h = -0.454 deg (sun has not yet crossed the Greenwich
// meridian, i.e. it is EAST of it), so the subsolar longitude is +0.454 deg.
// Horizons azimuth 179.11 deg at Greenwich (lat 51.48) at 12:00 UT
// independently confirms the sun is east.
func TestSolarSubsolar(t *testing.T) {
	lat, lon := Subsolar(mustUTC(t, "2026-06-21T12:00:00Z"))
	if math.Abs(lat-23.4385) > 0.01 {
		t.Errorf("subsolar lat %.4f, want ~23.438", lat)
	}
	if math.Abs(lon-0.454) > 0.02 {
		t.Errorf("subsolar lon %.4f, want +0.454 (Horizons)", lon)
	}
}

// Refraction takes GEOMETRIC elevation. NOAA gives 1735" = 0.482 deg at
// geometric 0; Horizons (REFRACTED vs AIRLESS, Greenwich 2026-03-20 06:06-06:08 UT)
// gives 0.541 at -0.379 and 0.466 at +0.121, consistent. The classic ~0.57 deg
// "horizon refraction" applies at APPARENT 0, i.e. geometric ~ -0.575.
func TestRefraction(t *testing.T) {
	if r := Refraction(0); math.Abs(r-0.482) > 0.005 {
		t.Errorf("Refraction(0) = %.4f, want 0.482 (NOAA)", r)
	}
	if r := Refraction(-0.575); r < 0.57 || r > 0.58 {
		t.Errorf("Refraction(-0.575) = %.4f, want 0.57-0.58", r)
	}
	// Horizons refraction near the horizon (refracted - airless elevation).
	for _, c := range []struct{ geo, refr float64 }{
		{-0.379394, 0.162214 + 0.379394},
		{0.120705, 0.586607 - 0.120705},
		{0.370755, 0.803455 - 0.370755},
	} {
		if d := math.Abs(Refraction(c.geo) - c.refr); d > 0.01 {
			t.Errorf("Refraction(%.4f) = %.4f, Horizons %.4f", c.geo, Refraction(c.geo), c.refr)
		}
	}
	for _, b := range []float64{85, 5, -0.575} {
		jump := math.Abs(Refraction(b+1e-9) - Refraction(b-1e-9))
		if jump >= 0.01 {
			t.Errorf("refraction jump %.5f deg at %v", jump, b)
		}
		t.Logf("refraction jump at %v: %.5f deg", b, jump)
	}
	if Refraction(90) != 0 || Refraction(-90) < 0 || Refraction(-90) > 1e-6 {
		t.Errorf("refraction extremes: %v %v", Refraction(90), Refraction(-90))
	}
}

func noonUTC(day time.Time, lon float64) time.Time {
	p := Compute(day.Add(12*time.Hour), 0, 0)
	min := 720 - p.EquationOfTime - 4*lon
	return day.Add(time.Duration(min * float64(time.Minute)))
}

func TestSolarAzimuthConvention(t *testing.T) {
	day := mustUTC(t, "2026-04-15T00:00:00Z")
	// Northern mid-latitude: south at noon, east (<180) in the morning.
	n := noonUTC(day, 10)
	if p := Compute(n, 45, 10); math.Abs(p.Azimuth-180) > 0.5 || math.Abs(p.HourAngle) > 0.1 {
		t.Errorf("north noon az %.3f ha %.3f, want ~180/0", p.Azimuth, p.HourAngle)
	}
	if p := Compute(n.Add(-3*time.Hour), 45, 10); p.Azimuth >= 180 || p.HourAngle >= 0 {
		t.Errorf("north morning az %.3f ha %.3f, want <180, <0", p.Azimuth, p.HourAngle)
	}
	if p := Compute(n.Add(3*time.Hour), 45, 10); p.Azimuth <= 180 {
		t.Errorf("north afternoon az %.3f, want >180", p.Azimuth)
	}
	// Southern mid-latitude: north (0/360) at noon.
	s := noonUTC(day, -60)
	if p := Compute(s, -40, -60); angDiff(p.Azimuth, 0) > 0.5 {
		t.Errorf("south noon az %.3f, want ~0/360", p.Azimuth)
	}
}

// JPL Horizons, independent reference. Request (one per row):
// https://ssd.jpl.nasa.gov/api/horizons.api?format=json&COMMAND='10'&EPHEM_TYPE='OBSERVER'
// &CENTER='coord@399'&COORD_TYPE='GEODETIC'&SITE_COORD='lon,lat,0'&QUANTITIES='4'
// &ANG_FORMAT='DEG'&APPARENT='AIRLESS'|'REFRACTED'&START_TIME=<t>&STOP_TIME=<t+1m>&STEP_SIZE='1m'
// Fetched 2026-10-04. Times are UT.
func TestHorizons(t *testing.T) {
	cases := []struct {
		lat, lon         float64
		ts               string
		az, elAir, elRef float64
	}{
		{51.4769, 0, "2026-06-21T12:00:00Z", 179.113540, 61.957642, 61.966671},
		{40.7128, -74.006, "2026-03-20T15:00:00Z", 137.509501, 40.596233, 40.615945},
		{-33.8688, 151.2093, "2026-12-21T02:00:00Z", 351.221819, 79.454665, 79.457824},
		{35.6895, 139.6917, "2026-10-04T03:00:00Z", 191.509135, 49.379371, 49.393888},
		{37.7749, -122.4194, "2026-11-03T23:30:00Z", 234.680094, 16.522850, 16.578490},
	}
	var maxAz, maxEl, maxRef float64
	for _, c := range cases {
		p := Compute(mustUTC(t, c.ts), c.lat, c.lon)
		dAz := angDiff(p.Azimuth, c.az)
		dEl := math.Abs(p.GeometricElevation - c.elAir)
		dRef := math.Abs(p.Elevation - c.elRef)
		maxAz, maxEl, maxRef = math.Max(maxAz, dAz), math.Max(maxEl, dEl), math.Max(maxRef, dRef)
		if dAz > 0.02 || dEl > 0.02 || dRef > 0.02 {
			t.Errorf("%s (%v,%v): az %.4f/%.4f el %.4f/%.4f refr %.4f/%.4f",
				c.ts, c.lat, c.lon, p.Azimuth, c.az, p.GeometricElevation, c.elAir, p.Elevation, c.elRef)
		}
	}
	t.Logf("Horizons max err: az %.4f, airless el %.4f, refracted el %.4f deg", maxAz, maxEl, maxRef)
}

func TestSweep(t *testing.T) {
	rng := rand.New(rand.NewSource(42))
	start := time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC).Unix()
	end := time.Date(2100, 12, 31, 23, 59, 59, 0, time.UTC).Unix()
	edgeLat := []float64{90, -90, 0, 89.9999, -89.9999}
	edgeLon := []float64{180, -180, 0, 179.9999, -179.9999}
	for i := 0; i < 100000; i++ {
		ts := time.Unix(start+rng.Int63n(end-start), rng.Int63n(1e9)).UTC()
		lat := rng.Float64()*180 - 90
		lon := rng.Float64()*360 - 180
		if i%10 == 0 {
			lat = edgeLat[rng.Intn(len(edgeLat))]
		}
		if i%7 == 0 {
			lon = edgeLon[rng.Intn(len(edgeLon))]
		}
		p := Compute(ts, lat, lon)
		for _, v := range []float64{p.Azimuth, p.Elevation, p.GeometricElevation, p.Zenith,
			p.Declination, p.RightAscension, p.EquationOfTime, p.HourAngle,
			p.SubsolarLat, p.SubsolarLon, p.DistanceAU, p.ObliquityDeg} {
			if math.IsNaN(v) || math.IsInf(v, 0) {
				t.Fatalf("non-finite at %v %v %v: %+v", ts, lat, lon, p)
			}
		}
		if p.Azimuth < 0 || p.Azimuth >= 360 {
			t.Fatalf("azimuth %v out of [0,360) at %v %v %v", p.Azimuth, ts, lat, lon)
		}
		if p.Elevation < -90 || p.Elevation > 90 || p.GeometricElevation < -90 || p.GeometricElevation > 90 {
			t.Fatalf("elevation %v/%v out of range at %v %v %v", p.Elevation, p.GeometricElevation, ts, lat, lon)
		}
		if p.HourAngle < -180 || p.HourAngle >= 180 || p.SubsolarLon < -180 || p.SubsolarLon > 180 {
			t.Fatalf("ha %v / ssLon %v out of range at %v", p.HourAngle, p.SubsolarLon, ts)
		}
		if math.Abs(p.Declination) > 23.5 || p.DistanceAU < 0.98 || p.DistanceAU > 1.02 {
			t.Fatalf("implausible decl %v / dist %v at %v", p.Declination, p.DistanceAU, ts)
		}
	}
}

// Refraction is the piecewise approximation of the NOAA Solar Calculator
// spreadsheet (gml.noaa.gov/grad/solcalc/calcdetails.html), in arcseconds:
// 0 above 85 deg; 58.1/tan h - 0.07/tan^3 h + 0.000086/tan^5 h above 5 deg;
// 1735 - 518.2h + 103.4h^2 - 12.79h^3 + 0.711h^4 above -0.575 deg; and
// -20.772/tan h below. Each boundary belongs to the piece below it ("h > 85").
func TestRefractionFollowsNOAAPieces(t *testing.T) {
	high := func(h float64) float64 {
		te := math.Tan(h * math.Pi / 180)
		return 58.1/te - 0.07/math.Pow(te, 3) + 0.000086/math.Pow(te, 5)
	}
	low := func(h float64) float64 { return 1735 - 518.2*h + 103.4*h*h - 12.79*h*h*h + 0.711*h*h*h*h }
	below := func(h float64) float64 { return -20.772 / math.Tan(h*math.Pi/180) }
	for _, c := range []struct {
		h, arcsec float64
	}{
		{85.5, 0}, {85, high(85)}, {45, high(45)}, {10, high(10)}, {5.5, high(5.5)},
		{5, low(5)}, {2, low(2)}, {0, low(0)}, {-0.5, low(-0.5)},
		{-0.575, below(-0.575)}, {-2, below(-2)},
	} {
		if got := Refraction(c.h) * 3600; math.Abs(got-c.arcsec) > 1e-9*math.Max(1, c.arcsec) {
			t.Errorf("Refraction(%v) = %.9f\", want %.9f\"", c.h, got, c.arcsec)
		}
	}
}

// Right ascension is reported in [0, 360), the convention every almanac
// uses. Atan2 gives (-180, 180], so it used to be negative from the
// September equinox to the March one: -172.349 on 2026-10-01 for 187.651.
func TestRightAscensionRange(t *testing.T) {
	p := Compute(time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), 40, 0)
	// 12 h 30.6 min: the sun is 187.65 deg along the equator a week after the September equinox.
	if math.Abs(p.RightAscension-187.651) > 0.005 {
		t.Errorf("RightAscension on 2026-10-01 = %.4f, want 187.651", p.RightAscension)
	}
	prev := Compute(time.Date(2026, 3, 21, 0, 0, 0, 0, time.UTC), 0, 0).RightAscension
	for d := 1; d <= 364; d++ {
		ra := Compute(time.Date(2026, 3, 21+d, 0, 0, 0, 0, time.UTC), 0, 0).RightAscension
		if ra < 0 || ra >= 360 {
			t.Fatalf("day %d: RightAscension = %v, outside [0, 360)", d, ra)
		}
		// It rises about a degree a day from 0 at the March equinox and never wraps within the year.
		if step := ra - prev; step < 0.85 || step > 1.15 {
			t.Fatalf("day %d: RightAscension went from %v to %v", d, prev, ra)
		}
		prev = ra
	}
}
