// Terminator rings and night polygons (spherical geometry around the subsolar
// point; consistent with Compute since hour angle = lon - subsolarLon).
import { subsolarPoint } from './ephemeris';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const POLE = 89.9;

const wrap = (lon: number) => {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === -180 && lon > 0 ? 180 : w;
};

/** Points of the small circle of radius rDeg around (cLat,cLon); lon unwrapped around cLon. */
function circle(cLat: number, cLon: number, rDeg: number, n: number): number[][] {
  const pc = cLat * D2R, r = rDeg * D2R;
  const sp = Math.sin(pc), cp = Math.cos(pc), sr = Math.sin(r), cr = Math.cos(r);
  const out: number[][] = new Array(n + 1);
  for (let i = 0; i < n; i++) {
    const th = (2 * Math.PI * i) / n;
    const sl = Math.max(-1, Math.min(1, sp * cr + cp * sr * Math.cos(th)));
    const lat = Math.asin(sl);
    const dl = Math.atan2(Math.sin(th) * sr * cp, cr - sp * sl);
    out[i] = [cLon + dl * R2D, lat * R2D];
  }
  out[n] = [out[0][0], out[0][1]];
  return out;
}

/**
 * Closed ring of n+1 [lon,lat] points where geometric elevation == elevDeg:
 * the small circle of radius 90+elevDeg around the antisolar point.
 */
export function terminatorRing(date: Date, elevDeg: number, n: number): number[][] {
  const s = subsolarPoint(date);
  const ring = circle(-s.lat, wrap(s.lon + 180), 90 + elevDeg, n);
  for (const p of ring) p[0] = wrap(p[0]);
  ring[n] = [ring[0][0], ring[0][1]];
  return ring;
}

function signedArea(ring: number[][]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return a; // > 0 for counter-clockwise
}
function orient(ring: number[][], ccw: boolean): number[][] {
  return (signedArea(ring) > 0) === ccw ? ring : ring.reverse();
}

/** Sutherland–Hodgman clip of a closed ring against lon <= x (keepLeft) or lon >= x. */
function clip(ring: number[][], x: number, keepLeft: boolean, shift: number): number[][] {
  const inside = (p: number[]) => (keepLeft ? p[0] <= x : p[0] >= x);
  const out: number[][] = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push([a[0] + shift, a[1]]);
    if (ia !== ib) {
      const t = (x - a[0]) / (b[0] - a[0]);
      out.push([x + shift, a[1] + t * (b[1] - a[1])]);
    }
  }
  if (out.length) out.push([out[0][0], out[0][1]]);
  return out;
}

/** Split an unwrapped closed ring at the antimeridian into rings with lon in [-180,180]. */
function splitRing(ring: number[][]): number[][][] {
  let lo = Infinity, hi = -Infinity;
  for (const p of ring) { if (p[0] < lo) lo = p[0]; if (p[0] > hi) hi = p[0]; }
  let parts: number[][][];
  if (hi > 180) parts = [clip(ring, 180, true, 0), clip(ring, 180, false, -360)];
  else if (lo < -180) parts = [clip(ring, -180, false, 0), clip(ring, -180, true, 360)];
  else parts = [ring];
  for (const r of parts) for (const p of r) p[1] = Math.max(-POLE, Math.min(POLE, p[1]));
  return parts.filter((r) => r.length >= 4);
}

/**
 * MultiPolygon coordinates covering every point with geometric elevation < elevDeg.
 * Exterior rings are CCW, holes CW (consistent winding for MapLibre ring classification).
 */
export function nightPolygons(date: Date, elevDeg: number, n: number): number[][][][] {
  const s = subsolarPoint(date);
  const dec = s.lat, h = elevDeg;
  const ad = Math.abs(dec);

  // Night cap (radius 90+h around antisolar point) contains both poles: world minus day cap.
  if (h > 0 && ad < h) {
    const world = [[-180, -POLE], [180, -POLE], [180, POLE], [-180, POLE], [-180, -POLE]];
    const holes = splitRing(circle(dec, s.lon, 90 - h, n)).map((r) => orient(r, false));
    return [[world, ...holes]];
  }

  // Night cap contains exactly one pole: sweep longitude, one boundary latitude per meridian.
  if (ad > -h) {
    const sg = dec >= 0 ? 1 : -1; // night pole is at -sg
    const sd = Math.sin(dec * D2R), cd = Math.cos(dec * D2R), sh = Math.sin(h * D2R);
    const A = Math.abs(sd);
    const ring: number[][] = new Array(n + 4);
    for (let i = 0; i <= n; i++) {
      const lon = -180 + (360 * i) / n;
      const B = cd * Math.cos((lon - s.lon) * D2R);
      const R = Math.sqrt(A * A + B * B);
      const q = Math.max(-1, Math.min(1, sh / R));
      // Solve A sin(sg*phi) + B cos(phi) = sin h on the branch rising from the night pole.
      const lat = sg * (Math.asin(q) - Math.atan2(B, A)) * R2D;
      ring[i] = [lon, Math.max(-POLE, Math.min(POLE, lat))];
    }
    ring[n + 1] = [180, -sg * POLE];
    ring[n + 2] = [-180, -sg * POLE];
    ring[n + 3] = [ring[0][0], ring[0][1]];
    return [[orient(ring, true)]];
  }

  // Night cap contains no pole: small circle, split at the antimeridian.
  const ring = circle(-dec, wrap(s.lon + 180), 90 + h, n);
  return splitRing(ring).map((r) => [orient(r, true)]);
}
