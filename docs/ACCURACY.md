# Sunnen solar accuracy

Sunnen's sun position, sunrise and sunset were checked against two independent
authoritative references: **NASA/JPL Horizons** (DE441 ephemeris) and the
**US Naval Observatory** (USNO) Astronomical Applications API. Anyone can
reproduce every number in this document:

```sh
go run ./scripts/accuracy            # offline, from the cached reference responses
go run ./scripts/accuracy --fetch    # re-download the references, then compare
go test ./scripts/accuracy/          # asserts the acceptance thresholds below
```

## Summary

| Claim | Measured (2026, 6 sites) | Threshold |
|---|---|---|
| Sun sky position when the sun is more than 5° up (great-circle error) | max 0.0141° (51″), RMS 0.0053° | < 0.03° |
| Elevation, geometric and refracted, sun more than 5° up | max 0.0136° / 0.0123° | < 0.03° |
| Azimuth on-sky (Δaz·cos el), sun more than 5° up | max 0.0113° | < 0.03° |
| Sunrise/sunset vs USNO, non-polar sites (40 events) | max 31 s, RMS 17 s | ≤ 60 s |
| Polar day/night detection (Tromsø, solstices) | agrees with USNO | exact |

For scale, the sun's disk is about 0.53° wide. The largest position error
measured here is about 1/37 of a solar diameter.

## Algorithm and validity range

The solar module (`github.com/agentic-work/solar`) implements the NOAA Solar Calculator algorithm, which comes from
Jean Meeus, *Astronomical Algorithms* (2nd ed., Willmann-Bell, 1998), ch. 25
("Solar Coordinates", low-accuracy method) and ch. 28 (equation of time). It
uses:

- the geometric mean longitude and anomaly of the Sun, the equation of center, and a
  nutation/aberration correction to give the apparent longitude;
- the mean obliquity of the ecliptic (with a nutation term), which gives the true
  axial tilt at that instant;
- the equation of time and hour angle, which give topocentric azimuth and
  elevation on a spherical Earth;
- NOAA's piecewise atmospheric refraction approximation;
- sunrise and sunset defined as the upper limb at −0.833° (standard refraction plus
  semi-diameter), matching USNO.

The NOAA/Meeus method is intended for years 1800–2200. Its accuracy drops
outside that range. This report validates the year **2026** only.

## Methodology

**Sites** (WGS-84 geodetic): Denver (39.74, −104.99, 1.6 km), London (51.5074,
−0.1278), Sydney (−33.8688, 151.2093), Tromsø (69.6492, 18.9553; inside the Arctic
Circle), Quito (−0.1807, −78.4678, 2.85 km; on the equator), Anchorage (61.2181,
−149.9003).

**JPL Horizons.** For every site there are two requests, `APPARENT='AIRLESS'` and
`APPARENT='REFRACTED'`, each covering all of 2026. They use a 173-hour (7 d 5 h)
step, so that over the year the samples cover every hour of the day. Four sites
also have one hourly sample day each, chosen to stress a hard case: Denver
June solstice (high sun, at altitude), Sydney December solstice, Tromsø June
solstice (midnight sun, low sun all night), and Quito March equinox (sun near the
zenith). That makes 20 requests and 804 rows. The request parameters were `COMMAND='10'`
(Sun), `EPHEM_TYPE='OBSERVER'`, `CENTER='coord@399'`, `COORD_TYPE='GEODETIC'`,
`QUANTITIES='2,4'` (apparent RA/Dec, apparent Az/El), and `ANG_FORMAT='DEG'`,
`EXTRA_PREC='YES'`. The tool takes epochs and the observer site from the Horizons
response itself, not from the request. It compares as follows:

- Sunnen `GeometricElevation`, `Azimuth`, `RightAscension` and `Declination`
  against Horizons AIRLESS. Horizons REFRACTED also refracts RA/Dec, so RA/Dec are
  compared only against AIRLESS.
- Sunnen `Elevation` (refracted) against Horizons REFRACTED.

**USNO.** The `rstt/oneday` API was queried for every site on 2026-03-20, 06-21,
09-23 and 12-21 in local standard time (24 requests). Sunnen `DayEvents` sunrise
and sunset are compared directly. USNO "Upper Transit" means hour angle = 0,
so it is compared against the instant where Sunnen's hour angle crosses 0.
Sunnen's `SolarNoon` is instead the instant of maximum elevation. Around the
equinoxes, when the declination changes fastest, that instant differs from
hour angle 0 by up to about 40 s at high latitudes. This is a difference in
definition, not an error.

**Errors** are Sunnen minus reference. They are grouped by the reference
elevation: above 5°, 0–5°, and below the horizon. For each group the tool
reports the maximum absolute error, the signed mean and the RMS.

**Provenance.** All 44 raw responses are stored unmodified in
`scripts/accuracy/testdata/`. `manifest.json` records each file's full request
URL, the UTC fetch time and the byte count. All of them were fetched on
2026-10-05 between 02:07 and 02:10 UTC.

## Results

Pasted from `go run ./scripts/accuracy` (offline, from the cache above):

### Position vs JPL Horizons (DE441)

| Quantity | Band (reference el) | N | Max abs error | Mean (signed) | RMS |
|---|---|---:|---:|---:|---:|
| Geometric elevation vs Horizons AIRLESS | el > 5° | 197 | 0.01360° (48.9″) | 0.00219° (7.9″) | 0.00380° (13.7″) |
| Geometric elevation vs Horizons AIRLESS | 0° ≤ el ≤ 5° | 21 | 0.00898° (32.3″) | 0.00259° (9.3″) | 0.00377° (13.6″) |
| Geometric elevation vs Horizons AIRLESS | el < 0° | 184 | 0.01393° (50.1″) | 0.00236° (8.5″) | 0.00414° (14.9″) |
| Azimuth (raw Δaz) vs Horizons AIRLESS | el > 5° | 197 | 0.07700° (277.2″) | -0.00147° (-5.3″) | 0.00793° (28.6″) |
| Azimuth (raw Δaz) vs Horizons AIRLESS | 0° ≤ el ≤ 5° | 21 | 0.01110° (40.0″) | 0.00032° (1.1″) | 0.00395° (14.2″) |
| Azimuth (raw Δaz) vs Horizons AIRLESS | el < 0° | 184 | 0.03698° (133.1″) | -0.00058° (-2.1″) | 0.00724° (26.1″) |
| Azimuth on-sky (Δaz·cos el) vs Horizons AIRLESS | el > 5° | 197 | 0.01128° (40.6″) | -0.00096° (-3.5″) | 0.00373° (13.4″) |
| Azimuth on-sky (Δaz·cos el) vs Horizons AIRLESS | 0° ≤ el ≤ 5° | 21 | 0.01106° (39.8″) | 0.00032° (1.1″) | 0.00394° (14.2″) |
| Azimuth on-sky (Δaz·cos el) vs Horizons AIRLESS | el < 0° | 184 | 0.01256° (45.2″) | -0.00082° (-2.9″) | 0.00447° (16.1″) |
| Total sky-position error (great circle) vs AIRLESS | el > 5° | 197 | 0.01414° (50.9″) | 0.00453° (16.3″) | 0.00533° (19.2″) |
| Total sky-position error (great circle) vs AIRLESS | 0° ≤ el ≤ 5° | 21 | 0.01255° (45.2″) | 0.00461° (16.6″) | 0.00545° (19.6″) |
| Total sky-position error (great circle) vs AIRLESS | el < 0° | 184 | 0.01426° (51.3″) | 0.00519° (18.7″) | 0.00609° (21.9″) |
| Right ascension vs Horizons AIRLESS | el > 5° | 197 | 0.01045° (37.6″) | 0.00288° (10.4″) | 0.00436° (15.7″) |
| Right ascension vs Horizons AIRLESS | 0° ≤ el ≤ 5° | 21 | 0.00907° (32.7″) | 0.00218° (7.9″) | 0.00350° (12.6″) |
| Right ascension vs Horizons AIRLESS | el < 0° | 184 | 0.00897° (32.3″) | 0.00266° (9.6″) | 0.00414° (14.9″) |
| Declination vs Horizons AIRLESS | el > 5° | 197 | 0.00525° (18.9″) | 0.00169° (6.1″) | 0.00237° (8.5″) |
| Declination vs Horizons AIRLESS | 0° ≤ el ≤ 5° | 21 | 0.00542° (19.5″) | 0.00178° (6.4″) | 0.00255° (9.2″) |
| Declination vs Horizons AIRLESS | el < 0° | 184 | 0.00567° (20.4″) | 0.00160° (5.8″) | 0.00239° (8.6″) |
| Refracted elevation vs Horizons REFRACTED | el > 5° | 198 | 0.01229° (44.3″) | 0.00093° (3.4″) | 0.00315° (11.3″) |
| Refracted elevation vs Horizons REFRACTED | 0° ≤ el ≤ 5° | 24 | 0.00993° (35.7″) | 0.00206° (7.4″) | 0.00388° (14.0″) |
| Refracted elevation vs Horizons REFRACTED | el < 0° | 180 | 0.65246° (2348.8″) | -0.61635° (-2218.9″) | 0.61957° (2230.4″) |

How to read this table:

- **Raw Δaz of 0.077°** happens at Quito, 2026-09-24 17:00Z, when the sun is
  88.47° up. Near the zenith, azimuth is close to undefined: a tiny shift in sky
  position becomes a large change in azimuth, scaled by 1/cos(el). The on-sky
  azimuth error at that same moment is 0.011°. The great-circle error, which is the
  actual angular distance between Sunnen's sun and JPL's sun, stays at or below
  0.0143° in every band.
- **Refracted elevation below the horizon (about 0.62° mean)** is a difference in
  model, not in ephemeris. For a geometric elevation below the horizon, Horizons
  still applies the full refraction of the horizontal ray. For example, at Denver,
  2026-06-21 03:00Z, AIRLESS is −5.3927° and REFRACTED is −4.7461°. NOAA's
  formula applies only a small correction there. The sun cannot be seen in that
  range anyway. Twilight times and the day/night terminator use thresholds at or
  below the horizon (−0.833°, −6°, −12°, −18°). `DayEvents` evaluates these
  against *geometric* elevation (the −0.833° already includes standard
  refraction), so this refraction formula does not affect them. The error in the visible
  range (above 0°) is at most 0.0123°.
- **The +7.9″ mean geometric-elevation bias** is almost all solar horizontal parallax
  (8.794″·cos el), which the NOAA algorithm does not model. Once that is removed,
  the bias is under 1″.

### Sunrise / sunset vs USNO (local standard time)

| Site | Date | USNO rise | Sunnen rise | Δ s | USNO set | Sunnen set | Δ s | Δ transit s |
|---|---|---|---|---:|---|---|---:|---:|
| Denver | 2026-03-20 | 06:03:00 | 06:03:07 | +8 | 18:12:00 | 18:12:08 | +9 | +18 |
| London | 2026-03-20 | 06:03:00 | 06:03:22 | +22 | 18:13:00 | 18:13:31 | +31 | -3 |
| Sydney | 2026-03-20 | 05:58:00 | 05:57:57 | -3 | 18:07:00 | 18:06:56 | -3 | -17 |
| Tromsø | 2026-03-20 | 05:44:00 | 05:43:52 | -7 | 18:02:00 | 18:01:33 | -27 | -22 |
| Quito | 2026-03-20 | 06:18:00 | 06:17:59 | -1 | 18:24:00 | 18:24:29 | +30 | +14 |
| Anchorage | 2026-03-20 | 07:00:00 | 06:59:53 | -6 | 19:15:00 | 19:15:23 | +23 | -5 |
| Denver | 2026-06-21 | 04:32:00 | 04:32:11 | +12 | 19:31:00 | 19:31:29 | +30 | -9 |
| London | 2026-06-21 | 03:43:00 | 03:43:05 | +5 | 20:22:00 | 20:21:34 | -25 | +20 |
| Sydney | 2026-06-21 | 07:00:00 | 06:59:57 | -3 | 16:54:00 | 16:53:49 | -10 | -6 |
| Tromsø | 2026-06-21 | — | — (polar day) | — | — | — (polar day) | — | -0 |
| Quito | 2026-06-21 | 06:12:00 | 06:12:22 | +22 | 18:19:00 | 18:19:06 | +7 | -15 |
| Anchorage | 2026-06-21 | 03:20:00 | 03:20:14 | +15 | 22:43:00 | 22:42:43 | -16 | -29 |
| Denver | 2026-09-23 | 05:49:00 | 05:48:41 | -19 | 17:55:00 | 17:55:09 | +9 | +15 |
| London | 2026-09-23 | 05:48:00 | 05:48:05 | +5 | 17:57:00 | 17:56:42 | -17 | -6 |
| Sydney | 2026-09-23 | 05:44:00 | 05:43:58 | -2 | 17:52:00 | 17:51:57 | -3 | -18 |
| Tromsø | 2026-09-23 | 05:28:00 | 05:27:50 | -9 | 17:43:00 | 17:43:10 | +11 | -25 |
| Quito | 2026-09-23 | 06:03:00 | 06:02:56 | -4 | 18:09:00 | 18:09:25 | +26 | +11 |
| Anchorage | 2026-09-23 | 06:47:00 | 06:46:51 | -8 | 18:55:00 | 18:55:23 | +24 | -9 |
| Denver | 2026-12-21 | 07:18:00 | 07:17:32 | -27 | 16:39:00 | 16:38:48 | -11 | +11 |
| London | 2026-12-21 | 08:04:00 | 08:03:44 | -15 | 15:53:00 | 15:53:25 | +25 | -25 |
| Sydney | 2026-12-21 | 04:41:00 | 04:40:38 | -21 | 19:05:00 | 19:05:25 | +25 | +2 |
| Tromsø | 2026-12-21 | — | — (polar night) | — | — | — (polar night) | — | — |
| Quito | 2026-12-21 | 06:08:00 | 06:07:59 | -1 | 18:16:00 | 18:16:07 | +8 | +3 |
| Anchorage | 2026-12-21 | 10:14:00 | 10:14:22 | +22 | 15:41:00 | 15:41:24 | +24 | -7 |

| Event (non-polar sites) | N | Max abs Δ | Mean Δ | RMS |
|---|---:|---:|---:|---:|
| Sunrise + sunset | 40 | 31 s | +4.7 s | 17.3 s |
| Solar transit (all sites) | 23 | 29 s | -4.5 s | 15.0 s |

USNO publishes times rounded to the whole minute, so any difference up to about
±30 s is within the reference's own rounding. 39 of the 40 comparisons fall
inside that. The one exception is London's 2026-03-20 sunset at +31 s, which
is 1 s outside it. USNO lists no transit for Tromsø during polar night, so that cell is
empty.

## The 3D views

The Space and Sky views add a second, independent ephemeris, Astronomy Engine
(VSOP87 planets, IAU 2006 precession and nutation, Greenwich apparent sidereal
time). The globe is turned by apparent sidereal time, then rotated from the true
equator of date to J2000 and onto the ecliptic. `frontend/src/space/astro.test.ts`
checks that these chained rotations are consistent with the NOAA numbers above:

| Check (5 sites × 5 dates in 2026) | Threshold |
|---|---|
| Subsolar point on the 3D globe vs the Sun direction | < 0.03° |
| Sun elevation and on-sky azimuth read off the 3D globe vs NOAA | < 0.03° |
| NOAA vs Astronomy Engine sun elevation | < 0.03° |
| Sky-view star sphere places the Sun at its alt/az | < 0.02° |
| Polaris altitude ≈ observer latitude | < 1° |
| Earth–Sun distance at perihelion/aphelion, orbital speed, Moon distance range, ecliptic–galactic tilt (60.19°) | published values |

The Earth in motion panel shows the first and third comparisons live for the
selected place and time. In Space view the Sun and Moon are at true distance and
size; planets in the Solar system view are drawn at true size plus a fixed-size
marker. The Milky Way's spiral arms are schematic; the Sun's distance, speed,
direction of travel and the tilt of the ecliptic are measured values.

**Refraction with real air.** The panel scales Bennett's refraction formula by the
station pressure and temperature from Open-Meteo, and converts the change in
horizon refraction into a sunrise/sunset shift using the Sun's rate of climb at
the horizon. The rest of the app keeps the standard −0.833° horizon used by USNO.

## Limitations

- **Refraction near the horizon.** Real refraction at the horizon depends on
  temperature, pressure and the temperature gradient near the ground. It
  typically varies by ±0.1° or more, and in extreme conditions (inversions,
  arctic air) by much more. Both Sunnen and the references use a standard
  atmosphere, so the real sunrise or sunset can differ from any published time
  by a minute or more, and by several minutes at high latitudes, where the sun
  crosses the horizon at a shallow angle.
- **ΔT / UT1.** Sunnen treats the input instant as UT and evaluates the
  ephemeris without converting to Terrestrial Time (TT − UT ≈ 69 s in 2026).
  The Sun moves only about 2.8″ (0.0008°) along the ecliptic in 69 s, which is included in
  the measured errors above. UT1 − UTC (always under 0.9 s) is ignored.
- **Ellipsoid vs sphere.** Sunnen treats the input latitude as the zenith
  direction on a spherical Earth and does not apply parallax. Horizons uses the
  WGS-84/ITRF93 ellipsoid with the observer's altitude. The measured effect is the
  roughly 8″ elevation bias described above. The observer's altitude is ignored,
  including any horizon dip from high ground: an observer at 1.6 km sees sunrise
  earlier than the sea-level time.
- **No terrain horizon.** Sunrise and sunset are for an ideal sea-level horizon.
  Mountains, buildings and valleys are not modelled. Sunnen's 3D terrain is for
  visualization only and does not affect the computed times.
- **Below-horizon refracted elevation** differs from Horizons by about 0.6°, as
  described above. Elevations shown for a sun below the horizon should be read as
  geometric depression, not as an observable position.
- **Time span.** Validated against references for 2026. The algorithm is designed
  for 1800–2200, and errors grow outside that range.

## References

- NASA/JPL Horizons API: <https://ssd.jpl.nasa.gov/api/horizons.api>, accessed
  2026-10-05 UTC. Ephemeris DE441, EOP file `eop.261002.p261229` (both as reported
  in the response headers).
- USNO Astronomical Applications API, "Complete Sun and Moon Data for One Day":
  <https://aa.usno.navy.mil/api/rstt/oneday>, accessed 2026-10-05 UTC.
- J. Meeus, *Astronomical Algorithms*, 2nd ed., Willmann-Bell, 1998, ch. 25 and
  ch. 28. This is the algorithm source, not a source of reference values.
- Exact request URLs and fetch times for every cached response:
  `scripts/accuracy/testdata/manifest.json`.
