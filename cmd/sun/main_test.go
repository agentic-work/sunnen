package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"math"
	"os"
	"runtime/debug"
	"strings"
	"testing"
	"time"

	"github.com/agentic-work/solar"
)

// testNow is the clock every test run sees; no test depends on the real time.
var testNow = time.Date(2026, 9, 23, 0, 0, 0, 0, time.UTC)

func runOK(t *testing.T, args ...string) string {
	t.Helper()
	var out, errb bytes.Buffer
	if err := run(args, &out, &errb, testNow); err != nil {
		t.Fatalf("sun %s: %v (stderr: %s)", strings.Join(args, " "), err, errb.String())
	}
	return out.String()
}

func runErr(t *testing.T, args ...string) error {
	t.Helper()
	var out, errb bytes.Buffer
	err := run(args, &out, &errb, testNow)
	if err == nil {
		t.Fatalf("sun %s: expected an error", strings.Join(args, " "))
	}
	return err
}

func TestHelp(t *testing.T) {
	for _, a := range [][]string{nil, {"help"}, {"-h"}} {
		if out := runOK(t, a...); !strings.Contains(out, "Commands:") {
			t.Errorf("help %v: %q", a, out)
		}
	}
}

func TestNowJSONKnownInstant(t *testing.T) {
	// Greenwich, June solstice 2026 near noon: sun is due south-ish and
	// about 90 - 51.48 + 23.44 = 61.96 degrees up.
	out := runOK(t, "now", "--lat", "51.4769", "--lon", "0", "--time", "2026-06-21T12:02:00Z", "--format", "json")
	var p struct {
		Azimuth, Elevation, Declination float64
	}
	if err := json.Unmarshal([]byte(out), &p); err != nil {
		t.Fatal(err)
	}
	if math.Abs(p.Elevation-61.96) > 0.1 {
		t.Errorf("elevation %.3f, want ~61.96", p.Elevation)
	}
	if math.Abs(p.Azimuth-180) > 2 {
		t.Errorf("azimuth %.3f, want ~180", p.Azimuth)
	}
	if math.Abs(p.Declination-23.43) > 0.05 {
		t.Errorf("declination %.3f, want ~23.43", p.Declination)
	}
}

func TestNowText(t *testing.T) {
	out := runOK(t, "now", "--lat", "0", "--lon", "0", "--time", "2026-03-20T12:00:00Z")
	for _, want := range []string{"azimuth", "elevation", "equation of time", "subsolar point"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestDefaultsUseInjectedClock(t *testing.T) {
	out := runOK(t, "now", "--lat", "0", "--lon", "0", "--format", "json")
	if !strings.Contains(out, `"time": "2026-09-23T00:00:00Z"`) {
		t.Errorf("now: did not use the injected clock: %s", out)
	}
	// 2026-09-23 00:00 UTC is already 14:00 on the 23rd in Kiritimati (+14)
	// and still the 22nd in Honolulu (-10): "today" is taken in --tz.
	for tz, want := range map[string]string{
		"Pacific/Kiritimati": `"date": "2026-09-23T00:00:00+14:00"`,
		"Pacific/Honolulu":   `"date": "2026-09-22T00:00:00-10:00"`,
	} {
		out := runOK(t, "day", "--lat", "0", "--lon", "0", "--tz", tz, "--format", "json")
		if !strings.Contains(out, want) {
			t.Errorf("day --tz %s: want %s in %s", tz, want, out)
		}
	}
	out = runOK(t, "year", "--lat", "0", "--lon", "0", "--format", "csv")
	recs, err := csv.NewReader(strings.NewReader(out)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if recs[1][0] != "2026-01-01" {
		t.Errorf("year: first row %v, want 2026-01-01", recs[1])
	}
}

// The CLI must hand the library the right local day and print its result
// unchanged; the library's own tests check the values against USNO.
func TestDayDenverSolstice(t *testing.T) {
	out := runOK(t, "day", "--lat", "39.74", "--lon", "-104.99", "--date", "2026-06-21", "--tz", "America/Denver",
		"--format", "json")
	var got solar.Events
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatal(err)
	}
	denver, err := loadLocation("America/Denver")
	if err != nil {
		t.Fatal(err)
	}
	want := solar.DayEvents(time.Date(2026, 6, 21, 0, 0, 0, 0, denver), 39.74, -104.99)
	if !got.Date.Equal(want.Date) || !got.Sunrise.Equal(want.Sunrise) || !got.Sunset.Equal(want.Sunset) ||
		got.DayLength != want.DayLength || got.PolarDay {
		t.Errorf("got %+v, want %+v", got, want)
	}
	if s := got.Sunrise.Format("15:04 -07:00"); s != "05:32 -06:00" {
		t.Errorf("sunrise %s, want 05:32 MDT (USNO: 05:32)", s)
	}
}

func TestDayPolarText(t *testing.T) {
	out := runOK(t, "day", "--lat", "69.6492", "--lon", "18.9553", "--date", "2026-06-21", "--tz", "Europe/Oslo")
	if !strings.Contains(out, "polar day") || !strings.Contains(out, "24h00m00s") {
		t.Errorf("Tromso midsummer should be polar day:\n%s", out)
	}
	out = runOK(t, "day", "--lat", "69.6492", "--lon", "18.9553", "--date", "2026-12-21", "--tz", "Europe/Oslo")
	if !strings.Contains(out, "polar night") {
		t.Errorf("Tromso midwinter should be polar night:\n%s", out)
	}
}

func TestPathCSV(t *testing.T) {
	out := runOK(t, "path", "--lat", "39.74", "--lon", "-104.99", "--date", "2026-06-21", "--tz", "America/Denver",
		"--step", "1h", "--format", "csv")
	recs, err := csv.NewReader(strings.NewReader(out)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(recs) != 1+25 { // header + 00:00..24:00 inclusive
		t.Fatalf("got %d rows, want 26", len(recs))
	}
	if recs[0][0] != "time" || recs[1][0] != "2026-06-21T00:00:00-06:00" {
		t.Errorf("unexpected rows: %v %v", recs[0], recs[1])
	}
}

func TestYearCSVRows(t *testing.T) {
	out := runOK(t, "year", "--lat", "0", "--lon", "0", "--year", "2028", "--format", "csv")
	recs, err := csv.NewReader(strings.NewReader(out)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(recs) != 1+366 { // 2028 is a leap year
		t.Fatalf("got %d rows, want 367", len(recs))
	}
}

func TestAnalemmaJSON(t *testing.T) {
	out := runOK(t, "analemma", "--lat", "40.71", "--lon", "-74.01", "--year", "2026", "--clock", "12:00",
		"--tz", "America/New_York", "--format", "json")
	var s []struct{ Elevation float64 }
	if err := json.Unmarshal([]byte(out), &s); err != nil {
		t.Fatal(err)
	}
	if len(s) != 365 {
		t.Fatalf("got %d samples, want 365", len(s))
	}
}

func TestNightGeoJSON(t *testing.T) {
	out := runOK(t, "night", "--time", "2026-12-21T12:00:00Z", "--n", "90")
	var fc struct {
		Type     string
		Features []struct {
			Geometry struct {
				Type        string
				Coordinates json.RawMessage
			}
		}
	}
	if err := json.Unmarshal([]byte(out), &fc); err != nil {
		t.Fatal(err)
	}
	if fc.Type != "FeatureCollection" || len(fc.Features) != 2 {
		t.Fatalf("bad collection: %+v", fc)
	}
	if fc.Features[0].Geometry.Type != "MultiPolygon" || fc.Features[1].Geometry.Type != "Point" {
		t.Errorf("geometry types: %s, %s", fc.Features[0].Geometry.Type, fc.Features[1].Geometry.Type)
	}
	var mp [][][][2]float64
	if err := json.Unmarshal(fc.Features[0].Geometry.Coordinates, &mp); err != nil {
		t.Fatal(err)
	}
	for _, poly := range mp {
		ring := poly[0]
		if ring[0] != ring[len(ring)-1] {
			t.Error("ring is not closed")
		}
	}
}

func TestSubsolar(t *testing.T) {
	out := runOK(t, "subsolar", "--time", "2026-06-21T12:00:00Z", "--format", "json")
	var p struct{ Lat, Lon float64 }
	if err := json.Unmarshal([]byte(out), &p); err != nil {
		t.Fatal(err)
	}
	if math.Abs(p.Lat-23.43) > 0.05 || math.Abs(p.Lon) > 1 {
		t.Errorf("subsolar %.3f, %.3f; want ~23.43, ~0", p.Lat, p.Lon)
	}
}

func TestErrors(t *testing.T) {
	cases := [][]string{
		{"bogus"},
		{"now"},                               // missing lat/lon
		{"now", "--lat", "91", "--lon", "0"},  // lat out of range
		{"now", "--lat", "0", "--lon", "181"}, // lon out of range
		{"now", "--lat", "NaN", "--lon", "0"}, // NaN passes naive range checks
		{"now", "--lat", "0", "--lon", "Inf"},
		{"night", "--elev", "NaN"},
		{"subsolar", "--format", "xml"},
		{"year", "--lat", "0", "--lon", "0", "--format", "geojson"},
		{"now", "--lat", "0", "--lon", "0", "--tz", "Not/AZone"},
		{"now", "--lat", "0", "--lon", "0", "--format", "xml"},
		{"day", "--lat", "0", "--lon", "0", "--date", "21/06/2026"},
		{"path", "--lat", "0", "--lon", "0", "--step", "1s"},
		{"analemma", "--lat", "0", "--lon", "0", "--clock", "noon"},
		{"night", "--n", "2"},
		{"subsolar", "--time", "yesterday"},
		{"now", "--lat", "0", "--lon", "0", "extra"}, // stray positional argument
		{"year", "--lat", "0", "--lon", "0", "--year", "10000"},
		{"analemma", "--lat", "0", "--lon", "0", "--year", "-5"},
	}
	for _, c := range cases {
		runErr(t, c...)
	}
}

func TestVersion(t *testing.T) {
	if out := runOK(t, "version"); !strings.HasPrefix(out, "sun ") {
		t.Errorf("version: %q", out)
	}
}

// Every command must report a write failure instead of exiting 0 on a full
// disk or closed pipe.
func TestWriteErrorsPropagate(t *testing.T) {
	for _, args := range [][]string{
		{"now", "--lat", "0", "--lon", "0", "--time", "2026-03-20T12:00:00Z"},
		{"now", "--lat", "0", "--lon", "0", "--time", "2026-03-20T12:00:00Z", "--format", "json"},
		{"day", "--lat", "0", "--lon", "0", "--date", "2026-03-20"},
		{"path", "--lat", "0", "--lon", "0", "--date", "2026-03-20", "--format", "csv"},
		{"path", "--lat", "0", "--lon", "0", "--date", "2026-03-20"},
		{"year", "--lat", "0", "--lon", "0", "--year", "2026", "--format", "csv"},
		{"year", "--lat", "0", "--lon", "0", "--year", "2026"},
		{"night", "--time", "2026-03-20T12:00:00Z", "--n", "8"},
		{"subsolar", "--time", "2026-03-20T12:00:00Z"},
		{"version"},
		{"help"},
	} {
		if err := run(args, failWriter{}, io.Discard, testNow); !errors.Is(err, errWrite) {
			t.Errorf("sun %s: err = %v, want errWrite", strings.Join(args, " "), err)
		}
	}
}

var errWrite = errors.New("write failed")

type failWriter struct{}

func (failWriter) Write([]byte) (int, error) { return 0, errWrite }

func TestParseInstantLocal(t *testing.T) {
	loc, err := loadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	got, err := parseInstant("2026-07-04T12:00", loc, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if want := time.Date(2026, 7, 4, 16, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

// A bad flag is reported once, by the flag package, and run marks the error
// so main does not print it again.
func TestBadFlagReportedOnce(t *testing.T) {
	var out, errb bytes.Buffer
	err := run([]string{"now", "--bogus"}, &out, &errb, testNow)
	if !errors.As(err, new(flagError)) {
		t.Fatalf("err = %v, want flagError", err)
	}
	if !strings.Contains(errb.String(), "flag provided but not defined: -bogus") {
		t.Errorf("stderr = %q", errb.String())
	}
	err = run([]string{"now", "-h"}, &out, &errb, testNow)
	if !errors.Is(err, flag.ErrHelp) || errors.As(err, new(flagError)) {
		t.Errorf("-h: err = %v, want bare flag.ErrHelp", err)
	}
}

// The local day containing 1867-10-19 in America/Sitka is about 48 h long
// (the switch from Russian to American local mean time); 'sun day' and
// 'sun year' over it used to panic in the library's day sampler.
func TestLongLocalDay(t *testing.T) {
	out := runOK(t, "day", "--lat", "57.05", "--lon", "-135.33", "--date", "1867-10-19", "--tz", "America/Sitka",
		"--format", "json")
	var got solar.Events
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatal(err)
	}
	if got.Sunrise.IsZero() || got.Sunset.IsZero() {
		t.Errorf("Sitka 1867-10-19: missing sunrise or sunset: %+v", got)
	}
	out = runOK(t, "year", "--lat", "57.05", "--lon", "-135.33", "--year", "1867", "--tz", "America/Sitka",
		"--format", "csv")
	recs, err := csv.NewReader(strings.NewReader(out)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(recs) < 1+360 {
		t.Errorf("year 1867 in Sitka: %d rows", len(recs))
	}
}

// Each command reports its own bad input: an unknown flag (already printed by
// the flag package, so marked flagError), an unknown zone, a malformed date or
// time. The message names the flag, so the user knows what to fix.
func TestEveryCommandRejectsBadInput(t *testing.T) {
	loc := []string{"--lat", "0", "--lon", "0"}
	cases := []struct {
		args []string
		want string
	}{
		{[]string{"day", "--bogus"}, "flag provided but not defined"},
		{[]string{"path", "--bogus"}, "flag provided but not defined"},
		{[]string{"analemma", "--bogus"}, "flag provided but not defined"},
		{[]string{"year", "--bogus"}, "flag provided but not defined"},
		{[]string{"night", "--bogus"}, "flag provided but not defined"},
		{[]string{"subsolar", "--bogus"}, "flag provided but not defined"},
		{append([]string{"day", "--tz", "Not/AZone"}, loc...), `--tz "Not/AZone"`},
		{append([]string{"path", "--tz", "Not/AZone"}, loc...), `--tz "Not/AZone"`},
		{append([]string{"analemma", "--tz", "Not/AZone"}, loc...), `--tz "Not/AZone"`},
		{append([]string{"year", "--tz", "Not/AZone"}, loc...), `--tz "Not/AZone"`},
		{append([]string{"now", "--time", "yesterday"}, loc...), `--time "yesterday"`},
		{append([]string{"path", "--date", "21/06/2026"}, loc...), `--date "21/06/2026"`},
		{[]string{"night", "--time", "yesterday"}, `--time "yesterday"`},
	}
	for _, c := range cases {
		err := runErr(t, c.args...)
		if !strings.Contains(err.Error(), c.want) {
			t.Errorf("sun %s: error %q, want it to contain %q", strings.Join(c.args, " "), err, c.want)
		}
		if isFlag := errors.As(err, new(flagError)); isFlag != (c.want == "flag provided but not defined") {
			t.Errorf("sun %s: flagError = %v", strings.Join(c.args, " "), isFlag)
		}
	}
}

// flagError keeps the flag package's message and its cause, so errors.Is
// still sees through it.
func TestFlagErrorWrapsCause(t *testing.T) {
	cause := errors.New("bad flag")
	err := error(flagError{cause})
	if err.Error() != "bad flag" {
		t.Errorf("Error() = %q, want the cause's message", err.Error())
	}
	if !errors.Is(err, cause) {
		t.Error("errors.Is does not reach the cause")
	}
}

func TestYearJSON(t *testing.T) {
	out := runOK(t, "year", "--lat", "39.74", "--lon", "-104.99", "--year", "2028", "--tz", "America/Denver",
		"--format", "json")
	var rows []solar.DaySummary
	if err := json.Unmarshal([]byte(out), &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 366 {
		t.Fatalf("got %d rows for leap year 2028, want 366", len(rows))
	}
	if got := rows[0].Date.Format("2006-01-02"); got != "2028-01-01" {
		t.Errorf("first row %s, want 2028-01-01", got)
	}
}

// main exits 0 on success and on -h, and 2 on any error. A flag error is
// already on stderr from the flag package, so it is not printed again.
func TestStatus(t *testing.T) {
	cases := []struct {
		name       string
		err        error
		want       int
		wantStderr string
	}{
		{"success", nil, 0, ""},
		{"help", flag.ErrHelp, 0, ""},
		{"flag error", flagError{errors.New("flag provided but not defined: -x")}, 2, ""},
		{"other error", errors.New("bad --lat"), 2, "sun: bad --lat\n"},
	}
	for _, c := range cases {
		var errb bytes.Buffer
		if got := status(c.err, &errb); got != c.want {
			t.Errorf("%s: status = %d, want %d", c.name, got, c.want)
		}
		if errb.String() != c.wantStderr {
			t.Errorf("%s: stderr = %q, want %q", c.name, errb.String(), c.wantStderr)
		}
	}
}

// main runs os.Args through run and exits with the status of its error.
func TestMainExitsWithStatusOfRun(t *testing.T) {
	cases := []struct {
		args                []string
		want                int
		wantOut, wantStderr string
	}{
		{[]string{"sun", "version"}, 0, "sun dev\n", ""},
		{[]string{"sun", "bogus"}, 2, "", "sun: unknown command \"bogus\" (run \"sun help\")\n"},
	}
	for _, c := range cases {
		stdout, stderr := redirect(t, &os.Stdout), redirect(t, &os.Stderr)
		oldArgs, oldExit := os.Args, exit
		got := -1
		os.Args, exit = c.args, func(code int) { got = code }
		main()
		os.Args, exit = oldArgs, oldExit
		if got != c.want {
			t.Errorf("%v: exit status %d, want %d", c.args, got, c.want)
		}
		if out := stdout(); out != c.wantOut {
			t.Errorf("%v: stdout = %q, want %q", c.args, out, c.wantOut)
		}
		if out := stderr(); out != c.wantStderr {
			t.Errorf("%v: stderr = %q, want %q", c.args, out, c.wantStderr)
		}
	}
}

// redirect points *f at a temporary file until the returned function is
// called, which restores *f and returns what was written.
func redirect(t *testing.T, f **os.File) func() string {
	t.Helper()
	tmp, err := os.CreateTemp(t.TempDir(), "out")
	if err != nil {
		t.Fatal(err)
	}
	old := *f
	*f = tmp
	return func() string {
		*f = old
		b, err := os.ReadFile(tmp.Name())
		if err != nil {
			t.Fatal(err)
		}
		if err := tmp.Close(); err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
}

// Every range a flag error states, "[lo, hi]", includes both limits; the
// first value past either limit is rejected, naming the flag.
func TestRangeLimitsAreInclusive(t *testing.T) {
	cases := []struct {
		ok, bad []string
		flag    string
	}{
		{[]string{"now", "--lat", "90", "--lon", "180"}, []string{"now", "--lat", "90.000001", "--lon", "0"}, "--lat"},
		{[]string{"now", "--lat", "-90", "--lon", "-180"},
			[]string{"now", "--lat", "0", "--lon", "-180.000001"}, "--lon"},
		{[]string{"night", "--elev", "90", "--n", "3"}, []string{"night", "--n", "2"}, "--n"},
		{[]string{"night", "--elev", "-90", "--n", "100000"}, []string{"night", "--n", "100001"}, "--n"},
		{[]string{"night", "--elev", "-90"}, []string{"night", "--elev", "-90.000001"}, "--elev"},
		{[]string{"year", "--lat", "0", "--lon", "0", "--year", "1", "--format", "csv"},
			[]string{"year", "--lat", "0", "--lon", "0", "--year", "-1"}, "--year"},
		{[]string{"year", "--lat", "0", "--lon", "0", "--year", "9999", "--format", "csv"},
			[]string{"year", "--lat", "0", "--lon", "0", "--year", "10000"}, "--year"},
		{[]string{"path", "--lat", "0", "--lon", "0", "--step", "1m"},
			[]string{"path", "--lat", "0", "--lon", "0", "--step", "59s"}, "--step"},
	}
	for _, c := range cases {
		runOK(t, c.ok...)
		if err := runErr(t, c.bad...); !strings.Contains(err.Error(), c.flag) {
			t.Errorf("sun %s: error %q does not name %s", strings.Join(c.bad, " "), err, c.flag)
		}
	}
}

// An observer needs both coordinates; either one alone is an error.
func TestLatAndLonAreBothRequired(t *testing.T) {
	for _, args := range [][]string{{"now", "--lat", "10"}, {"now", "--lon", "10"}} {
		if err := runErr(t, args...); err.Error() != "--lat and --lon are required" {
			t.Errorf("sun %s: error %q", strings.Join(args, " "), err)
		}
	}
}

// --date names a calendar date, and the day computed is that date even when
// its midnight does not exist. America/Santiago, America/Havana and
// Atlantic/Azores start DST at local midnight, which time.ParseInLocation
// resolves to 23:00 the evening before: 'sun day' and 'sun path' then
// reported the previous date.
func TestDateWhoseMidnightDoesNotExist(t *testing.T) {
	out := runOK(t, "day", "--lat", "-33.45", "--lon", "-70.67", "--date", "2026-09-06", "--tz", "America/Santiago")
	if !strings.Contains(out, "2026-09-06 -03") {
		t.Errorf("day: want date 2026-09-06 at UTC-3 in:\n%s", out)
	}
	if !strings.Contains(out, "sunrise             07:5") { // 06:55 at UTC-4 the day before
		t.Errorf("day: want the sunrise of 2026-09-06, about 07:53, in:\n%s", out)
	}
	for _, c := range []struct{ tz, date, lat, lon, first string }{
		{"America/Santiago", "2026-09-06", "-33.45", "-70.67", "2026-09-06T01:00:00-03:00"},
		{"America/Havana", "2026-03-08", "23.1", "-82.4", "2026-03-08T01:00:00-04:00"},
		{"Atlantic/Azores", "2026-03-29", "37.74", "-25.67", "2026-03-29T01:00:00Z"},
	} {
		out := runOK(t, "path", "--lat", c.lat, "--lon", c.lon, "--date", c.date, "--tz", c.tz, "--step", "1h",
			"--format", "csv")
		recs, err := csv.NewReader(strings.NewReader(out)).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		if len(recs) != 1+24 || recs[1][0] != c.first { // a 23 h day: 01:00..24:00 inclusive
			t.Errorf("path --date %s --tz %s: %d rows from %s, want 25 from %s",
				c.date, c.tz, len(recs), recs[1][0], c.first)
		}
	}
	// "Today" is the date of the injected clock in --tz, on such a day too.
	var out2, errb bytes.Buffer
	gapDay := time.Date(2026, 9, 6, 15, 0, 0, 0, time.UTC) // 12:00 in Santiago
	if err := run([]string{"day", "--lat", "-33.45", "--lon", "-70.67", "--tz", "America/Santiago"},
		&out2, &errb, gapDay); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out2.String(), "2026-09-06 -03") {
		t.Errorf("day with no --date on the gap day:\n%s", out2.String())
	}
}

// A date a zone change deleted is an error, not the day before it.
func TestDateThatDoesNotExist(t *testing.T) {
	for _, cmd := range []string{"day", "path"} {
		err := runErr(t, cmd, "--lat", "-13.83", "--lon", "-171.76", "--date", "2011-12-30", "--tz", "Pacific/Apia")
		if want := "--date 2011-12-30 does not exist in Pacific/Apia"; !strings.Contains(err.Error(), want) {
			t.Errorf("sun %s: error %q, want it to contain %q", cmd, err, want)
		}
	}
	if err := runErr(t, "day", "--lat", "0", "--lon", "0", "--date", "2026-02-30"); !strings.Contains(
		err.Error(), `--date "2026-02-30"`) {
		t.Errorf("an impossible calendar date: error %q", err)
	}
}

// dayRows returns the label and the first word after it (a clock time, on
// the event rows) of each 'sun day' text row.
func dayRows(t *testing.T, out string) (labels, clocks []string) {
	t.Helper()
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		cols := strings.Split(line, "  ")
		label := cols[0]
		rest := strings.TrimSpace(strings.TrimPrefix(line, label))
		labels, clocks = append(labels, label), append(clocks, strings.Fields(rest)[0])
	}
	return labels, clocks
}

func indexOf(t *testing.T, labels []string, label string) int {
	t.Helper()
	for i, l := range labels {
		if l == label {
			return i
		}
	}
	t.Fatalf("no %q row in %v", label, labels)
	return -1
}

// Without --tz the day is the observer's own: the whole-hour offset nearest
// the longitude. It used to be the UTC day, which at Denver's longitude runs
// from the afternoon to the next afternoon, so 'sun day' listed the sunset of
// the evening before (02:31 UTC) below a sunrise nine hours after it.
func TestDayWithoutTZUsesTheLongitudeZone(t *testing.T) {
	out := runOK(t, "day", "--lat", "39.74", "--lon", "-104.99", "--date", "2026-06-21")
	labels, clocks := dayRows(t, out)
	if clocks[0] != "2026-06-21" || !strings.Contains(out, "2026-06-21 UTC-7") {
		t.Errorf("want the day 2026-06-21 at UTC-7:\n%s", out)
	}
	// USNO, Denver 2026-06-21 at UTC-7: rise 04:32, set 19:31.
	rise, set := indexOf(t, labels, "sunrise"), indexOf(t, labels, "sunset")
	if !strings.HasPrefix(clocks[rise], "04:32:") || !strings.HasPrefix(clocks[set], "19:31:") {
		t.Errorf("sunrise %s, sunset %s; want 04:32 and 19:31 (USNO)", clocks[rise], clocks[set])
	}
	for lon, want := range map[string]string{
		"180": "UTC+12", "-180": "UTC-12", "7.4": " UTC\n", "7.6": "UTC+1", "-7.6": "UTC-1", "82.6": "UTC+6",
	} {
		if out := runOK(t, "day", "--lat", "0", "--lon", lon, "--date", "2026-06-21"); !strings.Contains(out, want) {
			t.Errorf("--lon %s: want zone %q in the date row: %s", lon, want, strings.SplitN(out, "\n", 2)[0])
		}
	}
}

// path, year and analemma take the same default; now keeps UTC, because an
// instant has no local day to get wrong.
func TestDefaultZonePerCommand(t *testing.T) {
	denver := []string{"--lat", "39.74", "--lon", "-104.99"}
	firstCSV := func(args ...string) []string {
		t.Helper()
		recs, err := csv.NewReader(strings.NewReader(runOK(t, append(args, "--format", "csv")...))).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		return recs[1]
	}
	if row := firstCSV(append([]string{"path", "--date", "2026-06-21"}, denver...)...); row[0] !=
		"2026-06-21T00:00:00-07:00" {
		t.Errorf("path: first sample %s, want local midnight at UTC-7", row[0])
	}
	if row := firstCSV(append([]string{"analemma", "--year", "2026"}, denver...)...); row[0] !=
		"2026-01-01T12:00:00-07:00" {
		t.Errorf("analemma: first sample %s, want 12:00 at UTC-7", row[0])
	}
	// 2026-01-01 at Denver: sunrise 14:21 UTC and sunset 23:46 UTC, which is 07:21 and 16:46 at UTC-7.
	if row := firstCSV(append([]string{"year", "--year", "2026"}, denver...)...); row[0] != "2026-01-01" ||
		!strings.HasPrefix(row[1], "07:21:") || !strings.HasPrefix(row[2], "16:4") {
		t.Errorf("year: first row %v, want 2026-01-01 with sunrise 07:21 and sunset about 16:46", row)
	}
	out := runOK(t, append([]string{"now", "--time", "2026-06-21T18:00", "--format", "json"}, denver...)...)
	if !strings.Contains(out, `"time": "2026-06-21T18:00:00Z"`) {
		t.Errorf("now: a time with no zone is UTC unless --tz says otherwise: %s", out)
	}
}

// The rows of 'sun day' are in the order the events happen. A dusk after
// local midnight belongs to the evening before, and it used to be listed
// last, under the sunset of the day, as if it were still to come.
func TestDayRowsAreChronological(t *testing.T) {
	for _, args := range [][]string{
		// London, 2026-05-20: astronomical dusk at 00:15 BST, dawn at 01:37.
		{"day", "--lat", "51.5", "--lon", "-0.12", "--date", "2026-05-20", "--tz", "Europe/London"},
		// A UTC day at Denver: sunset 02:31, sunrise 11:32.
		{"day", "--lat", "39.74", "--lon", "-104.99", "--date", "2026-06-21", "--tz", "UTC"},
		{"day", "--lat", "39.74", "--lon", "-104.99", "--date", "2026-06-21", "--tz", "America/Denver"},
		// Polar day and night: the rows with no time keep their places.
		{"day", "--lat", "69.6492", "--lon", "18.9553", "--date", "2026-06-21", "--tz", "Europe/Oslo"},
		{"day", "--lat", "69.6492", "--lon", "18.9553", "--date", "2026-12-21", "--tz", "Europe/Oslo"},
	} {
		labels, clocks := dayRows(t, runOK(t, args...))
		prev := ""
		for i, c := range clocks {
			if labels[i] == "date" || labels[i] == "note" || labels[i] == "day length" || c == "--" {
				continue
			}
			if c < prev {
				t.Errorf("sun %s: %s at %s is listed after %s", strings.Join(args, " "), labels[i], c, prev)
			}
			prev = c
		}
		if labels[len(labels)-1] != "day length" {
			t.Errorf("sun %s: last row is %q, want day length", strings.Join(args, " "), labels[len(labels)-1])
		}
	}
	labels, clocks := dayRows(t, runOK(t, "day", "--lat", "51.5", "--lon", "-0.12", "--date", "2026-05-20",
		"--tz", "Europe/London"))
	dusk, dawn := indexOf(t, labels, "astronomical dusk"), indexOf(t, labels, "astronomical dawn")
	if clocks[dusk] != "00:15:50" || clocks[dawn] != "01:37:43" || dusk != dawn-1 {
		t.Errorf("London 2026-05-20: astronomical dusk %s (row %d), dawn %s (row %d); want 00:15:50 then 01:37:43",
			clocks[dusk], dusk, clocks[dawn], dawn)
	}
	// On an ordinary day the order is the familiar one, and a missing event
	// stays where it would have been.
	labels, clocks = dayRows(t, runOK(t, "day", "--lat", "51.5", "--lon", "-0.12", "--date", "2026-06-21",
		"--tz", "Europe/London"))
	want := []string{"date", "astronomical dawn", "nautical dawn", "civil dawn", "sunrise", "golden hour ends",
		"solar noon", "golden hour starts", "sunset", "civil dusk", "nautical dusk", "astronomical dusk", "day length"}
	if strings.Join(labels, "|") != strings.Join(want, "|") {
		t.Errorf("London midsummer rows:\n got %v\nwant %v", labels, want)
	}
	if clocks[1] != "--" || clocks[11] != "--" {
		t.Errorf("London midsummer has no astronomical night: dawn %s, dusk %s", clocks[1], clocks[11])
	}
}

// JSON output says an event did not happen with null, never with the zero
// time's "0001-01-01T00:00:00Z", and gives the day length in seconds.
func TestJSONMissingEventsAreNull(t *testing.T) {
	tromso := []string{"--lat", "69.6492", "--lon", "18.9553", "--tz", "Europe/Oslo", "--format", "json"}
	day := runOK(t, append([]string{"day", "--date", "2026-06-21"}, tromso...)...)
	for _, want := range []string{`"sunrise": null`, `"astroDusk": null`, `"dayLengthSeconds": 86400,`} {
		if !strings.Contains(day, want) {
			t.Errorf("day: no %s in %s", want, day)
		}
	}
	year := runOK(t, append([]string{"year", "--year", "2026"}, tromso...)...)
	if n := strings.Count(year, `"sunrise": null`); n < 80 {
		t.Errorf("year: %d rows with a null sunrise, want Tromsø's weeks of polar day and night", n)
	}
	for name, out := range map[string]string{"day": day, "year": year} {
		if strings.Contains(out, "0001-01-01") || strings.Contains(out, `"dayLength":`) {
			t.Errorf("%s: the zero time or a bare dayLength is in the JSON", name)
		}
	}
}

// --elev -90 is in range, and no point on Earth has the sun below it: the
// night feature is an empty MultiPolygon, not a ring of identical points.
func TestNightAtMinus90IsEmpty(t *testing.T) {
	out := runOK(t, "night", "--time", "2026-03-20T12:00:00Z", "--elev", "-90", "--n", "4")
	if !strings.Contains(out, `"geometry":{"type":"MultiPolygon","coordinates":[]}`) {
		t.Errorf("night --elev -90: %s", out)
	}
}

// An explicit --year 0 is out of range, like any other year below 1. It used
// to be taken for "flag not given" and replaced by the current year, with
// exit status 0.
func TestYearZeroIsRejected(t *testing.T) {
	for _, cmd := range []string{"year", "analemma"} {
		err := runErr(t, cmd, "--lat", "51.5", "--lon", "0", "--year", "0")
		if want := "--year 0 out of range [1, 9999]"; err.Error() != want {
			t.Errorf("sun %s --year 0: error %q, want %q", cmd, err, want)
		}
		// With no --year it is still the current year of the injected clock.
		out := runOK(t, cmd, "--lat", "51.5", "--lon", "0", "--format", "csv")
		if !strings.Contains(out, "\n2026-01-01") {
			t.Errorf("sun %s with no --year: %.80s", cmd, out)
		}
	}
}

// The algorithm is meant for 1800-2200. A year outside it still computes,
// with one warning on stderr; a year inside it prints none.
func TestWarnsOutsideTheSupportedYears(t *testing.T) {
	obs := []string{"--lat", "0", "--lon", "0"}
	cases := []struct {
		args []string
		year string // "" for no warning
	}{
		{append([]string{"year", "--year", "5", "--format", "csv"}, obs...), "5"},
		{append([]string{"year", "--year", "1799", "--format", "csv"}, obs...), "1799"},
		{append([]string{"year", "--year", "1800", "--format", "csv"}, obs...), ""},
		{append([]string{"year", "--year", "2200", "--format", "csv"}, obs...), ""},
		{append([]string{"year", "--year", "2201", "--format", "csv"}, obs...), "2201"},
		{append([]string{"analemma", "--year", "9000", "--format", "csv"}, obs...), "9000"},
		{append([]string{"analemma", "--year", "2026", "--format", "csv"}, obs...), ""},
		{append([]string{"day", "--date", "1066-10-14"}, obs...), "1066"},
		{append([]string{"day", "--date", "2026-06-21"}, obs...), ""},
		{append([]string{"path", "--date", "2500-01-01"}, obs...), "2500"},
		{append([]string{"now", "--time", "0001-01-01T00:00:00Z"}, obs...), "1"},
		{append([]string{"now", "--time", "2026-01-01T00:00:00Z"}, obs...), ""},
		{[]string{"night", "--time", "2300-06-21T00:00:00Z", "--n", "4"}, "2300"},
		{[]string{"subsolar", "--time", "1700-06-21T00:00:00Z"}, "1700"},
		{[]string{"subsolar"}, ""},
	}
	for _, c := range cases {
		var out, errb bytes.Buffer
		if err := run(c.args, &out, &errb, testNow); err != nil {
			t.Fatalf("sun %s: %v", strings.Join(c.args, " "), err)
		}
		want := ""
		if c.year != "" {
			want = "sun: warning: year " + c.year + " is outside 1800-2200, the range the algorithm is meant for\n"
		}
		if errb.String() != want {
			t.Errorf("sun %s: stderr %q, want %q", strings.Join(c.args, " "), errb.String(), want)
		}
		if out.Len() == 0 {
			t.Errorf("sun %s: no output", strings.Join(c.args, " "))
		}
	}
}

// 'sun version' names the build. A binary from 'go install ...@v1.2.3' or a
// plain 'go build' has no -ldflags stamp, and used to print "sun dev".
func TestBuildVersion(t *testing.T) {
	info := func(main string, settings ...debug.BuildSetting) func() (*debug.BuildInfo, bool) {
		return func() (*debug.BuildInfo, bool) {
			return &debug.BuildInfo{Main: debug.Module{Version: main}, Settings: settings}, true
		}
	}
	rev := debug.BuildSetting{Key: "vcs.revision", Value: "508bb746bb16aaaabbbbccccddddeeeeffff0000"}
	cases := []struct {
		name    string
		stamped string
		read    func() (*debug.BuildInfo, bool)
		want    string
	}{
		{"an -ldflags stamp wins", "v9.9.9", info("v1.2.3"), "v9.9.9"},
		{"go install module@version", "dev", info("v1.2.3"), "v1.2.3"},
		{"a pseudo-version from a checkout", "dev", info("v0.0.0-20261206142403-508bb746bb16+dirty", rev),
			"v0.0.0-20261206142403-508bb746bb16+dirty"},
		{"a toolchain that only records the commit", "dev",
			info("(devel)", debug.BuildSetting{Key: "vcs", Value: "git"}, rev), "dev+508bb746bb16"},
		{"a short revision is used whole", "dev", info("", debug.BuildSetting{Key: "vcs.revision", Value: "abc"}),
			"dev+abc"},
		{"no version and no commit", "dev", info("(devel)", debug.BuildSetting{Key: "vcs", Value: "git"}), "dev"},
		{"a test binary", "dev", info(""), "dev"},
		{"no build information", "dev", func() (*debug.BuildInfo, bool) { return nil, false }, "dev"},
	}
	for _, c := range cases {
		if got := buildVersion(c.stamped, c.read); got != c.want {
			t.Errorf("%s: buildVersion = %q, want %q", c.name, got, c.want)
		}
	}
}
