// Line-by-line TypeScript port of solar.go in github.com/agentic-work/solar (NOAA / Meeus).
// Agreement with Go solar.Compute is pinned by ephemeris.test.ts against
// __fixtures__/go-reference.json (regenerate with `go run ./tools/tsref`).

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const MS_PER_DAY = 86400000;

export interface SunPosition {
  azimuth: number;            // degrees clockwise from true north, [0,360)
  elevation: number;          // degrees, refraction-corrected
  geometricElevation: number; // degrees, no refraction
  declination: number;        // degrees
  rightAscension: number;     // degrees, [0, 360)
  eot: number;                // equation of time, minutes
  hourAngle: number;          // degrees, negative before solar noon
  subsolarLat: number;        // degrees
  subsolarLon: number;        // degrees, [-180,180]
  distanceAU: number;
  obliquity: number;          // degrees
}

/** Julian Day for an instant (Go: UnixNano/86400e9 + 2440587.5). */
export function julianDay(date: Date): number {
  return julianDayMs(date.getTime());
}

function julianDayMs(ms: number): number {
  return (ms * 1e6) / 86400e9 + 2440587.5;
}

// ---- scratch state (no allocation in the hot path) ----
let eDecl = 0, eRa = 0, eEot = 0, eDist = 0, eObliq = 0;
let cAz = 0, cEl = 0, cGeo = 0, cHa = 0, cSsLon = 0;

function sunEphemeris(ms: number): void {
  const jc = (julianDayMs(ms) - 2451545.0) / 36525.0;
  let l0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  if (l0 < 0) l0 += 360;
  const m = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const mr = m * DEG2RAD;
  const c = Math.sin(mr) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * mr) * (0.019993 - 0.000101 * jc) + Math.sin(3 * mr) * 0.000289;
  const trueLong = l0 + c;
  const trueAnom = (m + c) * DEG2RAD;
  const r = 1.000001018 * (1 - e * e) / (1 + e * Math.cos(trueAnom));
  const omega = (125.04 - 1934.136 * jc) * DEG2RAD;
  const appLong = (trueLong - 0.00569 - 0.00478 * Math.sin(omega)) * DEG2RAD;
  const eps0 = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * DEG2RAD;
  let ra = Math.atan2(Math.cos(eps) * Math.sin(appLong), Math.cos(appLong)) * RAD2DEG;
  if (ra < 0) ra += 360; // [0, 360), as the Go library reports it
  const decl = Math.asin(Math.sin(eps) * Math.sin(appLong)) * RAD2DEG;
  let y = Math.tan(eps / 2);
  y *= y;
  const l0r = l0 * DEG2RAD;
  const eot = 4 * RAD2DEG * (y * Math.sin(2 * l0r) - 2 * e * Math.sin(mr) +
    4 * e * y * Math.sin(mr) * Math.cos(2 * l0r) - 0.5 * y * y * Math.sin(4 * l0r) -
    1.25 * e * e * Math.sin(2 * mr));
  eDecl = decl; eRa = ra; eEot = eot; eDist = r; eObliq = eps * RAD2DEG;
}

/** Atmospheric refraction correction (degrees) to add to a geometric elevation (NOAA). */
export function refraction(elev: number): number {
  let r: number;
  if (elev > 85) {
    r = 0;
  } else if (elev > 5) {
    const te = Math.tan(elev * DEG2RAD);
    r = 58.1 / te - 0.07 / (te * te * te) + 0.000086 / Math.pow(te, 5);
  } else if (elev > -0.575) {
    r = 1735 + elev * (-518.2 + elev * (103.4 + elev * (-12.79 + elev * 0.711)));
  } else {
    r = -20.772 / Math.tan(elev * DEG2RAD);
  }
  return r / 3600;
}

/** UTC minutes since midnight, built exactly like Go's Hour/Minute/Second/Nanosecond. */
function utcMinutes(ms: number): number {
  const d = ((ms % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  const h = Math.floor(d / 3600000);
  const mi = Math.floor((d % 3600000) / 60000);
  const s = Math.floor((d % 60000) / 1000);
  const ns = (d % 1000) * 1e6;
  return h * 60 + mi + (s + ns / 1e9) / 60;
}

function compute(ms: number, lat: number, lon: number): void {
  sunEphemeris(ms);
  const minutes = utcMinutes(ms);
  let tst = (minutes + eEot + 4 * lon) % 1440;
  if (tst < 0) tst += 1440;
  let ha = tst / 4 - 180;
  if (ha < -180) ha += 360;
  const latr = lat * DEG2RAD, decr = eDecl * DEG2RAD, har = ha * DEG2RAD;
  let cz = Math.sin(latr) * Math.sin(decr) + Math.cos(latr) * Math.cos(decr) * Math.cos(har);
  cz = Math.max(-1, Math.min(1, cz));
  const zen = Math.acos(cz) * RAD2DEG;
  let az = Math.atan2(Math.sin(har), Math.cos(har) * Math.sin(latr) - Math.tan(decr) * Math.cos(latr)) * RAD2DEG + 180;
  az = (az + 360) % 360;
  const geo = 90 - zen;
  const el = geo + refraction(geo);
  let ssLon = -(minutes + eEot - 720) / 4;
  ssLon = ((ssLon + 540) % 360) - 180;
  cAz = az; cEl = el; cGeo = geo; cHa = ha; cSsLon = ssLon;
}

/** Sun position for an observer at lat/lon (degrees, east positive). Port of Go Compute. */
export function sunPosition(date: Date, lat: number, lon: number): SunPosition {
  compute(date.getTime(), lat, lon);
  return {
    azimuth: cAz, elevation: cEl, geometricElevation: cGeo,
    declination: eDecl, rightAscension: eRa, eot: eEot, hourAngle: cHa,
    subsolarLat: eDecl, subsolarLon: cSsLon, distanceAU: eDist, obliquity: eObliq,
  };
}

/** Geometric elevation (degrees) at Unix ms; allocation-free (for root finding). */
export function geometricElevationAt(ms: number, lat: number, lon: number): number {
  compute(ms, lat, lon);
  return cGeo;
}

/** Point on Earth where the sun is directly overhead. */
export function subsolarPoint(date: Date): { lat: number; lon: number } {
  compute(date.getTime(), 0, 0);
  return { lat: eDecl, lon: cSsLon };
}
