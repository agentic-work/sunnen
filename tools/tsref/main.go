// Command tsref writes frontend/src/sun/__fixtures__/go-reference.json: Go
// solar.Compute outputs for seeded-random instants and locations, used by the
// TypeScript ephemeris port's agreement test.
//
//	go run ./tools/tsref [-o path]
package main

import (
	"encoding/json"
	"flag"
	"log"
	"math/rand"
	"os"
	"time"

	"github.com/agentic-work/solar"
)

type sunCase struct {
	UnixMs             int64   `json:"unixMs"`
	Lat                float64 `json:"lat"`
	Lon                float64 `json:"lon"`
	JulianDay          float64 `json:"julianDay"`
	Azimuth            float64 `json:"azimuth"`
	Elevation          float64 `json:"elevation"`
	GeometricElevation float64 `json:"geometricElevation"`
	Declination        float64 `json:"declination"`
	RightAscension     float64 `json:"rightAscension"`
	EOT                float64 `json:"eot"`
	HourAngle          float64 `json:"hourAngle"`
	SubsolarLat        float64 `json:"subsolarLat"`
	SubsolarLon        float64 `json:"subsolarLon"`
	DistanceAU         float64 `json:"distanceAU"`
	Obliquity          float64 `json:"obliquity"`
}

type refrCase struct {
	Elev float64 `json:"elev"`
	R    float64 `json:"r"`
}

type fixture struct {
	Generator  string     `json:"generator"`
	Seed       int64      `json:"seed"`
	Cases      []sunCase  `json:"cases"`
	Refraction []refrCase `json:"refraction"`
}

func main() {
	out := flag.String("o", "frontend/src/sun/__fixtures__/go-reference.json", "output path")
	flag.Parse()

	const seed = 20261004
	rng := rand.New(rand.NewSource(seed))
	lo := time.Date(1950, 1, 1, 0, 0, 0, 0, time.UTC).UnixMilli()
	hi := time.Date(2100, 12, 31, 23, 59, 59, 0, time.UTC).UnixMilli()

	// Fixed edge locations: poles, antimeridian, equator, prime meridian.
	fixed := [][2]float64{
		{90, 0}, {-90, 0}, {89.999, 179.999}, {-89.999, -179.999},
		{0, 180}, {0, -180}, {0, 0}, {65.5, 179.9}, {-45, -179.9},
		{39.7392, -104.9903}, {69.6492, 18.9553}, {-33.8688, 151.2093},
	}

	var f fixture
	f.Generator = "go run ./tools/tsref"
	f.Seed = seed
	add := func(ms int64, lat, lon float64) {
		t := time.UnixMilli(ms).UTC()
		p := solar.Compute(t, lat, lon)
		f.Cases = append(f.Cases, sunCase{
			UnixMs: ms, Lat: lat, Lon: lon, JulianDay: solar.JulianDay(t),
			Azimuth: p.Azimuth, Elevation: p.Elevation, GeometricElevation: p.GeometricElevation,
			Declination: p.Declination, RightAscension: p.RightAscension, EOT: p.EquationOfTime,
			HourAngle: p.HourAngle, SubsolarLat: p.SubsolarLat, SubsolarLon: p.SubsolarLon,
			DistanceAU: p.DistanceAU, Obliquity: p.ObliquityDeg,
		})
	}
	for _, loc := range fixed {
		for i := 0; i < 5; i++ {
			add(lo+rng.Int63n(hi-lo), loc[0], loc[1])
		}
	}
	for len(f.Cases) < 300 {
		add(lo+rng.Int63n(hi-lo), rng.Float64()*180-90, rng.Float64()*360-180)
	}
	for e := -10.0; e <= 90; e += 0.25 {
		f.Refraction = append(f.Refraction, refrCase{Elev: e, R: solar.Refraction(e)})
	}

	b, err := json.MarshalIndent(f, "", " ")
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(*out, append(b, '\n'), 0o644); err != nil {
		log.Fatal(err)
	}
	log.Printf("wrote %d cases to %s", len(f.Cases), *out)
}
