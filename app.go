package main

import (
	"context"
	"sync"
)

// App is the Wails-bound backend. All times cross the bridge as Unix ms.
// Method names, parameters and DTOs are the bridge contract with the frontend
// (see docs/ARCHITECTURE.md).
type App struct {
	ctx context.Context

	// The cancel functions of the newest Search and Reverse calls (see latest).
	geoMu         sync.Mutex
	searchCancel  context.CancelFunc
	reverseCancel context.CancelFunc
}

func NewApp() *App { return &App{} }

func (a *App) startup(ctx context.Context) { a.ctx = ctx }

// SunDTO is the sun at one place and instant.
type SunDTO struct {
	UnixMs             int64   `json:"unixMs"`
	Azimuth            float64 `json:"azimuth"`
	Elevation          float64 `json:"elevation"`
	GeometricElevation float64 `json:"geometricElevation"`
	Declination        float64 `json:"declination"`
	EquationOfTime     float64 `json:"equationOfTime"`
	HourAngle          float64 `json:"hourAngle"`
	SubsolarLat        float64 `json:"subsolarLat"`
	SubsolarLon        float64 `json:"subsolarLon"`
	DistanceAU         float64 `json:"distanceAU"`
	Obliquity          float64 `json:"obliquity"`
}

// DayDTO: event times as Unix ms (0 = does not occur).
type DayDTO struct {
	DateISO       string  `json:"dateISO"` // YYYY-MM-DD local
	TimeZone      string  `json:"timeZone"`
	SolarNoon     int64   `json:"solarNoon"`
	Sunrise       int64   `json:"sunrise"`
	Sunset        int64   `json:"sunset"`
	CivilDawn     int64   `json:"civilDawn"`
	CivilDusk     int64   `json:"civilDusk"`
	NauticalDawn  int64   `json:"nauticalDawn"`
	NauticalDusk  int64   `json:"nauticalDusk"`
	AstroDawn     int64   `json:"astroDawn"`
	AstroDusk     int64   `json:"astroDusk"`
	GoldenAmEnd   int64   `json:"goldenAmEnd"`
	GoldenPmStart int64   `json:"goldenPmStart"`
	DayLengthSec  float64 `json:"dayLengthSec"`
	NoonElevation float64 `json:"noonElevation"`
	NoonAzimuth   float64 `json:"noonAzimuth"`
	PolarDay      bool    `json:"polarDay"`
	PolarNight    bool    `json:"polarNight"`
}

type SampleDTO struct {
	UnixMs    int64   `json:"unixMs"`
	Azimuth   float64 `json:"azimuth"`
	Elevation float64 `json:"elevation"`
}

type DaySummaryDTO struct {
	DateISO       string  `json:"dateISO"`
	Sunrise       int64   `json:"sunrise"`
	Sunset        int64   `json:"sunset"`
	SolarNoon     int64   `json:"solarNoon"`
	DayLengthSec  float64 `json:"dayLengthSec"`
	NoonElevation float64 `json:"noonElevation"`
	PolarDay      bool    `json:"polarDay"`
	PolarNight    bool    `json:"polarNight"`
}

type PlaceDTO struct {
	Name        string     `json:"name"`
	DisplayName string     `json:"displayName"`
	Lat         float64    `json:"lat"`
	Lon         float64    `json:"lon"`
	Kind        string     `json:"kind"`
	Country     string     `json:"country"`
	BBox        [4]float64 `json:"bbox"`
	TimeZone    string     `json:"timeZone"`
}

type TimeZoneDTO struct {
	Name          string `json:"name"`
	OffsetMinutes int    `json:"offsetMinutes"` // at the requested instant
	Abbrev        string `json:"abbrev"`
}

type AppInfoDTO struct {
	Version string `json:"version"`
	// Build names the build (a date and a counter, set by the release
	// scripts); "dev" for a build made any other way.
	Build            string `json:"build"`
	GeocoderProvider string `json:"geocoderProvider"`
	Go               string `json:"go"`
	// ImageryProvider is "gibs" (NASA, the default) or "maptiler" (the user's
	// own key, which the map needs in its tile URLs, so it is passed on).
	ImageryProvider string `json:"imageryProvider"`
	ImageryKey      string `json:"imageryKey"`
}

// Bound methods are implemented in bindings.go.
