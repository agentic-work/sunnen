// Sun-driven relief. Pure helpers (sunToLight, hillshadePaint) plus a
// thin applyLighting() that pushes them onto a map. The sun function is
// injected so this module has no runtime dependency on ../sun (keeps it pure
// and unit-testable without WebGL).
//
// Findings on MapLibre v5 globe atmosphere (maplibre-gl 5.24, dist/maplibre-gl-dev.js):
//  - drawAtmosphere(painter, sky, light) calls getSunPos(light, transform), which
//    reads light.position (spherical [r, azimuth, polar] -> cartesian via
//    sphericalToCartesian) and, when light.anchor === 'map', rotates it by the
//    camera roll/pitch/bearing and the map centre lat/lon. The result is
//    uploaded as u_sun_pos to the Rayleigh/Mie scattering shader.
//  - So YES: setLight({anchor:'map', position:[r, az, 90-el]}) moves the bright
//    limb of the atmosphere toward the real sun as seen from the map centre.
//    With anchor 'viewport' the glow would stay fixed on screen instead.
//  - Only the direction matters (pSun is normalised in the shader); `r` is
//    irrelevant to the atmosphere. Light colour/intensity are NOT used by the
//    atmosphere, only by fill-extrusion lighting.
//  - Raster/hillshade layers do not use `light`; relief direction must be set
//    separately via hillshade-illumination-* (done here).

export interface SunAngles { azimuth: number; elevation: number }
export type SunFn = (date: Date, lat: number, lon: number) => SunAngles;

export interface LightSpec {
  anchor: 'map';
  position: [number, number, number];
  intensity: number;
  color: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const norm360 = (a: number) => ((a % 360) + 360) % 360;
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/** MapLibre light for a sun at (azimuth, elevation) degrees: [1.5, az, 90-el]. */
export function sunToLight(azimuth: number, elevation: number): LightSpec {
  const el = clamp(elevation, -90, 90);
  const day = clamp((el + 6) / 16, 0, 1); // 0 at civil dusk, 1 at el >= 10°
  // Warm low sun, neutral high sun.
  const color = el < 12 ? '#ffd2a1' : '#ffffff';
  return {
    anchor: 'map',
    position: [1.5, round(norm360(azimuth)), round(90 - el)],
    intensity: round(0.15 + 0.35 * day),
    color,
  };
}

export interface HillshadePaint {
  'hillshade-illumination-anchor': 'map';
  'hillshade-illumination-direction': number;
  'hillshade-illumination-altitude': number;
  'hillshade-exaggeration': number;
  'hillshade-shadow-color': string;
  'hillshade-highlight-color': string;
}

/**
 * Hillshade paint for a sun at (azimuth, elevation).
 *  - direction = azimuth (anchor 'map' => 0 = true north).
 *  - Above the horizon, low sun => longer shadows => stronger relief
 *    (exaggeration ~0.6 at the horizon, ~0.25 at the zenith).
 *  - Below the horizon the highlight fades out and the relief flattens into a
 *    dark wash, fully dark by -6° (civil twilight).
 */
export function hillshadePaint(azimuth: number, elevation: number): HillshadePaint {
  const el = clamp(elevation, -90, 90);
  const direction = round(norm360(azimuth));
  if (el >= 0) {
    const low = 1 - Math.sin((el * Math.PI) / 180); // 1 at horizon, 0 at zenith
    return {
      'hillshade-illumination-anchor': 'map',
      'hillshade-illumination-direction': direction,
      'hillshade-illumination-altitude': round(Math.max(el, 2)),
      'hillshade-exaggeration': round(0.25 + 0.35 * low),
      'hillshade-shadow-color': `rgba(4, 8, 24, ${round(0.45 + 0.2 * low)})`,
      'hillshade-highlight-color': `rgba(255, 236, 200, ${round(0.12 + 0.13 * low)})`,
    };
  }
  const t = clamp(-el / 6, 0, 1); // 0 at sunset, 1 at civil dusk and below
  return {
    'hillshade-illumination-anchor': 'map',
    'hillshade-illumination-direction': direction,
    'hillshade-illumination-altitude': 2,
    'hillshade-exaggeration': round(0.6 - 0.45 * t),
    'hillshade-shadow-color': `rgba(2, 4, 14, ${round(0.65 + 0.2 * t)})`,
    'hillshade-highlight-color': `rgba(255, 236, 200, ${round(0.25 * (1 - t))})`,
  };
}

/** Minimal map surface used by applyLighting (testable with a fake). */
export interface LightingTarget {
  getCenter(): { lat: number; lng: number };
  getLayer(id: string): unknown;
  setPaintProperty(layer: string, name: string, value: unknown): unknown;
  setLight(light: LightSpec): unknown;
}

/** Recompute the sun at the map centre and push light + hillshade paint. */
export function applyLighting(map: LightingTarget, date: Date, hillshadeId: string, sun: SunFn): SunAngles {
  const c = map.getCenter();
  const p = sun(date, c.lat, c.lng);
  map.setLight(sunToLight(p.azimuth, p.elevation));
  if (map.getLayer(hillshadeId)) {
    const paint = hillshadePaint(p.azimuth, p.elevation);
    for (const [k, v] of Object.entries(paint)) map.setPaintProperty(hillshadeId, k, v);
  }
  return { azimuth: p.azimuth, elevation: p.elevation };
}
