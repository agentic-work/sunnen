import { describe, it, expect } from 'vitest';
import { terminatorRing, nightPolygons, sunPosition } from './index';

const SOLSTICE = new Date(Date.UTC(2026, 5, 21, 8, 24));
const DEC_SOLSTICE = new Date(Date.UTC(2026, 11, 21, 20, 50));
const EQUINOX = new Date(Date.UTC(2026, 2, 20, 14, 46));
const DATES: [string, Date][] = [['June solstice', SOLSTICE], ['December solstice', DEC_SOLSTICE], ['equinox', EQUINOX]];
const ELEVS = [0, -6, -12, -18];

function inRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inMulti(x: number, y: number, mp: number[][][][]): boolean {
  for (const poly of mp) {
    if (!inRing(x, y, poly[0])) continue;
    let hole = false;
    for (let k = 1; k < poly.length; k++) if (inRing(x, y, poly[k])) hole = true;
    if (!hole) return true;
  }
  return false;
}

describe('terminatorRing', () => {
  for (const [name, d] of DATES) {
    for (const h of ELEVS) {
      it(`${name} h=${h}: closed, lon in range, on threshold`, () => {
        const r = terminatorRing(d, h, 360);
        expect(r.length).toBe(361);
        expect(r[0]).toEqual(r[360]);
        for (const [lon, lat] of r) {
          expect(lon).toBeGreaterThanOrEqual(-180);
          expect(lon).toBeLessThanOrEqual(180);
          expect(Math.abs(sunPosition(d, lat, lon).geometricElevation - h)).toBeLessThan(0.05);
        }
      });
    }
  }
});

describe('nightPolygons', () => {
  for (const [name, d] of DATES) {
    for (const h of ELEVS) {
      it(`${name} h=${h}: >=99.5% point-in-polygon agreement on a 3° grid`, () => {
        const mp = nightPolygons(d, h, 360);
        for (const poly of mp) for (const ring of poly) {
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          for (const [lon, lat] of ring) {
            expect(lon).toBeGreaterThanOrEqual(-180);
            expect(lon).toBeLessThanOrEqual(180);
            expect(Math.abs(lat)).toBeLessThanOrEqual(90);
          }
        }
        let ok = 0, n = 0;
        for (let lat = -88.5; lat < 90; lat += 3) {
          for (let lon = -178.5; lon < 180; lon += 3) {
            const night = sunPosition(d, lat, lon).geometricElevation < h;
            if (night === inMulti(lon, lat, mp)) ok++;
            n++;
          }
        }
        expect(ok / n).toBeGreaterThanOrEqual(0.995);
      });
    }
  }

  it('handles declination ~0 (exact equinox instant) without NaN', () => {
    // Search for the instant where declination is nearest zero.
    let lo = Date.UTC(2026, 2, 20, 0), hi = Date.UTC(2026, 2, 21, 0);
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (sunPosition(new Date(mid), 0, 0).declination < 0) lo = mid; else hi = mid;
    }
    for (const t of [lo, hi]) {
      for (const h of ELEVS) {
        const mp = nightPolygons(new Date(t), h, 360);
        expect(mp.length).toBeGreaterThan(0);
        for (const poly of mp) for (const ring of poly) for (const p of ring) {
          expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
        }
        // A point at local midnight on the equator is night; local noon is day.
        const ss = sunPosition(new Date(t), 0, 0);
        const anti = ss.subsolarLon > 0 ? ss.subsolarLon - 180 : ss.subsolarLon + 180;
        expect(inMulti(anti, 0, mp)).toBe(true);
        expect(inMulti(ss.subsolarLon, 0, mp)).toBe(false);
      }
    }
  });

  it('is fast: n=360 under 0.5 ms', () => {
    const base = SOLSTICE.getTime();
    for (let i = 0; i < 200; i++) nightPolygons(new Date(base + i * 6e5), -6, 360);
    const N = 500;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      nightPolygons(new Date(base + i * 6e5), (i % 4) * -6, 360);
    }
    const per = (performance.now() - t0) / N;
    console.log(`nightPolygons n=360: ${(per * 1000).toFixed(1)} µs/call`);
    expect(per).toBeLessThan(0.5);
  });
});
