package solar

import (
	"encoding/json"
	"math"
	"time"
)

// Events are the notable sun times for one local calendar day. Zero time.Time
// means the event does not occur that day (polar day/night). Each time is the
// first such event on that calendar date, so a dusk or sunset that falls after
// local midnight is on the next date's Events and precedes its dawn or
// sunrise; DayEvents has examples.
//
// In JSON an event that does not occur is null, not the zero time's
// "0001-01-01T00:00:00Z", and DayLength is "dayLengthSeconds", a number of
// seconds. The field tags below give the other names; MarshalJSON and
// UnmarshalJSON do the rest.
type Events struct {
	Date          time.Time     `json:"date"` // start of the local date: midnight unless a zone change skipped it
	SolarNoon     time.Time     `json:"solarNoon"`
	Sunrise       time.Time     `json:"sunrise"` // upper limb at -0.833 deg
	Sunset        time.Time     `json:"sunset"`
	CivilDawn     time.Time     `json:"civilDawn"` // -6 deg
	CivilDusk     time.Time     `json:"civilDusk"`
	NauticalDawn  time.Time     `json:"nauticalDawn"` // -12 deg
	NauticalDusk  time.Time     `json:"nauticalDusk"`
	AstroDawn     time.Time     `json:"astroDawn"` // -18 deg
	AstroDusk     time.Time     `json:"astroDusk"`
	GoldenAM      time.Time     `json:"goldenAmEnd"`   // sun reaches +6 deg (morning golden hour ends)
	GoldenPM      time.Time     `json:"goldenPmStart"` // sun drops to +6 deg (evening golden hour starts)
	DayLength     time.Duration `json:"dayLength"`     // time above -0.833 deg (whole day on polar day, 0 polar night)
	NoonElevation float64       `json:"noonElevation"` // degrees
	NoonAzimuth   float64       `json:"noonAzimuth"`   // degrees
	PolarDay      bool          `json:"polarDay"`
	PolarNight    bool          `json:"polarNight"`
}

// Sample is one point along a sun path.
type Sample struct {
	Time      time.Time `json:"time"`
	Azimuth   float64   `json:"azimuth"`
	Elevation float64   `json:"elevation"`
}

// DaySummary is one row of a yearly table. Its JSON follows the same rules as
// Events: a sunrise or sunset that does not occur is null, and DayLength is
// "dayLengthSeconds".
type DaySummary struct {
	Date          time.Time     `json:"date"` // first instant of the local date, as in Events
	Sunrise       time.Time     `json:"sunrise"`
	Sunset        time.Time     `json:"sunset"`
	SolarNoon     time.Time     `json:"solarNoon"`
	DayLength     time.Duration `json:"dayLength"`
	NoonElevation float64       `json:"noonElevation"`
	PolarDay      bool          `json:"polarDay"`
	PolarNight    bool          `json:"polarNight"`
}

// eventsJSON is the JSON form of Events. Date and SolarNoon are always set;
// every other time is optional.
type eventsJSON struct {
	Date             time.Time  `json:"date"`
	SolarNoon        time.Time  `json:"solarNoon"`
	Sunrise          *time.Time `json:"sunrise"`
	Sunset           *time.Time `json:"sunset"`
	CivilDawn        *time.Time `json:"civilDawn"`
	CivilDusk        *time.Time `json:"civilDusk"`
	NauticalDawn     *time.Time `json:"nauticalDawn"`
	NauticalDusk     *time.Time `json:"nauticalDusk"`
	AstroDawn        *time.Time `json:"astroDawn"`
	AstroDusk        *time.Time `json:"astroDusk"`
	GoldenAM         *time.Time `json:"goldenAmEnd"`
	GoldenPM         *time.Time `json:"goldenPmStart"`
	DayLengthSeconds float64    `json:"dayLengthSeconds"`
	NoonElevation    float64    `json:"noonElevation"`
	NoonAzimuth      float64    `json:"noonAzimuth"`
	PolarDay         bool       `json:"polarDay"`
	PolarNight       bool       `json:"polarNight"`
}

// MarshalJSON encodes an event that does not occur as null and the day
// length in seconds.
func (e Events) MarshalJSON() ([]byte, error) {
	return json.Marshal(eventsJSON{
		Date: e.Date, SolarNoon: e.SolarNoon,
		Sunrise: optional(e.Sunrise), Sunset: optional(e.Sunset),
		CivilDawn: optional(e.CivilDawn), CivilDusk: optional(e.CivilDusk),
		NauticalDawn: optional(e.NauticalDawn), NauticalDusk: optional(e.NauticalDusk),
		AstroDawn: optional(e.AstroDawn), AstroDusk: optional(e.AstroDusk),
		GoldenAM: optional(e.GoldenAM), GoldenPM: optional(e.GoldenPM),
		DayLengthSeconds: e.DayLength.Seconds(),
		NoonElevation:    e.NoonElevation, NoonAzimuth: e.NoonAzimuth,
		PolarDay: e.PolarDay, PolarNight: e.PolarNight,
	})
}

// UnmarshalJSON reads what MarshalJSON writes: null is the zero time.Time.
func (e *Events) UnmarshalJSON(b []byte) error {
	var j eventsJSON
	if err := json.Unmarshal(b, &j); err != nil {
		return err
	}
	*e = Events{
		Date: j.Date, SolarNoon: j.SolarNoon,
		Sunrise: orZero(j.Sunrise), Sunset: orZero(j.Sunset),
		CivilDawn: orZero(j.CivilDawn), CivilDusk: orZero(j.CivilDusk),
		NauticalDawn: orZero(j.NauticalDawn), NauticalDusk: orZero(j.NauticalDusk),
		AstroDawn: orZero(j.AstroDawn), AstroDusk: orZero(j.AstroDusk),
		GoldenAM: orZero(j.GoldenAM), GoldenPM: orZero(j.GoldenPM),
		DayLength:     seconds(j.DayLengthSeconds),
		NoonElevation: j.NoonElevation, NoonAzimuth: j.NoonAzimuth,
		PolarDay: j.PolarDay, PolarNight: j.PolarNight,
	}
	return nil
}

// daySummaryJSON is the JSON form of DaySummary.
type daySummaryJSON struct {
	Date             time.Time  `json:"date"`
	Sunrise          *time.Time `json:"sunrise"`
	Sunset           *time.Time `json:"sunset"`
	SolarNoon        time.Time  `json:"solarNoon"`
	DayLengthSeconds float64    `json:"dayLengthSeconds"`
	NoonElevation    float64    `json:"noonElevation"`
	PolarDay         bool       `json:"polarDay"`
	PolarNight       bool       `json:"polarNight"`
}

// MarshalJSON encodes a sunrise or sunset that does not occur as null and the
// day length in seconds.
func (d DaySummary) MarshalJSON() ([]byte, error) {
	return json.Marshal(daySummaryJSON{
		Date: d.Date, Sunrise: optional(d.Sunrise), Sunset: optional(d.Sunset), SolarNoon: d.SolarNoon,
		DayLengthSeconds: d.DayLength.Seconds(), NoonElevation: d.NoonElevation,
		PolarDay: d.PolarDay, PolarNight: d.PolarNight,
	})
}

// UnmarshalJSON reads what MarshalJSON writes: null is the zero time.Time.
func (d *DaySummary) UnmarshalJSON(b []byte) error {
	var j daySummaryJSON
	if err := json.Unmarshal(b, &j); err != nil {
		return err
	}
	*d = DaySummary{
		Date: j.Date, Sunrise: orZero(j.Sunrise), Sunset: orZero(j.Sunset), SolarNoon: j.SolarNoon,
		DayLength: seconds(j.DayLengthSeconds), NoonElevation: j.NoonElevation,
		PolarDay: j.PolarDay, PolarNight: j.PolarNight,
	}
	return nil
}

// optional is nil for an event that does not occur, which JSON encodes as null.
func optional(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

// orZero is the zero time.Time for a JSON null.
func orZero(t *time.Time) time.Time {
	if t == nil {
		return time.Time{}
	}
	return *t
}

// seconds is the duration of s seconds, rounded to the nanosecond: a day
// length survives Duration.Seconds and back exactly.
func seconds(s float64) time.Duration {
	return time.Duration(math.Round(s * float64(time.Second)))
}
