# Sunnen User Guide

Sunnen shows where the sun is on a 3D globe, now or at any instant you choose. This guide is organised by task.

- [Find a place](#find-a-place)
- [Read the sun at a place](#read-the-sun-at-a-place)
- [Read the map overlays](#read-the-map-overlays)
- [Move through time](#move-through-time)
- [Use the charts](#use-the-charts)
- [Basemaps, 3D terrain and globe view](#basemaps-3d-terrain-and-globe-view)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [FAQ](#faq)

The window has a search box in the top bar, a layer control floating over the map, a sidebar on the right (sun info and charts), and a time bar along the bottom. The arrow button on the edge of the sidebar collapses and expands it. The sidebar starts collapsed in windows narrower than 900 px.

## Find a place

There are two ways to choose the observer point. Every readout and chart follows it.

**Search.** Type in the search box at the top (*Search places or enter lat, lon*).

- **Place names:** type at least 2 characters and press **Enter**. With a MapTiler key, results also appear by themselves when you stop typing for a moment; the public OpenStreetMap Nominatim service does not allow search-as-you-type, so without a key nothing is sent until you press Enter. Each result shows its name, kind and country.
- **Coordinates:** type `lat, lon` or `lat lon` in decimal degrees, with negative numbers for south and west, for example `39.74, -104.99` or `-33.86 151.21`. A single *Go to …* result appears at once. No network lookup is needed. Values outside ±90 / ±180 are rejected with a message.
- Use **↑ / ↓** to move through the results and **Enter** to pick one. Enter with nothing highlighted picks the first result. **Esc** closes the list and the **×** button clears the box.
- Picking a result flies the map there. The zoom depends on the kind of place: a country is shown wider than a city, and a city wider than a street or building.

Place names come from MapTiler if you saved a MapTiler key in Settings (or started the app with `SUNNEN_MAPTILER_KEY`), otherwise from OpenStreetMap Nominatim. See the [README](../README.md#configuration).

**Click the map.** Clicking anywhere selects that point straight away (shown as coordinates). Sunnen then looks up the local time zone and the nearest place name and fills them in.

All times in the sidebar and the time bar are in the **selected place's time zone**, not your computer's.

## Read the sun at a place

The sidebar's info panel shows:

- **Header:** the place name, its coordinates, and the IANA time zone with its current abbreviation (for example `America/Denver · MDT`).
- **Compass dial:** the sun's direction (needle with the sun dot) and the shadow direction (opposite arrow), with N/E/S/W marked. The dial dims when the sun is below the horizon.
- **Azimuth:** degrees clockwise from true north, plus a 16-point compass direction (for example `231.4° SW`).
- **Elevation:** degrees above the horizon, including atmospheric refraction. Negative values mean the sun is below the horizon.
- **Sky state:** *Day* (elevation ≥ 6°), *Golden hour* (0–6°), *Civil twilight* (0 to −6°), *Nautical twilight* (−6 to −12°), *Astronomical twilight* (−12 to −18°) or *Night*.
- **Shadow:** the shadow's direction, and the shadow length of a 1 m vertical object. Both are blank while the sun is down. The length shows `∞` when the sun is almost exactly on the horizon.
- **Today:** sunrise, sunset, day length, solar noon, noon elevation, morning golden hour (sunrise until the sun reaches 6°), evening golden hour (6° down to sunset), and civil, nautical and astronomical dawn / dusk. An event that does not happen that day shows `—`. In polar summer and winter the day length reads *24h 00m — polar day* or *0h 00m — polar night*.
- **Earth & Sun:** solar declination, subsolar point (where the sun is straight overhead), equation of time (sundial time minus clock-based mean solar time, for example `+11m 02s`), Earth–Sun distance in AU, and Earth's axial tilt (obliquity) at the displayed instant.

Each section can be folded by clicking its title.

## Read the map overlays

**Day / night and twilight.** The night side is darkened in four stacked steps: the sunset line (0°), and the civil (−6°), nautical (−12°) and astronomical (−18°) twilight edges. Each step is a little darker, so the darkest area is full night. A warm-gold glowing line marks the terminator itself, the boundary between day and night.

**Subsolar point.** A glowing sun marker sits where the sun is directly overhead, with a label giving its coordinates and the declination. A dashed line runs around the globe along that latitude.

**At the selected place.** A pin marks the observer point. Around it, a sun-path diagram is drawn flat on the ground, like a sky chart laid on the map: the centre is the zenith (straight overhead) and the ring is the horizon.

- **Ring:** the horizon circle, with tick marks every 15° (longer at N/E/S/W), N/E/S/W labels and faint guide circles for 30° and 60° elevation. The ring stays about the same size on screen as you zoom.
- **Sun path:** today's path (gold) for the part of the day the sun is above the horizon, with a dot at each whole hour. Dashed reference paths show June 21 (pale yellow) and December 21 (pale blue).
- **Sunrise and sunset lines:** an orange line from the centre to where the sun rises on the horizon, and a red line to where it sets.
- **Sun and ray:** the sun dot sits at its current place in the diagram, and a gold ray points from the centre toward the sun's azimuth. When the sun is below the horizon the ray turns grey and the label *below horizon* appears.
- **Shadow:** a dark dashed line points away from the sun. It gets longer as the sun gets lower, up to the ring. It is hidden while the sun is down.

Use the layer control to turn these overlays on and off:

| Toggle | Shows |
|---|---|
| Day / night & twilight | The terminator line and the twilight / night shading |
| Sun path | Today's sun path around the selected place |
| Sun & shadow direction | The sun direction and shadow direction at the selected place |
| 3D terrain | Elevation relief |
| Globe view | Globe on; flat (Mercator) map off |

## Move through time

The bottom time bar controls the instant being shown. The readout on the left gives the local time, zone, date and the same instant in UTC.

- **LIVE** follows the current time. It is lit while live. Any manual time change leaves live mode.
- **Play / pause** runs a time-lapse from the displayed instant.
- **Speed** sets how fast the time-lapse runs: `1×` (real time), `1 min/s`, `10 min/s`, `1 h/s` (the default), `6 h/s`, `1 day/s`, `1 wk/s`.
- **−1d, −1h, +1h, +1d** step the time. **Now** jumps to the current time without turning on live mode.
- **Day slider:** drag it to scrub through the selected day, 00:00 to 23:59 local time, minute by minute. The track behind it is coloured by phase (night, twilight, day) and has markers at sunrise and sunset, so you can see the shape of the day at a glance.
- **Date picker:** choose a date and the current local clock time is kept. Dates before the year 100 are not accepted.
- **Solstices and equinoxes:** **Mar Eq**, **Jun Sol**, **Sep Eq** and **Dec Sol** jump to the moment of that equinox or solstice in the year being shown. The moment is computed, so its date and local time differ from year to year and from place to place; hover a button to see them.

Dragging the slider or jumping to a season stops playback.

## Use the charts

The sidebar has three charts. All of them follow the selected place and date.

- **Sun path** (sky chart). The centre is the zenith (straight up) and the rim is the horizon, with north up and east right. Rings mark elevations. The chart shows today's path with hour labels and the paths for the June 21 and December 21 solstices for comparison. The current sun position and a shadow line are shown too; the shadow line gets longer as the sun gets lower. When the sun is down the chart says *Sun below horizon*. The header shows the current azimuth and elevation.
- **Daylight** (the year). For every day of the year it shows the sunrise-to-sunset band in local clock time, the solar noon line and the day length (right-hand axis). Equinoxes and solstices are labelled on the local date they really fall on that year, and *Today* is marked. A summary line gives the longest and shortest days. Hover the chart to see a tooltip for any day. Daylight-saving shifts show up as steps in the band.
- **Analemma.** This is the sun's position at the same time on every day of the year, which traces the familiar figure-8. The clock is held at the UTC offset in force on the selected date for the whole year, with no daylight-saving shift (a shift would break the figure in two); the caption names the offset. It is coloured from winter (blue) to summer (gold), with the equinoxes and solstices marked and today's position highlighted. It is redrawn when the local clock time crosses a 15-minute boundary, so scrub through the day to watch it move across the sky.

## Basemaps, 3D terrain and globe view

The layer control's **Map style** section offers:

- **Satellite:** NASA Blue Marble.
- **Hybrid** (the default): Blue Marble with coastlines drawn on it.
- **Map:** a plain, light land and water map with coastlines.
- **Dark:** NASA Black Marble, the Earth at night.

These come from NASA GIBS and need no key. They are sharp to about 500 m per pixel (closer in, the picture is enlarged) and carry no place labels; use the search box to find a place. If you start the app with your own MapTiler key (see the [README](../README.md#configuration)), the four become MapTiler Satellite, a labelled hybrid, a street map and a dark map, sharp down to street level.

You can pick a style either from the thumbnails or from the drop-down. Switching basemaps keeps every sun overlay in place.

**3D terrain** turns on elevation (AWS Terrain Tiles, exaggerated 1.3×) and a hillshade. The hillshade is lit from the sun's real direction at the map centre, so the relief changes with the time of day and fades to dark after sunset. Tilt the map to see the terrain: use the compass/tilt buttons at the top right, or right-drag or Ctrl-drag. When 3D is on, flying to a search result also tilts the view.

**Globe view** switches between the 3D globe, which has an atmosphere glow on the sun's side, and a flat Mercator map. Scroll or pinch to zoom. A metric scale bar sits at the bottom left.

## Live data: weather, earthquakes, aurora

Open **Settings** with the sliders button in the top bar (or the *Live data* button on the bar under the time bar). The **Data sources** section lists every outside service the app can use. Each row has a switch, what the source shows, where it covers, its licence, the credit that appears on the map while it is visible, and its status: *Off*, *On*, *Checking*, *Working*, *Needs a key*, or *Error* with the reason. A source that is off is not contacted at all.

**The weather timeline.** With a weather source on, the bar under the time bar is a timeline from one week ago (left) to one week ahead (right), with *now* in the middle. Drag it, or use the time bar: both move the same clock.

- **Left of now is observed.** Zoomed in over the United States you see the NEXRAD radar mosaic (Iowa Environmental Mesonet). Elsewhere you see RainViewer radar for the last two hours and NASA IMERG satellite precipitation before that. IMERG arrives 5 to 6 hours late; when the newest picture is older than the time you chose, the bar says so.
- **Right of now is a forecast,** and never looks like radar: the label reads **FORECAST** in violet, HRRR model reflectivity (United States, 18 hours) is drawn violet and fainter, and Open-Meteo is drawn as ringed violet dots, one per sampled grid point, bigger for more rain. Hover a dot for the amount.
- The arrow at the right end of the bar folds the timeline away to one line and brings it back. In a short window it starts folded.
- The bar names the product, the provider and the time of the picture on the map. When nothing can be shown it says why, for example that radar cannot see the future and a forecast source is off.

**Earthquakes** (USGS, magnitude 2.5 and up, past week) follow the same clock: a quake appears at the moment it happened, the newest are red with a white ring, older ones fade to pale yellow. Red marks on the timeline show magnitude 5.5 and up. Hover a dot for magnitude, place, time and depth.

**Aurora** (NOAA SWPC OVATION) is a forecast for the next half hour or so, shown only while the selected time is within two hours of it.

**Daily satellite imagery** (NASA GIBS): switch the source on, then tick layers (true colour, clouds, fires, snow, sea ice, night lights). They show the selected day.

**Keys.** MapTiler and AccuWeather need your own key. Follow the numbered steps in the row, press *Open the sign-up page* (it opens in your web browser), paste the key, then *Save key* and *Test key*. The key is kept in your computer's key store (Windows Credential Manager or the macOS Keychain); the field empties after saving and the app never shows the key again. *Remove* deletes it. If the `SUNNEN_MAPTILER_KEY` or `SUNNEN_ACCUWEATHER_KEY` environment variable is set, it is used instead of the saved key and the row says so. If the key store is locked or missing, the row says that a key cannot be saved; the environment variable still works. While your MapTiler key is in use the MapTiler logo is shown at the bottom left of the map, as MapTiler's Free plan asks.

**Which build is this?** The **About** section at the end of Settings shows the version and the build, the licence and the credits.

**Removing the app.** On Windows, *Uninstall* removes the program, its shortcuts, its data folder and the keys you saved. On macOS, drag Sunnen to the Bin; to remove saved keys as well, delete the items named *Sunnen* in Keychain Access.

## Keyboard shortcuts

These work whenever the focus is not in a text box or drop-down.

| Key | Action |
|---|---|
| Space | Play / pause the time-lapse |
| L | Go live (follow the current time) |
| ← / → | Back / forward 1 hour |
| Shift + ← / → | Back / forward 1 day |

In the search box:

| Key | Action |
|---|---|
| ↑ / ↓ | Move through results |
| Enter | Search for the text typed, or pick the highlighted (or first) result |
| Esc | Close the results list |

## FAQ

**How accurate is it?**
Sun positions use the NOAA solar-position algorithm, which is based on Jean Meeus's *Astronomical Algorithms*. It is intended for the years 1800–2200 and uses Earth's axial tilt at the displayed instant. Against NASA/JPL Horizons, the sun's position is within about 0.014° when the sun is more than 5° up. Sunrise and sunset agree with the US Naval Observatory to within about half a minute. Sunrise and sunset use the standard −0.833° altitude, which allows for refraction and the sun's radius. Real local conditions such as the terrain on your horizon, your altitude and the weather can shift observed times by a minute or more. See [ACCURACY.md](ACCURACY.md) for the verification.

**What happens near the poles?**
Sunnen detects polar day and polar night. The day length then reads *24h 00m — polar day* or *0h 00m — polar night*, and events that do not happen show `—`. On some days twilight lasts all night, or the sun never gets above twilight. In those cases only the events that actually occur are shown, and the time bar's colour track reflects this.

**Does it work offline?**
Partly. The sun calculations, time zone lookup and coordinate search all run locally, and so do the charts, the info panel and the overlays. Map imagery, terrain, place-name search and every data source in Settings need a network connection. Without one the basemap stays blank or keeps only the tiles already loaded.

**Why don't times match my computer's clock?**
Times are shown in the selected place's time zone. The time bar also shows UTC. In the rare places with no known zone, Sunnen uses a fixed offset based on longitude, labelled `UTC±H`.

**Which geocoder is in use?**
MapTiler when the MapTiler source is on and has a key (saved in Settings or set as `SUNNEN_MAPTILER_KEY`), otherwise OpenStreetMap Nominatim. See the [README](../README.md#configuration).
