// Package geo provides geocoding (place search / reverse lookup) and
// timezone resolution for Sunnen.
package geo

import (
	"context"
	"time"
)

// Place is a geocoding result.
type Place struct {
	Name        string     `json:"name"`        // short name, e.g. "Denver"
	DisplayName string     `json:"displayName"` // full label
	Lat         float64    `json:"lat"`
	Lon         float64    `json:"lon"`
	Kind        string     `json:"kind"` // city, peak, building, ...
	Country     string     `json:"country"`
	BBox        [4]float64 `json:"bbox"` // west, south, east, north (0s if unknown)
}

// Geocoder resolves text to places and coordinates to places.
type Geocoder interface {
	Search(ctx context.Context, query string, limit int) ([]Place, error)
	Reverse(ctx context.Context, lat, lon float64) (Place, error)
	Provider() string
}

// Implemented in geocode.go / tz.go:
//
//	func NewFromEnv() Geocoder
//	    SUNNEN_MAPTILER_KEY set -> MapTiler geocoding (public API key);
//	    else Nominatim (OpenStreetMap, keyless, 1 req/s, proper User-Agent, cached).
//	func TimeZoneAt(lat, lon float64) (*time.Location, string)
//	    offline IANA lookup; falls back to fixed offset round(lon/15)h named "UTC±H".
var _ = time.UTC
