package geo

import (
	"fmt"
	"math"
	"sync"
	"time"

	"github.com/ringsaturn/tzf/v2"
)

var (
	tzOnce   sync.Once
	tzFinder tzf.F
)

func finder() tzf.F {
	tzOnce.Do(func() {
		f, err := tzf.NewDefaultFinder()
		if err == nil {
			tzFinder = f
		}
	})
	return tzFinder
}

// TimeZoneAt resolves the IANA timezone at lat/lon using an offline polygon
// lookup. When the lookup fails (or the zone cannot be loaded) it falls back to
// a fixed offset of round(lon/15) hours named "UTC±H".
func TimeZoneAt(lat, lon float64) (*time.Location, string) {
	if f := finder(); f != nil && !math.IsNaN(lat) && !math.IsNaN(lon) {
		if name := f.GetTimezoneName(lon, lat); name != "" {
			if loc, err := time.LoadLocation(name); err == nil {
				return loc, name
			}
		}
	}
	return fixedZone(lon)
}

func fixedZone(lon float64) (*time.Location, string) {
	h := 0
	if !math.IsNaN(lon) {
		h = int(math.Round(lon / 15))
	}
	if h > 14 {
		h = 14
	} else if h < -12 {
		h = -12
	}
	name := fmt.Sprintf("UTC%+d", h)
	return time.FixedZone(name, h*3600), name
}
