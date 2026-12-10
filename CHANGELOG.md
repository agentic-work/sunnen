# Changelog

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
