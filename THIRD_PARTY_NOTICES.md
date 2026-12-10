# Third-party notices

Sunnen and the `sun` command are MIT licensed (see [LICENSE](LICENSE)). This file lists what else is inside a
build, and the services and data the app shows. Versions are the ones pinned in `go.mod` and
`frontend/package-lock.json`; the licence texts ship inside each package.

## Code compiled into the desktop app (Go)

| Module | Used for | Licence |
|---|---|---|
| Go standard library, with `time/tzdata` (IANA tz database) | runtime, zone rules | BSD-3-Clause; tz data is public domain |
| `github.com/agentic-work/solar` (copy in `third_party/solar`) | sun position, events, terminator | MIT |
| `github.com/wailsapp/wails/v2`, `github.com/wailsapp/go-webview2` | desktop shell and WebView bridge | MIT |
| `github.com/gabriel-vasile/mimetype` | content-type detection (Wails asset server) | MIT |
| `github.com/ringsaturn/tzf/v2` | time zone of a coordinate | MIT |
| `github.com/ringsaturn/tzf-dist` | time zone boundary data (from timezone-boundary-builder, which builds on OpenStreetMap) | code MIT; data ODbL 1.0 |
| `github.com/zalando/go-keyring` | the operating system's key store | MIT |
| `github.com/danieljoos/wincred` | Windows Credential Manager | MIT |
| `github.com/godbus/dbus/v5` | Secret Service on Linux | BSD-2-Clause |
| `github.com/go-ole/go-ole` | Windows COM | MIT |
| `git.sr.ht/~jackmordaunt/go-toast/v2` | Windows notifications (Wails) | MIT or Unlicense |
| `github.com/bep/debounce`, `github.com/leaanthony/go-ansi-parser`, `github.com/leaanthony/slicer`, `github.com/leaanthony/u`, `github.com/rivo/uniseg`, `github.com/samber/lo` | Wails internals | MIT |
| `github.com/google/uuid` | Wails internals | BSD-3-Clause |
| `github.com/pkg/browser`, `github.com/pkg/errors` | opening the system browser; errors | BSD-2-Clause |
| `github.com/tkrajina/go-reflector` | Wails binding generator | Apache-2.0 |
| `golang.org/x/net`, `golang.org/x/sys`, `golang.org/x/text` | Go extended library | BSD-3-Clause |

The `sun` command links only the Go standard library and the solar module.

## Code bundled into the page (JavaScript)

| Package | Used for | Licence |
|---|---|---|
| `maplibre-gl` and its parts (`@maplibre/*`, `@mapbox/*`, `earcut`, `gl-matrix`, `kdbush`, `pbf`, `potpack`, `quickselect`, `tinyqueue`, `murmurhash-js`, `bidi-js` and others) | the map and globe | BSD-3-Clause (MapLibre); ISC, MIT, BSD-2-Clause and BSD-3-Clause for the parts |
| `three` | Space and Sky views | MIT |
| `astronomy-engine` | Moon, planets, seasons (VSOP87) | MIT |

Build and test tools (TypeScript, Vite, Vitest, happy-dom, Playwright, NSIS) do not ship in the app.

## Pictures and catalogues inside the app

| What | Source | Licence |
|---|---|---|
| Earth day, Earth night and Moon textures (Space view) | Solar System Scope, https://www.solarsystemscope.com/textures/ | CC BY 4.0 |
| Bright stars (Sky and Space views) | Yale Bright Star Catalogue, 5th revised edition (Hoffleit and Warren, 1991) | public astronomical catalogue |
| Constellation figures | d3-celestial (Olaf Frohn), after Stellarium | BSD-3-Clause |

## Services and data shown in the app

Nothing below is bundled. The app asks each service only while it is in use, and each one is credited on the map
while its data is visible. Settings > Data sources lists every one with its coverage, licence and switch.

| Service | Used for | Terms |
|---|---|---|
| NASA EOSDIS GIBS (Blue Marble, Black Marble, IMERG, VIIRS and MODIS layers) | default base maps, precipitation, daily imagery | free and open NASA data; "We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS)." |
| AWS Terrain Tiles (Mapzen terrarium) | 3D terrain | open data; sources include USGS 3DEP, SRTM, GMTED2010, ETOPO1 and others, see https://github.com/tilezen/joerd/blob/master/docs/attribution.md |
| OpenStreetMap Nominatim | place search without a key | data © OpenStreetMap contributors, ODbL 1.0; Nominatim Usage Policy |
| Open-Meteo | forecast precipitation, air at the place | CC BY 4.0, free for non-commercial use |
| Iowa Environmental Mesonet | NEXRAD mosaic, HRRR reflectivity | public domain, credit requested |
| RainViewer | radar mosaic of the last two hours | personal and educational use, credit required |
| U.S. Geological Survey | earthquakes | public domain |
| NOAA Space Weather Prediction Center | aurora forecast (OVATION) | public domain |
| MapTiler (only with the user's own key) | street-level base maps and place search | the user's MapTiler account; © MapTiler © OpenStreetMap contributors; the MapTiler logo is shown on the map |
| AccuWeather (only with the user's own key) | checking the key | the user's AccuWeather account |

## Algorithms and reference data

- **NOAA Solar Calculator** (https://gml.noaa.gov/grad/solcalc/) and Jean Meeus, *Astronomical Algorithms*
  (2nd ed., 1998): the sun position method. A fresh implementation from the published equations; no NOAA code.
- **NASA/JPL Horizons** (DE441) and the **US Naval Observatory** Astronomical Applications API: the reference
  values in `scripts/accuracy/testdata/`, stored as returned with their request URLs. Works of the US Government
  and of the Jet Propulsion Laboratory, California Institute of Technology, for NASA.
- Galaxy figures cite their papers where they are shown (README, "Data sources and attributions").
