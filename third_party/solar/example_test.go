package solar_test

import (
	"fmt"
	"time"

	"github.com/agentic-work/solar"
)

// Where is the sun right now (or at any instant) for an observer?
func ExampleCompute() {
	t := time.Date(2026, 6, 21, 18, 0, 0, 0, time.UTC)
	p := solar.Compute(t, 39.74, -104.99) // Denver
	fmt.Printf("azimuth %.2f°, elevation %.2f°\n", p.Azimuth, p.Elevation)
	fmt.Printf("declination %.3f°, equation of time %.2f min\n", p.Declination, p.EquationOfTime)
	// Output:
	// azimuth 136.70°, elevation 69.12°
	// declination 23.438°, equation of time -1.88 min
}

// Sunrise, sunset, twilights and solar noon for one local calendar day.
func ExampleDayEvents() {
	london, _ := time.LoadLocation("Europe/London")
	day := time.Date(2026, 12, 21, 12, 0, 0, 0, london)
	ev := solar.DayEvents(day, 51.5074, -0.1278)
	fmt.Println("sunrise   ", ev.Sunrise.Format("15:04:05"))
	fmt.Println("solar noon", ev.SolarNoon.Format("15:04:05"))
	fmt.Println("sunset    ", ev.Sunset.Format("15:04:05"))
	fmt.Println("day length", ev.DayLength.Round(time.Minute))
	// Output:
	// sunrise    08:03:44
	// solar noon 11:58:35
	// sunset     15:53:25
	// day length 7h50m0s
}

// Inside the Arctic Circle the sun may not rise or set at all.
func ExampleDayEvents_polar() {
	oslo, _ := time.LoadLocation("Europe/Oslo")
	summer := solar.DayEvents(time.Date(2026, 6, 21, 12, 0, 0, 0, oslo), 69.6492, 18.9553)
	winter := solar.DayEvents(time.Date(2026, 12, 21, 12, 0, 0, 0, oslo), 69.6492, 18.9553)
	fmt.Println("June: polar day =", summer.PolarDay, "sunrise zero =", summer.Sunrise.IsZero())
	fmt.Println("Dec:  polar night =", winter.PolarNight, "day length =", winter.DayLength)
	// Output:
	// June: polar day = true sunrise zero = true
	// Dec:  polar night = true day length = 0s
}

// Sample the sun's track across a day, e.g. for a sun-path chart.
func ExamplePath() {
	day := time.Date(2026, 3, 20, 0, 0, 0, 0, time.UTC)
	for _, s := range solar.Path(day, 0, 0, 6*time.Hour) {
		fmt.Printf("%s  az %6.2f  el %6.2f\n", s.Time.Format("15:04"), s.Azimuth, s.Elevation)
	}
	// Output:
	// 00:00  az 262.75  el -88.09
	// 06:00  az  90.14  el  -1.70
	// 12:00  az  91.34  el  88.14
	// 18:00  az 270.06  el   2.13
	// 00:00  az 274.84  el -88.17
}

// The analemma: the sun at the same clock time on every day of the year.
func ExampleAnalemma() {
	ny, _ := time.LoadLocation("America/New_York")
	a := solar.Analemma(2026, 40.71, -74.01, time.Date(2026, 1, 1, 12, 0, 0, 0, ny))
	lo, hi := a[0], a[0]
	for _, s := range a {
		if s.Elevation < lo.Elevation {
			lo = s
		}
		if s.Elevation > hi.Elevation {
			hi = s
		}
	}
	fmt.Printf("%d samples\n", len(a))
	fmt.Printf("lowest  %s el %.2f°\n", lo.Time.Format("Jan 02"), lo.Elevation)
	fmt.Printf("highest %s el %.2f°\n", hi.Time.Format("Jan 02"), hi.Elevation)
	// Output:
	// 365 samples
	// lowest  Dec 21 el 25.87°
	// highest Jun 16 el 68.95°
}

// A yearly daylight table: find the longest and shortest days.
func ExampleYear() {
	denver, _ := time.LoadLocation("America/Denver")
	rows := solar.Year(2026, 39.74, -104.99, denver)
	long, short := rows[0], rows[0]
	for _, r := range rows {
		if r.DayLength > long.DayLength {
			long = r
		}
		if r.DayLength < short.DayLength {
			short = r
		}
	}
	fmt.Println(len(rows), "days")
	fmt.Println("longest ", long.Date.Format("2006-01-02"), long.DayLength.Round(time.Minute))
	fmt.Println("shortest", short.Date.Format("2006-01-02"), short.DayLength.Round(time.Minute))
	// Output:
	// 365 days
	// longest  2026-06-20 14h59m0s
	// shortest 2026-12-21 9h21m0s
}

// The point on Earth where the sun is directly overhead.
func ExampleSubsolar() {
	lat, lon := solar.Subsolar(time.Date(2026, 6, 21, 12, 0, 0, 0, time.UTC))
	fmt.Printf("%.2f, %.2f\n", lat, lon)
	// Output:
	// 23.44, 0.46
}

// GeoJSON-ready night polygon(s); -6° gives the end of civil twilight.
func ExampleNightPolygon() {
	t := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	rings := solar.NightPolygon(t, -6, 180)
	for i, r := range rings {
		closed := r[0] == r[len(r)-1]
		fmt.Printf("ring %d: %d points, closed=%v\n", i, len(r), closed)
	}
	// Output:
	// ring 0: 191 points, closed=true
}

// The line on the globe where the sun is exactly on the horizon.
func ExampleTerminator() {
	ring := solar.Terminator(time.Date(2026, 9, 23, 0, 0, 0, 0, time.UTC), 0, 8)
	for _, p := range ring[:3] {
		fmt.Printf("[%.2f, %.2f]\n", p[0], p[1])
	}
	// Output:
	// [-1.86, 90.00]
	// [88.14, 45.00]
	// [88.14, 0.00]
}

// Atmospheric refraction lifts the sun most near the horizon.
func ExampleRefraction() {
	for _, el := range []float64{0, 5, 30, 89} {
		fmt.Printf("%.0f° -> +%.4f°\n", el, solar.Refraction(el))
	}
	// Output:
	// 0° -> +0.4819°
	// 5° -> +0.1596°
	// 30° -> +0.0279°
	// 89° -> +0.0000°
}

// Any elevation threshold, not only the ones DayEvents reports: here the
// "blue hour" band between -6° and -4°.
func ExampleCrossings() {
	london, _ := time.LoadLocation("Europe/London")
	day := time.Date(2026, 9, 1, 12, 0, 0, 0, london)
	up6, down6 := solar.Crossings(day, 51.5074, -0.1278, -6)
	up4, down4 := solar.Crossings(day, 51.5074, -0.1278, -4)
	fmt.Println("morning blue hour", up6.Format("15:04:05"), "-", up4.Format("15:04:05"))
	fmt.Println("evening blue hour", down4.Format("15:04:05"), "-", down6.Format("15:04:05"))
	// Output:
	// morning blue hour 05:38:01 - 05:51:43
	// evening blue hour 20:08:09 - 20:21:47
}
