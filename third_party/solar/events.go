package solar

import (
	"math"
	"time"
)

// Geometric-elevation thresholds (degrees) for day events.
const (
	sunriseElev  = -0.833 // upper limb incl. standard refraction
	civilElev    = -6.0
	nauticalElev = -12.0
	astroElev    = -18.0
	goldenElev   = 6.0
)

const (
	scanStep = 10 * time.Minute // bracketing step
	rootTol  = time.Second      // stop bisection / golden-section below this bracket
)

// The hour angle rises 360 degrees from one meridian transit to the next,
// which is a mean solar day: 24 h give or take 30 s over the year.
const (
	solarDay         = 24 * time.Hour
	hourAnglePerHour = 15.0 // degrees
)

// invPhi is 1/phi = (sqrt(5)-1)/2, the golden-section shrink factor.
const invPhi = 0.6180339887498949

// knotBuf sizes the sample and knot buffers: a 25 h day at scanStep is 151
// samples (153 with the two outside the day), plus one refined knot per
// local extremum (normally two). A longer local day (historic LMT changes
// such as America/Sitka in 1867 made one ~48 h day) needs more: reset's
// sample slice grows past its stack array through append, and push moves the
// knots to daySampler.spill, so only such days allocate.
const knotBuf = 160

// dayBounds returns the first instant of day's local calendar date and the
// first instant of the next calendar date that exists. Both are local
// midnight unless a zone change removed it.
func dayBounds(day time.Time) (start, end time.Time) {
	loc := day.Location()
	y, m, d := day.Date()
	return dateStart(y, m, d, loc), dateStart(y, m, d+1, loc)
}

// dateStart returns the first instant in loc whose calendar date is y-m-d or,
// when a zone change deleted that date (Pacific/Apia 2011-12-30), the first
// instant of the next date that exists.
//
// time.Date does not promise that instant when a zone change skips or repeats
// local midnight; it returns a time that is right in one of the two offsets.
//
// Skipped: west of UTC it picks the old offset, which lands on the evening
// before (America/Havana 2026-03-08 00:00 becomes 2026-03-07 23:00). The date
// then starts at the change itself, where the old offset's period ends. East
// of UTC (Africa/Cairo) it picks the instant of the change already.
//
// Repeated: east of UTC it picks the second midnight (Asia/Amman 2021-10-29,
// when 01:00 became 00:00), but the date began an hour earlier, at midnight
// in the offset that was ending.
func dateStart(y int, m time.Month, d int, loc *time.Location) time.Time {
	want := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	t := time.Date(y, m, d, 0, 0, 0, 0, loc)
	if civilDate(t).Before(want) {
		_, t = t.ZoneBounds()
		return t
	}
	if since, _ := t.ZoneBounds(); !since.IsZero() {
		if last := since.Add(-time.Nanosecond); !civilDate(last).Before(want) {
			_, offset := last.Zone()
			t = want.Add(-time.Duration(offset) * time.Second).In(loc)
		}
	}
	return t
}

// civilDate is t's calendar date as a UTC midnight, so that two dates can be
// compared whatever the offsets of the instants they came from.
func civilDate(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// knot is one geometric-elevation evaluation at an offset from local midnight.
type knot struct {
	o  time.Duration
	el float64
}

// event is a crossing found by the sampler, as an offset from local
// midnight. Offsets rather than time.Time values keep the sampler's knot
// buffer from escaping (escape analysis is not field-sensitive, and a
// time.Time carries a *Location).
type event struct {
	o  time.Duration
	ok bool
}

// at returns the event as an instant, or the zero time if it did not occur.
func (e event) at(start time.Time) time.Time {
	if !e.ok {
		return time.Time{}
	}
	return start.Add(e.o)
}

// daySampler brackets elevation crossings for one local calendar day.
//
// It samples every scanStep, then refines each sampled local extremum by
// golden-section search and inserts it as an extra knot, so elevation is
// monotonic between consecutive knots and every crossing shows up as a sign
// change. Without the refined extrema a sun that grazes a threshold for less
// than scanStep (high latitudes, the first and last days of polar day or
// polar night) can rise and set between two samples and be reported as never
// crossing.
//
// A sample is a local extremum when it is above or below both neighbours;
// any extremum inside the day lies within one step of such a sample. The
// first and last samples get neighbours one step outside the day so that an
// extremum just after local midnight, or just before the next one, is found
// too (TestDayEventsGrazingAtMidnight).
type daySampler struct {
	lat, lon float64
	start    time.Time
	span     time.Duration
	// The knots live in a fixed array inside the sampler, not in a slice of a
	// caller's buffer: a sampler declared as a local stays on the stack on every
	// platform, without depending on escape analysis seeing through a slice.
	buf [knotBuf]knot
	nk  int
	// spill holds all the knots, buf's included, once a day needs more than
	// knotBuf of them (see knotBuf). It is nil otherwise; a slice of buf is
	// never stored here, so the sampler does not point into itself.
	spill []knot
}

// knots returns the knots built by reset.
func (s *daySampler) knots() []knot {
	if s.spill != nil {
		return s.spill
	}
	return s.buf[:s.nk]
}

// push appends one knot, moving to the heap once buf is full.
func (s *daySampler) push(k knot) {
	switch {
	case s.spill != nil:
		s.spill = append(s.spill, k)
	case s.nk < knotBuf:
		s.buf[s.nk] = k
		s.nk++
	default:
		s.spill = append(make([]knot, 0, 2*knotBuf), s.buf[:]...)
		s.spill = append(s.spill, k)
	}
}

// reset builds the sampler for the local day [start, end) in place.
func (s *daySampler) reset(start, end time.Time, lat, lon float64) {
	s.lat, s.lon, s.start, s.span, s.nk, s.spill = lat, lon, start, end.Sub(start), 0, nil

	n := int((s.span + scanStep - 1) / scanStep) // segments
	var raw [knotBuf]knot
	samples := append(raw[:0], knot{-scanStep, s.elev(-scanStep)})
	for i := 0; i <= n; i++ {
		o := min(time.Duration(i)*scanStep, s.span)
		samples = append(samples, knot{o, s.elev(o)})
	}
	samples = append(samples, knot{s.span + scanStep, s.elev(s.span + scanStep)})

	for i := 1; i+1 < len(samples); i++ {
		prev, k, next := samples[i-1], samples[i], samples[i+1]
		if (k.el-prev.el)*(next.el-k.el) >= 0 {
			s.push(k)
			continue
		}
		ext := s.extremum(prev.o, next.o, k.el > prev.el)
		switch {
		case ext.o <= 0 || ext.o >= s.span: // outside the day: [0, span] is monotonic there
			s.push(k)
		case ext.o < k.o:
			s.push(ext)
			s.push(k)
		default:
			s.push(k)
			s.push(ext)
		}
	}
}

func (s *daySampler) elev(o time.Duration) float64 {
	return Compute(s.start.Add(o), s.lat, s.lon).GeometricElevation
}

// extremum returns the maximum (or minimum) of elevation on [lo, hi] by
// golden-section search: about 16 evaluations for a 20 min bracket.
func (s *daySampler) extremum(lo, hi time.Duration, isMax bool) knot {
	sign := 1.0
	if !isMax {
		sign = -1
	}
	f := func(x float64) float64 { return sign * s.elev(time.Duration(x)) }
	a, b := float64(lo), float64(hi)
	c, d := b-invPhi*(b-a), a+invPhi*(b-a)
	fc, fd := f(c), f(d)
	for b-a >= float64(rootTol) {
		if fc > fd {
			b, d, fd = d, c, fc
			c = b - invPhi*(b-a)
			fc = f(c)
		} else {
			a, c, fc = c, d, fd
			d = a + invPhi*(b-a)
			fd = f(d)
		}
	}
	o := time.Duration((a + b) / 2)
	return knot{o, s.elev(o)}
}

// root bisects [lo,hi] (offsets) where elevation crosses h; up tells which
// side is below. A 10 min bracket reaches rootTol in 10 halvings.
func (s *daySampler) root(lo, hi time.Duration, h float64, up bool) time.Duration {
	for hi-lo >= rootTol {
		mid := lo + (hi-lo)/2
		if (s.elev(mid) >= h) == up {
			hi = mid
		} else {
			lo = mid
		}
	}
	return lo + (hi-lo)/2
}

// crossing returns the first upward and first downward crossing of h and the
// total time the sun spends at or above h during the day.
func (s *daySampler) crossing(h float64) (up, down event, above time.Duration) {
	knots := s.knots()
	for i := 0; i+1 < len(knots); i++ {
		k0, k1 := knots[i], knots[i+1]
		a, b := k0.el >= h, k1.el >= h
		switch {
		case a && b:
			above += k1.o - k0.o
		case !a && b:
			r := s.root(k0.o, k1.o, h, true)
			if !up.ok {
				up = event{r, true}
			}
			above += k1.o - r
		case a && !b:
			r := s.root(k0.o, k1.o, h, false)
			if !down.ok {
				down = event{r, true}
			}
			above += r - k0.o
		}
	}
	return up, down, above
}

// noon returns the offset of solar noon: the upper meridian transit, where the
// hour angle is 0 and the sun is due south or due north. That is what NOAA
// calls solar noon and USNO "upper transit".
//
// It is the first transit inside the day. The three candidates a solar day
// apart cover every case: a 23 h day whose transit falls before the estimate,
// a 25 h day with two transits, and a day with none, which happens when the
// zone is about half a day from local solar time (UTC at the antimeridian):
// transits are up to 30 s more than 24 h apart, so a day can begin just after
// one and end just before the next. Then the nearest transit is returned,
// which is outside the day.
func (s *daySampler) noon() time.Duration {
	ha := Compute(s.start, s.lat, s.lon).HourAngle
	next := time.Duration(math.Mod(360-ha, 360) / hourAnglePerHour * float64(time.Hour)) // in [0, 24 h)
	nearest, nearestGap := time.Duration(0), time.Duration(math.MaxInt64)
	for k := -1; k <= 1; k++ {
		o := s.transit(next + time.Duration(k)*solarDay)
		if o >= 0 && o < s.span {
			return o
		}
		if gap := max(-o, o-s.span); gap < nearestGap {
			nearest, nearestGap = o, gap
		}
	}
	return nearest
}

// transit refines an offset within minutes of a meridian transit to the
// transit itself. The hour angle there is the error, and it grows by
// hourAnglePerHour to within 0.03 %, so each step divides the error by more
// than a thousand: two steps from a minute away leave less than a
// millisecond.
func (s *daySampler) transit(o time.Duration) time.Duration {
	for range 2 {
		ha := Compute(s.start.Add(o), s.lat, s.lon).HourAngle
		o -= time.Duration(ha / hourAnglePerHour * float64(time.Hour))
	}
	return o
}

// sun returns sunrise, sunset, day length and polar flags for the -0.833° threshold.
func (s *daySampler) sun() (rise, set event, length time.Duration, polarDay, polarNight bool) {
	rise, set, length = s.crossing(sunriseElev)
	switch {
	case rise.ok || set.ok:
		return rise, set, length, false, false
	case s.knots()[0].el >= sunriseElev:
		return rise, set, length, true, false
	default:
		return rise, set, 0, false, true
	}
}

// DayEvents returns the sun events for the local calendar day containing day
// (Y/M/D in day.Location()), searched from the first instant of that date to
// the first instant of the next: local midnight to local midnight, 23 h or
// 25 h apart on DST transition days, except where a zone change skips
// midnight and the date starts later (01:00 in America/Havana on the day DST
// starts). Any instant inside the day selects it; noon is a safe choice,
// because a skipped midnight is an instant of the day before. All times are
// in day.Location(); events that do not occur are the zero time.Time.
//
// Each event is the first crossing of its kind inside that day, so an event
// belongs to the calendar date it happens on, as in an almanac. An evening
// event that falls after local midnight is therefore on the next date's
// Events, where it comes before the morning ones: astronomical dusk at 00:15
// and dawn at 01:37 in London in late May, sunset at 00:03 and sunrise at
// 01:17 in Tromso in mid May, and every day when the zone is far from local
// solar time (a UTC day in Denver holds the sunset of one local evening and
// the sunrise of the next morning). Do not assume Sunrise is before Sunset.
//
// DayLength is the total time the sun is above -0.833° during the day. That
// is Sunset-Sunrise when the sun rises and then sets within the day, the
// length of the local day (24h, or 23h/25h across a DST change) on polar day,
// and 0 on polar night.
func DayEvents(day time.Time, lat, lon float64) Events {
	start, end := dayBounds(day)
	var s daySampler
	s.reset(start, end, lat, lon)
	ev := Events{Date: start}
	rise, set, length, polarDay, polarNight := s.sun()
	ev.Sunrise, ev.Sunset = rise.at(start), set.at(start)
	ev.DayLength, ev.PolarDay, ev.PolarNight = length, polarDay, polarNight
	for _, c := range []struct {
		h        float64
		up, down *time.Time
	}{
		{civilElev, &ev.CivilDawn, &ev.CivilDusk},
		{nauticalElev, &ev.NauticalDawn, &ev.NauticalDusk},
		{astroElev, &ev.AstroDawn, &ev.AstroDusk},
		{goldenElev, &ev.GoldenAM, &ev.GoldenPM},
	} {
		up, down, _ := s.crossing(c.h)
		*c.up, *c.down = up.at(start), down.at(start)
	}
	ev.SolarNoon = start.Add(s.noon())
	p := Compute(ev.SolarNoon, lat, lon)
	ev.NoonElevation, ev.NoonAzimuth = p.Elevation, p.Azimuth
	return ev
}

// Crossings returns the first instants during the local calendar day
// containing day at which the sun's geometric elevation rises through, and
// falls through, elevationDeg. Either is the zero time.Time when that
// crossing does not happen that day, and down is before up when the descent
// comes first (see DayEvents). It runs the same search as DayEvents, so
// Crossings(day, lat, lon, -6) equals (CivilDawn, CivilDusk).
func Crossings(day time.Time, lat, lon, elevationDeg float64) (up, down time.Time) {
	start, end := dayBounds(day)
	var s daySampler
	s.reset(start, end, lat, lon)
	u, d, _ := s.crossing(elevationDeg)
	return u.at(start), d.at(start)
}

// Year returns one DaySummary per local calendar day of year in loc (nil
// means UTC). Each row is identical to the corresponding DayEvents fields.
// Days deleted by a zone change (Pacific/Apia 2011-12-30) have no row.
func Year(year int, lat, lon float64, loc *time.Location) []DaySummary {
	if loc == nil {
		loc = time.UTC
	}
	rows := make([]DaySummary, 0, 366)
	var s daySampler // one stack value, reset for each day of the year
	// The loop counts calendar days, so it ends whatever the zone does. Noon
	// of a deleted date resolves to a neighbouring date: that day is either
	// the row before or outside the year, and is skipped.
	days := time.Date(year, 12, 31, 0, 0, 0, 0, time.UTC).YearDay()
	for d := 1; d <= days; d++ {
		start, end := dayBounds(time.Date(year, 1, d, 12, 0, 0, 0, loc))
		if start.Year() != year || len(rows) > 0 && !start.After(rows[len(rows)-1].Date) {
			continue
		}
		s.reset(start, end, lat, lon)
		rise, set, length, polarDay, polarNight := s.sun()
		noon := start.Add(s.noon())
		rows = append(rows, DaySummary{
			Date: start, Sunrise: rise.at(start), Sunset: set.at(start), SolarNoon: noon,
			DayLength: length, PolarDay: polarDay, PolarNight: polarNight,
			NoonElevation: Compute(noon, lat, lon).Elevation,
		})
	}
	return rows
}
