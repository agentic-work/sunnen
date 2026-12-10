// @vitest-environment happy-dom
// Weather lookups (Open-Meteo): how often they are made, what is kept, and
// what happens when the service fails.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fetchWeather, mountMotion } from './motion';
import { createStore, type AppState } from '../state';
import type { Backend } from '../types';

const DAY = 86_400_000;
const hourly = (date: string) => ({
  time: Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, '0')}:00`),
  temperature_2m: Array.from({ length: 24 }, () => 5),
  surface_pressure: Array.from({ length: 24 }, () => 1000),
  cloud_cover: Array.from({ length: 24 }, () => 10),
});
const ok = (url: string) => new Response(JSON.stringify({ hourly: hourly(/start_date=([\d-]+)/.exec(url)![1]) }));
type Fetch = typeof fetch;

describe('fetchWeather', () => {
  it('does not keep a failure: the next request for the same place and date asks again', async () => {
    const t = new Date('2021-03-01T12:00:00Z');
    const f = vi.fn<(u: string) => Promise<Response>>().mockRejectedValueOnce(new Error('offline')).mockImplementation(async (u) => ok(u));
    expect(await fetchWeather(11, 11, t, f as unknown as Fetch)).toBeNull();
    expect(await fetchWeather(11, 11, t, f as unknown as Fetch)).toMatchObject({ tempC: 5, pressureHPa: 1000 });
    expect(f).toHaveBeenCalledTimes(2);
    // A success is kept.
    expect(await fetchWeather(11, 11, t, f as unknown as Fetch)).toMatchObject({ tempC: 5 });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('does not keep an HTTP error such as 429 either', async () => {
    const t = new Date('2021-03-02T12:00:00Z');
    const f = vi.fn<(u: string) => Promise<Response>>()
      .mockResolvedValueOnce(new Response('slow down', { status: 429 })).mockImplementation(async (u) => ok(u));
    expect(await fetchWeather(12, 12, t, f as unknown as Fetch)).toBeNull();
    expect(await fetchWeather(12, 12, t, f as unknown as Fetch)).not.toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('sends the place rounded to two decimals, the precision it is cached at', async () => {
    const f = vi.fn(async (u: string) => ok(u));
    await fetchWeather(51.4779, -0.1278, new Date('2021-03-03T12:00:00Z'), f as unknown as Fetch);
    expect(f.mock.calls[0][0]).toContain('latitude=51.48&longitude=-0.13&');
    expect(f.mock.calls[0][0]).not.toContain('51.4779');
  });

  it('keeps a bounded number of days', async () => {
    const f = vi.fn(async (u: string) => ok(u));
    const first = new Date('2019-01-01T12:00:00Z');
    for (let i = 0; i < 40; i++) await fetchWeather(13, 13, new Date(first.getTime() + i * DAY), f as unknown as Fetch);
    expect(f).toHaveBeenCalledTimes(40);
    await fetchWeather(13, 13, new Date(first.getTime() + 39 * DAY), f as unknown as Fetch); // newest: still held
    expect(f).toHaveBeenCalledTimes(40);
    await fetchWeather(13, 13, first, f as unknown as Fetch); // oldest: dropped, asked again
    expect(f).toHaveBeenCalledTimes(41);
  });

  it('gives up after 10 seconds and cancels a request that a newer one replaces', async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      const hang = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
        signals.push(init!.signal!);
        init!.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
      }));
      const a = fetchWeather(14, 14, new Date('2021-03-04T12:00:00Z'), hang as unknown as Fetch);
      expect(signals[0].aborted).toBe(false);
      const b = fetchWeather(14, 14, new Date('2021-03-05T12:00:00Z'), hang as unknown as Fetch);
      expect(signals[0].aborted).toBe(true); // superseded
      expect(await a).toBeNull();
      expect(signals[1].aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(signals[1].aborted).toBe(true); // timed out
      expect(await b).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Earth in motion card: weather requests', () => {
  const T0 = Date.UTC(2020, 0, 10, 12);
  const state = (): AppState => ({
    time: new Date(T0), live: false, playing: false, speed: 3600,
    location: { lat: 21, lon: 21, name: 'X', timeZone: 'UTC' }, basemap: 'hybrid',
    showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
  });
  let f: ReturnType<typeof vi.fn<(u: string) => Promise<Response>>>;
  let el: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 1));
    f = vi.fn(async (u: string) => ok(u));
    vi.stubGlobal('fetch', f);
    el = document.createElement('div');
    document.body.append(el);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    el.remove();
  });
  const text = (id: string) => el.querySelector(`[data-testid="motion-${id}"]`)!.textContent;

  it('makes no request while a time-lapse runs, and one when it stops', async () => {
    const store = createStore(state());
    const c = mountMotion(el, { store, backend: {} as Backend, flyTo: () => {} });
    await vi.advanceTimersByTimeAsync(1500);
    expect(f).toHaveBeenCalledTimes(1);
    expect(text('temp')).toBe('5.0 °C');

    // "1 wk/s": every 250 ms render is a new calendar day.
    store.set({ playing: true, speed: 604_800 });
    for (let i = 1; i <= 60; i++) {
      store.set({ time: new Date(T0 + i * 1.75 * DAY) });
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(f).toHaveBeenCalledTimes(1);
    expect(text('temp')).toBe('—'); // the old reading is not shown against a new date
    expect(text('wsource')).toContain('paused');

    store.set({ playing: false });
    await vi.advanceTimersByTimeAsync(1500);
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[1][0]).toContain(`start_date=${new Date(T0 + 105 * DAY).toISOString().slice(0, 10)}`);
    expect(text('temp')).toBe('5.0 °C');
    c.destroy();
  });

  it('waits for the date to settle while the user steps through days', async () => {
    const store = createStore({ ...state(), location: { lat: 22, lon: 22, name: 'Y', timeZone: 'UTC' } });
    const c = mountMotion(el, { store, backend: {} as Backend, flyTo: () => {} });
    await vi.advanceTimersByTimeAsync(1500);
    expect(f).toHaveBeenCalledTimes(1);
    for (let i = 1; i <= 10; i++) {
      store.set({ time: new Date(T0 + i * DAY) }); // ten quick presses of "+1d"
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[1][0]).toContain('start_date=2020-01-20');

    // Slow playback (real time, 1 min/s) keeps the reading current.
    store.set({ playing: true, speed: 60 });
    store.set({ time: new Date(T0 + 11 * DAY) });
    await vi.advanceTimersByTimeAsync(1500);
    expect(f).toHaveBeenCalledTimes(3);
    c.destroy();
    store.set({ time: new Date(T0 + 12 * DAY) });
    await vi.advanceTimersByTimeAsync(3000);
    expect(f).toHaveBeenCalledTimes(3); // nothing after destroy
  });
});
