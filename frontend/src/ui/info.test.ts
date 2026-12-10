// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountInfo, formatEoT, shadowLength, sunStatus, localDateISO } from './info';
import { createStore, type AppState } from '../state';
import type { Backend, Sun, Day } from '../types';

const T0 = Date.UTC(2026, 9, 4, 18, 30); // 12:30 MDT in Denver

function initState(): AppState {
  return {
    time: new Date(T0), live: true, playing: false, speed: 3600,
    location: { lat: 39.7392, lon: -104.9903, name: 'Denver, Colorado', timeZone: 'America/Denver' },
    basemap: 'hybrid', showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
  };
}

function sun(p: Partial<Sun> = {}): Sun {
  return {
    unixMs: T0, azimuth: 123.44, elevation: 12.34, geometricElevation: 12.3, declination: -4.5,
    equationOfTime: 11.05, hourAngle: 0, subsolarLat: -4.5, subsolarLon: -100, distanceAU: 1.000123,
    obliquity: 23.4362, ...p,
  };
}

function day(p: Partial<Day> = {}): Day {
  return {
    dateISO: '2026-10-04', timeZone: 'America/Denver',
    solarNoon: Date.UTC(2026, 9, 4, 18, 50), sunrise: Date.UTC(2026, 9, 4, 13, 5), sunset: Date.UTC(2026, 9, 5, 0, 36),
    civilDawn: Date.UTC(2026, 9, 4, 12, 38), civilDusk: Date.UTC(2026, 9, 5, 1, 3),
    nauticalDawn: Date.UTC(2026, 9, 4, 12, 8), nauticalDusk: Date.UTC(2026, 9, 5, 1, 33),
    astroDawn: Date.UTC(2026, 9, 4, 11, 38), astroDusk: Date.UTC(2026, 9, 5, 2, 3),
    goldenAmEnd: Date.UTC(2026, 9, 4, 13, 40), goldenPmStart: Date.UTC(2026, 9, 5, 0, 0),
    dayLengthSec: 11 * 3600 + 31 * 60, noonElevation: 45.6, noonAzimuth: 180,
    polarDay: false, polarNight: false, ...p,
  };
}

function setup(be: Partial<Backend> = {}) {
  const store = createStore(initState());
  const backend = {
    SunAt: vi.fn(async () => sun()),
    DayAt: vi.fn(async () => day()),
    ...be,
  } as unknown as Backend & { SunAt: ReturnType<typeof vi.fn>; DayAt: ReturnType<typeof vi.fn> };
  const el = document.createElement('div');
  document.body.append(el);
  const comp = mountInfo(el, { store, backend, flyTo: () => {} });
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`)!.textContent;
  return { store, backend, el, comp, q };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('info helpers', () => {
  it('formats', () => {
    expect(formatEoT(11.05)).toBe('+11m 03s');
    expect(formatEoT(-3.25)).toBe('−3m 15s');
    expect(shadowLength(45)).toBe('1.00 m');
    expect(shadowLength(-1)).toBe('—');
    expect(sunStatus(3).label).toBe('Golden hour');
    // Geometric elevation, the scale the event times use: the day ends at -0.833°.
    expect(sunStatus(-0.5).key).toBe('golden');
    expect(sunStatus(-0.833).key).toBe('golden');
    expect(sunStatus(-0.84).key).toBe('civil');
    expect(sunStatus(6).key).toBe('day');
    expect(sunStatus(-6.01).key).toBe('nautical');
    expect(sunStatus(-8).key).toBe('nautical');
    expect(sunStatus(-30).label).toBe('Night');
    expect(localDateISO(Date.UTC(2026, 9, 5, 3), 'America/Denver')).toBe('2026-10-04');
  });
});

describe('mountInfo', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

  it('renders azimuth, elevation and Denver-local times', async () => {
    const { q, el } = setup();
    await flush();
    expect(q('info-location')).toContain('Denver, Colorado');
    expect(q('info-location')).toContain('39.7392° N, 104.9903° W');
    expect(q('info-azimuth')).toBe('123.4°');
    expect(q('info-elevation')).toBe('12.3°');
    expect(q('info-status')).toBe('Day');
    expect(q('info-sunrise')).toBe('07:05');
    expect(q('info-sunset')).toBe('18:36');
    expect(q('info-daylength')).toBe('11h 31m');
    expect(q('info-noon')).toBe('12:50');
    expect(el.textContent).toContain('MDT');
  });

  it('below-horizon styling', async () => {
    const { el, q } = setup({ SunAt: vi.fn(async () => sun({ elevation: -8, geometricElevation: -8.05 })) });
    await flush();
    expect(q('info-elevation')).toBe('-8.0°');
    expect(el.querySelector('[data-testid="info-elevation"]')!.classList.contains('ge-info-below')).toBe(true);
    expect(q('info-status')).toBe('Nautical twilight');
    expect(q('info-shadow-len')).toBe('—');
  });

  it('status, dial and shadow agree with the sunrise and sunset times on the same panel', async () => {
    // Sunset is listed for geometric -0.833°, where the refracted centre is at about -0.44°.
    // Two minutes before it the refracted elevation is already below 0: the Sun is still up.
    const a = setup({ SunAt: vi.fn(async () => sun({ azimuth: 270, elevation: -0.2, geometricElevation: -0.62 })) });
    await flush();
    expect(a.q('info-status')).toBe('Golden hour');
    expect(a.q('info-shadow-dir')).toBe('90.0° E');
    expect(a.q('info-shadow-len')).toBe('∞');
    expect(a.el.querySelector('.ge-info-dial')!.classList.contains('ge-info-dial-down')).toBe(false);
    a.comp.destroy();
    // Just after the listed sunset.
    const b = setup({ SunAt: vi.fn(async () => sun({ azimuth: 270, elevation: -0.47, geometricElevation: -0.86 })) });
    await flush();
    expect(b.q('info-status')).toBe('Civil twilight');
    expect(b.q('info-shadow-dir')).toBe('—');
    expect(b.q('info-shadow-len')).toBe('—');
    expect(b.el.querySelector('.ge-info-dial')!.classList.contains('ge-info-dial-down')).toBe(true);
  });

  it('polar day / polar night', async () => {
    const a = setup({ DayAt: vi.fn(async () => day({ polarDay: true, sunrise: 0, sunset: 0, dayLengthSec: 86400 })) });
    await flush();
    expect(a.q('info-daylength')).toBe('24h 00m — polar day');
    expect(a.q('info-sunrise')).toBe('—');
    a.comp.destroy();
    const b = setup({ DayAt: vi.fn(async () => day({ polarNight: true, sunrise: 0, sunset: 0, dayLengthSec: 0 })) });
    await flush();
    expect(b.q('info-daylength')).toBe('0h 00m — polar night');
  });

  it('rejected promises show em dash', async () => {
    const { q } = setup({
      SunAt: vi.fn(() => Promise.reject(new Error('x'))),
      DayAt: vi.fn(() => Promise.reject(new Error('x'))),
    });
    await flush();
    expect(q('info-azimuth')).toBe('—');
    expect(q('info-sunrise')).toBe('—');
  });

  it('throttles SunAt to ~5 calls/sec (leading + trailing)', async () => {
    const { store, backend } = setup();
    expect(backend.SunAt).toHaveBeenCalledTimes(1); // leading on mount
    for (let i = 1; i <= 100; i++) {
      store.set({ time: new Date(T0 + i * 1000) });
      await vi.advanceTimersByTimeAsync(10);
    }
    // 1000 ms of updates -> at most ~6 calls
    expect(backend.SunAt.mock.calls.length).toBeLessThanOrEqual(7);
    expect(backend.SunAt.mock.calls.length).toBeGreaterThanOrEqual(5);
    await vi.advanceTimersByTimeAsync(500);
    // trailing call carries the latest time
    const last = backend.SunAt.mock.calls.at(-1)!;
    expect(last[2]).toBe(T0 + 100 * 1000);
  });

  it('does not re-call DayAt within the same local date', async () => {
    const { store, backend } = setup();
    expect(backend.DayAt).toHaveBeenCalledTimes(1);
    store.set({ time: new Date(T0 + 3600_000) });
    store.set({ time: new Date(Date.UTC(2026, 9, 5, 5, 59)) }); // 23:59 MDT, same day
    expect(backend.DayAt).toHaveBeenCalledTimes(1);
    store.set({ time: new Date(Date.UTC(2026, 9, 5, 6, 1)) }); // 00:01 MDT next day
    expect(backend.DayAt).toHaveBeenCalledTimes(2);
    store.set({ location: { ...store.get().location, lat: 40 } });
    expect(backend.DayAt).toHaveBeenCalledTimes(3);
  });

  it('ignores stale SunAt responses', async () => {
    const resolvers: ((s: Sun) => void)[] = [];
    const { store, q } = setup({
      SunAt: vi.fn(() => new Promise<Sun>((r) => resolvers.push(r))),
    });
    await vi.advanceTimersByTimeAsync(300);
    store.set({ time: new Date(T0 + 1000) }); // second request (leading, >200ms later)
    expect(resolvers.length).toBe(2);
    resolvers[1](sun({ azimuth: 200 }));
    await flush();
    expect(q('info-azimuth')).toBe('200.0°');
    resolvers[0](sun({ azimuth: 100 })); // stale
    await flush();
    expect(q('info-azimuth')).toBe('200.0°');
  });

  it('destroy unsubscribes', async () => {
    const { store, backend, comp, el } = setup();
    comp.destroy();
    store.set({ time: new Date(T0 + 86400_000 * 3) });
    await vi.advanceTimersByTimeAsync(1000);
    expect(backend.SunAt).toHaveBeenCalledTimes(1);
    expect(backend.DayAt).toHaveBeenCalledTimes(1);
    expect(el.childElementCount).toBe(0);
  });
});
