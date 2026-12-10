// Package solar is a zero-dependency solar ephemeris. It implements the NOAA
// solar position algorithm (Meeus, Astronomical Algorithms, ch. 25 and 28;
// intended for years 1800-2200) plus derived products: day events (sunrise,
// sunset, twilights, golden hour, solar noon), sun paths, analemmas, yearly
// daylight tables, day/night terminators and GeoJSON-ready night polygons.
//
// Positions were checked against NASA/JPL Horizons (DE441) and sunrise/sunset
// against the US Naval Observatory: sky position within 0.015 deg when the sun
// is more than 5 deg up, rise/set within 31 s at non-polar sites (2026, six
// sites). See internal/accuracy for the offline, reproducible harness.
//
// Conventions: latitude and longitude are degrees, north and east positive.
// Azimuth is degrees clockwise from true north. All functions are pure and
// safe for concurrent use.
package solar

import (
	"math"
	"time"
)

const (
	deg2rad = math.Pi / 180
	rad2deg = 180 / math.Pi
)

// Position is the sun as seen from an observer at a point in time.
type Position struct {
	Time               time.Time `json:"time"`
	Lat                float64   `json:"lat"`
	Lon                float64   `json:"lon"`
	Azimuth            float64   `json:"azimuth"`            // degrees clockwise from true north, [0,360)
	Elevation          float64   `json:"elevation"`          // degrees, refraction-corrected
	GeometricElevation float64   `json:"geometricElevation"` // degrees, no refraction
	Zenith             float64   `json:"zenith"`             // 90 - Elevation
	Declination        float64   `json:"declination"`        // degrees
	RightAscension     float64   `json:"rightAscension"`     // degrees, [0,360)
	EquationOfTime     float64   `json:"equationOfTime"`     // minutes
	HourAngle          float64   `json:"hourAngle"`          // degrees, negative before solar noon
	SubsolarLat        float64   `json:"subsolarLat"`        // degrees
	SubsolarLon        float64   `json:"subsolarLon"`        // degrees, [-180,180]
	DistanceAU         float64   `json:"distanceAU"`
	ObliquityDeg       float64   `json:"obliquity"` // axial tilt at t
}

// JulianDay returns the Julian Day for t. It splits seconds and nanoseconds
// because UnixNano overflows outside 1678-2262.
func JulianDay(t time.Time) float64 {
	return float64(t.Unix())/86400 + float64(t.Nanosecond())/86400e9 + 2440587.5
}

type ephemeris struct {
	decl, ra, eot, distAU, obliq float64 // decl/ra/obliq degrees, eot minutes
}

func sunEphemeris(t time.Time) ephemeris {
	jc := (JulianDay(t) - 2451545.0) / 36525.0
	l0 := math.Mod(280.46646+jc*(36000.76983+jc*0.0003032), 360)
	if l0 < 0 {
		l0 += 360
	}
	m := 357.52911 + jc*(35999.05029-0.0001537*jc)
	e := 0.016708634 - jc*(0.000042037+0.0000001267*jc)
	mr := m * deg2rad
	c := math.Sin(mr)*(1.914602-jc*(0.004817+0.000014*jc)) +
		math.Sin(2*mr)*(0.019993-0.000101*jc) + math.Sin(3*mr)*0.000289
	trueLong := l0 + c
	trueAnom := (m + c) * deg2rad
	r := 1.000001018 * (1 - e*e) / (1 + e*math.Cos(trueAnom))
	omega := (125.04 - 1934.136*jc) * deg2rad
	appLong := (trueLong - 0.00569 - 0.00478*math.Sin(omega)) * deg2rad
	eps0 := 23 + (26+(21.448-jc*(46.815+jc*(0.00059-jc*0.001813)))/60)/60
	eps := (eps0 + 0.00256*math.Cos(omega)) * deg2rad
	ra := math.Atan2(math.Cos(eps)*math.Sin(appLong), math.Cos(appLong)) * rad2deg
	ra = math.Mod(ra+360, 360) // Atan2 gives (-180, 180]; right ascension is quoted in [0, 360)
	decl := math.Asin(math.Sin(eps)*math.Sin(appLong)) * rad2deg
	y := math.Tan(eps / 2)
	y *= y
	l0r := l0 * deg2rad
	eot := 4 * rad2deg * (y*math.Sin(2*l0r) - 2*e*math.Sin(mr) +
		4*e*y*math.Sin(mr)*math.Cos(2*l0r) - 0.5*y*y*math.Sin(4*l0r) -
		1.25*e*e*math.Sin(2*mr))
	return ephemeris{decl: decl, ra: ra, eot: eot, distAU: r, obliq: eps * rad2deg}
}

// Refraction returns the atmospheric refraction correction (degrees) to add to
// a geometric elevation (NOAA approximation).
func Refraction(elev float64) float64 {
	var r float64
	switch {
	case elev > 85:
		r = 0
	case elev > 5:
		te := math.Tan(elev * deg2rad)
		r = 58.1/te - 0.07/(te*te*te) + 0.000086/math.Pow(te, 5)
	case elev > -0.575:
		r = 1735 + elev*(-518.2+elev*(103.4+elev*(-12.79+elev*0.711)))
	default:
		r = -20.772 / math.Tan(elev*deg2rad)
	}
	return r / 3600
}

// Compute returns the sun position for an observer at lat/lon (degrees, east
// positive) at instant t.
func Compute(t time.Time, lat, lon float64) Position {
	ep := sunEphemeris(t)
	u := t.UTC()
	minutes := float64(u.Hour())*60 + float64(u.Minute()) + (float64(u.Second())+float64(u.Nanosecond())/1e9)/60
	tst := math.Mod(minutes+ep.eot+4*lon, 1440)
	if tst < 0 {
		tst += 1440
	}
	ha := tst/4 - 180 // tst >= 0, so ha >= -180 with no wrap
	latr, decr, har := lat*deg2rad, ep.decl*deg2rad, ha*deg2rad
	cz := math.Sin(latr)*math.Sin(decr) + math.Cos(latr)*math.Cos(decr)*math.Cos(har)
	cz = math.Max(-1, math.Min(1, cz))
	zen := math.Acos(cz) * rad2deg
	az := math.Atan2(math.Sin(har), math.Cos(har)*math.Sin(latr)-math.Tan(decr)*math.Cos(latr))*rad2deg + 180
	az = math.Mod(az+360, 360)
	geo := 90 - zen
	el := geo + Refraction(geo)
	ssLon := -(minutes + ep.eot - 720) / 4
	ssLon = math.Mod(ssLon+540, 360) - 180
	return Position{
		Time: t, Lat: lat, Lon: lon,
		Azimuth: az, Elevation: el, GeometricElevation: geo, Zenith: 90 - el,
		Declination: ep.decl, RightAscension: ep.ra, EquationOfTime: ep.eot,
		HourAngle: ha, SubsolarLat: ep.decl, SubsolarLon: ssLon,
		DistanceAU: ep.distAU, ObliquityDeg: ep.obliq,
	}
}

// Subsolar returns the point on Earth where the sun is directly overhead.
func Subsolar(t time.Time) (lat, lon float64) {
	p := Compute(t, 0, 0)
	return p.SubsolarLat, p.SubsolarLon
}
