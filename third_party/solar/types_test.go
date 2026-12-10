package solar

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"
)

// An event that does not happen is null in JSON, and the day length is a
// number of seconds under a name that says so. They used to be the timestamp
// "0001-01-01T00:00:00Z", which any JSON consumer reads as a real time, and
// "dayLength" as a bare count of nanoseconds.
func TestEventsJSON(t *testing.T) {
	oslo := mustLoc(t, "Europe/Oslo")
	polar := DayEvents(time.Date(2026, 6, 21, 12, 0, 0, 0, oslo), 69.6492, 18.9553)
	b, err := json.Marshal(polar)
	if err != nil {
		t.Fatal(err)
	}
	got := string(b)
	for _, want := range []string{
		`"date":"2026-06-21T00:00:00+02:00"`, `"sunrise":null`, `"sunset":null`, `"civilDawn":null`,
		`"civilDusk":null`, `"nauticalDawn":null`, `"nauticalDusk":null`, `"astroDawn":null`, `"astroDusk":null`,
		`"goldenAmEnd":"2026-06-21T02:5`, `"goldenPmStart":"2026-06-21T22:3`, `"solarNoon":"2026-06-21T12:4`,
		`"dayLengthSeconds":86400,`, `"polarDay":true`, `"polarNight":false`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("polar day: no %s", want)
		}
	}
	for _, bad := range []string{"0001-01-01", `"dayLength":`} {
		if strings.Contains(got, bad) {
			t.Errorf("polar day: %s must not appear", bad)
		}
	}
	if t.Failed() {
		t.Logf("polar day JSON: %s", got)
	}

	// A pointer encodes the same way, and an ordinary day has every field.
	denver := mustLoc(t, "America/Denver")
	day := DayEvents(time.Date(2026, 6, 21, 12, 0, 0, 0, denver), 39.74, -104.99)
	b, err = json.Marshal(&day)
	if err != nil {
		t.Fatal(err)
	}
	if got := string(b); strings.Contains(got, "null") || !strings.Contains(got, `"sunrise":"2026-06-21T05:32:11`) ||
		!strings.Contains(got, `"dayLengthSeconds":53958.`) {
		t.Errorf("ordinary day: %s", got)
	}
}

// sameInstants reports whether two values of the same struct type are equal,
// comparing time.Time fields as instants (JSON does not keep the Location
// pointer) and requiring a zero time to stay zero.
func sameInstants(a, b any) bool {
	va, vb := reflect.ValueOf(a), reflect.ValueOf(b)
	for i := 0; i < va.NumField(); i++ {
		fa, fb := va.Field(i).Interface(), vb.Field(i).Interface()
		if ta, ok := fa.(time.Time); ok {
			tb := fb.(time.Time)
			if !ta.Equal(tb) || ta.IsZero() != tb.IsZero() {
				return false
			}
			continue
		}
		if fa != fb {
			return false
		}
	}
	return true
}

// Every field survives a round trip through JSON, to the nanosecond.
func TestEventsJSONRoundTrip(t *testing.T) {
	oslo := mustLoc(t, "Europe/Oslo")
	for _, day := range []time.Time{
		time.Date(2026, 3, 20, 12, 0, 0, 0, oslo),  // every event
		time.Date(2026, 5, 1, 12, 0, 0, 0, oslo),   // no astronomical or nautical night
		time.Date(2026, 6, 21, 12, 0, 0, 0, oslo),  // polar day
		time.Date(2026, 12, 21, 12, 0, 0, 0, oslo), // polar night
	} {
		want := DayEvents(day, 69.6492, 18.9553)
		b, err := json.Marshal(want)
		if err != nil {
			t.Fatal(err)
		}
		var got Events
		if err := json.Unmarshal(b, &got); err != nil {
			t.Fatal(err)
		}
		if !sameInstants(got, want) {
			t.Errorf("%s:\n got %+v\nwant %+v\njson %s", day.Format("2006-01-02"), got, want, b)
		}
	}
}

func TestDaySummaryJSONRoundTrip(t *testing.T) {
	want := Year(2026, 69.6492, 18.9553, mustLoc(t, "Europe/Oslo"))
	b, err := json.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	var got []DaySummary
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	if len(got) != len(want) {
		t.Fatalf("%d rows, want %d", len(got), len(want))
	}
	nulls := 0
	for i := range want {
		if !sameInstants(got[i], want[i]) {
			t.Fatalf("row %d:\n got %+v\nwant %+v", i, got[i], want[i])
		}
		if want[i].Sunrise.IsZero() {
			nulls++
		}
	}
	// Tromsø has weeks of polar day and of polar night: those rows have no sunrise.
	if nulls < 80 || strings.Count(string(b), `"sunrise":null`) != nulls {
		t.Errorf("%d rows without a sunrise, %d nulls in the JSON", nulls, strings.Count(string(b), `"sunrise":null`))
	}
	if strings.Contains(string(b), "0001-01-01") || strings.Contains(string(b), `"dayLength":`) ||
		!strings.Contains(string(b), `"dayLengthSeconds":`) {
		t.Errorf("first row: %s", b[:300])
	}
}

// Decoding reports malformed input instead of leaving a half-filled value.
func TestEventsJSONRejectsBadInput(t *testing.T) {
	var ev Events
	if err := json.Unmarshal([]byte(`{"sunrise": 5}`), &ev); err == nil || !ev.Sunrise.IsZero() {
		t.Errorf("Events: err = %v, sunrise = %v", err, ev.Sunrise)
	}
	var row DaySummary
	if err := json.Unmarshal([]byte(`{"dayLengthSeconds": "long"}`), &row); err == nil || row.DayLength != 0 {
		t.Errorf("DaySummary: err = %v, day length = %v", err, row.DayLength)
	}
}
