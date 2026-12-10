// Pure astronomy for the 3D views, built on Astronomy Engine (VSOP87 planets,
// ELP/MPP02-derived Moon, IAU 2006 precession + nutation, GAST). No three.js
// here, so every number the scenes draw can be unit-tested.
//
// Frames (all right-handed):
//   ECEF  Earth-fixed: x -> (0°N, 0°E), y -> (0°N, 90°E), z -> north pole.
//   EQD   true equator & equinox of date.
//   EQJ   J2000 mean equator (the star catalogue's frame).
//   ECL   J2000 mean ecliptic: z -> ecliptic north, so Earth's axis is tilted.
//   HOR   observer's horizon: x -> north, y -> west, z -> zenith.
//   GAL   IAU galactic: x -> galactic centre, y -> l = 90°, z -> north galactic pole.
//   SCN   three.js scene: y up. ECL/GAL map (x, y, z) -> (x, z, -y); HOR maps to
//         (-y, z, -x) so north is -Z, east +X and the zenith +Y.
import * as A from 'astronomy-engine';
import { utcMs } from '../utc';

export type Vec3 = [number, number, number];
/** Row-major 3x3: out = M · v. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const DEG = Math.PI / 180;
export const AU_KM = 149_597_870.7;
export const EARTH_RADIUS_KM = 6378.137;
export const MOON_RADIUS_KM = 1737.4;
export const SUN_RADIUS_KM = 695_700;
/** Earth radii per AU — the Earth view's unit is one Earth radius. */
export const ER_PER_AU = AU_KM / EARTH_RADIUS_KM;
/** One rotation relative to the stars (mean sidereal day), in ms. */
export const SIDEREAL_DAY_MS = 86_164_090.5;
export const SOLAR_DAY_MS = 86_400_000;

export function mul(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function compose(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  }
  return r;
}

export function transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export const norm = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
export const unit = (v: Vec3): Vec3 => { const n = norm(v); return [v[0] / n, v[1] / n, v[2] / n]; };
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
/** Angle between two vectors in degrees (atan2 form: exact for tiny angles). */
export function angleDeg(a: Vec3, b: Vec3): number {
  const c: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return Math.atan2(norm(c), dot(a, b)) / DEG;
}

/** Astronomy Engine rotation -> Mat3, by rotating the basis vectors (layout-agnostic). */
function fromAE(r: A.RotationMatrix): Mat3 {
  const t = new A.AstroTime(0);
  const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([x, y, z]) => A.RotateVector(r, new A.Vector(x, y, z, t)));
  return [cols[0].x, cols[1].x, cols[2].x, cols[0].y, cols[1].y, cols[2].y, cols[0].z, cols[1].z, cols[2].z];
}
const vec = (v: A.Vector): Vec3 => [v.x, v.y, v.z];

/** ECL or GAL -> scene. */
export const SCN_FROM_ECL: Mat3 = [1, 0, 0, 0, 0, 1, 0, -1, 0];
/** HOR (N, W, Up) -> scene (north = -Z, east = +X, up = +Y). */
export const SCN_FROM_HOR: Mat3 = [0, -1, 0, 0, 0, 1, -1, 0, 0];

export const ECL_FROM_EQJ = fromAE(A.Rotation_EQJ_ECL());
export const SCN_FROM_EQJ = compose(SCN_FROM_ECL, ECL_FROM_EQJ);
export const GAL_FROM_EQJ = fromAE(A.Rotation_EQJ_GAL());

/** Greenwich apparent sidereal time in degrees: Earth's spin angle vs the true equinox. */
export function gastDeg(t: Date): number {
  return A.SiderealTime(t) * 15;
}

/** Earth-fixed -> scene: spin (GAST), then nutation + precession back to J2000, then the ecliptic. */
export function sceneFromEcef(t: Date): Mat3 {
  const g = gastDeg(t) * DEG;
  const c = Math.cos(g), s = Math.sin(g);
  const eqdFromEcef: Mat3 = [c, -s, 0, s, c, 0, 0, 0, 1];
  return compose(SCN_FROM_EQJ, compose(fromAE(A.Rotation_EQD_EQJ(t)), eqdFromEcef));
}

/** Unit vector at geodetic lat/lon (the ellipsoid normal = local "straight up"). */
export function ecefUp(lat: number, lon: number): Vec3 {
  const p = lat * DEG, l = lon * DEG;
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
}

export function latLonFromEcef(v: Vec3): { lat: number; lon: number } {
  const u = unit(v);
  return { lat: Math.asin(Math.max(-1, Math.min(1, u[2]))) / DEG, lon: Math.atan2(u[1], u[0]) / DEG };
}

/** Geocentric apparent Sun direction (light-time + aberration), scene frame, unit. */
export function sunDirScene(t: Date): Vec3 {
  return unit(mul(SCN_FROM_EQJ, vec(A.GeoVector(A.Body.Sun, t, true))));
}

/** Geocentric Moon position in Earth radii, scene frame. */
export function moonPosScene(t: Date): Vec3 {
  return scale(mul(SCN_FROM_EQJ, vec(A.GeoMoon(t))), ER_PER_AU);
}

/**
 * Rotation about scene +Y (ecliptic north), as three.js `rotation.y`, that
 * holds the Sun at +X: the "sun-fixed" camera frame. Star-fixed uses 0.
 */
export function sunFixedYaw(sunScene: Vec3): number {
  return Math.atan2(sunScene[2], sunScene[0]);
}

/** Earth's north pole direction in the scene (true pole of date). */
export function northPoleScene(t: Date): Vec3 {
  return unit(mul(sceneFromEcef(t), [0, 0, 1]));
}

/** Sun elevation/azimuth at an observer as read off the 3D model (geometric, geocentric). */
export function modelSunAltAz(t: Date, lat: number, lon: number): { el: number; az: number } {
  const m = sceneFromEcef(t);
  const up = mul(m, ecefUp(lat, lon));
  const north = mul(m, [-Math.sin(lat * DEG) * Math.cos(lon * DEG), -Math.sin(lat * DEG) * Math.sin(lon * DEG), Math.cos(lat * DEG)]);
  const east = mul(m, [-Math.sin(lon * DEG), Math.cos(lon * DEG), 0]);
  const s = sunDirScene(t);
  const el = 90 - angleDeg(up, s);
  const az = (Math.atan2(dot(s, east), dot(s, north)) / DEG + 360) % 360;
  return { el, az };
}

/** Topocentric Sun alt/az from Astronomy Engine (VSOP87) — the independent cross-check. */
export function aeSunAltAz(t: Date, lat: number, lon: number, heightM = 0): { el: number; az: number; elRefracted: number } {
  const obs = new A.Observer(lat, lon, heightM);
  const eq = A.Equator(A.Body.Sun, t, obs, true, true);
  const geo = A.Horizon(t, obs, eq.ra, eq.dec);
  const ref = A.Horizon(t, obs, eq.ra, eq.dec, 'normal');
  return { el: geo.altitude, az: geo.azimuth, elRefracted: ref.altitude };
}

export interface BodyAltAz { body: string; az: number; alt: number; mag: number; distKm: number }

/** Apparent topocentric alt/az of the Moon and naked-eye planets (refracted). */
export function bodiesAltAz(t: Date, lat: number, lon: number): BodyAltAz[] {
  const obs = new A.Observer(lat, lon, 0);
  return SKY_BODIES.map((b) => {
    const eq = A.Equator(b, t, obs, true, true);
    const hz = A.Horizon(t, obs, eq.ra, eq.dec, 'normal');
    return { body: b, az: hz.azimuth, alt: hz.altitude, mag: A.Illumination(b, t).mag, distKm: eq.dist * AU_KM };
  });
}
const SKY_BODIES = [A.Body.Moon, A.Body.Mercury, A.Body.Venus, A.Body.Mars, A.Body.Jupiter, A.Body.Saturn];

/** J2000 -> horizon (N, W, Up) -> scene, for drawing the star sphere in the sky view. */
export function sceneFromEqjAtObserver(t: Date, lat: number, lon: number): Mat3 {
  return compose(SCN_FROM_HOR, fromAE(A.Rotation_EQJ_HOR(t, new A.Observer(lat, lon, 0))));
}

/** RA/Dec (deg) -> unit vector in that equatorial frame. */
export function radecVec(raDeg: number, decDeg: number): Vec3 {
  const r = raDeg * DEG, d = decDeg * DEG;
  return [Math.cos(d) * Math.cos(r), Math.cos(d) * Math.sin(r), Math.sin(d)];
}

/** Scene-frame direction for horizontal az/alt (deg). */
export function azAltScene(az: number, alt: number): Vec3 {
  const a = az * DEG, e = alt * DEG;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

// ---------- Solar system ----------

export const PLANETS = [
  { body: A.Body.Mercury, name: 'Mercury', radiusKm: 2439.7, color: 0xb7b0a6 },
  { body: A.Body.Venus, name: 'Venus', radiusKm: 6051.8, color: 0xe8d29a },
  { body: A.Body.Earth, name: 'Earth', radiusKm: 6371.0, color: 0x5ab0ff },
  { body: A.Body.Mars, name: 'Mars', radiusKm: 3389.5, color: 0xd2603a },
  { body: A.Body.Jupiter, name: 'Jupiter', radiusKm: 69911, color: 0xd8b48a },
  { body: A.Body.Saturn, name: 'Saturn', radiusKm: 58232, color: 0xe6d3a0 },
  { body: A.Body.Uranus, name: 'Uranus', radiusKm: 25362, color: 0x9fe0e8 },
  { body: A.Body.Neptune, name: 'Neptune', radiusKm: 24622, color: 0x5f7fe8 },
] as const;

/** Heliocentric position in AU, scene frame. */
export function helioScene(body: A.Body, t: Date): Vec3 {
  return mul(SCN_FROM_EQJ, vec(A.HelioVector(body, t)));
}

export function orbitalPeriodDays(body: A.Body): number {
  return A.PlanetOrbitalPeriod(body);
}

/** Earth's heliocentric speed in km/s. */
export function earthOrbitalSpeedKmS(t: Date): number {
  const s = A.HelioState(A.Body.Earth, t);
  return Math.hypot(s.vx, s.vy, s.vz) * AU_KM / 86_400;
}

export function earthSunDistanceAU(t: Date): number {
  return norm(vec(A.HelioVector(A.Body.Earth, t)));
}

/** The Sun's centre relative to the solar-system barycentre, AU, scene frame. */
export function sunFromBarycentreScene(t: Date): Vec3 {
  return scale(mul(SCN_FROM_EQJ, vec(A.HelioVector(A.Body.SSB, t))), -1);
}

export interface SeasonMark { name: string; date: Date }
export function seasons(year: number): SeasonMark[] {
  const s = A.Seasons(year);
  return [
    { name: 'March equinox', date: s.mar_equinox.date },
    { name: 'June solstice', date: s.jun_solstice.date },
    { name: 'September equinox', date: s.sep_equinox.date },
    { name: 'December solstice', date: s.dec_solstice.date },
  ];
}

const seasonCache = new Map<number, number[]>();
/**
 * Unix ms of the March equinox, June solstice, September equinox and December
 * solstice of `year`, in that order. Their calendar date depends on the year
 * and on the time zone (the September 2026 equinox is on the 22nd in the
 * Americas and the 23rd in Europe and Asia), so anything that marks them
 * takes the date from these instants. Outside the years the ephemeris covers
 * it falls back to noon UTC on the usual dates.
 */
export function seasonInstants(year: number): number[] {
  let out = seasonCache.get(year);
  if (!out) {
    try {
      out = seasons(year).map((m) => m.date.getTime());
    } catch {
      out = [];
    }
    if (out.length !== 4 || !out.every(Number.isFinite)) {
      out = [[2, 20], [5, 21], [8, 22], [11, 21]].map(([m0, d]) => utcMs(year, m0, d, 12));
    }
    if (seasonCache.size >= 16) seasonCache.clear();
    seasonCache.set(year, out);
  }
  return out;
}

export function moonPhase(t: Date): { angle: number; name: string; illum: number } {
  const angle = A.MoonPhase(t);
  const illum = A.Illumination(A.Body.Moon, t).phase_fraction;
  const names = ['New Moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full Moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return { angle, illum, name: names[Math.round(angle / 45) % 8] };
}

export function moonDistanceKm(t: Date): number {
  return norm(vec(A.GeoMoon(t))) * AU_KM;
}

// ---------- The Milky Way ----------
// Measured values, with their sources, so the panel can show its working.
export const GALAXY = {
  /** Sun–Galactic Centre distance, kpc (GRAVITY Collaboration 2019: 8.178 ± 0.035). */
  r0Kpc: 8.178,
  /** Circular speed of the local standard of rest, km/s (Reid et al. 2019 / Eilers et al. 2019 ≈ 229–236). */
  vCircKmS: 233,
  /** Sun's motion relative to the LSR (U toward GC, V toward l=90°, W toward NGP), km/s — Schönrich, Binney & Dehnen 2010. */
  peculiar: { u: 11.1, v: 12.24, w: 7.25 },
  /** Solar apex (Sun's motion vs nearby stars), J2000 RA/Dec — standard apex, toward Hercules near Vega. */
  apexRaDec: [271, 30] as [number, number],
  apexSpeedKmS: 19.5,
  kpcKm: 3.085_677_581e16,
};

/** Sun's total speed around the Galactic Centre, km/s. */
export function sunGalacticSpeedKmS(): number {
  const { u, v, w } = GALAXY.peculiar;
  return Math.hypot(u, GALAXY.vCircKmS + v, w);
}

/** Time for one circuit at the LSR circular speed, in millions of years. */
export function galacticYearMyr(): number {
  const circ = 2 * Math.PI * GALAXY.r0Kpc * GALAXY.kpcKm;
  return circ / GALAXY.vCircKmS / (365.25 * 86_400) / 1e6;
}

/** Angle between the ecliptic (Earth's orbital plane) and the galactic plane, degrees. */
export function eclipticGalacticTiltDeg(): number {
  // Ecliptic north pole in EQJ, then into galactic coordinates.
  const eclNorthEqj = mul(transpose(ECL_FROM_EQJ), [0, 0, 1]);
  return angleDeg(mul(GAL_FROM_EQJ, eclNorthEqj), [0, 0, 1]);
}

// ---------- Refraction under real air ----------

/** Bennett (1982) refraction (deg) at apparent elevation h, scaled for pressure (hPa) and temperature (°C). */
export function refractionDeg(h: number, pressureHPa = 1010, tempC = 10): number {
  const r = 1 / Math.tan((h + 7.31 / (h + 4.4)) * DEG) / 60;
  return r * (pressureHPa / 1010) * (283 / (273 + tempC));
}

/**
 * How many seconds earlier (+) or later (−) sunrise happens under the given
 * air than under standard air (1010 hPa, 10 °C), for this latitude and solar
 * declination. Uses the Sun's rate of climb at the horizon.
 */
export function sunriseShiftSec(lat: number, decDeg: number, pressureHPa: number, tempC: number): number | null {
  const dR = refractionDeg(0, pressureHPa, tempC) - refractionDeg(0);
  const p = lat * DEG, d = decDeg * DEG;
  const cosH = (Math.sin(-0.833 * DEG) - Math.sin(p) * Math.sin(d)) / (Math.cos(p) * Math.cos(d));
  if (!(cosH > -1 && cosH < 1)) return null;
  const rateDegPerSec = (360 / SOLAR_DAY_MS) * 1000 * Math.cos(p) * Math.cos(d) * Math.sin(Math.acos(cosH));
  return rateDegPerSec > 1e-9 ? dR / rateDegPerSec : null;
}
