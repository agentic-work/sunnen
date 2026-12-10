// Command sun prints solar position, day events, sun paths, yearly daylight
// tables and night polygons from the command line. It uses no network and no
// data files: everything is computed from github.com/agentic-work/solar.
//
//	sun now   --lat 39.74 --lon -104.99
//	sun day   --lat 51.5074 --lon -0.1278 --date 2026-06-21 --tz Europe/London
//	sun path  --lat 39.74 --lon -104.99 --date 2026-06-21 --step 1h --tz America/Denver --format csv
//	sun year  --lat 69.6492 --lon 18.9553 --year 2026 --tz Europe/Oslo --format csv
//	sun analemma --lat 40.71 --lon -74.01 --year 2026 --clock 12:00 --tz America/New_York
//	sun night --time 2026-12-21T12:00:00Z --elev -6 > civil-night.geojson
//	sun subsolar --time 2026-03-20T14:46:00Z
package main

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"os"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"text/tabwriter"
	"time"
	_ "time/tzdata" // IANA zones resolve on every OS, including minimal containers

	"github.com/agentic-work/solar"
)

const usage = `sun - solar ephemeris on the command line

Usage:
  sun <command> [flags]

Commands:
  now        sun position (azimuth, elevation, declination, ...) at an instant
  day        sunrise, sunset, twilights, golden hour and solar noon for a date
  path       sun azimuth/elevation sampled across one local day
  year       one row per day: sunrise, sunset, day length, noon elevation
  analemma   sun position at the same wall-clock time every day of a year
  night      GeoJSON MultiPolygon of the night side (or any twilight band)
  subsolar   the point on Earth where the sun is overhead
  version    print the version

Run "sun <command> -h" for the flags of one command.
`

// version is set by a release build (-ldflags "-X main.version=v1.2.3");
// buildVersion finds one for every other build.
var version = "dev"

// revisionLength is how much of a commit hash 'sun version' prints: the
// twelve characters Go uses in a pseudo-version.
const revisionLength = 12

// buildVersion is what 'sun version' prints. A binary from 'go install
// module@version' or a plain 'go build' carries no -ldflags stamp, but the
// toolchain records the module version, or at least the commit, in the binary;
// "dev" is left only for a build with neither, such as a test binary.
func buildVersion(stamped string, read func() (*debug.BuildInfo, bool)) string {
	if stamped != "dev" {
		return stamped
	}
	info, ok := read()
	if !ok {
		return stamped
	}
	if v := info.Main.Version; v != "" && v != "(devel)" {
		return v
	}
	for _, s := range info.Settings {
		if s.Key == "vcs.revision" {
			return stamped + "+" + s.Value[:min(len(s.Value), revisionLength)]
		}
	}
	return stamped
}

// The algorithm is meant for these years (docs/ACCURACY.md); outside them a
// command still answers, with a warning.
const firstYear, lastYear = 1800, 2200

func warnYear(stderr io.Writer, year int) {
	if year < firstYear || year > lastYear {
		fmt.Fprintf(stderr, "sun: warning: year %d is outside %d-%d, the range the algorithm is meant for\n",
			year, firstYear, lastYear)
	}
}

// exit is os.Exit; tests replace it to observe the status main exits with.
var exit = os.Exit

func main() {
	exit(status(run(os.Args[1:], os.Stdout, os.Stderr, time.Now()), os.Stderr))
}

// status is the exit status for run's error. It prints the error to stderr
// unless the flag package has already reported it.
func status(err error, stderr io.Writer) int {
	switch {
	case err == nil, errors.Is(err, flag.ErrHelp): // "sun <cmd> -h" already printed its usage
		return 0
	case errors.As(err, new(flagError)): // the flag package already printed it
		return 2
	default:
		fmt.Fprintln(stderr, "sun:", err)
		return 2
	}
}

// run is main without the process exit. now is the instant used when --time,
// --date or --year is omitted; passing it in keeps every command a function
// of its inputs, so tests need no global clock.
func run(args []string, stdout, stderr io.Writer, now time.Time) error {
	if len(args) == 0 || args[0] == "-h" || args[0] == "--help" || args[0] == "help" {
		_, err := io.WriteString(stdout, usage)
		return err
	}
	cmd, rest := args[0], args[1:]
	switch cmd {
	case "now":
		return cmdNow(rest, stdout, stderr, now)
	case "day":
		return cmdDay(rest, stdout, stderr, now)
	case "path":
		return cmdPath(rest, stdout, stderr, now)
	case "year":
		return cmdYear(rest, stdout, stderr, now)
	case "analemma":
		return cmdAnalemma(rest, stdout, stderr, now)
	case "night":
		return cmdNight(rest, stdout, stderr, now)
	case "subsolar":
		return cmdSubsolar(rest, stdout, stderr, now)
	case "version":
		_, err := fmt.Fprintln(stdout, "sun", buildVersion(version, debug.ReadBuildInfo))
		return err
	default:
		return fmt.Errorf("unknown command %q (run \"sun help\")", cmd)
	}
}

// common holds flags shared by the observer-based commands.
type common struct {
	lat, lon float64
	tz       string
	format   string
	// localDay is set by the commands that work on a local calendar day, year
	// or wall clock. Without --tz they use the observer's longitude zone, not
	// UTC: a UTC day at 105 deg W runs from one local afternoon to the next,
	// so it holds the sunset of one local day and the sunrise of the next.
	localDay bool
}

func newFlagSet(name string, stderr io.Writer) *flag.FlagSet {
	fs := flag.NewFlagSet("sun "+name, flag.ContinueOnError)
	fs.SetOutput(stderr)
	return fs
}

// flagError marks a parse failure the flag package has already reported on
// stderr, so main exits without printing it a second time.
type flagError struct{ err error }

func (e flagError) Error() string { return e.err.Error() }
func (e flagError) Unwrap() error { return e.err }

func parseFlags(fs *flag.FlagSet, args []string) error {
	err := fs.Parse(args)
	if err != nil && !errors.Is(err, flag.ErrHelp) {
		return flagError{err}
	}
	if err == nil && fs.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q (flags only; run \"%s -h\")", fs.Arg(0), fs.Name())
	}
	return err
}

func (c *common) register(fs *flag.FlagSet, formats string) {
	fs.Float64Var(&c.lat, "lat", 0, "observer latitude in degrees, north positive")
	fs.Float64Var(&c.lon, "lon", 0, "observer longitude in degrees, east positive")
	tzDefault := "UTC"
	if c.localDay {
		tzDefault = "the whole-hour offset nearest --lon, e.g. UTC-7 at 105 W"
	}
	fs.StringVar(&c.tz, "tz", "",
		`IANA time zone for dates and output, e.g. "America/Denver", or "Local"; default `+tzDefault)
	fs.StringVar(&c.format, "format", "text", "output format: "+formats)
}

func (c *common) validate(fs *flag.FlagSet, allowed ...string) (*time.Location, error) {
	if !isSet(fs, "lat") || !isSet(fs, "lon") {
		return nil, errors.New("--lat and --lon are required")
	}
	if err := inRange("--lat", c.lat, -90, 90); err != nil {
		return nil, err
	}
	if err := inRange("--lon", c.lon, -180, 180); err != nil {
		return nil, err
	}
	if !slices.Contains(allowed, c.format) {
		return nil, fmt.Errorf("--format %q: want one of %s", c.format, strings.Join(allowed, ", "))
	}
	switch {
	case c.tz != "":
		return loadLocation(c.tz)
	case c.localDay:
		return longitudeZone(c.lon), nil
	default:
		return time.UTC, nil
	}
}

// longitudeZone is the fixed zone a whole number of hours from UTC that is
// nearest to local mean solar time at lon: 15 degrees to the hour. It is not
// the civil zone, which --tz names, but its day is the observer's day.
func longitudeZone(lon float64) *time.Location {
	hours := int(math.Round(lon / 15))
	if hours == 0 {
		return time.UTC
	}
	return time.FixedZone(fmt.Sprintf("UTC%+d", hours), hours*3600)
}

// inRange rejects values outside [lo, hi]. strconv.ParseFloat accepts "NaN"
// and "Inf", and NaN fails every comparison, so it is checked explicitly.
func inRange(flagName string, v, lo, hi float64) error {
	if math.IsNaN(v) || v < lo || v > hi {
		return fmt.Errorf("%s %v out of range [%v, %v]", flagName, v, lo, hi)
	}
	return nil
}

func isSet(fs *flag.FlagSet, name string) bool {
	set := false
	fs.Visit(func(f *flag.Flag) { set = set || f.Name == name })
	return set
}

func loadLocation(name string) (*time.Location, error) {
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, fmt.Errorf("--tz %q: %w", name, err)
	}
	return loc, nil
}

// parseInstant accepts RFC 3339 ("2026-06-21T18:00:00Z"), a local
// "2026-06-21T12:00" / "2026-06-21 12:00" in loc, or "" for now.
func parseInstant(s string, loc *time.Location, now time.Time) (time.Time, error) {
	if s == "" {
		return now.In(loc), nil
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.In(loc), nil
	}
	layouts := []string{"2006-01-02T15:04:05", "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02 15:04"}
	for _, layout := range layouts {
		if t, err := time.ParseInLocation(layout, s, loc); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("--time %q: want RFC 3339 or YYYY-MM-DDTHH:MM", s)
}

// yearOrNow returns year, or the current year in loc when --year was not
// given. An explicit 0 is a year like any other, and out of range. The range
// is the one time.Time can marshal as RFC 3339 JSON; outside it the json
// format would fail after all the work was done.
func yearOrNow(fs *flag.FlagSet, year int, loc *time.Location, now time.Time) (int, error) {
	if !isSet(fs, "year") {
		return now.In(loc).Year(), nil
	}
	if year < 1 || year > 9999 {
		return 0, fmt.Errorf("--year %d out of range [1, 9999]", year)
	}
	return year, nil
}

// parseDate accepts YYYY-MM-DD in loc, or "" for today in loc, and returns
// an instant inside that local day, which is all the library needs to select
// it. For a date that is local noon, not midnight: a zone that starts DST at
// midnight has no midnight that day, and time resolves it to the evening
// before (America/Santiago 2026-09-06 00:00 is 2026-09-05 23:00). Noon of a
// date a zone change deleted lands on another date, which is reported.
func parseDate(s string, loc *time.Location, now time.Time) (time.Time, error) {
	if s == "" {
		return now.In(loc), nil
	}
	date, err := time.Parse("2006-01-02", s)
	if err != nil {
		return time.Time{}, fmt.Errorf("--date %q: want YYYY-MM-DD", s)
	}
	y, m, d := date.Date()
	noon := time.Date(y, m, d, 12, 0, 0, 0, loc)
	if ny, nm, nd := noon.Date(); ny != y || nm != m || nd != d {
		return time.Time{}, fmt.Errorf("--date %s does not exist in %s: a zone change skipped it", s, loc)
	}
	return noon, nil
}

func writeJSON(w io.Writer, v any) error {
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}

func clock(t time.Time) string {
	if t.IsZero() {
		return "--"
	}
	return t.Format("15:04:05")
}

func hm(d time.Duration) string {
	d = d.Round(time.Second)
	return fmt.Sprintf("%dh%02dm%02ds", int(d.Hours()), int(d.Minutes())%60, int(d.Seconds())%60)
}

func f(v float64, prec int) string { return strconv.FormatFloat(v, 'f', prec, 64) }

func cmdNow(args []string, stdout, stderr io.Writer, now time.Time) error {
	fs := newFlagSet("now", stderr)
	var c common
	c.register(fs, "text, json")
	at := fs.String("time", "", "instant (RFC 3339, or YYYY-MM-DDTHH:MM in --tz); default now")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	loc, err := c.validate(fs, "text", "json")
	if err != nil {
		return err
	}
	t, err := parseInstant(*at, loc, now)
	if err != nil {
		return err
	}
	warnYear(stderr, t.Year())
	p := solar.Compute(t, c.lat, c.lon)
	if c.format == "json" {
		return writeJSON(stdout, p)
	}
	tw := &table{w: stdout}
	tw.row("time", t.Format(time.RFC3339))
	tw.row("observer", fmt.Sprintf("%s, %s", f(c.lat, 4), f(c.lon, 4)))
	tw.row("azimuth", f(p.Azimuth, 3)+"°")
	tw.row("elevation", f(p.Elevation, 3)+"° (refracted)")
	tw.row("geometric elevation", f(p.GeometricElevation, 3)+"°")
	tw.row("hour angle", f(p.HourAngle, 3)+"°")
	tw.row("declination", f(p.Declination, 4)+"°")
	tw.row("right ascension", f(p.RightAscension, 4)+"°")
	tw.row("equation of time", f(p.EquationOfTime, 2)+" min")
	tw.row("subsolar point", fmt.Sprintf("%s, %s", f(p.SubsolarLat, 4), f(p.SubsolarLon, 4)))
	tw.row("distance", f(p.DistanceAU, 6)+" AU")
	tw.row("obliquity", f(p.ObliquityDeg, 5)+"°")
	return tw.flush()
}

func cmdDay(args []string, stdout, stderr io.Writer, now time.Time) error {
	fs := newFlagSet("day", stderr)
	c := common{localDay: true}
	c.register(fs, "text, json")
	date := fs.String("date", "", "local calendar date YYYY-MM-DD in --tz; default today")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	loc, err := c.validate(fs, "text", "json")
	if err != nil {
		return err
	}
	day, err := parseDate(*date, loc, now)
	if err != nil {
		return err
	}
	warnYear(stderr, day.Year())
	ev := solar.DayEvents(day, c.lat, c.lon)
	if c.format == "json" {
		return writeJSON(stdout, ev)
	}
	tw := &table{w: stdout}
	tw.row("date", ev.Date.Format("2006-01-02 MST"))
	switch {
	case ev.PolarDay:
		tw.row("note", "polar day: the sun does not set")
	case ev.PolarNight:
		tw.row("note", "polar night: the sun does not rise")
	}
	for _, r := range chronological([]eventRow{
		{label: "astronomical dawn", at: ev.AstroDawn},
		{label: "nautical dawn", at: ev.NauticalDawn},
		{label: "civil dawn", at: ev.CivilDawn},
		{label: "sunrise", at: ev.Sunrise},
		{label: "golden hour ends", at: ev.GoldenAM},
		{label: "solar noon", at: ev.SolarNoon,
			note: fmt.Sprintf("  (elevation %s°, azimuth %s°)", f(ev.NoonElevation, 2), f(ev.NoonAzimuth, 2))},
		{label: "golden hour starts", at: ev.GoldenPM},
		{label: "sunset", at: ev.Sunset},
		{label: "civil dusk", at: ev.CivilDusk},
		{label: "nautical dusk", at: ev.NauticalDusk},
		{label: "astronomical dusk", at: ev.AstroDusk},
	}) {
		tw.row(r.label, clock(r.at)+r.note)
	}
	tw.row("day length", hm(ev.DayLength))
	return tw.flush()
}

// eventRow is one line of the day table.
type eventRow struct {
	label string
	at    time.Time // zero: the event does not happen that day
	note  string
	key   time.Time // sort key, set by chronological
}

// chronological sorts the rows of a day, given in the order of an ordinary
// day, into the order the events happen. An evening event can fall after
// local midnight and so on the next date: astronomical dusk at 00:15 in
// London in May is the dusk of the evening before, and comes before that
// day's dawn. A row with no time stays behind the row it followed.
func chronological(rows []eventRow) []eventRow {
	var last time.Time
	for i := range rows {
		if !rows[i].at.IsZero() {
			last = rows[i].at
		}
		rows[i].key = last
	}
	slices.SortStableFunc(rows, func(a, b eventRow) int { return a.key.Compare(b.key) })
	return rows
}

func cmdPath(args []string, stdout, stderr io.Writer, now time.Time) error {
	fs := newFlagSet("path", stderr)
	c := common{localDay: true}
	c.register(fs, "text, csv, json")
	date := fs.String("date", "", "local calendar date YYYY-MM-DD in --tz; default today")
	step := fs.Duration("step", 30*time.Minute, "sample interval, e.g. 10m or 1h")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	loc, err := c.validate(fs, "text", "csv", "json")
	if err != nil {
		return err
	}
	if *step < time.Minute {
		return errors.New("--step must be at least 1m")
	}
	day, err := parseDate(*date, loc, now)
	if err != nil {
		return err
	}
	warnYear(stderr, day.Year())
	return writeSamples(stdout, c.format, solar.Path(day, c.lat, c.lon, *step))
}

func cmdAnalemma(args []string, stdout, stderr io.Writer, now time.Time) error {
	fs := newFlagSet("analemma", stderr)
	c := common{localDay: true}
	c.register(fs, "text, csv, json")
	year := fs.Int("year", 0, "calendar year; default this year")
	at := fs.String("clock", "12:00", "wall-clock time HH:MM in --tz")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	loc, err := c.validate(fs, "text", "csv", "json")
	if err != nil {
		return err
	}
	hhmm, err := time.Parse("15:04", *at)
	if err != nil {
		return fmt.Errorf("--clock %q: want HH:MM", *at)
	}
	y, err := yearOrNow(fs, *year, loc, now)
	if err != nil {
		return err
	}
	warnYear(stderr, y)
	ref := time.Date(y, 1, 1, hhmm.Hour(), hhmm.Minute(), 0, 0, loc)
	return writeSamples(stdout, c.format, solar.Analemma(y, c.lat, c.lon, ref))
}

func writeSamples(w io.Writer, format string, s []solar.Sample) error {
	switch format {
	case "json":
		return writeJSON(w, s)
	case "csv":
		rows := make([][]string, 0, len(s)+1)
		rows = append(rows, []string{"time", "azimuth_deg", "elevation_deg"})
		for _, p := range s {
			rows = append(rows, []string{p.Time.Format(time.RFC3339), f(p.Azimuth, 4), f(p.Elevation, 4)})
		}
		return csv.NewWriter(w).WriteAll(rows)
	default:
		tw := &table{w: w}
		tw.row("time", "azimuth", "elevation")
		for _, p := range s {
			tw.row(p.Time.Format("2006-01-02 15:04 MST"), f(p.Azimuth, 2)+"°", f(p.Elevation, 2)+"°")
		}
		return tw.flush()
	}
}

func cmdYear(args []string, stdout, stderr io.Writer, now time.Time) error {
	fs := newFlagSet("year", stderr)
	c := common{localDay: true}
	c.register(fs, "text, csv, json")
	year := fs.Int("year", 0, "calendar year; default this year")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	loc, err := c.validate(fs, "text", "csv", "json")
	if err != nil {
		return err
	}
	y, err := yearOrNow(fs, *year, loc, now)
	if err != nil {
		return err
	}
	warnYear(stderr, y)
	rows := solar.Year(y, c.lat, c.lon, loc)
	switch c.format {
	case "json":
		return writeJSON(stdout, rows)
	case "csv":
		recs := make([][]string, 0, len(rows)+1)
		recs = append(recs, []string{
			"date", "sunrise", "sunset", "solar_noon", "day_length_s", "noon_elevation_deg", "polar_day", "polar_night",
		})
		for _, r := range rows {
			recs = append(recs, []string{
				r.Date.Format("2006-01-02"), clock(r.Sunrise), clock(r.Sunset), clock(r.SolarNoon),
				strconv.Itoa(int(r.DayLength.Round(time.Second).Seconds())), f(r.NoonElevation, 3),
				strconv.FormatBool(r.PolarDay), strconv.FormatBool(r.PolarNight),
			})
		}
		return csv.NewWriter(stdout).WriteAll(recs)
	default:
		tw := &table{w: stdout}
		tw.row("date", "sunrise", "sunset", "noon", "day length", "noon elev")
		for _, r := range rows {
			tw.row(r.Date.Format("2006-01-02"), clock(r.Sunrise), clock(r.Sunset), clock(r.SolarNoon),
				hm(r.DayLength), f(r.NoonElevation, 2)+"°")
		}
		return tw.flush()
	}
}

func cmdNight(args []string, stdout, stderr io.Writer, now time.Time) error {
	fs := newFlagSet("night", stderr)
	at := fs.String("time", "", "instant (RFC 3339); default now")
	elev := fs.Float64("elev", 0,
		"sun elevation threshold in degrees: 0 night, -6 civil, -12 nautical, -18 astronomical")
	n := fs.Int("n", 360, "points per ring")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	if err := inRange("--elev", *elev, -90, 90); err != nil {
		return err
	}
	if *n < 3 || *n > 100000 {
		return fmt.Errorf("--n %d out of range [3, 100000]", *n)
	}
	t, err := parseInstant(*at, time.UTC, now)
	if err != nil {
		return err
	}
	warnYear(stderr, t.UTC().Year())
	rings := solar.NightPolygon(t, *elev, *n)
	polys := make([][][][2]float64, len(rings))
	for i, r := range rings {
		polys[i] = [][][2]float64{r}
	}
	lat, lon := solar.Subsolar(t)
	stamp := t.UTC().Format(time.RFC3339)
	elevDeg := *elev
	fc := featureCollection{
		Type: "FeatureCollection",
		Features: []feature{
			{
				Type:       "Feature",
				Properties: properties{Kind: "night", Time: stamp, ElevationDeg: &elevDeg},
				Geometry:   geometry{Type: "MultiPolygon", Coordinates: polys},
			},
			{
				Type:       "Feature",
				Properties: properties{Kind: "subsolar", Time: stamp},
				Geometry:   geometry{Type: "Point", Coordinates: [2]float64{lon, lat}},
			},
		},
	}
	return json.NewEncoder(stdout).Encode(fc)
}

// GeoJSON (RFC 7946) output types for the night command.
type featureCollection struct {
	Type     string    `json:"type"`
	Features []feature `json:"features"`
}

type feature struct {
	Type       string     `json:"type"`
	Properties properties `json:"properties"`
	Geometry   geometry   `json:"geometry"`
}

type properties struct {
	Kind         string   `json:"kind"`
	Time         string   `json:"time"`
	ElevationDeg *float64 `json:"elevationDeg,omitempty"` // night feature only; 0 is a valid value
}

type geometry struct {
	Type string `json:"type"`
	// Coordinates is [2]float64 for a Point and [][][][2]float64 for a
	// MultiPolygon: GeoJSON varies the nesting depth by geometry type.
	Coordinates any `json:"coordinates"`
}

func cmdSubsolar(args []string, stdout, stderr io.Writer, now time.Time) error {
	fs := newFlagSet("subsolar", stderr)
	at := fs.String("time", "", "instant (RFC 3339); default now")
	format := fs.String("format", "text", "output format: text, json")
	if err := parseFlags(fs, args); err != nil {
		return err
	}
	if *format != "text" && *format != "json" {
		return fmt.Errorf("--format %q: want one of text, json", *format)
	}
	t, err := parseInstant(*at, time.UTC, now)
	if err != nil {
		return err
	}
	warnYear(stderr, t.UTC().Year())
	lat, lon := solar.Subsolar(t)
	if *format == "json" {
		return writeJSON(stdout, struct {
			Time time.Time `json:"time"`
			Lat  float64   `json:"lat"`
			Lon  float64   `json:"lon"`
		}{t.UTC(), lat, lon})
	}
	_, err = fmt.Fprintf(stdout, "%s  %s, %s\n", t.UTC().Format(time.RFC3339), f(lat, 4), f(lon, 4))
	return err
}

// table writes tab-aligned columns via text/tabwriter.
type table struct {
	w   io.Writer
	tw  *tabwriter.Writer
	err error
}

func (t *table) row(cols ...string) {
	if t.tw == nil {
		t.tw = tabwriter.NewWriter(t.w, 0, 0, 2, ' ', 0)
	}
	if t.err == nil {
		_, t.err = io.WriteString(t.tw, strings.Join(cols, "\t")+"\n")
	}
}

// flush writes buffered rows and returns the first error.
func (t *table) flush() error {
	if t.tw != nil && t.err == nil {
		t.err = t.tw.Flush()
	}
	return t.err
}
