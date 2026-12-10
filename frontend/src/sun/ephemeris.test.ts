import { describe, it, expect } from 'vitest';
import fixture from './__fixtures__/go-reference.json';
import { sunPosition, julianDay, refraction, subsolarPoint } from './index';

type Case = (typeof fixture.cases)[number];
const FIELDS = [
  'azimuth', 'elevation', 'geometricElevation', 'declination', 'rightAscension', 'eot',
  'hourAngle', 'subsolarLat', 'subsolarLon', 'distanceAU', 'obliquity',
] as const;
// Fields that live on a circle: compare modulo 360 so 359.9999999 ~ 0.
const ANGULAR = new Set<string>(['azimuth', 'hourAngle', 'subsolarLon', 'rightAscension']);

function diff(field: string, a: number, b: number): number {
  let d = Math.abs(a - b);
  if (ANGULAR.has(field)) d = Math.min(d, Math.abs(360 - d));
  return d;
}

export function maxGoDiff(): { max: number; field: string; idx: number } {
  let max = 0, field = '', idx = -1;
  fixture.cases.forEach((c: Case, i: number) => {
    const p = sunPosition(new Date(c.unixMs), c.lat, c.lon) as unknown as Record<string, number>;
    for (const f of FIELDS) {
      const d = diff(f, p[f], (c as unknown as Record<string, number>)[f]);
      if (d > max) { max = d; field = f; idx = i; }
    }
  });
  return { max, field, idx };
}

describe('ephemeris vs Go solar.Compute fixture', () => {
  it('reports right ascension in [0, 360), like the Go library', () => {
    const ra = sunPosition(new Date('2026-10-01T12:00:00Z'), 40, 0).rightAscension;
    expect(ra).toBeGreaterThan(187.5);
    expect(ra).toBeLessThan(187.8);
    for (const c of fixture.cases) {
      expect(c.rightAscension).toBeGreaterThanOrEqual(0);
      expect(c.rightAscension).toBeLessThan(360);
      const p = sunPosition(new Date(c.unixMs), c.lat, c.lon);
      expect(p.rightAscension).toBeGreaterThanOrEqual(0);
      expect(p.rightAscension).toBeLessThan(360);
    }
  });

  it('has the fixture', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(300);
    expect(fixture.refraction.length).toBeGreaterThan(300);
  });

  it('agrees on every field within 1e-6', () => {
    const r = maxGoDiff();
    console.log(`max Go-vs-TS diff: ${r.max.toExponential(3)} (${r.field}, case ${r.idx})`);
    expect(r.max).toBeLessThan(1e-6);
  });

  it('julianDay matches', () => {
    for (const c of fixture.cases) {
      expect(Math.abs(julianDay(new Date(c.unixMs)) - c.julianDay)).toBeLessThan(1e-9);
    }
  });

  it('refraction matches', () => {
    for (const r of fixture.refraction) {
      expect(Math.abs(refraction(r.elev) - r.r)).toBeLessThan(1e-12);
    }
  });

  it('subsolarPoint matches Compute subsolar fields', () => {
    for (const c of fixture.cases.slice(0, 50)) {
      const s = subsolarPoint(new Date(c.unixMs));
      expect(Math.abs(s.lat - c.subsolarLat)).toBeLessThan(1e-6);
      expect(diff('subsolarLon', s.lon, c.subsolarLon)).toBeLessThan(1e-6);
    }
  });

  it('returns ranges as documented', () => {
    const p = sunPosition(new Date(Date.UTC(2026, 5, 21, 18)), 39.74, -104.99);
    expect(p.azimuth).toBeGreaterThanOrEqual(0);
    expect(p.azimuth).toBeLessThan(360);
    expect(p.subsolarLon).toBeGreaterThanOrEqual(-180);
    expect(p.subsolarLon).toBeLessThanOrEqual(180);
    expect(p.elevation).toBeGreaterThan(p.geometricElevation);
  });
});
