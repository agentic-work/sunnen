// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStore } from '../state';
import type { Backend, Sample } from '../types';
import { mountAnalemmaChart, analemmaKey } from './analemma';

const DENVER = { lat: 39.7392, lon: -104.9903, name: 'Denver', timeZone: 'America/Denver' };
const NOW = new Date(Date.UTC(2026, 9, 4, 18, 30)); // 12:30 MDT, 4 Oct 2026

/** 365 synthetic figure-8 samples, one per day of 2026 at 19:00Z. */
function figure8(year = 2026, n = 365): Sample[] {
  return Array.from({ length: n }, (_, i) => ({
    unixMs: Date.UTC(year, 0, 1 + i, 19, 0),
    azimuth: 180 + 8 * Math.sin((4 * Math.PI * i) / 365),
    elevation: 50 + 23 * Math.sin((2 * Math.PI * (i - 80)) / 365),
  }));
}

function makeStore() {
  return createStore({
    time: NOW, live: false, playing: false, speed: 3600, location: DENVER,
    basemap: 'hybrid', showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
  });
}

function makeBackend(impl: Backend['Analemma']) {
  return { Analemma: vi.fn(impl) } as unknown as Backend & { Analemma: ReturnType<typeof vi.fn> };
}

describe('analemma chart', () => {
  let el: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    el = document.createElement('div');
    document.body.append(el);
  });
  afterEach(() => {
    vi.useRealTimers();
    el.remove();
  });

  it('puts the equinox and solstice markers on their real local dates', async () => {
    const store = makeStore();
    store.set({ location: { lat: 35.68, lon: 139.65, name: 'Tokyo', timeZone: 'Asia/Tokyo' } });
    // One sample per day at 03:00Z = 12:00 in Tokyo.
    const samples = figure8().map((s) => ({ ...s, unixMs: s.unixMs - 16 * 3600e3 }));
    const c = mountAnalemmaChart(el, { store, backend: makeBackend(async () => samples), flyTo: () => {} });
    await vi.advanceTimersByTimeAsync(300);
    expect(Array.from(el.querySelectorAll('.ge-an-marker')).map((m) => m.getAttribute('data-date')))
      .toEqual(['2026-03-20', '2026-06-21', '2026-09-23', '2026-12-22']);
    expect(el.textContent).toContain('UTC+9');
    c.destroy();
  });

  it('key buckets local clock time to 15 minutes in the location zone', () => {
    expect(analemmaKey(DENVER, NOW.getTime())).toBe('39.7392,-104.9903,2026,12:30');
    expect(analemmaKey(DENVER, NOW.getTime() + 14 * 60e3)).toBe('39.7392,-104.9903,2026,12:30');
    expect(analemmaKey(DENVER, NOW.getTime() + 15 * 60e3)).toBe('39.7392,-104.9903,2026,12:45');
  });

  it('renders 365 points, highlights today, and captions the local time', async () => {
    const store = makeStore();
    const backend = makeBackend(async () => figure8());
    const c = mountAnalemmaChart(el, { store, backend, flyTo: () => {} });
    await vi.advanceTimersByTimeAsync(300);

    const root = el.querySelector('[data-testid="chart-analemma"]')!;
    expect(root).toBeTruthy();
    expect(root.querySelector('svg')!.getAttribute('viewBox')).toBeTruthy();
    expect(root.querySelectorAll('.ge-an-pt').length).toBe(365);
    const today = root.querySelector('[data-testid="analemma-today"]')!;
    expect(today).toBeTruthy();
    expect(today.getAttribute('data-date')).toBe('2026-10-04');
    // The clock is held at one offset all year (no daylight-time jump), and the caption says which.
    expect(root.textContent).toContain('Sun at 12:30 UTC−6, every day of 2026');
    expect(root.textContent).toContain('held at UTC−6 (MDT) all year');
    expect(Array.from(root.querySelectorAll('.ge-an-marker')).map((m) => m.getAttribute('data-date')))
      .toEqual(['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21']);
    expect(root.textContent).toContain("Shape from Earth's 23.44° axial tilt and elliptical orbit");
    expect(root.querySelectorAll('.ge-an-month').length).toBe(12);
    expect(root.querySelectorAll('.ge-an-marker').length).toBe(4);

    expect(backend.Analemma).toHaveBeenCalledTimes(1);
    expect(backend.Analemma).toHaveBeenCalledWith(DENVER.lat, DENVER.lon, NOW.getTime());
    c.destroy();
  });

  it('refetches only when the key changes (debounced)', async () => {
    const store = makeStore();
    const backend = makeBackend(async () => figure8());
    const c = mountAnalemmaChart(el, { store, backend, flyTo: () => {} });
    await vi.advanceTimersByTimeAsync(300);
    expect(backend.Analemma).toHaveBeenCalledTimes(1);

    store.set({ time: new Date(NOW.getTime() + 60e3) }); // 1 minute: same bucket
    await vi.advanceTimersByTimeAsync(300);
    expect(backend.Analemma).toHaveBeenCalledTimes(1);

    store.set({ location: { ...DENVER, lat: 40, lon: -105 } });
    await vi.advanceTimersByTimeAsync(100);
    expect(backend.Analemma).toHaveBeenCalledTimes(1); // still debouncing
    await vi.advanceTimersByTimeAsync(200);
    expect(backend.Analemma).toHaveBeenCalledTimes(2);
    expect(backend.Analemma).toHaveBeenLastCalledWith(40, -105, NOW.getTime());

    store.set({ time: new Date(NOW.getTime() + 15 * 60e3) }); // next 15-min bucket
    await vi.advanceTimersByTimeAsync(300);
    expect(backend.Analemma).toHaveBeenCalledTimes(3);
    c.destroy();
  });

  it('ignores stale responses', async () => {
    const store = makeStore();
    const resolvers: ((s: Sample[]) => void)[] = [];
    const backend = makeBackend(() => new Promise<Sample[]>((r) => resolvers.push(r)));
    const c = mountAnalemmaChart(el, { store, backend, flyTo: () => {} });
    await vi.advanceTimersByTimeAsync(300);
    store.set({ location: { ...DENVER, lat: 10 } });
    await vi.advanceTimersByTimeAsync(300);
    expect(resolvers.length).toBe(2);

    resolvers[1](figure8());
    await vi.advanceTimersByTimeAsync(0);
    resolvers[0](figure8(2026, 10)); // late, stale
    await vi.advanceTimersByTimeAsync(0);
    expect(el.querySelectorAll('.ge-an-pt').length).toBe(365);
    c.destroy();
  });

  it('destroy cleans up DOM, timers and subscriptions', async () => {
    const store = makeStore();
    let resolve!: (s: Sample[]) => void;
    const backend = makeBackend(() => new Promise<Sample[]>((r) => { resolve = r; }));
    const c = mountAnalemmaChart(el, { store, backend, flyTo: () => {} });
    await vi.advanceTimersByTimeAsync(300);
    expect(backend.Analemma).toHaveBeenCalledTimes(1);

    c.destroy();
    expect(el.childElementCount).toBe(0);
    store.set({ location: { ...DENVER, lat: 1 } });
    await vi.advanceTimersByTimeAsync(500);
    expect(backend.Analemma).toHaveBeenCalledTimes(1);
    resolve(figure8());
    await vi.advanceTimersByTimeAsync(0);
    expect(el.childElementCount).toBe(0);
  });
});
