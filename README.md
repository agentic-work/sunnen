# Sunnen — Solar Globe

**See where the sun is, right now or at any instant, on a real 3D globe you can spin, tilt and zoom.**

Sunnen is a desktop app built with Go and Wails v2. It draws the live day/night terminator and twilight bands on a NASA Blue Marble globe. Pick any place on Earth and it shows the sun's azimuth and elevation, today's sun path, the shadow direction, sunrise, sunset and golden hour, plus a year of daylight, a polar sun chart and the analemma. All of it is computed with the NOAA/Meeus solar ephemeris and Earth's real axial tilt at that instant.

Built by gnomus.ai (AgenticWork LLC). MIT licensed.

## Features

- **Live sun on a 3D globe.** MapLibre GL globe projection with optional 3D terrain. Switch between the globe and a flat (Mercator) map.
- **Day/night terminator** with **civil (−6°), nautical (−12°) and astronomical (−18°) twilight** bands, plus the **subsolar point**.
- **Sun at any place.** Click the map, or search by name or `lat, lon`, to get:
  - azimuth (with a 16-point compass direction) and refraction-corrected elevation, plus a sky-state label (Day, Golden hour, Civil/Nautical/Astronomical twilight, Night)
  - a compass dial showing the sun and shadow directions, and the shadow length of a 1 m object
  - sunrise, sunset, day length, solar noon and noon elevation
  - morning and evening golden hour, and civil, nautical and astronomical dawn/dusk
  - polar day and polar night detection
- **Earth & Sun panel**: solar declination, subsolar point, equation of time, Earth–Sun distance (AU) and Earth's axial tilt (obliquity) at the displayed instant.
- **Time travel**: live mode, a time slider across the selected day, a date picker, and time-lapse playback with selectable speed.
- **Charts**: polar sun-path chart, yearly daylight chart and analemma.
- **Space, Sky and Split views** (switcher in the top bar), all driven by the same clock and place as the map:
  - **Space → Earth & Moon**: Earth turns on its real, tilted axis with a live day/night terminator, city lights, the equator and the circle your place rides around on. The Sun and Moon are at their true distances and sizes. **Drag Earth to spin it**: the clock moves with it. Click Earth to pick a place. **Holding** switches between keeping the Sun still (24 h solar day) and the stars still (23 h 56 m sidereal day).
  - **Space → Solar system**: every planet at its true position (VSOP87) around the solar system's centre of mass, Earth's axis drawn long so you can see it keep pointing at Polaris all year (the cause of the seasons), this year's equinoxes and solstices, and the **Sun's wobble** around the barycentre over ±20 years.
  - **Space → Galaxy**: the Sun's orbit around the Milky Way: its distance from the centre, its speed, the direction it is heading, the solar apex, and the 60° tilt between Earth's orbital plane and the galaxy. The spiral arms are schematic; the numbers are measured.
  - **Seasons bar** (Earth & Moon and Solar system): the year with your hemisphere's four seasons and this year's equinoxes and solstices. Drag along it to move through the year, or **Play year**. It shows which hemisphere leans toward the Sun and by how much, and the noon Sun height and day length at your place.
  - **Constellations**: the 88 IAU figures and names on the star sphere in every 3D view (in the Galaxy view, as seen from the Sun and turned to the galaxy, so Sagittarius lies toward the centre). Toggle with **Constellations** in the toolbar.
  - **Sky**: stand at the place and look around: horizon, compass, today's sun path with hour marks, the Sun, Moon (with phase) and naked-eye planets, and the bright stars, which fade in through twilight.
- **Earth in motion panel**: Earth's spin angle and your speed from the spin, distance and speed around the Sun, the next equinox or solstice, the Moon's phase and distance, the Sun's speed through the galaxy, a **live cross-check** of the Sun's position by two independent methods (NOAA/Meeus vs VSOP87, and the 3D globe vs the sky numbers), and the **real air** at the place and hour (Open-Meteo forecast or ERA5 reanalysis back to 1940), which sets the refraction at the horizon and so shifts sunrise and sunset.
- **Basemaps**: Satellite, Hybrid, Map and Dark. Out of the box every one is a NASA layer from GIBS, free and with no key: Blue Marble imagery, the same with coastlines, a plain land and water map, and the Earth at night (Black Marble). With your own MapTiler key they become MapTiler Satellite, a labelled hybrid, a street map and a dark map, sharp down to street level.
- **Place search**: MapTiler when `SUNNEN_MAPTILER_KEY` is set and well formed, otherwise keyless OpenStreetMap Nominatim. Coordinates (`39.74, -104.99` or `39.74 -104.99`) work offline.

## Screenshots

The pictures are from the built frontend in headless Chromium with software rendering, so the lighting is flatter than on a real GPU.

| | |
|---|---|
| ![The globe with the day and night line, the sun path at the chosen place, and the time bar](docs/screenshots/globe.png) | ![Live data: radar, earthquakes and the aurora oval on the weather timeline](docs/screenshots/live-data.png) |
| ![A forecast hour: Open-Meteo model precipitation drawn as dots, labelled FORECAST](docs/screenshots/forecast.png) | ![Settings: one row per data source with its switch, licence, credit and status](docs/screenshots/settings.png) |

## Quick start

### Prerequisites

- Go **1.27.4+**
- Node.js **24+** (LTS) and npm
- Wails **v2** CLI: `go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1`, then check with `wails doctor`

The Makefile adds `$HOME/go/bin` and `/opt/homebrew/bin` to `PATH`, so a `wails` installed with `go install` is found automatically.

### Run, build, package

```sh
make           # list all targets (same as `make help`)
make dev       # wails dev: native window + Vite hot reload; browser dev server with live Go bindings at http://localhost:34115
make build     # production build: darwin/universal (arm64+amd64), falls back to native arch -> build/bin/Sunnen.app
make package   # build, ad-hoc sign and wrap the .app in dist/Sunnen-1.2.1-macOS.dmg (scripts/package-macos.sh)
make icon      # regenerate the app icon
make clean     # remove build/bin and frontend/dist
```

`make package` is the quick local DMG, **ad-hoc signed and not notarized**, so Gatekeeper warns the first time it is launched. To open it anyway, right-click the app and choose **Open**, or run `xattr -dr com.apple.quarantine /Applications/Sunnen.app`. `make release` builds the Developer ID signed, notarised and stapled DMG (`scripts/release-macos.sh`, credentials in `outside the repository, see docs/RELEASE-SIGNING.md`).

## Download

Installers are on the [Releases](https://github.com/agentic-work/sunnen/releases) page: a `-setup.exe` for Windows and a universal `.dmg` for macOS.

- macOS: if the build is not notarised, right-click the app and choose **Open** the first time.
- Windows: release builds are signed through Azure Artifact Signing when the repository has the Azure secrets; an unsigned build shows "Windows protected your PC" (**More info**, then **Run anyway**).
- Linux: build from source (`wails build -tags webkit2_41`; needs `libgtk-3-dev` and `libwebkit2gtk-4.1-dev`).

## Cutting a release

```sh
# bump "productVersion" in wails.json, then:
git tag v1.2.1 && git push origin v1.2.1
```

To build the installers on your own machines instead, run `scripts/release-macos.sh` on a Mac and `scripts/build-windows.ps1 -Sign` on a Windows PC; both write to `build/release/`.

`.github/workflows/release.yml` checks the tag against `productVersion` and the branch it sits on, runs the tests, builds both installers on GitHub's runners (the jobs that build cannot read the signing secrets; the jobs that sign build nothing) and attaches them to a draft release; publish the draft when it looks right. It never replaces the files of a release that is already published. CI (`ci.yml`) runs tests and builds on macOS, Windows and Linux for every push and pull request.

To keep a copy of the installers on a private share, run `scripts/sync-release.sh v1.2.1` with `SUNNEN_INSTALLERS_DIR` set to the folder. It downloads the release's DMG and setup.exe into `<folder>/v1.2.1/` with a `SHA256SUMS` file.

Signing credentials live in the `release` environment, and the setup is in [docs/RELEASE-SIGNING.md](docs/RELEASE-SIGNING.md). To have the macOS build Developer ID signed and notarised in CI, the environment needs `APPLE_CERTIFICATE` (base64 of the .p12), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_API_ISSUER`, `APPLE_API_KEY` (the key id) and `APPLE_API_KEY_P8` (the contents of the .p8 file). Without them the DMG is ad-hoc signed. To notarise a CI-built DMG from this machine instead, run `scripts/notarize-release.sh v1.2.1`.

For Windows signing, add secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` for a service principal holding the *Artifact Signing Certificate Profile Signer* role, and variables `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT` and `AZURE_SIGNING_PROFILE`.

## The `sun` command

The same sun maths is available without the app, as a small command-line tool that needs no network and no data files:

```sh
go build -o sun ./cmd/sun      # from a checkout of this repository

sun day  --lat 39.74 --lon -104.99 --date 2026-06-21 --tz America/Denver
sun now  --lat 51.4769 --lon 0 --format json
sun year --lat 69.6492 --lon 18.9553 --year 2026 --tz Europe/Oslo --format csv
```

It prints sun position, a day's events, a day's path, a year of daylight, the analemma, the subsolar point and the night side of the planet as GeoJSON, as text, CSV or JSON. Every command is described in [docs/SUN-CLI.md](docs/SUN-CLI.md).

## Graphics

The map and the 3D views draw with WebGL in the system web view (WKWebView on macOS, WebView2 on Windows), which runs on the GPU. Every renderer asks for the **high-performance** GPU, so a Mac or Windows laptop with integrated and discrete graphics uses the discrete one. The Earth in motion panel shows which GPU is in use under **This computer**. With no usable GPU (a software renderer such as SwiftShader or Microsoft Basic Render Driver), the 3D views turn off antialiasing, render at 1× resolution and draw fewer galaxy points.

## Live data and data sources

Settings (the sliders button in the top bar) has a **Data sources** section with one row per outside service: a switch, what it shows, its coverage, its licence, the credit shown on the map, and a live status (working, needs a key, or an error with the reason). A source that is off is never contacted. Open-Meteo and MapTiler start switched on, because the app already used them (MapTiler does nothing without your key); every other source starts off.

| Source | What it adds | Key |
|---|---|---|
| NASA GIBS IMERG | Satellite-measured precipitation every 30 minutes, world-wide, about 5 to 6 hours behind live. The past half of the weather timeline | No |
| Iowa Environmental Mesonet | The US NEXRAD radar mosaic every 5 minutes for any past time, and HRRR model reflectivity up to 18 hours ahead. Used when the map is zoomed in over the contiguous United States | No |
| RainViewer | The world-wide radar mosaic for the last two hours | No |
| Open-Meteo | Forecast precipitation for the week ahead, sampled on a coarse grid and drawn as forecast dots; also the weather readings in the Earth in motion panel | No |
| USGS | Earthquakes of magnitude 2.5 and up from the past week | No |
| NOAA SWPC | The OVATION aurora forecast for about now | No |
| NASA GIBS daily imagery | True colour, cloud fraction, fires, snow cover, sea ice and night lights for the selected day | No |
| MapTiler | Street-level base maps and place search | Your own |
| AccuWeather | Stores and checks your own key. Nothing from AccuWeather is drawn: its terms forbid mixing its data with other weather information | Your own |
| NOAA hurricane tracks, CelesTrak satellites | Listed in Settings as not built yet. They are not contacted | No |

**The weather timeline.** While a weather, earthquake or aurora source is on, a second bar under the time bar runs from one week ago to one week ahead with *now* in the middle. It moves the same clock as the time bar. The past shows observations: NEXRAD when zoomed in over the United States, RainViewer for the last two hours, IMERG otherwise. The future shows forecasts only, drawn differently (violet, striped or dotted) and labelled **FORECAST**: HRRR over the United States for 18 hours, Open-Meteo dots elsewhere. The bar always names the product, its provider, the time of the picture on the map, and says why when there is nothing to show. The small arrow at its right end folds the timeline away to one line; in a short window it starts folded.

**Keys.** Sources that need a key have a key field in Settings with numbered instructions, a button that opens the provider's sign-up page in your web browser, and a *Test key* button. A key is saved in the operating system's key store (Windows Credential Manager, macOS Keychain) by the backend. It is never written to a file, to the web view's storage or to a log, and the settings page cannot read it back. The MapTiler key is the one exception to "never leaves the backend": map tiles are fetched by the web view with the key in their address, as MapTiler requires, so the page holds it while MapTiler is switched on. If the key store is locked or missing (a Linux session with no Secret Service), Settings says so and the environment variables below still work. On Windows the uninstaller removes saved keys; on macOS delete the two *Sunnen* items in Keychain Access after dragging the app to the Bin.

**Where the app may connect.** `internal/sources/sources.json` is the one list of outside hosts. The Go fetcher embeds it and refuses every other host (and the hosts of sources that are off); the page's Content-Security-Policy is generated from it at build time; the map refuses tile addresses that are not on it. Requests made for data sources have a 20 second timeout, an 8 MiB size limit and a rate cap; a redirect is followed only on the host that was asked; and an answer that is a web page instead of data (a hotel Wi-Fi sign-in page, say) is refused. The shared Amazon S3 host is open for the terrain tiles' folder only.

## Configuration

| Variable | Required | Effect |
|---|---|---|
| `SUNNEN_MAPTILER_KEY` | No | Your own MapTiler key, overriding one saved in Settings. When set, all four basemaps come from MapTiler (satellite, labelled hybrid, streets, dark; detail down to street level) and place search uses the MapTiler Geocoding API. When unset, the basemaps are NASA GIBS layers (about 500 m per pixel, no place labels) and place search uses OpenStreetMap Nominatim; neither needs a key. |
| `SUNNEN_ACCUWEATHER_KEY` | No | Your own AccuWeather key, overriding one saved in Settings. Used only by *Test key*. |

To get a MapTiler key, create a free account on the MapTiler Cloud website (maptiler.com) and copy an API key from your account's API keys page. Then:

```sh
export SUNNEN_MAPTILER_KEY=your-key
make dev
```

You can also paste the key into Settings, Data sources, MapTiler, which saves it in the system key store; the environment variable wins when both exist. The variable is read when the app starts, so set it before you launch Sunnen. Leading and trailing whitespace is ignored. A key is used for map tiles only if it is 8 to 64 letters, digits, `-` or `_`. The key stays on your computer: it is sent only to MapTiler, in the tile and geocoding requests. The backend reports what is in use through `AppInfo()`: `geocoderProvider` (`maptiler` or `nominatim`) and `imageryProvider` (`maptiler` or `gibs`).

## Data sources and attributions

Sunnen shows these attributions in the app's footer: *Imagery and maps: NASA EOSDIS GIBS · Terrain: AWS Terrain Tiles · Sun: NOAA/Meeus* (with your own key, *Maps and imagery © MapTiler © OpenStreetMap contributors*). The 3D views show their own credits line (images, stars, ephemeris). The map's own attribution control (the compact ⓘ button) also lists the credits for each tile source.

| Data | Provider | Used for |
|---|---|---|
| Imagery and maps (default) | **NASA Global Imagery Browse Services (GIBS)**, part of NASA's Earth Science Data and Information System (ESDIS): Blue Marble (shaded relief and bathymetry), Black Marble (VIIRS night lights, 2016), the OSM land and water map and coastlines (© OpenStreetMap contributors). No key, no watermark | All four basemaps |
| Imagery and maps (optional) | **MapTiler**, with your own key (*© MapTiler © OpenStreetMap contributors*): Satellite, Hybrid, Streets and Dataviz Dark | All four basemaps when `SUNNEN_MAPTILER_KEY` is set |
| Elevation (DEM) | **AWS Terrain Tiles** (Mapzen *terrarium* encoding, `s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`) | 3D terrain and hillshade |
| Geocoding (default) | **OpenStreetMap Nominatim** | Place search and reverse lookup when no MapTiler key is set |
| Geocoding (optional) | **MapTiler** Geocoding API | Place search when `SUNNEN_MAPTILER_KEY` is set |
| Solar ephemeris | **NOAA** solar calculator algorithms, based on Jean Meeus, *Astronomical Algorithms* | All sun positions and events |
| Moon, planets, Earth rotation | **Astronomy Engine** by Don Cross (MIT): VSOP87 planets, IAU 2006 precession and nutation, apparent sidereal time | Space and Sky views, Earth in motion panel, the independent sun cross-check |
| Earth and Moon images | **Solar System Scope** textures (CC BY 4.0), bundled | Space views |
| Constellation figures | **d3-celestial** by Olaf Frohn (BSD-3-Clause), IAU figures after Stellarium, bundled | Constellation lines and names |
| Stars | **Yale Bright Star Catalogue**, 5th ed. (Hoffleit & Warren, via NASA ADC), stars to magnitude 5.5, bundled | Star backgrounds and the night sky |
| Weather | **Open-Meteo** forecast and ERA5 archive APIs (CC BY 4.0, free for non-commercial use), no key | Air temperature, pressure and cloud cover in the Earth in motion panel; forecast precipitation on the weather timeline. Can be switched off in Settings |
| Precipitation (optional) | **NASA GPM IMERG** through GIBS, no key | Past half of the weather timeline |
| Radar and model radar (optional) | **Iowa Environmental Mesonet**: NEXRAD composite and HRRR reflectivity tiles (public domain, credit asked), no key | Weather timeline over the United States |
| Radar (optional) | **RainViewer** (personal and educational use, credit required), no key | Weather timeline, last two hours |
| Earthquakes (optional) | **USGS** Earthquake Hazards Program GeoJSON feed (public domain) | Earthquake layer |
| Aurora (optional) | **NOAA SWPC** OVATION 30-minute forecast (public domain) | Aurora layer |
| Daily imagery (optional) | **NASA GIBS**: VIIRS true colour, thermal anomalies, snow cover and day/night band, MODIS cloud fraction, MUR sea ice | Imagery overlays |
| Galaxy figures | Sun–centre distance 8.178 kpc (GRAVITY Collaboration 2019); circular speed 233 km/s (Reid et al. 2019, Eilers et al. 2019); solar motion (11.1, 12.24, 7.25) km/s (Schönrich, Binney & Dehnen 2010) | Galaxy view |

**Nominatim usage policy.** The public Nominatim service is run by the OpenStreetMap Foundation under its [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/): at most 1 request per second, an identifying User-Agent, and caching of results. Sunnen's Nominatim client keeps to this: it is rate-limited to 1 req/s, sends a proper User-Agent, caches results, and searches only when you press Enter (the policy forbids search-as-you-type). Results are cached in memory for one hour. For heavy or commercial use, set `SUNNEN_MAPTILER_KEY`.

## Accuracy

Sun positions use the NOAA algorithm (Meeus), which is intended for the years 1800–2200, with Earth's obliquity computed at each instant. Measured against NASA/JPL Horizons (DE441), the sky-position error with the sun more than 5° up is at most 0.0141° (RMS 0.0053°). Sunrise and sunset agree with the US Naval Observatory to within 31 s (RMS 17 s) at non-polar test sites. Event times use the standard −0.833° sunrise/sunset altitude (refraction plus the sun's semi-diameter). Verification against independent references is documented in [docs/ACCURACY.md](docs/ACCURACY.md).

## Testing

```sh
make test      # gofmt -l, go vet, go test ./..., tsc --noEmit and vitest (frontend); prints a PASS/FAIL summary
make e2e       # live end-to-end tests (Playwright, e2e/) via scripts/e2e.sh
make accuracy  # compare the ephemeris with NASA/JPL Horizons and USNO data (go run ./scripts/accuracy)
```

`make test` runs every step even after a failure, so the summary is always complete. It exits non-zero if any step failed.

`make accuracy` runs offline from the reference responses cached in `scripts/accuracy/testdata/`. To download them again, run `go run ./scripts/accuracy --fetch`.

`make e2e` drives the real UI in Chromium against the live Go backend at `http://localhost:34115`. It reuses a `wails dev` server that is already running, otherwise it starts one and stops it afterwards. It installs the e2e npm dependencies on first run (Playwright's Chromium is installed separately with `npm run install-browser` in `e2e/`). Useful options:

```sh
E2E_NATIVE=1 make e2e                 # also require the native window.go.main.App bindings
./scripts/e2e.sh tests/polar.spec.ts  # extra arguments go to `playwright test`
```

Reports are written to `e2e/artifacts/report`.

## Project layout

```
.
├── main.go, app.go, bindings.go   Wails entry point, DTOs and bound App methods
├── cmd/sun/                       The sun command-line tool
├── internal/geo/                  Geocoding (MapTiler / Nominatim) and timezone lookup
├── internal/sources/              Data-source registry, key store and the guarded HTTP client
├── third_party/solar/             The solar ephemeris module (github.com/agentic-work/solar)
├── frontend/
│   ├── src/backend.ts             Wails bridge adapter with a pure-browser fallback
│   ├── src/state.ts               Single app store
│   ├── src/map/                   MapLibre map engine (basemaps, globe, terrain)
│   ├── src/layers/                Sun overlays (night/twilight, subsolar, observer)
│   ├── src/sun/                   Pure-TS ephemeris (browser fallback, charts)
│   ├── src/ui/                    App shell, search, info panel, time bar, layer control
│   └── src/charts/                Polar sun-path, yearly daylight, analemma
├── e2e/                           Playwright end-to-end tests
├── scripts/                       Dev, test, packaging, accuracy scripts
├── build/                         App icons and platform packaging assets
└── docs/                          Architecture, user guide, accuracy report
```

More documentation:

- [User guide](docs/USER_GUIDE.md)
- [The `sun` command](docs/SUN-CLI.md)
- [Changes](CHANGELOG.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Accuracy](docs/ACCURACY.md)

## License

MIT, © 2026 AgenticWork LLC. See [LICENSE](LICENSE). What else is inside a build, and the terms of the services the app shows, are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); the app lists the same credits in Settings.
