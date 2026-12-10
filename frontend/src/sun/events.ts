// Day events, yearly tables, sun paths and analemmas (DayEvents semantics of
// the solar module). Times are Unix ms; 0 means "does not occur".
import type { Day, DaySummary, Sample } from '../types';
import { geometricElevationAt, sunPosition } from './ephemeris';

const STEP_MS = 10 * 60000;
const DAY_MS = 86400000;
const N_STEPS = DAY_MS / STEP_MS; // 144
const RISE_SET = -0.833;

interface Crossing { t: number; rising: boolean }

function parseISO(dateISO: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!m) throw new Error(`dayEvents: bad date ${dateISO}`);
  return [+m[1], +m[2], +m[3]];
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
function isoOf(y: number, m0: number, d: number): string {
  const t = new Date(Date.UTC(y, m0, d));
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
function tzLabel(off: number): string {
  const a = Math.abs(off);
  return `UTC${off < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** Bisect a sign change of geo(t)-h on [lo,hi] to under 1 s. */
function bisect(lo: number, hi: number, h: number, lat: number, lon: number): number {
  const sLo = geometricElevationAt(lo, lat, lon) < h;
  while (hi - lo >= 1000) {
    const mid = (lo + hi) / 2;
    if ((geometricElevationAt(mid, lat, lon) < h) === sLo) lo = mid; else hi = mid;
  }
  return Math.round((lo + hi) / 2);
}

function crossings(g: Float64Array, start: number, h: number, lat: number, lon: number): Crossing[] {
  const out: Crossing[] = [];
  for (let i = 1; i <= N_STEPS; i++) {
    const a = g[i - 1] >= h, b = g[i] >= h;
    if (a !== b) out.push({ t: bisect(start + (i - 1) * STEP_MS, start + i * STEP_MS, h, lat, lon), rising: b });
  }
  return out;
}
const firstRise = (c: Crossing[]) => { for (const x of c) if (x.rising) return x.t; return 0; };
const lastSet = (c: Crossing[]) => { for (let i = c.length - 1; i >= 0; i--) if (!c[i].rising) return c[i].t; return 0; };

/** Notable sun times for the local calendar day dateISO at a fixed UTC offset (minutes). */
export function dayEvents(dateISO: string, lat: number, lon: number, utcOffsetMin: number): Day {
  const [y, m, d] = parseISO(dateISO);
  const start = Date.UTC(y, m - 1, d) - utcOffsetMin * 60000;
  const g = new Float64Array(N_STEPS + 1);
  let imax = 0;
  for (let i = 0; i <= N_STEPS; i++) {
    g[i] = geometricElevationAt(start + i * STEP_MS, lat, lon);
    if (g[i] > g[imax]) imax = i;
  }

  // Solar noon: golden-section search for the maximum around the best sample.
  let a = start + Math.max(0, imax - 1) * STEP_MS, b = start + Math.min(N_STEPS, imax + 1) * STEP_MS;
  const R = (Math.sqrt(5) - 1) / 2;
  let x1 = b - R * (b - a), x2 = a + R * (b - a);
  let f1 = geometricElevationAt(x1, lat, lon), f2 = geometricElevationAt(x2, lat, lon);
  while (b - a >= 1000) {
    if (f1 < f2) { a = x1; x1 = x2; f1 = f2; x2 = a + R * (b - a); f2 = geometricElevationAt(x2, lat, lon); }
    else { b = x2; x2 = x1; f2 = f1; x1 = b - R * (b - a); f1 = geometricElevationAt(x1, lat, lon); }
  }
  const noon = Math.round((a + b) / 2);
  const np = sunPosition(new Date(noon), lat, lon);

  const rs = crossings(g, start, RISE_SET, lat, lon);
  const ev = (h: number) => crossings(g, start, h, lat, lon);
  const civil = ev(-6), naut = ev(-12), astro = ev(-18), gold = ev(6);

  // Daylight = total time above -0.833 within the day.
  let up = g[0] >= RISE_SET, since = start, lenMs = 0;
  for (const c of rs) {
    if (up) lenMs += c.t - since;
    up = c.rising; since = c.t;
  }
  if (up) lenMs += start + DAY_MS - since;

  const polar = rs.length === 0;
  return {
    dateISO: isoOf(y, m - 1, d), timeZone: tzLabel(utcOffsetMin),
    solarNoon: noon, sunrise: firstRise(rs), sunset: lastSet(rs),
    civilDawn: firstRise(civil), civilDusk: lastSet(civil),
    nauticalDawn: firstRise(naut), nauticalDusk: lastSet(naut),
    astroDawn: firstRise(astro), astroDusk: lastSet(astro),
    goldenAmEnd: firstRise(gold), goldenPmStart: lastSet(gold),
    dayLengthSec: lenMs / 1000,
    noonElevation: np.elevation, noonAzimuth: np.azimuth,
    polarDay: polar && g[0] >= RISE_SET,
    polarNight: polar && g[0] < RISE_SET,
  };
}

/** One summary row per local calendar day of year. */
export function yearDaylight(year: number, lat: number, lon: number, utcOffsetMin: number): DaySummary[] {
  const out: DaySummary[] = [];
  for (let i = 0; ; i++) {
    const t = new Date(Date.UTC(year, 0, 1 + i));
    if (t.getUTCFullYear() !== year) break;
    const d = dayEvents(isoOf(year, 0, 1 + i), lat, lon, utcOffsetMin);
    out.push({
      dateISO: d.dateISO, sunrise: d.sunrise, sunset: d.sunset, solarNoon: d.solarNoon,
      dayLengthSec: d.dayLengthSec, noonElevation: d.noonElevation, polarDay: d.polarDay, polarNight: d.polarNight,
    });
  }
  return out;
}

/** Samples every stepMin from startMs to startMs+24h inclusive. */
export function sunPath(startMs: number, lat: number, lon: number, stepMin: number): Sample[] {
  const step = Math.max(1, stepMin) * 60000;
  const out: Sample[] = [];
  for (let t = startMs; t <= startMs + DAY_MS; t += step) {
    const p = sunPosition(new Date(t), lat, lon);
    out.push({ unixMs: t, azimuth: p.azimuth, elevation: p.elevation });
  }
  return out;
}

/** One sample per day of year at local hour:minute (fixed UTC offset). */
export function analemma(year: number, lat: number, lon: number, hour: number, minute: number, utcOffsetMin: number): Sample[] {
  const out: Sample[] = [];
  for (let i = 0; ; i++) {
    const day = Date.UTC(year, 0, 1 + i);
    if (new Date(day).getUTCFullYear() !== year) break;
    const t = day + (hour * 60 + minute - utcOffsetMin) * 60000;
    const p = sunPosition(new Date(t), lat, lon);
    out.push({ unixMs: t, azimuth: p.azimuth, elevation: p.elevation });
  }
  return out;
}
