// Command accuracy validates Sunnen's solar ephemeris (github.com/agentic-work/solar)
// against independent references:
//
//   - NASA/JPL Horizons (DE441) apparent RA/Dec/Az/El, airless and refracted,
//     for six sites across 2026.
//   - US Naval Observatory (USNO) Astronomical Applications API sunrise,
//     sunset and transit times for the same sites on solstices/equinoxes.
//
// It runs offline from the raw responses cached in testdata/ (each listed in
// testdata/manifest.json with its request URL and fetch time). Pass --fetch to
// re-download the cache (about 44 polite, spaced requests).
//
//	go run ./scripts/accuracy            # print markdown result tables
//	go run ./scripts/accuracy --fetch    # refresh cache, then print
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/agentic-work/solar"
)

const (
	horizonsAPI = "https://ssd.jpl.nasa.gov/api/horizons.api"
	usnoAPI     = "https://aa.usno.navy.mil/api/rstt/oneday"
	deg2rad     = math.Pi / 180
	rad2deg     = 180 / math.Pi
)

// Site is an observer location. TZ is the standard-time UTC offset (hours)
// used to define the local calendar day for USNO and DayEvents.
type Site struct {
	Key, Name string
	Lat, Lon  float64 // degrees, east positive
	AltKm     float64
	TZ        float64
	Polar     bool   // inside the polar circle: rise/set may not occur
	HourlyDay string // if set, also fetch this UTC day from Horizons at 1 h steps
}

// Hourly sample days are chosen per site to stress a distinct case:
// Denver summer solstice (high sun, altitude site), Sydney southern summer,
// Tromsø midnight sun (sun never sets, low elevations all night), Quito
// equinox (sun passes ~through the zenith at the equator).
// (A single 72-epoch TLIST request returned HTTP 502 repeatedly on
// 2026-10-04, so hourly days use START/STOP/STEP instead.)
var sites = []Site{
	{"denver", "Denver", 39.74, -104.99, 1.6, -7, false, "2026-06-21"},
	{"london", "London", 51.5074, -0.1278, 0.011, 0, false, ""},
	{"sydney", "Sydney", -33.8688, 151.2093, 0.003, 10, false, "2026-12-21"},
	{"tromso", "Tromsø", 69.6492, 18.9553, 0.01, 1, true, "2026-06-21"},
	{"quito", "Quito", -0.1807, -78.4678, 2.85, -5, false, "2026-03-20"},
	{"anchorage", "Anchorage", 61.2181, -149.9003, 0.03, -9, false, ""},
}

// Sample days for USNO rise/set.
var usnoDays = []string{"2026-03-20", "2026-06-21", "2026-09-23", "2026-12-21"}

// ---------------------------------------------------------------- cache ----

// ManifestEntry records provenance for one cached raw response.
type ManifestEntry struct {
	File       string `json:"file"`
	Source     string `json:"source"`
	URL        string `json:"url"`
	FetchedUTC string `json:"fetchedUTC"`
	Bytes      int    `json:"bytes"`
}

type job struct {
	file, source, url string
}

func horizonsURL(s Site, mode string, extra map[string]string) string {
	v := url.Values{}
	v.Set("format", "text")
	v.Set("COMMAND", "'10'")
	v.Set("OBJ_DATA", "'NO'")
	v.Set("MAKE_EPHEM", "'YES'")
	v.Set("EPHEM_TYPE", "'OBSERVER'")
	v.Set("CENTER", "'coord@399'")
	v.Set("COORD_TYPE", "'GEODETIC'")
	v.Set("SITE_COORD", fmt.Sprintf("'%g,%g,%g'", s.Lon, s.Lat, s.AltKm))
	v.Set("QUANTITIES", "'2,4'")
	v.Set("APPARENT", "'"+mode+"'")
	v.Set("ANG_FORMAT", "'DEG'")
	v.Set("CSV_FORMAT", "'YES'")
	v.Set("EXTRA_PREC", "'YES'")
	v.Set("TIME_DIGITS", "'FRACSEC'")
	for k, x := range extra {
		v.Set(k, x)
	}
	return horizonsAPI + "?" + v.Encode()
}

func jobs() []job {
	var js []job
	for _, s := range sites {
		for _, mode := range []string{"AIRLESS", "REFRACTED"} {
			lm := strings.ToLower(mode)
			// "Weekly" through 2026 with a 7 d 5 h step so the time of day
			// drifts and every hour of the day gets sampled during the year.
			js = append(js, job{
				file:   fmt.Sprintf("horizons_%s_weekly_%s.txt", s.Key, lm),
				source: "JPL Horizons",
				url: horizonsURL(s, mode, map[string]string{
					"START_TIME": "'2026-01-01 00:00'",
					"STOP_TIME":  "'2026-12-31 23:59'",
					"STEP_SIZE":  "'173 h'",
				}),
			})
			if s.HourlyDay == "" {
				continue
			}
			js = append(js, job{
				file:   fmt.Sprintf("horizons_%s_hourly_%s.txt", s.Key, lm),
				source: "JPL Horizons",
				url: horizonsURL(s, mode, map[string]string{
					"START_TIME": "'" + s.HourlyDay + " 00:00'",
					"STOP_TIME":  "'" + s.HourlyDay + " 23:00'",
					"STEP_SIZE":  "'1 h'",
				}),
			})
		}
	}
	for _, s := range sites {
		for _, d := range usnoDays {
			v := url.Values{}
			v.Set("date", d)
			v.Set("coords", fmt.Sprintf("%g,%g", s.Lat, s.Lon))
			v.Set("tz", fmt.Sprintf("%g", s.TZ))
			v.Set("dst", "false")
			js = append(js, job{
				file:   fmt.Sprintf("usno_%s_%s.json", s.Key, d),
				source: "USNO AA rstt/oneday",
				url:    usnoAPI + "?" + v.Encode(),
			})
		}
	}
	return js
}

// maxFetchBytes caps one reference response. The largest cached file is far
// below it; anything bigger is not the answer that was asked for.
const maxFetchBytes = 4 << 20

// fetchOne GETs rawURL and returns a 200 body of at most maxFetchBytes.
func fetchOne(ctx context.Context, client *http.Client, rawURL string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Sunnen-accuracy/1.0 (github.com/agentic-work/sunnen)")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxFetchBytes+1))
	if err != nil {
		return nil, err
	}
	if len(body) > maxFetchBytes {
		return nil, fmt.Errorf("response is larger than %d bytes", maxFetchBytes)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d: %.300s", resp.StatusCode, body)
	}
	return body, nil
}

func fetchAll(dir string, logw io.Writer) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	client := &http.Client{Timeout: 90 * time.Second}
	var man []ManifestEntry
	for i, j := range jobs() {
		if i > 0 {
			time.Sleep(3 * time.Second) // be polite to public services
		}
		fmt.Fprintf(logw, "fetch %2d %s\n", i+1, j.file)
		body, err := fetchOne(context.Background(), client, j.url)
		if err != nil {
			return fmt.Errorf("%s: %w", j.file, err)
		}
		if err := os.WriteFile(filepath.Join(dir, j.file), body, 0o644); err != nil {
			return err
		}
		man = append(man, ManifestEntry{j.file, j.source, j.url,
			time.Now().UTC().Format(time.RFC3339), len(body)})
	}
	b, _ := json.MarshalIndent(man, "", "  ")
	return os.WriteFile(filepath.Join(dir, "manifest.json"), append(b, '\n'), 0o644)
}

func loadManifest(dir string) ([]ManifestEntry, error) {
	b, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return nil, err
	}
	var m []ManifestEntry
	return m, json.Unmarshal(b, &m)
}

// ------------------------------------------------------------- horizons ----

// HRow is one Horizons ephemeris line.
type HRow struct {
	T               time.Time
	RA, Dec, Az, El float64
}

// HFile is one parsed Horizons response.
type HFile struct {
	File     string
	Site     Site
	Lat, Lon float64 // geodetic, from the response header
	Refract  bool    // from the "Atmos refraction" header line
	Rows     []HRow
}

func parseHorizons(name string, r io.Reader) (HFile, error) {
	hf := HFile{File: name}
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	in, sawAtmos, sawSite := false, false, false
	for sc.Scan() {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "Atmos refraction:"):
			sawAtmos = true
			hf.Refract = strings.Contains(line, "YES")
		case strings.HasPrefix(line, "Center geodetic :"):
			// "Center geodetic : 255.01, 39.74, 1.6   {E-lon(deg),Lat(deg),Alt(km)}"
			rest := strings.SplitN(strings.SplitN(line, ":", 2)[1], "{", 2)[0]
			f := strings.Split(strings.ReplaceAll(rest, " ", ""), ",")
			if len(f) < 2 {
				return hf, fmt.Errorf("%s: bad site line %q", name, line)
			}
			lon, e1 := strconv.ParseFloat(f[0], 64)
			lat, e2 := strconv.ParseFloat(f[1], 64)
			if e1 != nil || e2 != nil {
				return hf, fmt.Errorf("%s: bad site line %q", name, line)
			}
			if lon > 180 {
				lon -= 360
			}
			hf.Lat, hf.Lon, sawSite = lat, lon, true
		case line == "$$SOE":
			in = true
		case line == "$$EOE":
			in = false
		case in:
			f := strings.Split(line, ",")
			if len(f) < 7 {
				return hf, fmt.Errorf("%s: bad row %q", name, line)
			}
			t, err := time.Parse("2006-Jan-02 15:04:05.000", strings.TrimSpace(f[0]))
			if err != nil {
				return hf, fmt.Errorf("%s: %w", name, err)
			}
			var v [4]float64
			for i := range v {
				if v[i], err = strconv.ParseFloat(strings.TrimSpace(f[3+i]), 64); err != nil {
					return hf, fmt.Errorf("%s: row %q: %w", name, line, err)
				}
			}
			hf.Rows = append(hf.Rows, HRow{T: t.UTC(), RA: v[0], Dec: v[1], Az: v[2], El: v[3]})
		}
	}
	if err := sc.Err(); err != nil {
		return hf, err
	}
	if !sawAtmos || !sawSite || len(hf.Rows) == 0 {
		return hf, fmt.Errorf("%s: not a Horizons observer table (atmos=%v site=%v rows=%d)",
			name, sawAtmos, sawSite, len(hf.Rows))
	}
	return hf, nil
}

func siteByKey(k string) (Site, bool) {
	for _, s := range sites {
		if s.Key == k {
			return s, true
		}
	}
	return Site{}, false
}

func loadHorizons(dir string) ([]HFile, error) {
	m, err := loadManifest(dir)
	if err != nil {
		return nil, err
	}
	var out []HFile
	for _, e := range m {
		if !strings.HasPrefix(e.File, "horizons_") {
			continue
		}
		f, err := os.Open(filepath.Join(dir, e.File))
		if err != nil {
			return nil, err
		}
		hf, err := parseHorizons(e.File, f)
		f.Close()
		if err != nil {
			return nil, err
		}
		s, ok := siteByKey(strings.Split(e.File, "_")[1])
		if !ok {
			return nil, fmt.Errorf("%s: unknown site", e.File)
		}
		hf.Site = s
		out = append(out, hf)
	}
	return out, nil
}

// ---------------------------------------------------------------- stats ----

// Stat accumulates signed errors (Sunnen minus reference).
type Stat struct {
	N                  int
	MaxAbs, Sum, SumSq float64
	WorstAt            string
}

func (s *Stat) Add(e float64, where string) {
	s.N++
	s.Sum += e
	s.SumSq += e * e
	if math.Abs(e) > s.MaxAbs || s.N == 1 {
		s.MaxAbs, s.WorstAt = math.Abs(e), where
	}
}
func (s Stat) Mean() float64 { return s.Sum / float64(max(s.N, 1)) }
func (s Stat) RMS() float64  { return math.Sqrt(s.SumSq / float64(max(s.N, 1))) }

// Bands of reference elevation.
var bands = []string{"el > 5°", "0° ≤ el ≤ 5°", "el < 0°"}

func bandOf(el float64) int {
	switch {
	case el > 5:
		return 0
	case el >= 0:
		return 1
	}
	return 2
}

func wrap180(d float64) float64 {
	d = math.Mod(d+540, 360) - 180
	return d
}

// angSep is the great-circle separation (deg) between two az/el directions.
func angSep(az1, el1, az2, el2 float64) float64 {
	a1, e1, a2, e2 := az1*deg2rad, el1*deg2rad, az2*deg2rad, el2*deg2rad
	// haversine form: well conditioned for the sub-arcminute angles here
	s := math.Sin((e2-e1)/2)*math.Sin((e2-e1)/2) +
		math.Cos(e1)*math.Cos(e2)*math.Sin((a2-a1)/2)*math.Sin((a2-a1)/2)
	return 2 * math.Asin(math.Min(1, math.Sqrt(s))) * rad2deg
}

// Quantity names used as keys into Results.
const (
	QElGeo  = "Geometric elevation vs Horizons AIRLESS"
	QAz     = "Azimuth (raw Δaz) vs Horizons AIRLESS"
	QAzSky  = "Azimuth on-sky (Δaz·cos el) vs Horizons AIRLESS"
	QSep    = "Total sky-position error (great circle) vs AIRLESS"
	QRA     = "Right ascension vs Horizons AIRLESS"
	QDec    = "Declination vs Horizons AIRLESS"
	QElRefr = "Refracted elevation vs Horizons REFRACTED"
)

// Raw Δaz is amplified by 1/cos(el) near the zenith (azimuth is undefined at
// el = 90°), so the on-sky component Δaz·cos(el) is what a viewer can see and
// what the 0.03° acceptance criterion is applied to. Raw Δaz is still reported.
var quantities = []string{QElGeo, QAz, QAzSky, QSep, QRA, QDec, QElRefr}

// Results maps quantity -> band index -> Stat.
type Results map[string]*[3]Stat

func (r Results) add(q string, band int, e float64, where string) {
	if r[q] == nil {
		r[q] = &[3]Stat{}
	}
	r[q][band].Add(e, where)
}

func compareHorizons(files []HFile) Results {
	res := Results{}
	for _, hf := range files {
		for _, row := range hf.Rows {
			p := solar.Compute(row.T, hf.Lat, hf.Lon)
			where := fmt.Sprintf("%s %s", hf.Site.Name, row.T.Format("2006-01-02 15:04Z"))
			b := bandOf(row.El)
			if hf.Refract {
				res.add(QElRefr, b, p.Elevation-row.El, where)
				continue
			}
			res.add(QElGeo, b, p.GeometricElevation-row.El, where)
			res.add(QAz, b, wrap180(p.Azimuth-row.Az), where)
			res.add(QAzSky, b, wrap180(p.Azimuth-row.Az)*math.Cos(row.El*deg2rad), where)
			res.add(QSep, b, angSep(p.Azimuth, p.GeometricElevation, row.Az, row.El), where)
			res.add(QRA, b, wrap180(p.RightAscension-row.RA), where)
			res.add(QDec, b, p.Declination-row.Dec, where)
		}
	}
	return res
}

// ----------------------------------------------------------------- usno ----

// RiseSet is one site-day comparison against USNO.
type RiseSet struct {
	Site                 Site
	Date                 string
	USNORise, USNOSet    time.Time // zero = no event listed
	USNOTransit          time.Time
	USNOPolarDay         bool
	USNOPolarNight       bool
	GoRise, GoSet        time.Time
	GoTransit            time.Time // hour angle = 0 via solar.Compute (USNO's definition)
	GoMaxElev            time.Time // DayEvents.SolarNoon (instant of max elevation)
	PolarDay, PolarNight bool      // Sunnen DayEvents flags
}

// transitHA0 returns the instant near est where solar.Compute's hour angle
// crosses 0 (upper meridian transit), by bisection over ±1 h.
func transitHA0(est time.Time, lat, lon float64) time.Time {
	if est.IsZero() {
		return est
	}
	a, b := est.Add(-time.Hour), est.Add(time.Hour)
	for b.Sub(a) > 10*time.Millisecond {
		m := a.Add(b.Sub(a) / 2)
		if solar.Compute(m, lat, lon).HourAngle < 0 {
			a = m
		} else {
			b = m
		}
	}
	return a.Add(b.Sub(a) / 2)
}

type usnoDoc struct {
	Properties struct {
		Data struct {
			Tz      float64 `json:"tz"`
			Sundata []struct {
				Phen string  `json:"phen"`
				Time *string `json:"time"` // null for "Object continuously ..." entries
			} `json:"sundata"`
		} `json:"data"`
	} `json:"properties"`
	Error string `json:"error"`
}

// USNODay is the parsed USNO sun data for one site-day.
type USNODay struct {
	Rise, Set, Transit   time.Time // zero = not listed
	PolarDay, PolarNight bool      // "Object continuously above/below the Horizon"
}

func parseUSNO(b []byte, date string) (USNODay, error) {
	var u USNODay
	var d usnoDoc
	if err := json.Unmarshal(b, &d); err != nil {
		return u, err
	}
	if d.Error != "" {
		return u, errors.New(d.Error)
	}
	zone := time.FixedZone("std", int(d.Properties.Data.Tz*3600))
	for _, s := range d.Properties.Data.Sundata {
		switch s.Phen {
		case "Object continuously above the Horizon":
			u.PolarDay = true
			continue
		case "Object continuously below the Horizon":
			u.PolarNight = true
			continue
		}
		if s.Time == nil || strings.TrimSpace(*s.Time) == "" {
			continue
		}
		tm := strings.Fields(*s.Time)[0]
		t, err := time.ParseInLocation("2006-01-02 15:04", date+" "+tm, zone)
		if err != nil {
			return u, err
		}
		switch s.Phen {
		case "Rise":
			u.Rise = t
		case "Set":
			u.Set = t
		case "Upper Transit":
			u.Transit = t
		}
	}
	return u, nil
}

func loadRiseSet(dir string) ([]RiseSet, error) {
	m, err := loadManifest(dir)
	if err != nil {
		return nil, err
	}
	var out []RiseSet
	for _, e := range m {
		if !strings.HasPrefix(e.File, "usno_") {
			continue
		}
		parts := strings.Split(strings.TrimSuffix(e.File, ".json"), "_")
		s, ok := siteByKey(parts[1])
		if !ok {
			return nil, fmt.Errorf("%s: unknown site", e.File)
		}
		date := parts[2]
		b, err := os.ReadFile(filepath.Join(dir, e.File))
		if err != nil {
			return nil, err
		}
		u, err := parseUSNO(b, date)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", e.File, err)
		}
		zone := time.FixedZone("std", int(s.TZ*3600))
		day, _ := time.ParseInLocation("2006-01-02", date, zone)
		ev := solar.DayEvents(day, s.Lat, s.Lon)
		out = append(out, RiseSet{Site: s, Date: date,
			USNORise: u.Rise, USNOSet: u.Set, USNOTransit: u.Transit,
			USNOPolarDay: u.PolarDay, USNOPolarNight: u.PolarNight,
			GoRise: ev.Sunrise, GoSet: ev.Sunset, GoTransit: transitHA0(ev.SolarNoon, s.Lat, s.Lon),
			GoMaxElev: ev.SolarNoon,
			PolarDay:  ev.PolarDay, PolarNight: ev.PolarNight})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out, nil
}

// diffSec returns Sunnen-USNO in seconds; ok=false if either is missing.
func diffSec(goT, ref time.Time) (float64, bool) {
	if goT.IsZero() || ref.IsZero() {
		return 0, false
	}
	return goT.Sub(ref).Seconds(), true
}

// RiseSetStats summarises non-polar rise/set (and transit) differences.
func RiseSetStats(rs []RiseSet) (riseSet, transit Stat, mismatches []string) {
	for _, r := range rs {
		where := r.Site.Name + " " + r.Date
		if r.USNOPolarDay != r.PolarDay || r.USNOPolarNight != r.PolarNight {
			mismatches = append(mismatches, fmt.Sprintf("%s: polar day/night Sunnen=%v/%v USNO=%v/%v",
				where, r.PolarDay, r.PolarNight, r.USNOPolarDay, r.USNOPolarNight))
		}
		for _, p := range []struct {
			name    string
			g, u    time.Time
			isEvent bool
		}{{"rise", r.GoRise, r.USNORise, true}, {"set", r.GoSet, r.USNOSet, true},
			{"transit", r.GoTransit, r.USNOTransit, false}} {
			d, ok := diffSec(p.g, p.u)
			if !ok {
				// USNO omits transit in polar night (sun below horizon all
				// day); Sunnen still reports it. Presence is only asserted
				// for rise/set; polar flags are checked above.
				if p.isEvent && p.g.IsZero() != p.u.IsZero() {
					mismatches = append(mismatches, fmt.Sprintf("%s %s: Sunnen present=%v, USNO present=%v",
						where, p.name, !p.g.IsZero(), !p.u.IsZero()))
				}
				continue
			}
			if p.isEvent {
				if !r.Site.Polar {
					riseSet.Add(d, where+" "+p.name)
				}
			} else {
				transit.Add(d, where)
			}
		}
	}
	return
}

// --------------------------------------------------------------- report ----

func fmtDeg(d float64) string { return fmt.Sprintf("%.5f° (%.1f″)", d, d*3600) }

func report(w io.Writer, dir string) error {
	man, err := loadManifest(dir)
	if err != nil {
		return fmt.Errorf("no cache in %s (run with --fetch): %w", dir, err)
	}
	hfs, err := loadHorizons(dir)
	if err != nil {
		return err
	}
	res := compareHorizons(hfs)
	nRows := 0
	for _, h := range hfs {
		nRows += len(h.Rows)
	}
	first, last := "", ""
	for _, e := range man {
		if first == "" || e.FetchedUTC < first {
			first = e.FetchedUTC
		}
		if e.FetchedUTC > last {
			last = e.FetchedUTC
		}
	}
	fmt.Fprintf(w, "## Sunnen solar accuracy report\n\n")
	fmt.Fprintf(w, "Reference cache: %d files, fetched %s .. %s. Horizons rows: %d. Error = Sunnen − reference.\n\n",
		len(man), first, last, nRows)

	fmt.Fprintf(w, "### Position vs JPL Horizons (DE441)\n\n")
	fmt.Fprintf(w, "| Quantity | Band (reference el) | N | Max abs error | Mean (signed) | RMS |\n")
	fmt.Fprintf(w, "|---|---|---:|---:|---:|---:|\n")
	for _, q := range quantities {
		st := res[q]
		if st == nil {
			continue
		}
		for b, s := range st {
			if s.N == 0 {
				continue
			}
			fmt.Fprintf(w, "| %s | %s | %d | %s | %s | %s |\n", q, bands[b], s.N,
				fmtDeg(s.MaxAbs), fmtDeg(s.Mean()), fmtDeg(s.RMS()))
		}
	}
	fmt.Fprintf(w, "\nWorst cases:\n\n")
	for _, q := range quantities {
		if st := res[q]; st != nil {
			for b, s := range st {
				if s.N > 0 {
					fmt.Fprintf(w, "- %s, %s: %.5f° at %s\n", q, bands[b], s.MaxAbs, s.WorstAt)
				}
			}
		}
	}

	rs, err := loadRiseSet(dir)
	if err != nil {
		return err
	}
	fmt.Fprintf(w, "\n### Sunrise / sunset vs USNO (local standard time)\n\n")
	fmt.Fprintf(w, "| Site | Date | USNO rise | Sunnen rise | Δ s | USNO set | Sunnen set | Δ s | Δ transit s |\n")
	fmt.Fprintf(w, "|---|---|---|---|---:|---|---|---:|---:|\n")
	hm := func(t time.Time, s Site, polarDay, polarNight bool) string {
		if t.IsZero() {
			switch {
			case polarDay:
				return "— (polar day)"
			case polarNight:
				return "— (polar night)"
			}
			return "—"
		}
		return t.In(time.FixedZone("std", int(s.TZ*3600))).Format("15:04:05")
	}
	ds := func(g, u time.Time) string {
		if d, ok := diffSec(g, u); ok {
			return fmt.Sprintf("%+.0f", d)
		}
		return "—"
	}
	for _, r := range rs {
		fmt.Fprintf(w, "| %s | %s | %s | %s | %s | %s | %s | %s | %s |\n", r.Site.Name, r.Date,
			hm(r.USNORise, r.Site, false, false), hm(r.GoRise, r.Site, r.PolarDay, r.PolarNight), ds(r.GoRise, r.USNORise),
			hm(r.USNOSet, r.Site, false, false), hm(r.GoSet, r.Site, r.PolarDay, r.PolarNight), ds(r.GoSet, r.USNOSet),
			ds(r.GoTransit, r.USNOTransit))
	}
	rsS, trS, mm := RiseSetStats(rs)
	fmt.Fprintf(w, "\n| Event (non-polar sites) | N | Max abs Δ | Mean Δ | RMS |\n|---|---:|---:|---:|---:|\n")
	fmt.Fprintf(w, "| Sunrise + sunset | %d | %.0f s | %+.1f s | %.1f s |\n", rsS.N, rsS.MaxAbs, rsS.Mean(), rsS.RMS())
	fmt.Fprintf(w, "| Solar transit (all sites) | %d | %.0f s | %+.1f s | %.1f s |\n", trS.N, trS.MaxAbs, trS.Mean(), trS.RMS())
	fmt.Fprintf(w, "\nUSNO publishes whole minutes, so |Δ| up to ~30 s is reference quantization.\n")
	if len(mm) > 0 {
		fmt.Fprintf(w, "\nEvent presence mismatches:\n\n")
		for _, m := range mm {
			fmt.Fprintf(w, "- %s\n", m)
		}
	} else {
		fmt.Fprintf(w, "Event presence (incl. polar day/night) agrees with USNO for every site-day.\n")
	}
	return nil
}

func main() {
	fetch := flag.Bool("fetch", false, "re-download reference data into the cache")
	dir := flag.String("testdata", filepath.Join("scripts", "accuracy", "testdata"), "cache directory")
	flag.Parse()
	if *fetch {
		if err := fetchAll(*dir, os.Stderr); err != nil {
			fmt.Fprintln(os.Stderr, "fetch:", err)
			os.Exit(1)
		}
	}
	if err := report(os.Stdout, *dir); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
