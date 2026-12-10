# Sunnen Architecture

Sunnen is a Wails v2 desktop app. A Go backend computes solar ephemeris, events, geometry, geocoding and timezones. A TypeScript frontend renders a MapLibre GL globe with sun overlays and a UI shell. The frontend also runs in a plain browser, without Go, through a pure-TS fallback backend. The E2E tests and the Vite dev server rely on this.

## Components

```mermaid
flowchart LR
  subgraph Go["Go backend (main package + internal/)"]
    SOLAR["github.com/agentic-work/solar<br/>NOAA/Meeus ephemeris<br/>DayEvents · Path · Analemma · Year<br/>Terminator · NightPolygon"]
    GEO["internal/geo<br/>Geocoder: MapTiler | Nominatim<br/>TimeZoneAt (offline IANA)"]
    BIND["bindings.go — App methods<br/>SunAt · DayAt · SunPath · Analemma<br/>YearDaylight · Search · Reverse<br/>TimeZoneAt · AppInfo"]
    SOLAR --> BIND
    GEO --> BIND
  end

  BRIDGE{{"Wails bridge<br/>window.go.main.App<br/>(JSON DTOs, times as Unix ms)"}}
  BIND <--> BRIDGE

  subgraph FE["Frontend (TypeScript + Vite)"]
    ADAPTER["backend.ts<br/>Backend adapter"]
    FALLBACK["Browser fallback<br/>sun/ (pure-TS ephemeris)<br/>+ fetch-based Nominatim"]
    STORE["state.ts — Store<br/>time · live · playing · speed<br/>location · basemap · show* · globe"]
    MAP["map/ — MapView<br/>MapLibre GL: basemaps,<br/>globe/mercator, terrain"]
    LAYERS["layers/ — SunLayer[]<br/>night & twilight · subsolar · observer"]
    UI["ui/ + charts/<br/>search · info · timebar · layers<br/>polar · year · analemma · clock"]
    ADAPTER -.no Wails runtime.-> FALLBACK
    UI -->|store.set| STORE
    STORE -->|subscribe| MAP
    STORE -->|subscribe| UI
    MAP -->|add / update / remove| LAYERS
    UI -->|Backend calls| ADAPTER
    UI -->|flyTo / onPick| MAP
  end

  BRIDGE <--> ADAPTER
```

### Go backend

| Package / file | Responsibility |
|---|---|
| `github.com/agentic-work/solar` (the copy in `third_party/solar`, see its README) | `Compute(t, lat, lon)` returns a `Position`: azimuth, refraction-corrected and geometric elevation, declination, right ascension, equation of time, hour angle, subsolar point, Earth–Sun distance and obliquity. Also provides `JulianDay`, `Refraction` and `Subsolar`. |
| the same module | Types `Events`, `Sample` and `DaySummary`, and `DayEvents`, `Path`, `Analemma`, `Year`, `Terminator` and `NightPolygon`. |
| `internal/geo/contract.go` | `Place` and the `Geocoder` interface (`Search`, `Reverse`, `Provider`). `NewWithKey(key)` picks MapTiler when given a valid key (from the key store or `SUNNEN_MAPTILER_KEY`, while the MapTiler source is on), otherwise Nominatim. `TimeZoneAt(lat, lon)` does an offline IANA lookup. |
| `app.go` | The Wails-bound `App` and its DTOs (`SunDTO`, `DayDTO`, `SampleDTO`, `DaySummaryDTO`, `PlaceDTO`, `TimeZoneDTO`, `AppInfoDTO`). |
| `bindings.go` | Bound methods that convert between Unix ms and `time.Time` in the place's zone, and between `internal` types and DTOs. |

### Data sources (`internal/sources/`, `frontend/src/sources/`, `frontend/src/data/`)

| File | Responsibility |
|---|---|
| `internal/sources/sources.json` | The registry: every outside service with its hosts, licence, credit, default, and (for keyed sources) key pattern, sign-up link and instructions. The only list of outbound hosts. Embedded by Go, imported by the frontend, and read by `vite.config.mts` to write the Content-Security-Policy into the built `index.html`. `corePaths` narrows a shared host to one folder (`s3.amazonaws.com` to the terrain tiles), in the policy and in the map's request guard. A source marked `planned` is listed in Settings but its hosts are not allowed. |
| `internal/sources/keys.go` | Keys: the environment variable first, then the OS key store (`go-keyring`: Windows Credential Manager, macOS Keychain). Validates by the registry pattern, scrubs keys from error text. |
| `internal/sources/fetch.go` | The guarded fetcher behind `FetchSource`: https only, host on the allow-list and belonging to a source that is switched on, redirects followed only on the host that was asked (at most three, with no Referer, so a key in a query never travels to another host), 20 s timeout, 8 MiB limit, JSON, XML or plain-text answers only (a web page from a captive portal is refused), token-bucket rate cap, one User-Agent. DNS rebinding gains an attacker nothing here: every request is https to a fixed public host name and the certificate is verified, so an address swapped in by DNS cannot complete the handshake. The AccuWeather key goes in a header, never in a URL. `TestKey` makes one small request to the provider. |
| `sources_bindings.go` | Bound methods `SourceKeys`, `SetSourceKey`, `ClearSourceKey`, `TestSourceKey`, `SetSourcesEnabled`, `FetchSource`, `OpenSourceLink` (registry links only, opened in the system browser). |
| `frontend/src/sources/*.ts` | One adapter per provider: pure URL builders, time snapping and parsers, plus a fetch function that takes a `Net`. Parsers trust a feed for what it says, never for its shape: `sane.ts` bounds every time to this century, lists and amounts have ceilings, and text from a feed reaches the page only as text (`textContent`, `Popup.setText`), never as HTML. `net.ts` checks switch and allow-list before every request and uses `FetchSource` in the desktop app. `resource.ts` is the cache (time-to-live, one request at a time, a wait after failures). `prefs.ts` holds the switches (localStorage; never keys). |
| `frontend/src/weather/frames.ts` | `pickWeatherFrame`: a pure function from time, view and what is available to the one frame to draw (or the reason there is none). Observations for the past, forecasts for the future, never mixed. |
| `frontend/src/data/` | Map layers behind a small `MapLike` interface, and `engine.ts`, which re-evaluates on time, view and switch changes, writes each source's status and the readout shown by the live-data bar, and removes a source's layers and cached data when it is switched off. |
| `frontend/src/ui/settings.ts`, `weatherbar.ts` | The Settings dialog (data sources and keys) and the live-data timeline. |

### Bridge contract

All instants cross the bridge as **Unix milliseconds** (`int64` in Go, `number` in TS). `0` means "event does not occur" (polar day/night). The TS mirror is `frontend/src/types.ts` (`Backend`).

```
SunAt(lat, lon, unixMs)            -> SunDTO
DayAt(lat, lon, unixMs)            -> DayDTO          local day in the point's timezone
SunPath(lat, lon, unixMs, stepMin) -> []SampleDTO
Analemma(lat, lon, unixMs)         -> []SampleDTO     one per day, 24 h apart, at unixMs's clock time (fixed UTC offset, no DST shift)
YearDaylight(lat, lon, year)       -> []DaySummaryDTO
Search(query)                      -> []PlaceDTO, error
Reverse(lat, lon)                  -> PlaceDTO, error
TimeZoneAt(lat, lon, unixMs)       -> TimeZoneDTO     offset at that instant
AppInfo()                          -> AppInfoDTO      version, geocoder provider, Go version
```

### Frontend

- **`backend.ts`** exports `backend`, `createBackend(win)` and `isNative`. Each call looks up `window.go.main.App[name]` *at call time*, so bindings that are injected late still work. If there is no binding, the call goes to a browser fallback:
  - the pure-TS ephemeris in `sun/` (`sunPosition`, `dayEvents`, `sunPath`, `analemma`, `yearDaylight`, `terminatorRing`, `nightPolygons`), which is kept within 0.01° of the Go version
  - a fetch-based Nominatim client, limited to 1 request/s with a 64-entry LRU cache and a 10 s timeout
  - a fixed `UTC±H` time zone of `round(lon/15)`, which can be replaced through `setTimeZoneResolver`

  Errors from either path are normalised to `Error`.
- **`state.ts`** is the single dependency-free store (`get`, `set(patch)`, `subscribe`). Every `set` creates a new state object, and listeners receive `(state, prev)` so they can diff by reference.
- **`map/`** exports `createMapView(el, store): MapView` (`flyTo`, `onPick`, `destroy`). It owns MapLibre, the basemaps, globe/mercator projection and terrain. Basemap switches only toggle raster-layer visibility and **never call `setStyle`**, so sun overlays survive them.
- **`layers/`**: each overlay implements `SunLayer { id; add(map, s); update(map, s, prev); remove(map) }`. The map engine calls `add` once after the style loads, and `update` on store changes, coalesced to **one call per animation frame**.
- **`ui/`** and **`charts/`**: `bootApp(root, deps)` builds the shell (top bar with search, floating layer control, collapsible sidebar with info panel and charts, bottom time bar, attribution footer, toasts). Dependencies are injected so the shell is testable without MapLibre or Wails. The UI writes only to the store and never touches map layers.

### Map engine (`frontend/src/map/`)

| File | Responsibility |
|---|---|
| `index.ts` | `createMapView(el, store, layers = [nightLayer, subsolarLayer, observerLayer])`. Creates the MapLibre map (initial zoom 2.2, max pitch 85°, navigation control top-right, metric scale bottom-left, compact attribution) and adds the sun layers on `load`. It subscribes to the store and applies basemap, projection, terrain, lighting and `SunLayer.update` changes. `flyTo` defaults to zoom 12 and pitches to 60° when 3D is on. Map clicks call the `onPick` callbacks with longitude wrapped into [−180°, 180°]. |
| `style.ts` | Builds the style in code. Basemap sources `imagery`, `imagery-labelled`, `map-light`, `map-dark` and `map-lines` are NASA GIBS layers by default (Blue Marble, land and water map, Black Marble, coastlines); when `AppInfo()` reports the user's own MapTiler key, `applyImagery` swaps all of them in place for MapTiler maps. Two Terrarium DEM sources, `terrarium-dem` (terrain) and `terrarium-dem-hillshade` (hillshade), are kept separate as MapLibre recommends. Layers: `space-background`, `basemap-satellite`, `basemap-hybrid`, `basemap-streets`, `basemap-dark`, `terrain-hillshade`, `basemap-labels`. `applyBasemap` only changes layout visibility (without a key Hybrid = satellite + coastlines; with one, each basemap is a single layer). |
| `lighting.ts` | Sun-driven relief. It evaluates the sun at the map centre and sets `hillshade-illumination-*` from its azimuth and elevation, so relief flattens to a dark wash by −6°. It also sets `setLight({anchor: 'map'})` so the globe atmosphere's bright limb faces the real sun. It reruns when `time` changes and after each `moveend`. |
| `frame.ts` | `createCoalescer(flush)`: every store change within one animation frame collapses into a single `flush(latest, prevBeforeFirstChange)`. |
| `dev.ts` | Development harness entry for the map alone. |

3D terrain uses `map.setTerrain({ source: 'terrarium-dem', exaggeration: 1.3 })`, and the hillshade layer is shown and hidden along with it.

### Sun layers (`frontend/src/layers/`)

Every layer computes its geometry in the browser with the pure-TS `sun/` module, so drawing a frame never needs a call across the bridge. Night and subsolar layers are inserted below the first `observer-*` layer.

| `SunLayer.id` | File | Map layers | Store flags |
|---|---|---|---|
| `night` | `night.ts` | `night-fill-0`, `night-fill-6`, `night-fill-12`, `night-fill-18`, `night-terminator-glow`, `night-terminator-line` | `showNight` |
| `subsolar` | `subsolar.ts` | `subsolar-parallel` (dashed line along the declination), `subsolar-glow`, `subsolar-halo`, `subsolar-core`, plus an HTML label marker (`data-testid="subsolar-label"`) | always on |
| `observer` | `observer.ts` | `observer-disc`, `observer-ring`, `observer-seasons`, `observer-path`, `observer-path-dots`, `observer-sunrise`, `observer-sunset`, `observer-shadow`, `observer-ray`, `observer-sun-glow`, `observer-sun`, plus pin, N/E/S/W and "below horizon" markers | `showSunPath` (seasons, path, dots, sunrise/sunset), `showRays` (ray, shadow) |

The **observer** overlay projects the sky dome onto a ground disc around the selected point, centred on the zenith with the horizon as the rim. The ring radius is `140 px × metersPerPixel` at the current zoom bucket (8 buckets per zoom level), computed with spherical great-circle helpers in `geodesy.ts`. Today's path is sampled every 5 minutes and clipped exactly at the horizon. June 21 and December 21 reference paths are sampled every 10 minutes. The shadow length is `0.3 r / tan(el)`, capped at the ring.

## 3D views (`frontend/src/space/`)

Loaded with a dynamic `import()` the first time a 3D view is chosen, so the Map
view's startup cost is unchanged. `store.view` (`map | space | sky | split`),
`store.spaceScale` (`earth | orbit | galaxy`) and `store.spaceFrame` (`sun | stars`)
select what is shown.

| File | Responsibility |
|---|---|
| `astro.ts` | Pure math on Astronomy Engine: frame rotations (Earth-fixed → true equator of date → J2000 → ecliptic → scene, and J2000 → horizon), Sun/Moon/planet vectors, seasons, galaxy constants, refraction with real air. No three.js; fully unit-tested. |
| `common.ts` | three.js helpers: star catalogue loader and point shader, labels, glows, lines, disposal, the `SceneView` interface. |
| `earth.ts` | Textured globe whose shader draws the terminator from the true Sun direction. Shared by the Earth and Orbit scenes. |
| `earthScene.ts` | Earth & Moon: one unit = one Earth radius. Drag on the globe converts screen motion into a rotation angle, then into time (solar or sidereal day, matching the frame), and writes `store.time`. A click without drag converts the hit point back to lat/lon and picks the place. |
| `orbitScene.ts` | Solar system around the barycentre, in AU; the camera near/far planes follow the zoom from Earth close-ups to Neptune. |
| `galaxyScene.ts` | The Milky Way in galactic coordinates (kpc). |
| `skyScene.ts` | The observer's sky; stars use a J2000 → horizon matrix per frame, the Sun uses the same NOAA ephemeris as the info panel. |
| `index.ts` | Mounts the panes, toolbar and render loop; renders only visible scenes and offsets the projection so the picture clears the sidebar. |

`ui/viewswitch.ts` (top bar) and `ui/motion.ts` (the Earth in motion card) live in
the main bundle.

## Time model

- **One instant**: `store.time` (a JS `Date`) is the simulated instant being displayed. It is converted to Unix ms at the bridge.
- **Modes** (`ui/clock.ts`, one `requestAnimationFrame` loop):
  - **Live** (`live: true`): `time` follows the wall clock, updated at most every 100 ms (~10 Hz).
  - **Playing** (`playing: true`, `live: false`): each frame advances `time` by `dt × speed` seconds, where `speed` is simulated seconds per real second (default 3600, so 1 h/s). `dt` is capped at 0.25 s so a sleeping window doesn't make the clock jump.
  - **Paused**: `time` changes only through the slider or date picker.
- **Timezones**: each `location` carries an IANA `timeZone`. The Go side resolves zones offline from coordinates (`geo.TimeZoneAt`, using the [tzf](https://github.com/ringsaturn/tzf) polygon finder and Go's `time.LoadLocation`). If no zone polygon matches, it falls back to a fixed `UTC±H` offset of `round(lon/15)` hours, clamped to −12…+14. "Today", `DayAt`, the slider's day range and all `HH:MM` readouts use the **location's** zone, not the computer's. The frontend does zone arithmetic with `Intl.DateTimeFormat` (`ui/tztime.ts`), which is DST-correct. Ambiguous local times resolve to the earlier instant, and nonexistent ones shift forward past the gap.

## Data flow for one playback frame

```mermaid
sequenceDiagram
  participant RAF as rAF loop (ui/clock.ts)
  participant S as Store
  participant M as MapView
  participant L as SunLayers
  participant I as Info panel
  participant B as Backend
  RAF->>S: set({ time: time + dt·speed })
  S-->>M: subscribe(state, prev)
  M->>M: coalesce to next animation frame
  M->>M: relight hillshade + atmosphere (sun at map centre)
  M->>L: update(map, state, prev) for each layer
  L->>L: night: if sim time moved ≥ 30 s, recompute bands (TS sun/), setData()
  L->>L: subsolar: move point, parallel and label
  L->>L: observer: move sun dot, ray, shadow; rebuild ring/paths only on new place, local day or zoom bucket
  S-->>I: subscribe(state, prev)
  I->>B: SunAt (throttled ≤ 5/s, leading + trailing)
  I->>B: DayAt (only when location or local date changes)
  B-->>I: SunDTO / DayDTO (stale responses dropped)
```

Every async UI request carries a sequence number. Out-of-order responses are discarded, so a slow reply can never overwrite a newer one.

## Terminator and night-polygon math

The ephemeris (NOAA, after Meeus) works in Julian centuries `T = (JD − 2451545.0) / 36525` and computes:

- geometric mean longitude `L₀ = 280.46646 + T(36000.76983 + 0.0003032 T)`
- mean anomaly `M = 357.52911 + T(35999.05029 − 0.0001537 T)` and eccentricity `e`
- the equation of centre `C`, giving true longitude `L₀ + C`, then apparent longitude `λ` (nutation and aberration, via `Ω = 125.04 − 1934.136 T`)
- **obliquity** `ε = ε₀(T) + 0.00256 cos Ω`, the real axial tilt at the instant
- declination `δ = asin(sin ε · sin λ)` and the equation of time `EoT` (minutes)

**Subsolar point.** For UTC minutes-of-day `m`:

```
φₛ = δ
λₛ = −(m + EoT − 720) / 4         (normalised to [−180°, 180°])
```

**Sun elevation at any point** (φ, λ), with hour angle `H = λ − λₛ`:

```
sin h = sin φ · sin δ + cos φ · cos δ · cos H
```

**Terminator at elevation h₀** (0° for the geometric terminator, −6°, −12° and −18° for the twilight band edges). The terminator is the small circle of angular radius `90° + h₀` around the **antisolar** point (−δ, λₛ + 180°). That is the same as radius `90° − h₀` around the subsolar point. `Terminator(t, h₀, n)` (Go) and `terminatorRing(date, h₀, n)` (TS) return it as a closed ring of `n + 1` `[lon, lat]` points.

To find the boundary latitude on each meridian, write the elevation equation as a single cosine. With `A = sin δ`, `B = cos δ · cos H`, `R = √(A² + B²)` and `a = atan2(A, B)`:

```
sin h₀ = A sin φ + B cos φ = R · cos(φ − a)  ⇒  φ = a ± acos(sin h₀ / R)
```

**Night polygon.** `NightPolygon(t, h₀, n)` (Go, the solar module's `geometry.go`) and `nightPolygons(date, h₀, n)` (TS, `frontend/src/sun/terminator.ts`) return the region where the geometric elevation is below `h₀` as GeoJSON polygon rings. Longitudes are in [−180°, 180°] and no edge jumps across the antimeridian, so the same geometry renders in Web Mercator and on the globe. Latitudes are clamped to ±89.9°, because Web Mercator cannot represent the poles. Which shape is built depends on which poles the night cap contains:

| Case | Condition | Construction |
|---|---|---|
| Contains one pole (the usual case) | `\|δ\| > −h₀` | Sweep the meridians, solving the equation above for the boundary latitude on each one. Close the ring along the dark pole's clamped parallel. The dark pole is south when `δ ≥ 0` and north otherwise. |
| Contains no pole | `\|δ\| ≤ −h₀` (deep twilight edges near the equinoxes) | Take the small circle itself, unwrap its longitudes, and clip it at ±180° into at most two rings (Sutherland–Hodgman). |
| Contains both poles | `h₀ > 0` and `\|δ\| < h₀` | Go: two swept rings, one per pole. TS: a world rectangle with the day cap cut out as a hole. The night layer only uses `h₀ ≤ 0`, so this case never comes up on the map. |

Exterior rings are counter-clockwise, as RFC 7946 requires. Go and TS implement the same geometry, and the browser uses the TS version.

**How the map draws it** (`frontend/src/layers/night.ts`, layer id `night`). The overlay is computed in the browser by the pure-TS `sun/` module (`nightPolygons`, `terminatorRing`) with 360 ring points, so the map needs no bridge round-trip per frame. It stacks four fills:

| Band edge (elevation) | Layer id | Fill opacity |
|---|---|---|
| 0° (sunset) | `night-fill-0` | 0.15 |
| −6° (civil) | `night-fill-6` | 0.17 |
| −12° (nautical) | `night-fill-12` | 0.19 |
| −18° (astronomical) | `night-fill-18` | 0.22 |

Where all four overlap (true night), the combined opacity is `1 − Π(1 − aᵢ) ≈ 0.55`. On top is a warm-gold 0° terminator line (`night-terminator-line`) with a blurred glow (`night-terminator-glow`). The line is split wherever it jumps across the antimeridian. The night layers are inserted below any `observer-*` layers.

**Refraction.** Displayed elevations add the NOAA refraction approximation to the geometric elevation. Sunrise and sunset use the standard **−0.833°** (refraction plus the sun's semi-diameter). Twilight thresholds are geometric: −6°, −12° and −18°.

## Performance budget

| Item | Budget / mechanism |
|---|---|
| Frame loop | One rAF loop drives `store.time`. Live mode publishes at ~10 Hz. Playback publishes every frame. |
| Map overlay updates | Coalesced to at most one `SunLayer.update` pass per animation frame. |
| Night/twilight geometry | Recomputed only when simulated time has moved ≥ 30 s since the last computation, or when the layer is shown again, and at most once per animation frame. Hiding the layer just sets `visibility: none`. |
| Observer overlay | Ring, today's path, hour dots, solstice paths and sunrise/sunset lines are rebuilt only when the location, local calendar day or zoom bucket changes. Each frame updates only the sun dot, ray and shadow. |
| Lighting | Hillshade and atmosphere light are updated when `time` changes (once per coalesced frame) and on `moveend`. |
| Analemma chart | Refetched only when the location, local year or 15-minute local clock bucket changes, with a 250 ms debounce. |
| Basemap switch | Visibility toggle only, never `setStyle`, so no overlay rebuild. |
| `SunAt` bridge calls | Throttled to at most ~5/s (200 ms, leading + trailing). |
| `DayAt` bridge calls | Only when the location, zone or local calendar date changes. |
| Geocoding | Minimum 2 characters, stale responses dropped. Search-as-you-type (300 ms debounce) only with MapTiler; with Nominatim (whose usage policy forbids autocomplete) a search is sent only on Enter. Nominatim limited to 1 req/s and cached; a newer search cancels one still in flight. |

## Testing strategy

| Layer | Tooling | What it covers |
|---|---|---|
| All unit checks | `make test` (`scripts/test.sh`) | gofmt, `go vet`, `go test ./... -count=1`, `tsc --noEmit` and vitest, with a PASS/FAIL summary. |
| Go unit tests | `go test ./...` | Ephemeris accuracy against an independent reference, events (including polar day/night), geometry (terminator/night polygon), geocoder clients against recorded fixtures (`internal/geo/testdata/`), timezone lookup, bindings and DTO conversion. |
| Frontend unit tests | `npx vitest run` in `frontend/` | Formatting, timezone arithmetic, clock loop, search (coordinate parsing, debounce, keyboard), app shell and charts. DOM tests use happy-dom. |
| Accuracy | `make accuracy` | Compares against independent references. See [ACCURACY.md](ACCURACY.md). |
| End-to-end | `make e2e` (Playwright, `e2e/`) | Drives the real UI through `data-testid` hooks and `window.__sunnen = { store, view }`. |
