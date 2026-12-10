import { describe, it, expect } from 'vitest';
import { destination, distance, bearing, circle, metersPerPixel, polarToGround, wrapLon } from './geodesy';

const LONDON = { lat: 51.5074, lon: -0.1278 };
const PARIS = { lat: 48.8566, lon: 2.3522 };

describe('geodesy', () => {
  it('London→Paris is ≈343.5 km and destination() reproduces Paris from bearing/distance', () => {
    const d = distance(LONDON.lat, LONDON.lon, PARIS.lat, PARIS.lon);
    expect(d / 1000).toBeCloseTo(343.5, 0);
    const b = bearing(LONDON.lat, LONDON.lon, PARIS.lat, PARIS.lon);
    const [lon, lat] = destination(LONDON.lat, LONDON.lon, b, d);
    expect(lat).toBeCloseTo(PARIS.lat, 6);
    expect(lon).toBeCloseTo(PARIS.lon, 6);
  });

  it('destination round-trips (out and back along reverse bearing)', () => {
    for (const [lat, lon, brg, dist] of [[10, 20, 45, 1e5], [-33.9, 151.2, 200, 5e4], [70, 179.9, 90, 2e4]]) {
      const [lon2, lat2] = destination(lat, lon, brg, dist);
      expect(distance(lat, lon, lat2, lon2)).toBeCloseTo(dist, 3);
      const back = bearing(lat2, lon2, lat, lon);
      const [lon3, lat3] = destination(lat2, lon2, back, dist);
      expect(lat3).toBeCloseTo(lat, 6);
      expect(wrapLon(lon3 - lon)).toBeCloseTo(0, 6);
    }
  });

  it('destination due north moves only latitude', () => {
    const [lon, lat] = destination(0, 0, 0, 111195.08);
    expect(lat).toBeCloseTo(1, 4);
    expect(lon).toBeCloseTo(0, 9);
  });

  it('circle is closed and every point is at the radius', () => {
    const ring = circle(39.7, -105, 1000, 36);
    expect(ring).toHaveLength(37);
    expect(ring[0]).toEqual(ring[36]);
    for (const [lon, lat] of ring) expect(distance(39.7, -105, lat, lon)).toBeCloseTo(1000, 3);
  });

  it('metersPerPixel matches the web-mercator scale and halves per zoom level', () => {
    expect(metersPerPixel(0, 0)).toBeCloseTo((2 * Math.PI * 6371008.8) / 512, 3);
    expect(metersPerPixel(45, 10) / metersPerPixel(45, 11)).toBeCloseTo(2, 9);
    expect(metersPerPixel(60, 5) / metersPerPixel(0, 5)).toBeCloseTo(0.5, 9);
  });

  it('polarToGround: zenith → centre, horizon → radius at bearing=azimuth', () => {
    const o = { lat: 39.74, lon: -104.99 };
    const [zl, zt] = polarToGround(o.lat, o.lon, 123, 90, 5000);
    expect(distance(o.lat, o.lon, zt, zl)).toBeCloseTo(0, 6);
    const [hl, ht] = polarToGround(o.lat, o.lon, 123, 0, 5000);
    expect(distance(o.lat, o.lon, ht, hl)).toBeCloseTo(5000, 3);
    expect(bearing(o.lat, o.lon, ht, hl)).toBeCloseTo(123, 4);
    const [ml, mt] = polarToGround(o.lat, o.lon, 200, 45, 5000);
    expect(distance(o.lat, o.lon, mt, ml)).toBeCloseTo(2500, 3);
  });
});
