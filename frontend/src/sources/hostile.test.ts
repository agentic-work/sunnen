// Answers a source could send if it were broken, replaced or hostile. None of
// them may throw outside the parser, reach Date formatting with an impossible
// instant, or grow without bound.
import { describe, it, expect } from 'vitest';
import { MAX_QUAKES, parseQuakes, quakesAt, strongQuakes } from './usgs';
import { MAX_FRAMES, RAINVIEWER_TILE_HOST, parseRadarIndex } from './rainviewer';
import { createCallBudget, forecastDots, forecastGrid, forecastHour, parseForecast } from './openmeteo';
import { parseOvation } from './swpc';
import { NEXRAD_STEP_MS, hrrrFrame, nexradFrameTime, parseHrrrMeta, parseNexradMeta, stamp } from './iem';
import { imergFrameTime, isoDay, isoSeconds, overlayById, overlayTileUrl, parseDomainEnd } from './gibs';
import { MAX_TIME_MS, MIN_TIME_MS, hhmmUtc, saneTime } from './sane';

const T = Date.UTC(2026, 11, 7, 12);

describe('saneTime', () => {
  it('accepts this century only', () => {
    expect(saneTime(T)).toBe(true);
    expect(saneTime(MIN_TIME_MS)).toBe(true);
    expect(saneTime(MAX_TIME_MS)).toBe(true);
    for (const bad of [NaN, Infinity, -Infinity, 0, 1, -1, 1e17, 8.64e15 + 1, MAX_TIME_MS + 1, '5', null, undefined, {}]) {
      expect(saneTime(bad)).toBe(false);
    }
  });
  it('formats a time without ever throwing', () => {
    expect(hhmmUtc(T)).toBe('12:00 UTC');
    expect(hhmmUtc(1e300)).toBe('—');
    expect(hhmmUtc(NaN)).toBe('—');
    expect(hhmmUtc(undefined)).toBe('—');
  });
});

describe('USGS: hostile feed', () => {
  const quake = (over: Record<string, unknown>, coords: unknown[] = [10, 20, 5]) =>
    ({ id: 'q', properties: { mag: 5, place: 'somewhere', time: T, ...over }, geometry: { coordinates: coords } });

  it('drops impossible times, so drawing never throws', () => {
    const list = parseQuakes({ features: [
      quake({ time: 1e17 }), quake({ time: -1e17 }), quake({ time: 8.64e15 + 1 }), quake({ time: Infinity }),
      quake({ time: NaN }), quake({ time: 0 }), quake({ time: '1796600000000' }), quake({}),
    ] });
    expect(list).toHaveLength(1);
    expect(() => quakesAt(list, T + 1000)).not.toThrow();
  });

  it('drops impossible magnitudes and positions, and bounds depth', () => {
    const list = parseQuakes({ features: [
      quake({ mag: 1e300 }), quake({ mag: -50 }), quake({ mag: NaN }), quake({ mag: '6' }),
      quake({}, [1e9, 0, 0]), quake({}, [0, -91, 0]), quake({}, [NaN, 0, 0]), quake({}, ['0', '0']),
      quake({}, [0, 0, 1e300]), quake({}, [0, 0, -1e300]),
    ] });
    expect(list).toHaveLength(2);
    expect(list.map((q) => q.depthKm).sort((a, b) => a - b)).toEqual([-10, 1000]);
  });

  it('keeps text as text and cuts it short', () => {
    const evil = '<img src=x onerror=alert(1)>'.repeat(40);
    const [q] = parseQuakes({ features: [{ ...quake({ place: evil }), id: evil }] });
    expect(q.place.length).toBe(120);
    expect(q.id.length).toBe(40);
    // The tip is handed to the map popup with setText, never as HTML: it is
    // still the literal characters here.
    const tip = quakesAt([q], T + 1).features[0].properties.tip;
    expect(tip).toContain('<img src=x');
    const objects = parseQuakes({ features: [quake({ place: { toString: () => 'x' } })] });
    expect(objects[0].place).toBe('');
  });

  it('keeps only the newest of an absurdly long list', () => {
    const features = Array.from({ length: MAX_QUAKES + 500 }, (_, i) => quake({ time: T - i * 1000 }));
    const list = parseQuakes({ features });
    expect(list).toHaveLength(MAX_QUAKES);
    expect(list[list.length - 1].time).toBe(T);
    expect(strongQuakes(list, 9)).toEqual([]);
  });

  it('survives junk in place of features', () => {
    expect(parseQuakes({ features: [null, 1, 'x', [], {}, { properties: null }, { properties: {}, geometry: {} }] })).toEqual([]);
    for (const bad of [null, 1, 'x', [], {}, { features: 'no' }, { features: {} }]) expect(() => parseQuakes(bad)).toThrow();
  });
});

describe('RainViewer: hostile index', () => {
  const doc = (past: unknown) => ({ host: RAINVIEWER_TILE_HOST, radar: { past } });

  it('drops frames with impossible times', () => {
    const idx = parseRadarIndex(doc([
      { time: 1e300, path: '/v2/radar/a' }, { time: 1e14, path: '/v2/radar/b' }, { time: -5, path: '/v2/radar/c' },
      { time: T / 1000, path: '/v2/radar/ok' },
    ]));
    expect(idx.frames).toEqual([{ time: T, path: '/v2/radar/ok' }]);
    expect(hhmmUtc(idx.frames[0].time)).toBe('12:00 UTC');
  });

  it('refuses an index whose every frame is unusable', () => {
    expect(() => parseRadarIndex(doc([{ time: 1e300, path: '/v2/radar/a' }]))).toThrow();
    expect(() => parseRadarIndex(doc('nope'))).toThrow();
  });

  it('refuses paths that would leave the tile path or carry a query', () => {
    for (const path of ['/v2/radar/a/../../x', '/v2/radar/a?x=1', '//evil.example/v2/radar/a', '/v2/radar/a#b', '/v2/radar/' + 'a'.repeat(65), 'https://evil.example/v2/radar/a']) {
      expect(() => parseRadarIndex(doc([{ time: T / 1000, path }]))).toThrow();
    }
    for (const host of ['https://tilecache.rainviewer.com.evil.example', 'http://tilecache.rainviewer.com', 'https://tilecache.rainviewer.com/', '']) {
      expect(() => parseRadarIndex({ host, radar: { past: [{ time: T / 1000, path: '/v2/radar/a' }] } })).toThrow();
    }
  });

  it('keeps only the newest frames of a very long list', () => {
    const past = Array.from({ length: 500 }, (_, i) => ({ time: T / 1000 - i * 600, path: `/v2/radar/f${i}` }));
    const idx = parseRadarIndex(doc(past));
    expect(idx.frames).toHaveLength(MAX_FRAMES);
    expect(idx.frames[idx.frames.length - 1].time).toBe(T);
  });
});

describe('Open-Meteo: hostile answer', () => {
  const grid = forecastGrid({ zoom: 6, west: 0, south: 0, east: 0.4, north: 0.4 });
  const hours = (n: number, start = T / 1000) => Array.from({ length: n }, (_, i) => start + i * 3600);
  const answer = (time: unknown[], precipitation: unknown[]) => grid.lats.map(() => ({ hourly: { time, precipitation } }));

  it('reads a well-formed answer', () => {
    const fc = parseForecast(answer(hours(3), [0, 1.5, 3]), grid);
    expect(fc.times).toHaveLength(3);
    expect(fc.mm[0]).toEqual([0, 1.5, 3]);
  });

  it('refuses times that are not whole hours in order, or not this century', () => {
    expect(() => parseForecast(answer([T / 1000, T / 1000 + 60, T / 1000 + 7200], [0, 0, 0]), grid)).toThrow(/bad times/);
    expect(() => parseForecast(answer(hours(3).reverse(), [0, 0, 0]), grid)).toThrow(/bad times/);
    expect(() => parseForecast(answer([1e300, 1e300], [0, 0]), grid)).toThrow(/bad times/);
    expect(() => parseForecast(answer(['a', 'b'], [0, 0]), grid)).toThrow(/bad times/);
    expect(() => parseForecast(answer([null, null], [0, 0]), grid)).toThrow(/bad times/);
  });

  it('refuses far more hours than were asked for', () => {
    expect(() => parseForecast(answer(hours(5000), new Array(5000).fill(0)), grid)).toThrow(/more hours/);
  });

  it('clamps absurd amounts and ignores junk values', () => {
    const fc = parseForecast(answer(hours(6), [1e308, -4, NaN, '7', null, Infinity]), grid);
    expect(fc.mm[0]).toEqual([500, 0, 0, 0, 0, 0]);
    const dots = forecastDots(fc, 0);
    expect(dots.features[0].properties.mm).toBe(500);
    expect(dots.features[0].properties.tip).toContain('500.0 mm');
  });

  it('never asks for more than the grid ceiling, whatever the view', () => {
    for (const v of [
      { zoom: 22, west: -1e9, south: -1e9, east: 1e9, north: 1e9 }, { zoom: NaN, west: NaN, south: NaN, east: NaN, north: NaN },
      { zoom: 5, west: 170, south: -89.9, east: -170, north: 89.9 }, { zoom: 12, west: 10, south: 10, east: 10, north: 10 },
      { zoom: 3, west: Infinity, south: 0, east: 1, north: 1 },
    ]) {
      const g = forecastGrid(v);
      expect(g.lats.length).toBeGreaterThan(0);
      expect(g.lats.length).toBeLessThanOrEqual(280);
      expect(g.lats.every((x) => Math.abs(x) <= 89) && g.lons.every((x) => Math.abs(x) <= 180)).toBe(true);
    }
  });
});

describe('Open-Meteo: the daily allowance', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  };

  it('gives points back for a request that never left the computer', () => {
    const b = createCallBudget(mem(), 500);
    b.spend(264, T);
    b.refund(264, T);
    expect(b.used(T)).toBe(0);
    expect(b.allows(264, T)).toBe(true);
    b.refund(999, T);
    expect(b.used(T)).toBe(0);
  });

  it('a refund survives a restart and never crosses midnight UTC', () => {
    const s = mem();
    const b = createCallBudget(s, 500);
    b.spend(300, T);
    b.refund(100, T);
    expect(createCallBudget(s, 500).used(T)).toBe(200);
    const next = T + 86_400_000;
    b.refund(50, next);
    expect(b.used(next)).toBe(0);
  });

  it('ignores a damaged stored count', () => {
    for (const raw of ['{"day":"2026-12-07","used":-5}', '{"day":"2026-12-07","used":"9"}', '{"day":"2026-12-07","used":null}', '[]', '{"day":"2026-12-07","used":1e999}']) {
      const s = mem();
      s.setItem('sunnen.openmeteo.calls.v1', raw);
      expect(createCallBudget(s, 500).used(T)).toBe(0);
    }
  });
});

describe('time arithmetic at year and daylight-saving boundaries', () => {
  // Every frame time is an absolute instant formatted in UTC, so neither a
  // local clock change nor the turn of the year can shift a frame.
  it('stamps frames across New Year in UTC', () => {
    const lastStep = Date.UTC(2026, 11, 31, 23, 55);
    expect(stamp(lastStep)).toBe('202612312355');
    expect(stamp(lastStep + NEXRAD_STEP_MS)).toBe('202701010000');
    expect(nexradFrameTime(Date.UTC(2027, 0, 1, 0, 3), Date.UTC(2027, 0, 1, 0, 10))).toBe(Date.UTC(2027, 0, 1, 0, 0));
    expect(isoDay(Date.UTC(2026, 11, 31, 23, 59, 59))).toBe('2026-12-31');
    expect(isoDay(Date.UTC(2027, 0, 1))).toBe('2027-01-01');
    expect(isoSeconds(imergFrameTime(Date.UTC(2027, 0, 1, 0, 29), Date.UTC(2027, 0, 2))!)).toBe('2027-01-01T00:00:00Z');
    expect(isoSeconds(imergFrameTime(Date.UTC(2026, 11, 31, 23, 59), Date.UTC(2027, 0, 2))!)).toBe('2026-12-31T23:30:00Z');
  });

  it('keeps the HRRR step and the forecast hour right across a run that spans midnight and a clock change', () => {
    // US clocks go back on 2026-11-01 at 06:00 UTC (Central). A run from 03:00 UTC spans it.
    const run = Date.UTC(2026, 10, 1, 3);
    expect(hrrrFrame(Date.UTC(2026, 10, 1, 6, 7), run)).toEqual({ minute: 180, valid: Date.UTC(2026, 10, 1, 6) });
    expect(hrrrFrame(Date.UTC(2026, 10, 1, 7, 0), run)).toEqual({ minute: 240, valid: Date.UTC(2026, 10, 1, 7) });
    expect(hrrrFrame(run - 8 * 60_000, run)).toBeNull();
    expect(hrrrFrame(run + 18 * 3_600_000 + 8 * 60_000, run)).toBeNull();
    // Europe springs forward on 2027-03-28 at 01:00 UTC: 25 consecutive hours of forecast stay 25 distinct hours.
    const grid = forecastGrid({ zoom: 6, west: 0, south: 0, east: 0.4, north: 0.4 });
    const start = Date.UTC(2027, 2, 27, 13) / 1000;
    const time = Array.from({ length: 25 }, (_, i) => start + i * 3600);
    const fc = parseForecast(grid.lats.map(() => ({ hourly: { time, precipitation: time.map((_, i) => i) } })), grid);
    const seen = new Set<number>();
    for (let i = 0; i < 25; i++) seen.add(forecastHour(fc, fc.times[i] - 1)!.index);
    expect(seen.size).toBe(25);
    expect(forecastHour(fc, Date.UTC(2027, 2, 28, 1, 0, 1))).toEqual({ index: 13, valid: Date.UTC(2027, 2, 28, 2) });
  });

  it('starts a new allowance at 00:00 UTC on 1 January, not at local midnight', () => {
    const b = createCallBudget(null, 500);
    const eve = Date.UTC(2026, 11, 31, 23, 59, 59);
    b.spend(400, eve);
    expect(b.allows(200, eve)).toBe(false);
    expect(b.allows(200, eve + 1000)).toBe(true);
    expect(b.used(eve + 1000)).toBe(0);
  });
});

describe('NOAA SWPC, IEM, GIBS: hostile times', () => {
  it('refuses an aurora grid with an impossible forecast time', () => {
    const coordinates: number[][] = [];
    for (let lat = -90; lat <= 90; lat++) for (let lon = 0; lon < 360; lon++) coordinates.push([lon, lat, 0]);
    expect(() => parseOvation({ 'Forecast Time': '275760-09-13T00:00:00Z', coordinates })).toThrow();
    expect(() => parseOvation({ 'Forecast Time': '1970-01-01T00:00:00Z', coordinates })).toThrow();
    const g = parseOvation({ 'Forecast Time': '2026-12-07T12:00:00Z', 'Observation Time': 'junk', coordinates });
    expect(g.observed).toBe(g.forecast);
  });

  it('clamps aurora values and ignores cells off the grid', () => {
    const coordinates: unknown[] = [];
    for (let lat = -90; lat <= 90; lat++) for (let lon = 0; lon < 360; lon++) coordinates.push([lon, lat, lat === 70 ? 1e9 : -1e9]);
    coordinates.push([360, 0, 50], [0, 91, 50], [1.5, 2, 50], ['1', '2', '3'], null, [1, 2]);
    const g = parseOvation({ 'Forecast Time': '2026-12-07T12:00:00Z', coordinates });
    expect(g.peak).toBe(100);
    expect(Math.max(...g.value)).toBe(100);
    expect(Math.min(...g.value)).toBe(0);
  });

  it('refuses radar and model metadata with impossible times', () => {
    expect(() => parseNexradMeta({ meta: { valid: '1900-01-01T00:00:00Z' } })).toThrow();
    expect(() => parseNexradMeta({ meta: { valid: '9999-01-01T00:00:00Z' } })).toThrow();
    expect(() => parseHrrrMeta({ model_init_utc: '0001-01-01T00:00:00Z' })).toThrow();
    expect(() => parseHrrrMeta({ model_init_utc: 5 })).toThrow();
  });

  it('ignores GIBS domain ends outside this century', () => {
    expect(parseDomainEnd('<Domain>2026-12-01/9999-12-31/P1D</Domain>')).toBeNull();
    expect(parseDomainEnd('<Domain>2026-12-01/2026-12-06/P1D,1900-01-01/1900-01-02/P1D</Domain>')).toBe(Date.UTC(2026, 11, 6));
    expect(parseDomainEnd('<Domain><script>alert(1)</script></Domain>')).toBeNull();
  });

  it('writes four-digit years, so an early date cannot break a tile address', () => {
    const early = new Date(Date.UTC(2000, 0, 1));
    early.setUTCFullYear(100);
    expect(isoSeconds(early.getTime())).toBe('0100-01-01T00:00:00Z');
    expect(() => overlayTileUrl(overlayById('truecolor')!, isoDay(early.getTime()))).not.toThrow();
  });
});
