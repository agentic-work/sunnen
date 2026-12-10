import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackend, setTimeZoneResolver, toError } from './backend';
import { sunPosition } from './sun';

// A realistic Nominatim jsonv2 search result (trimmed), as returned for "Denver".
const DENVER_FIXTURE = [
  {
    place_id: 307434512,
    licence: 'Data © OpenStreetMap contributors, ODbL 1.0. http://osm.org/copyright',
    osm_type: 'relation',
    osm_id: 1411339,
    lat: '39.7392364',
    lon: '-104.984862',
    category: 'boundary',
    type: 'administrative',
    place_rank: 16,
    importance: 0.7543,
    addresstype: 'city',
    name: 'Denver',
    display_name: 'Denver, Colorado, United States',
    address: { city: 'Denver', state: 'Colorado', country: 'United States', country_code: 'us' },
    boundingbox: ['39.6143154', '39.9142087', '-105.1098845', '-104.5996889'],
  },
];

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, statusText: 'OK', json: async () => body } as unknown as Response;
}

const noWin = {} as unknown as Window;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setTimeZoneResolver(null);
});

describe('native routing', () => {
  it('forwards exact args to window.go.main.App and returns its result', async () => {
    const App = {
      SunAt: vi.fn(async () => ({ azimuth: 1 })),
      DayAt: vi.fn(async () => ({ dateISO: 'x' })),
      SunPath: vi.fn(async () => []),
      Analemma: vi.fn(async () => []),
      YearDaylight: vi.fn(async () => []),
      Search: vi.fn(async () => []),
      Reverse: vi.fn(async () => ({ name: 'r' })),
      TimeZoneAt: vi.fn(async () => ({ name: 'America/Denver', offsetMinutes: -360, abbrev: 'MDT' })),
      AppInfo: vi.fn(async () => ({ version: 'go', geocoderProvider: 'nominatim', go: 'go1.25' })),
    };
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const b = createBackend({ go: { main: { App } } } as unknown as Window);

    expect(await b.SunAt(1.5, -2.5, 123)).toEqual({ azimuth: 1 });
    await b.DayAt(3, 4, 5);
    await b.SunPath(6, 7, 8, 15);
    await b.Analemma(9, 10, 11);
    await b.YearDaylight(12, 13, 2026);
    await b.Search('Paris');
    await b.Reverse(14, 15);
    expect((await b.TimeZoneAt(16, 17, 18)).name).toBe('America/Denver');
    expect((await b.AppInfo()).go).toBe('go1.25');

    expect(App.SunAt).toHaveBeenCalledWith(1.5, -2.5, 123);
    expect(App.DayAt).toHaveBeenCalledWith(3, 4, 5);
    expect(App.SunPath).toHaveBeenCalledWith(6, 7, 8, 15);
    expect(App.Analemma).toHaveBeenCalledWith(9, 10, 11);
    expect(App.YearDaylight).toHaveBeenCalledWith(12, 13, 2026);
    expect(App.Search).toHaveBeenCalledWith('Paris');
    expect(App.Reverse).toHaveBeenCalledWith(14, 15);
    expect(App.TimeZoneAt).toHaveBeenCalledWith(16, 17, 18);
    expect(App.AppInfo).toHaveBeenCalledWith();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('looks bindings up at call time (late-injected window.go)', async () => {
    const win = {} as { go?: unknown };
    const b = createBackend(win as unknown as Window);
    const SunAt = vi.fn(async () => ({ azimuth: 42 }));
    win.go = { main: { App: { SunAt } } };
    expect((await b.SunAt(0, 0, 0)).azimuth).toBe(42);
    expect(SunAt).toHaveBeenCalledWith(0, 0, 0);
  });

  it('normalizes Go string rejections to Error', async () => {
    const App = { Search: vi.fn(() => Promise.reject('geocode: upstream 503')) };
    const b = createBackend({ go: { main: { App } } } as unknown as Window);
    const err = await b.Search('x').catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('geocode: upstream 503');
  });
});

describe('browser fallback: sun', () => {
  it('SunAt matches sunPosition', async () => {
    const t = Date.UTC(2026, 5, 21, 18, 0, 0);
    const s = await createBackend(noWin).SunAt(39.74, -104.99, t);
    const p = sunPosition(new Date(t), 39.74, -104.99);
    expect(s.unixMs).toBe(t);
    expect(s.azimuth).toBe(p.azimuth);
    expect(s.elevation).toBe(p.elevation);
    expect(s.declination).toBe(p.declination);
    expect(s.subsolarLat).toBe(p.subsolarLat);
    expect(s.subsolarLon).toBe(p.subsolarLon);
    expect(s.equationOfTime).toBe(p.eot);
    expect(s.obliquity).toBe(p.obliquity);
    for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true);
  });

  it('DayAt Denver 2026-06-21 uses fixed -7h and orders events', async () => {
    // 2026-06-21 23:30 at UTC-7 == 2026-06-22 06:30Z; local date must stay 06-21.
    const t = Date.UTC(2026, 5, 22, 6, 30);
    const d = await createBackend(noWin).DayAt(39.74, -104.99, t);
    expect(d.dateISO).toBe('2026-06-21');
    expect(d.timeZone).toBe('UTC-7');
    expect(d.sunrise).toBeGreaterThan(0);
    expect(d.sunrise).toBeLessThan(d.solarNoon);
    expect(d.solarNoon).toBeLessThan(d.sunset);
    // Solar noon at lon -104.99 on 06-21 is ~12:02 local (UTC-7) => ~19:02Z on the 21st.
    expect(Math.abs(d.solarNoon - Date.UTC(2026, 5, 21, 19, 0))).toBeLessThan(30 * 60_000);
  });

  it('SunPath / Analemma / YearDaylight return finite samples', async () => {
    const b = createBackend(noWin);
    const t = Date.UTC(2026, 5, 21, 18);
    const path = await b.SunPath(39.74, -104.99, t, 30);
    expect(path.length).toBeGreaterThan(10);
    expect(path.every((p) => Number.isFinite(p.unixMs + p.azimuth + p.elevation))).toBe(true);
    const ana = await b.Analemma(39.74, -104.99, t);
    expect(ana.length).toBeGreaterThanOrEqual(365);
    const year = await b.YearDaylight(39.74, -104.99, 2026);
    expect(year.length).toBe(365);
    expect(year[0].dateISO).toBe('2026-01-01');
  });
});

describe('browser fallback: TimeZoneAt', () => {
  it('uses a fixed round(lon/15)h offset named like Go (UTC%+d), clamped', async () => {
    const b = createBackend(noWin);
    expect(await b.TimeZoneAt(39.74, -104.99, 0)).toEqual({ name: 'UTC-7', offsetMinutes: -420, abbrev: 'UTC-7' });
    expect(await b.TimeZoneAt(51.5, -0.1, 0)).toEqual({ name: 'UTC+0', offsetMinutes: 0, abbrev: 'UTC+0' });
    expect((await b.TimeZoneAt(35.7, 139.7, 0)).name).toBe('UTC+9');
    expect((await b.TimeZoneAt(-15, -179.9, 0)).offsetMinutes).toBe(-12 * 60);
  });

  it('setTimeZoneResolver plugs in a smarter resolver (and falls back on failure)', async () => {
    const b = createBackend(noWin);
    setTimeZoneResolver(async (lat, lon, ms) =>
      lat > 0 ? { name: 'America/Denver', offsetMinutes: -360, abbrev: `MDT${lon}${ms}` } : null);
    expect((await b.TimeZoneAt(39.74, -104.99, 5)).abbrev).toBe('MDT-104.995');
    expect((await b.TimeZoneAt(-39, -104.99, 5)).name).toBe('UTC-7');
    // DayAt uses the resolved offset (-360 => MDT).
    const d = await b.DayAt(39.74, -104.99, Date.UTC(2026, 5, 22, 5, 30));
    expect(d.dateISO).toBe('2026-06-21');
    expect(d.timeZone).toBe('America/Denver');
  });
});

describe('browser fallback: Nominatim', () => {
  it('maps search results to Place with bbox reordered to [w,s,e,n]', async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => okResponse(DENVER_FIXTURE));
    vi.stubGlobal('fetch', fetchSpy);
    const places = await createBackend(noWin).Search('  Denver ');
    expect(places).toEqual([{
      name: 'Denver',
      displayName: 'Denver, Colorado, United States',
      lat: 39.7392364,
      lon: -104.984862,
      kind: 'city',
      country: 'United States',
      bbox: [-105.1098845, 39.6143154, -104.5996889, 39.9142087],
      timeZone: 'UTC-7',
    }]);
    const url = new URL(fetchSpy.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(url.searchParams.get('format')).toBe('jsonv2');
    expect(url.searchParams.get('limit')).toBe('8');
    expect(url.searchParams.get('q')).toBe('Denver');
    expect(fetchSpy.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('caches repeated queries', async () => {
    const fetchSpy = vi.fn(async () => okResponse(DENVER_FIXTURE));
    vi.stubGlobal('fetch', fetchSpy);
    const b = createBackend(noWin);
    await b.Search('Denver');
    await b.Search('denver');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('empty query resolves to [] without fetching', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await createBackend(noWin).Search('   ')).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Reverse maps a single jsonv2 result', async () => {
    const fetchSpy = vi.fn(async (_url: string) => okResponse(DENVER_FIXTURE[0]));
    vi.stubGlobal('fetch', fetchSpy);
    const p = await createBackend(noWin).Reverse(39.74, -104.99);
    expect(p.name).toBe('Denver');
    expect(p.bbox).toEqual([-105.1098845, 39.6143154, -104.5996889, 39.9142087]);
    const url = new URL(fetchSpy.mock.calls[0][0]);
    expect(url.pathname).toBe('/reverse');
    expect(url.searchParams.get('lat')).toBe('39.74');
    expect(url.searchParams.get('lon')).toBe('-104.99');
    expect(url.searchParams.get('format')).toBe('jsonv2');
  });

  describe('rate limit', () => {
    beforeEach(() => { vi.useFakeTimers(); });

    it('spaces requests at least 1s apart', async () => {
      const fetchSpy = vi.fn(async () => okResponse([]));
      vi.stubGlobal('fetch', fetchSpy);
      const b = createBackend(noWin);
      const p1 = b.Search('a');
      const p2 = b.Search('b');
      const p3 = b.Search('c');
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      await Promise.all([p1, p2, p3]);
    });

    it('aborts after 10s with a readable timeout error', async () => {
      vi.stubGlobal('fetch', vi.fn((_u: string, init?: RequestInit) => new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('The operation was aborted.', 'AbortError')));
      })));
      const b = createBackend(noWin);
      const p = b.Search('slow').catch((e) => e);
      await vi.advanceTimersByTimeAsync(10_000);
      const err = await p;
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toMatch(/timed out after 10s/);
    });
  });

  it('HTTP errors reject with a readable Error and are not cached', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429, statusText: 'Too Many Requests', json: async () => ({}) })
      .mockResolvedValueOnce(okResponse(DENVER_FIXTURE));
    vi.stubGlobal('fetch', fetchSpy);
    const b = createBackend(noWin);
    const err = await b.Search('Denver').catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('Nominatim search failed: HTTP 429 Too Many Requests');
    expect((await b.Search('Denver')).length).toBe(1);
  });

  it('Reverse rejects on Nominatim {error} payload', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse({ error: 'Unable to geocode' })));
    await expect(createBackend(noWin).Reverse(0, -150)).rejects.toThrow('Nominatim reverse failed: Unable to geocode');
  });

  it('network failure rejects with an Error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(createBackend(noWin).Search('x')).rejects.toThrow('Nominatim search failed: Failed to fetch');
  });
});

describe('misc', () => {
  it('AppInfo in browser mode', async () => {
    expect(await createBackend(noWin).AppInfo()).toEqual({ version: '1.2.0', build: 'browser', imageryProvider: 'gibs', imageryKey: '', geocoderProvider: 'nominatim (browser)', go: 'n/a' });
  });

  it('toError normalizes unknown rejections', () => {
    const e = new Error('x');
    expect(toError(e)).toBe(e);
    expect(toError('boom').message).toBe('boom');
    expect(toError({ message: 'obj' }).message).toBe('obj');
    expect(toError(undefined).message).toBe('Unknown backend error');
  });
});
