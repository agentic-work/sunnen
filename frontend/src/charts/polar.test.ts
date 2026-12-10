// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStore, type AppState } from '../state';
import type { Backend, Sample } from '../types';
import { mountPolarChart, interpolateSample } from './polar';
import { polarXY } from './svg';

const flush = () => new Promise((r) => setTimeout(r, 0));
const STEP = 5 * 60e3;

/** Fake UTC-day path: azimuth 0→360 linearly, elevation > 0 between ~06:08 and ~17:52. */
function fakeDay(unixMs: number): Sample[] {
  const d0 = Math.floor(unixMs / 864e5) * 864e5;
  const out: Sample[] = [];
  for (let i = 0; i <= 288; i++) {
    const min = i * 5;
    out.push({ unixMs: d0 + i * STEP, azimuth: (i / 288) * 360, elevation: 60 * Math.sin((Math.PI * (min - 360)) / 720) - 1 });
  }
  return out;
}

function setup(time = Date.UTC(2026, 5, 10, 10, 2, 30)) {
  const store = createStore({
    time: new Date(time), live: false, playing: false, speed: 1,
    location: { lat: 40, lon: 0, name: 'X', timeZone: 'UTC' },
    basemap: 'dark', showNight: true, showSunPath: true, showRays: true, show3D: false, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun',
  } as AppState);
  const SunPath = vi.fn(async (_lat: number, _lon: number, t: number, _step: number) => fakeDay(t));
  const SunAt = vi.fn();
  const backend = { SunPath, SunAt } as unknown as Backend;
  const el = document.createElement('div');
  document.body.append(el);
  const c = mountPolarChart(el, { store, backend, flyTo: () => {} });
  return { store, SunPath, SunAt, el, c };
}

const num = (e: Element, a: string) => Number(e.getAttribute(a));

describe('polar chart', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('renders rings, spokes, cardinal labels, today path and two solstice refs', async () => {
    const { el, SunPath } = setup();
    await flush();
    const root = el.querySelector('[data-testid="chart-polar"]')!;
    expect(root).toBeTruthy();
    expect(root.querySelectorAll('circle.ge-chart-ring').length).toBe(2); // 30, 60 (+ horizon)
    expect(root.querySelector('circle.ge-chart-horizon')).toBeTruthy();
    expect(root.querySelectorAll('line.ge-chart-spoke').length).toBe(12);
    const cards = Array.from(root.querySelectorAll('text.ge-chart-cardinal')).map((t) => t.textContent);
    expect(cards).toEqual(['N', 'E', 'S', 'W']);
    expect(root.querySelectorAll('path.ge-chart-path').length).toBe(1);
    expect(root.querySelector('path.ge-chart-path')!.getAttribute('d')).toMatch(/^M/);
    expect(root.querySelectorAll('path.ge-chart-ref').length).toBe(2);
    expect(SunPath).toHaveBeenCalledTimes(3);
    expect(SunPath.mock.calls.every((c) => c[3] === 5)).toBe(true);
    // ref paths are June & December of the same year
    const months = SunPath.mock.calls.slice(1).map((c) => new Date(c[2]).getUTCMonth()).sort((a, b) => a - b);
    expect(months).toEqual([5, 11]);
    // hour dots 07..17 (elevation > 0 only)
    const labels = Array.from(root.querySelectorAll('text.ge-chart-hour-label')).map((t) => t.textContent);
    expect(labels).toEqual(['07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17']);
    expect(root.querySelectorAll('circle.ge-chart-hour').length).toBe(11);
  });

  it('refetches today only on local date / location change; refs only on year/location', async () => {
    const { store, SunPath } = setup();
    await flush();
    expect(SunPath).toHaveBeenCalledTimes(3);
    store.set({ time: new Date(Date.UTC(2026, 5, 10, 15)) });
    store.set({ time: new Date(Date.UTC(2026, 5, 10, 23, 59)) });
    store.set({ showRays: false });
    await flush();
    expect(SunPath).toHaveBeenCalledTimes(3);
    store.set({ time: new Date(Date.UTC(2026, 5, 11, 1)) }); // next day, same year
    await flush();
    expect(SunPath).toHaveBeenCalledTimes(4);
    store.set({ location: { lat: 41, lon: 0, name: 'Y', timeZone: 'UTC' } });
    await flush();
    expect(SunPath).toHaveBeenCalledTimes(7);
  });

  it('current sun marker = polarXY of interpolated sample; no SunAt calls', async () => {
    const t = Date.UTC(2026, 5, 10, 10, 2, 30); // halfway between 10:00 and 10:05
    const { el, SunAt, store } = setup(t);
    await flush();
    const day = fakeDay(t);
    const s = interpolateSample(day, t)!;
    const a = day[120], b = day[121];
    expect(s.azimuth).toBeCloseTo((a.azimuth + b.azimuth) / 2, 9);
    expect(s.elevation).toBeCloseTo((a.elevation + b.elevation) / 2, 9);
    const sun = el.querySelector('[data-testid="polar-sun"]')!;
    const [x, y] = polarXY(s.azimuth, s.elevation, 150);
    expect(num(sun, 'cx')).toBeCloseTo(x, 1);
    expect(num(sun, 'cy')).toBeCloseTo(y, 1);
    expect(sun.classList.contains('ge-chart-below')).toBe(false);
    // shadow points away from the sun
    const sh = el.querySelector('line.ge-chart-shadow')!;
    expect(Math.sign(num(sh, 'x2'))).toBe(-Math.sign(x));
    expect(Math.sign(num(sh, 'y2'))).toBe(-Math.sign(y));

    // moving time within the day moves the marker without refetch
    store.set({ time: new Date(Date.UTC(2026, 5, 10, 14)) });
    const s2 = interpolateSample(day, Date.UTC(2026, 5, 10, 14))!;
    const [x2, y2] = polarXY(s2.azimuth, s2.elevation, 150);
    expect(num(sun, 'cx')).toBeCloseTo(x2, 1);
    expect(num(sun, 'cy')).toBeCloseTo(y2, 1);
    expect(SunAt).not.toHaveBeenCalled();
  });

  it('below horizon: dimmed sun at the rim with label, no shadow', async () => {
    const t = Date.UTC(2026, 5, 10, 3);
    const { el } = setup(t);
    await flush();
    const s = interpolateSample(fakeDay(t), t)!;
    const sun = el.querySelector('[data-testid="polar-sun"]')!;
    const [x, y] = polarXY(s.azimuth, 0, 150);
    expect(num(sun, 'cx')).toBeCloseTo(x, 1);
    expect(num(sun, 'cy')).toBeCloseTo(y, 1);
    expect(sun.classList.contains('ge-chart-below')).toBe(true);
    expect(el.textContent).toContain('below horizon');
    expect(el.querySelector('line.ge-chart-shadow')!.getAttribute('visibility')).toBe('hidden');
  });

  it('interpolateSample wraps azimuth across north and clamps out of range', () => {
    const s: Sample[] = [
      { unixMs: 0, azimuth: 350, elevation: 10 },
      { unixMs: 100, azimuth: 10, elevation: 20 },
    ];
    expect(interpolateSample(s, 50)!.azimuth).toBeCloseTo(0, 9);
    expect(interpolateSample(s, 50)!.elevation).toBeCloseTo(15, 9);
    expect(interpolateSample(s, -5)).toBeNull();
    expect(interpolateSample(s, 101)).toBeNull();
    expect(interpolateSample([], 0)).toBeNull();
  });

  it('ignores stale responses', async () => {
    const { store, SunPath, el } = setup();
    await flush();
    let resolveSlow!: (d: Sample[]) => void;
    SunPath.mockImplementationOnce(() => new Promise((r) => { resolveSlow = r; }));
    store.set({ time: new Date(Date.UTC(2026, 5, 12, 12)) }); // slow
    store.set({ time: new Date(Date.UTC(2026, 5, 10, 12)) }); // fast
    await flush();
    const d = el.querySelector('path.ge-chart-path')!.getAttribute('d');
    resolveSlow([{ unixMs: 0, azimuth: 0, elevation: 45 }, { unixMs: 1, azimuth: 90, elevation: 45 }]);
    await flush();
    expect(el.querySelector('path.ge-chart-path')!.getAttribute('d')).toBe(d);
  });

  it('destroy unsubscribes and removes DOM', async () => {
    const { store, SunPath, el, c } = setup();
    c.destroy();
    await flush();
    expect(el.children.length).toBe(0);
    store.set({ time: new Date(Date.UTC(2027, 0, 1)) });
    await flush();
    expect(SunPath).toHaveBeenCalledTimes(3);
  });
});
