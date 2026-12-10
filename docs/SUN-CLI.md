# The `sun` command

`sun` prints the same sun maths as the app on the command line. It uses no network and no data files; time zone
rules are built in, so `--tz` works on every system.

## Install

From a checkout of this repository:

```sh
go build -o sun ./cmd/sun
```

`go install github.com/agentic-work/sunnen/cmd/sun@<version>` works for versions whose `go.mod` has no `replace`
line; while the solar module is built from the copy in `third_party/solar`, Go refuses to install that way.

## Commands

| Command | Prints |
|---|---|
| `sun now` | the sun's position (azimuth, elevation, declination and more) at an instant |
| `sun day` | sunrise, sunset, the twilights, golden hour and solar noon for a date |
| `sun path` | azimuth and elevation sampled across one local day |
| `sun year` | one row per day: sunrise, sunset, day length, noon elevation |
| `sun analemma` | the sun's position at the same clock time every day of a year |
| `sun night` | the night side of the planet (or any twilight band) as a GeoJSON MultiPolygon |
| `sun subsolar` | the point on Earth where the sun is overhead |
| `sun version` | the version of the build |

Every command takes `-h`, and `--format text`, `csv` or `json` where a table makes sense.

## Examples

```text
$ sun day --lat 39.74 --lon -104.99 --date 2026-06-21 --tz America/Denver
date                2026-06-21 MDT
astronomical dawn   03:29:50
nautical dawn       04:18:03
civil dawn          04:59:29
sunrise             05:32:11
golden hour ends    06:12:46
solar noon          13:01:50  (elevation 73.70°, azimuth 180.00°)
golden hour starts  19:50:55
sunset              20:31:29
civil dusk          21:04:11
nautical dusk       21:45:37
astronomical dusk   22:33:50
day length          14h59m18s
```

```text
$ sun now --lat 39.74 --lon -104.99 --time 2026-06-21T18:00:00Z
time                 2026-06-21T18:00:00Z
observer             39.7400, -104.9900
azimuth              136.695°
elevation            69.116° (refracted)
geometric elevation  69.110°
hour angle           -15.460°
declination          23.4376°
right ascension      90.4185°
equation of time     -1.88 min
subsolar point       23.4376, -89.5303
distance             1.016256 AU
obliquity            23.43813°
```

```sh
# Position as JSON (for jq, a dashboard or a tool call)
sun now --lat 51.4769 --lon 0 --format json

# Sun path every 15 minutes as CSV
sun path --lat 39.74 --lon -104.99 --date 2026-06-21 --step 15m --tz America/Denver --format csv

# A year of sunrise and sunset inside the Arctic Circle
sun year --lat 69.6492 --lon 18.9553 --year 2026 --tz Europe/Oslo --format csv > tromso-2026.csv

# The analemma at noon clock time
sun analemma --lat 40.71 --lon -74.01 --year 2026 --clock 12:00 --tz America/New_York --format json

# The night side of the planet as GeoJSON
sun night --time 2026-12-21T12:00:00Z --elev 0 > night.geojson

# Where is the sun overhead?
sun subsolar --time 2026-03-20T14:46:00Z
```

## Times, zones and ranges

- Times are RFC 3339, or `YYYY-MM-DDTHH:MM` read in `--tz`.
- Without `--tz`, `day`, `path`, `year` and `analemma` use the whole-hour offset nearest the longitude (`UTC-7`
  at 105° W), so the day computed is the observer's own day. That is local mean time to the hour, not the civil
  zone: pass `--tz` for clock times people there would recognise. `now` uses UTC.
- `sun day` lists its rows in the order the events happen. A dusk that falls after local midnight belongs to the
  evening before and is listed first.
- In JSON an event that does not happen (no sunrise in polar night, say) is `null`, and the day length is in
  seconds.
- A date or year outside 1800 to 2200, the range the method is meant for, still computes, with one warning line
  on standard error. `--year 0` is an error.
- `sun version` prints the module version the binary was built from; quote it in a bug report.

## Accuracy

The method is the NOAA Solar Calculator's (Jean Meeus, *Astronomical Algorithms*). Measured against NASA/JPL
Horizons and the US Naval Observatory, positions are within about 0.014° with the sun more than 5° up, and
sunrise and sunset within about half a minute at non-polar sites. See [ACCURACY.md](ACCURACY.md).
