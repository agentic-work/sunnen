import { describe, it, expect } from 'vitest';
import { dayEvents, yearDaylight, sunPath, analemma, sunPosition } from './index';

const DEN = { lat: 39.7392, lon: -104.9903 };
const TROMSO = { lat: 69.6492, lon: 18.9553 };

/** local HH:MM (minutes since local midnight) for Unix ms at a fixed offset */
const localMin = (ms: number, off: number) => (((ms + off * 60000) % 86400000) + 86400000) % 86400000 / 60000;
const geo = (ms: number, lat: number, lon: number) => sunPosition(new Date(ms), lat, lon).geometricElevation;

describe('dayEvents', () => {
  it('Denver 2026-06-21 (MDT) sunrise ~05:32, sunset ~20:31', () => {
    const d = dayEvents('2026-06-21', DEN.lat, DEN.lon, -360);
    expect(d.dateISO).toBe('2026-06-21');
    expect(Math.abs(localMin(d.sunrise, -360) - (5 * 60 + 32))).toBeLessThanOrEqual(2);
    expect(Math.abs(localMin(d.sunset, -360) - (20 * 60 + 31))).toBeLessThanOrEqual(2);
    expect(d.polarDay || d.polarNight).toBe(false);
    expect(d.dayLengthSec).toBe((d.sunset - d.sunrise) / 1000);
    expect(Math.abs(d.noonElevation - 73.7)).toBeLessThan(0.05);
    // ordering
    const seq = [d.astroDawn, d.nauticalDawn, d.civilDawn, d.sunrise, d.goldenAmEnd, d.solarNoon,
      d.goldenPmStart, d.sunset, d.civilDusk, d.nauticalDusk, d.astroDusk];
    for (let i = 1; i < seq.length; i++) expect(seq[i]).toBeGreaterThan(seq[i - 1]);
  });

  it('crossings are within 0.005 deg of their thresholds; noon is the max', () => {
    const d = dayEvents('2026-03-20', DEN.lat, DEN.lon, -360);
    const checks: [number, number][] = [
      [d.sunrise, -0.833], [d.sunset, -0.833], [d.civilDawn, -6], [d.civilDusk, -6],
      [d.nauticalDawn, -12], [d.nauticalDusk, -12], [d.astroDawn, -18], [d.astroDusk, -18],
      [d.goldenAmEnd, 6], [d.goldenPmStart, 6],
    ];
    for (const [t, h] of checks) {
      expect(t).not.toBe(0);
      expect(Math.abs(geo(t, DEN.lat, DEN.lon) - h)).toBeLessThan(0.005);
    }
    const e0 = geo(d.solarNoon, DEN.lat, DEN.lon);
    for (const dt of [-60000, -5000, 5000, 60000]) expect(geo(d.solarNoon + dt, DEN.lat, DEN.lon)).toBeLessThanOrEqual(e0);
  });

  it('Tromsø 2026-12-21 is polar night', () => {
    const d = dayEvents('2026-12-21', TROMSO.lat, TROMSO.lon, 60);
    expect(d.polarNight).toBe(true);
    expect(d.polarDay).toBe(false);
    expect(d.sunrise).toBe(0);
    expect(d.sunset).toBe(0);
    expect(d.goldenAmEnd).toBe(0);
    expect(d.goldenPmStart).toBe(0);
    expect(d.dayLengthSec).toBe(0);
    expect(d.solarNoon).not.toBe(0);
    expect(d.civilDawn).not.toBe(0); // civil twilight still occurs at 69.6N
  });

  it('Tromsø 2026-06-21 is polar day', () => {
    const d = dayEvents('2026-06-21', TROMSO.lat, TROMSO.lon, 120);
    expect(d.polarDay).toBe(true);
    expect(d.polarNight).toBe(false);
    expect(d.dayLengthSec).toBe(86400);
    expect(d.sunrise).toBe(0);
    expect(d.sunset).toBe(0);
    expect(d.civilDawn).toBe(0);
  });
});

describe('yearDaylight', () => {
  it('has one row per day and matches dayEvents', () => {
    const y = yearDaylight(2028, DEN.lat, DEN.lon, -420);
    expect(y.length).toBe(366);
    expect(y[0].dateISO).toBe('2028-01-01');
    expect(y[365].dateISO).toBe('2028-12-31');
    const d = dayEvents('2028-07-04', DEN.lat, DEN.lon, -420);
    const r = y.find((x) => x.dateISO === '2028-07-04')!;
    expect(r).toEqual({
      dateISO: d.dateISO, sunrise: d.sunrise, sunset: d.sunset, solarNoon: d.solarNoon,
      dayLengthSec: d.dayLengthSec, noonElevation: d.noonElevation, polarDay: d.polarDay, polarNight: d.polarNight,
    });
    expect(yearDaylight(2026, TROMSO.lat, TROMSO.lon, 60).some((r) => r.polarNight)).toBe(true);
  });
});

describe('sunPath / analemma', () => {
  it('sunPath covers 24h inclusive', () => {
    const start = Date.UTC(2026, 5, 21, 6);
    const p = sunPath(start, DEN.lat, DEN.lon, 10);
    expect(p.length).toBe(145);
    expect(p[0].unixMs).toBe(start);
    expect(p[144].unixMs).toBe(start + 86400000);
    const s = sunPosition(new Date(p[60].unixMs), DEN.lat, DEN.lon);
    expect(p[60].azimuth).toBe(s.azimuth);
    expect(p[60].elevation).toBe(s.elevation);
  });

  it('analemma has one sample per day at the local clock time', () => {
    const a = analemma(2026, DEN.lat, DEN.lon, 12, 0, -420);
    expect(a.length).toBe(365);
    expect(a[0].unixMs).toBe(Date.UTC(2026, 0, 1, 19, 0));
    expect(a[364].unixMs).toBe(Date.UTC(2026, 11, 31, 19, 0));
    const els = a.map((s) => s.elevation);
    expect(Math.max(...els) - Math.min(...els)).toBeGreaterThan(45); // ~2x obliquity
  });
});
