package main

import (
	"os"
	"path/filepath"
	"testing"
)

const testDir = "testdata"

// USNO returns "time": null for polar phenomena; the parser must not panic
// and must report polar day / polar night (raw files cached 2026-10-04).
func TestParseUSNOPolar(t *testing.T) {
	cases := []struct {
		file                 string
		polarDay, polarNight bool
		wantRise, wantSet    bool
	}{
		{"usno_tromso_2026-06-21.json", true, false, false, false},
		{"usno_tromso_2026-12-21.json", false, true, false, false},
		{"usno_tromso_2026-03-20.json", false, false, true, true},
		{"usno_anchorage_2026-06-21.json", false, false, true, true},
	}
	for _, c := range cases {
		b, err := os.ReadFile(filepath.Join(testDir, c.file))
		if err != nil {
			t.Fatal(err)
		}
		u, err := parseUSNO(b, c.file[len(c.file)-15:len(c.file)-5])
		if err != nil {
			t.Fatalf("%s: %v", c.file, err)
		}
		if u.PolarDay != c.polarDay || u.PolarNight != c.polarNight {
			t.Errorf("%s: polarDay=%v polarNight=%v, want %v %v", c.file, u.PolarDay, u.PolarNight, c.polarDay, c.polarNight)
		}
		if !u.Rise.IsZero() != c.wantRise || !u.Set.IsZero() != c.wantSet {
			t.Errorf("%s: rise=%v set=%v", c.file, u.Rise, u.Set)
		}
	}
}

// Thresholds (customer claim): sky position within 0.03° when the sun is
// more than 5° up, and sunrise/sunset within 60 s of USNO at non-polar sites.
func TestPositionAccuracyAbove5Deg(t *testing.T) {
	hfs, err := loadHorizons(testDir)
	if err != nil {
		t.Fatal(err)
	}
	res := compareHorizons(hfs)
	const maxDeg = 0.03
	// Azimuth is asserted on-sky (Δaz·cos el): raw Δaz diverges as el → 90°
	// (worst raw case: Quito 2026-09-24 17:00Z at el 88.47°). Raw Δaz is
	// reported in the tables, not hidden.
	for _, q := range []string{QElGeo, QAzSky, QSep, QElRefr} {
		s := res[q][0]
		if s.N == 0 {
			t.Fatalf("%s: no samples above 5°", q)
		}
		if s.MaxAbs >= maxDeg {
			t.Errorf("%s (el > 5°): max |err| %.5f° ≥ %.2f° at %s", q, s.MaxAbs, maxDeg, s.WorstAt)
		}
	}
}

func TestRiseSetWithin60s(t *testing.T) {
	rs, err := loadRiseSet(testDir)
	if err != nil {
		t.Fatal(err)
	}
	st, _, mm := RiseSetStats(rs)
	if st.N < 30 {
		t.Fatalf("only %d non-polar rise/set comparisons", st.N)
	}
	if st.MaxAbs > 60 {
		t.Errorf("sunrise/sunset max |Δ| %.0f s > 60 s at %s", st.MaxAbs, st.WorstAt)
	}
	for _, m := range mm {
		t.Errorf("event presence mismatch: %s", m)
	}
}

func TestManifestProvenance(t *testing.T) {
	m, err := loadManifest(testDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(m) != len(jobs()) {
		t.Errorf("manifest has %d entries, want %d", len(m), len(jobs()))
	}
	for _, e := range m {
		if e.URL == "" || e.FetchedUTC == "" {
			t.Errorf("%s: missing URL or fetch time", e.File)
		}
		if _, err := os.Stat(filepath.Join(testDir, e.File)); err != nil {
			t.Error(err)
		}
	}
}
