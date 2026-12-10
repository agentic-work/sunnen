// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStore, type AppState } from '../state';
import type { Backend, DaySummary } from '../types';
import { mountYearChart } from './year';

const flush = () => new Promise((r) => setTimeout(r, 0));

function fakeYear(year: number, opts: { polarNightFrom?: number } = {}): DaySummary[] {
  const out: DaySummary[] = [];
  for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86400e3) {
    const d = new Date(t);
    const iso = d.toISOString().slice(0, 10);
    const i = out.length;
    const len = (12 + 3 * Math.sin(((i - 80) / 365) * 2 * Math.PI)) * 3600;
    const noon = t + 12 * 3600e3; // 12:00 UTC
    const polarNight = opts.polarNightFrom !== undefined && i >= opts.polarNightFrom;
    out.push({
      dateISO: iso,
      sunrise: polarNight ? 0 : noon - (len / 2) * 1000,
      sunset: polarNight ? 0 : noon + (len / 2) * 1000,
      solarNoon: noon, dayLengthSec: polarNight ? 0 : len,
      noonElevation: 40, polarDay: false, polarNight,
    });
  }
  return out;
}

function setup(time = Date.UTC(2026, 9, 4, 18)) {
  const store = createStore({
    time: new Date(time), live: false, playing: false, speed: 1,
    location: { lat: 10, lon: 0, name: 'X', timeZone: 'UTC' },
    basemap: 'dark', showNight: true, showSunPath: true, showRays: true, show3D: false, globe: true,
  } as AppState);
  const YearDaylight = vi.fn(async (_lat: number, _lon: number, year: number) => fakeYear(year));
  const backend = { YearDaylight } as unknown as Backend;
  const el = document.createElement('div');
  document.body.append(el);
  const c = mountYearChart(el, { store, backend, flyTo: () => {} });
  return { store, YearDaylight, el, c };
}

describe('year chart', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { vi.restoreAllMocks(); });

  it('renders one column per day (365 / 366) with title and summary', async () => {
    const { el, store, YearDaylight } = setup();
    await flush();
    const root = el.querySelector('[data-testid="chart-year"]')!;
    expect(root).toBeTruthy();
    expect(YearDaylight).toHaveBeenCalledWith(10, 0, 2026);
    expect(root.querySelectorAll('rect.ge-chart-day').length).toBe(365);
    expect(root.textContent).toContain('Daylight · 2026');
    expect(root.textContent).toContain('Longest');
    expect(root.textContent).toContain('Shortest');
    expect(root.querySelector('svg')!.getAttribute('viewBox')).toBeTruthy();

    store.set({ time: new Date(Date.UTC(2028, 2, 1)) });
    await flush();
    expect(YearDaylight).toHaveBeenLastCalledWith(10, 0, 2028);
    expect(root.querySelectorAll('rect.ge-chart-day').length).toBe(366);
    expect(root.textContent).toContain('Daylight · 2028');
  });

  it('marks the equinoxes and solstices on their real local dates, not fixed ones', async () => {
    const { el, store } = setup();
    const dates = () => Array.from(el.querySelectorAll('line.ge-chart-event')).map((l) => l.getAttribute('data-date'));
    await flush();
    expect(dates()).toEqual(['2026-03-20', '2026-06-21', '2026-09-23', '2026-12-21']); // UTC: September equinox at 00:05 on the 23rd
    store.set({ location: { lat: 39.74, lon: -104.99, name: 'Denver', timeZone: 'America/Denver' } });
    await flush();
    expect(dates()).toEqual(['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21']);
    store.set({ location: { lat: 35.68, lon: 139.65, name: 'Tokyo', timeZone: 'Asia/Tokyo' } });
    await flush();
    expect(dates()).toEqual(['2026-03-20', '2026-06-21', '2026-09-23', '2026-12-22']);
    store.set({ location: { lat: 21.3, lon: -157.86, name: 'Honolulu', timeZone: 'Pacific/Honolulu' } });
    await flush();
    expect(dates()).toEqual(['2026-03-20', '2026-06-20', '2026-09-22', '2026-12-21']);
    expect(el.querySelectorAll('.ge-chart-event-label').length).toBe(4);
  });

  it('polar night days draw no column', async () => {
    const { el, store, YearDaylight } = setup();
    YearDaylight.mockImplementation(async (_a, _b, y) => fakeYear(y, { polarNightFrom: 300 }));
    store.set({ location: { lat: 80, lon: 0, name: 'Y', timeZone: 'UTC' } });
    await flush();
    expect(el.querySelectorAll('rect.ge-chart-day').length).toBe(300);
  });

  it('refetches only on year or location change; today marker moves without refetch', async () => {
    const { store, YearDaylight, el } = setup();
    await flush();
    expect(YearDaylight).toHaveBeenCalledTimes(1);
    const marker = () => el.querySelector('[data-testid="year-today"]')!;
    const x1 = marker().getAttribute('x1');

    store.set({ time: new Date(Date.UTC(2026, 11, 1, 6)) });
    store.set({ showNight: false });
    await flush();
    expect(YearDaylight).toHaveBeenCalledTimes(1);
    expect(marker().getAttribute('x1')).not.toBe(x1);

    store.set({ location: { lat: 11, lon: 0, name: 'Z', timeZone: 'UTC' } });
    await flush();
    expect(YearDaylight).toHaveBeenCalledTimes(2);
  });

  it('uses the location time zone for the year', async () => {
    // 2027-01-01 03:00Z: 2027 in UTC but still 2026 in Denver
    const { store, YearDaylight } = setup(Date.UTC(2027, 0, 1, 3));
    await flush();
    expect(YearDaylight).toHaveBeenLastCalledWith(10, 0, 2027);
    store.set({ location: { lat: 10, lon: 0, name: 'X', timeZone: 'America/Denver' } });
    await flush();
    expect(YearDaylight).toHaveBeenCalledTimes(2);
    expect(YearDaylight).toHaveBeenLastCalledWith(10, 0, 2026);
  });

  it('ignores stale responses', async () => {
    const { store, YearDaylight, el } = setup();
    await flush();
    let resolveSlow!: (d: DaySummary[]) => void;
    YearDaylight.mockImplementationOnce(() => new Promise((r) => { resolveSlow = r; }));
    store.set({ time: new Date(Date.UTC(2028, 5, 1)) }); // slow 2028
    store.set({ time: new Date(Date.UTC(2026, 5, 1)) }); // fast 2026
    await flush();
    resolveSlow(fakeYear(2028));
    await flush();
    expect(el.querySelectorAll('rect.ge-chart-day').length).toBe(365);
    expect(el.textContent).toContain('Daylight · 2026');
  });

  it('shows a hover tooltip with sunrise/sunset/day length', async () => {
    const { el } = setup();
    await flush();
    const svg = el.querySelector('svg')!;
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number);
    svg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: vb[2], height: vb[3], right: vb[2], bottom: vb[3], x: 0, y: 0, toJSON() {} }) as DOMRect;
    const ev = new MouseEvent('pointermove', { clientX: vb[2] / 2, clientY: vb[3] / 2, bubbles: true });
    svg.dispatchEvent(ev);
    const tip = el.querySelector('.ge-chart-tip') as HTMLElement;
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toMatch(/Sunrise\s*\d\d:\d\d/);
    expect(tip.textContent).toMatch(/Sunset\s*\d\d:\d\d/);
    expect(tip.textContent).toMatch(/\d+h \d\dm/);
    svg.dispatchEvent(new MouseEvent('pointerleave'));
    expect(tip.hidden).toBe(true);
  });

  it('destroy unsubscribes and removes DOM; late responses are ignored', async () => {
    const { store, YearDaylight, el, c } = setup();
    c.destroy();
    await flush();
    expect(el.children.length).toBe(0);
    store.set({ time: new Date(Date.UTC(2030, 0, 1)) });
    await flush();
    expect(YearDaylight).toHaveBeenCalledTimes(1);
    expect(el.children.length).toBe(0);
  });
});
