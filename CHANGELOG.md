# Changelog

## 1.2.1

A maintenance release: security fixes and dependency updates. No new features.

### Security

- Built with **Go 1.27.4**, which fixes ten standard-library advisories reachable from the HTTP fetcher.
- Frontend test environment: **happy-dom 21.0.4** and **ws 8.23.2**, clearing high-severity advisories in
  happy-dom 21.0.3 and earlier and in ws 8.0.0 to 8.22.2.

### Changed

- The solar library is required at its published **v0.1.0** release instead of a pseudo-version; the in-tree copy
  in `third_party/solar` is byte-identical to that tag.
- **Wails 2.17.1** (from 2.16.0): the Go module and the Wails CLI used by CI, the release workflow and the build
  scripts. Wails now uses `github.com/gabriel-vasile/mimetype` in place of its own fork.
- **tzf 2.3.0** (from 2.1.2), with the 2026f time-zone data.
- Frontend: **three** and **@types/three 0.187.0** (from 0.186), **maplibre-gl 6.21.0** (from 6.12.0),
  **vite 8.4.1** (from 8.3.3), **vitest 5.1.2** (from 5.0.3).
- End-to-end tests: **@playwright/test 1.65.2** (from 1.63.0).
- GitHub Actions, still pinned by commit: setup-go 7.1.0, setup-node 7.2.0, upload-artifact 7.0.2,
  download-artifact 8.0.2.

## 1.2.0

The first release under the name Sunnen.

### New

- **Settings, with a Data sources section.** One row per outside service: a switch, what it shows, coverage,
  licence, the credit shown on the map and a live status. A source that is off is never contacted.
- **Weather timeline**, one week either side of now. The past is observed (NEXRAD over the United States,
  RainViewer for the last two hours, NASA IMERG elsewhere); the future is forecast and drawn differently (HRRR
  model reflectivity, Open-Meteo dots). The timeline can be folded away to one line.
- **Earthquakes** (USGS, magnitude 2.5 and up, past week) and the **aurora forecast** (NOAA SWPC OVATION).
- **Daily satellite imagery** from NASA GIBS: true colour, clouds, fires, snow, sea ice, night lights.
- **Your own keys** for MapTiler and AccuWeather are kept in the operating system's key store (Windows
  Credential Manager, macOS Keychain, Secret Service on Linux), never in a file.
- **Seasons**: the equinox and solstice buttons and chart markers use the real instants.
- **The `sun` command** (`cmd/sun`): sun position, day events, paths, yearly tables, the analemma and the night
  polygon on the command line, as text, CSV or JSON.
- **About** in Settings: version, build, licence and credits.

### Changed

- Every default base map is a NASA GIBS layer; no key is needed for anything the app shows out of the box.
- One list of outside hosts (`internal/sources/sources.json`) drives the Go fetcher, the map's request guard and
  the page's Content-Security-Policy.
- Links that leave the app open in the system browser and never navigate the app window.
- The analemma is computed at one fixed UTC offset, so it is a closed figure in zones with daylight saving time.
- Right ascension is reported in [0, 360).
- The info panel's status, dial and shadow rows use the same sunrise and sunset threshold as the listed times.
- In a small window the bottom bars are more compact.
- While a MapTiler key is in use the MapTiler logo is shown on the map.

### Fixed

- The yearly daylight chart no longer hangs for places whose daylight saving time starts at local midnight
  (Cuba, mainland Chile, the Azores).
- A day whose midnight does not exist is computed for the right date.
- Solar noon is the meridian transit at every latitude, including next to the poles.
- Weather lookups during fast playback no longer flood Open-Meteo; failures are not cached.
- The Windows uninstaller removes only what the installer added, the right data folder, and saved keys.
- Signature checks fail on a missing timestamp.
- Base map thumbnails no longer cover their own labels.

### Security

- Data requests are https only, to allow-listed hosts of sources that are switched on, with a timeout, a size
  limit and a rate cap. Redirects are followed only on the host that was asked. An answer that is a web page
  instead of data is refused.
- Times, sizes and amounts read from a feed are bounded, and text from a feed is never inserted as HTML.
- Keys are validated before they are stored or sent, and are kept out of error messages and logs.
