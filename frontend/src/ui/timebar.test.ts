// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStore, type AppState } from '../state';
import type { Backend, Day } from '../types';
import { mountTimebar, dayGradient, dayPhases, PHASE_COLORS } from './timebar';
import { seasons } from '../space/astro';

const DEN = 'America/Denver';
const H = 3600_000;

function mkDay(p: Partial<Day> = {}): Day {
  return {
    dateISO: '2026-07-15', timeZone: DEN, solarNoon: Date.UTC(2026, 6, 15, 19, 7),
    civilDawn: Date.UTC(2026, 6, 15, 11, 10), sunrise: Date.UTC(2026, 6, 15, 11, 42), // 05:10 / 05:42 MDT
    sunset: Date.UTC(2026, 6, 16, 2, 28), civilDusk: Date.UTC(2026, 6, 16, 3, 0), // 20:28 / 21:00 MDT
    nauticalDawn: 0, nauticalDusk: 0, astroDawn: 0, astroDusk: 0, goldenAmEnd: 0, goldenPmStart: 0,
    dayLengthSec: 14.8 * 3600, noonElevation: 73, noonAzimuth: 180, polarDay: false, polarNight: false, ...p,
  };
}

function mkStore(p: Partial<AppState> = {}) {
  return createStore({
    time: new Date(Date.UTC(2026, 6, 15, 18, 0)), // 12:00 MDT
    live: false, playing: false, speed: 3600,
    location: { lat: 39.7392, lon: -104.9903, name: 'Denver', timeZone: DEN }, basemap: 'dark',
    showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun', ...p,
  });
}

let el: HTMLElement;
let store: ReturnType<typeof mkStore>;
let DayAt: ReturnType<typeof vi.fn>;
let comp: { destroy(): void };
const q = <T extends HTMLElement>(id: string) => el.querySelector(`[data-testid="${id}"]`) as T;
const flush = () => new Promise((r) => setTimeout(r, 0));
const key = (k: string, o: KeyboardEventInit = {}, target: EventTarget = document) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));

function mount(p: Partial<AppState> = {}) {
  store = mkStore(p);
  DayAt = vi.fn(async () => mkDay());
  el = document.createElement('div');
  document.body.append(el);
  comp = mountTimebar(el, { store, backend: { DayAt } as unknown as Backend, flyTo: vi.fn() });
}

beforeEach(() => mount());
afterEach(() => { comp.destroy(); el.remove(); });

describe('timebar display', () => {
  it('shows local time, zone, date and UTC', () => {
    expect(q('time-clock').textContent).toBe('12:00:00');
    expect(q('time-zone').textContent).toBe('MDT');
    expect(q('time-date').textContent).toBe('Wed, 15 Jul 2026');
    expect(q('time-utc').textContent).toBe('18:00:00 UTC');
    expect(q<HTMLInputElement>('time-slider').value).toBe('720');
    expect(q<HTMLInputElement>('date-input').value).toBe('2026-07-15');
    store.set({ time: new Date(Date.UTC(2026, 11, 1, 19, 34, 5)) });
    expect(q('time-clock').textContent).toBe('12:34:05');
    expect(q('time-zone').textContent).toBe('MST');
  });
});

describe('live / play / speed', () => {
  it('LIVE sets live, stops play, reflects state', () => {
    store.set({ playing: true });
    q('time-live').click();
    const s = store.get();
    expect(s.live).toBe(true);
    expect(s.playing).toBe(false);
    expect(Math.abs(s.time.getTime() - Date.now())).toBeLessThan(1000);
    expect(q('time-live').classList.contains('is-active')).toBe(true);
    expect(q('time-live').getAttribute('aria-pressed')).toBe('true');
    store.set({ live: false });
    expect(q('time-live').classList.contains('is-active')).toBe(false);
  });

  it('play toggles and disables live', () => {
    store.set({ live: true });
    q('time-play').click();
    expect(store.get()).toMatchObject({ playing: true, live: false });
    expect(q('time-play').getAttribute('aria-label')).toBe('Pause');
    q('time-play').click();
    expect(store.get().playing).toBe(false);
    expect(q('time-play').getAttribute('aria-label')).toBe('Play');
  });

  it('speed select is bound to store.speed', () => {
    const sel = q<HTMLSelectElement>('time-speed');
    expect(sel.value).toBe('3600');
    expect(Array.from(sel.options).map((o) => Number(o.value))).toEqual([1, 60, 600, 3600, 21600, 86400, 604800]);
    sel.value = '86400';
    sel.dispatchEvent(new Event('change'));
    expect(store.get().speed).toBe(86400);
    store.set({ speed: 600 });
    expect(sel.value).toBe('600');
  });
});

describe('slider / date input', () => {
  it('slider sets the Denver local minute of the selected day', () => {
    store.set({ playing: true });
    const sl = q<HTMLInputElement>('time-slider');
    sl.value = '390'; // 06:30 MDT
    sl.dispatchEvent(new Event('input'));
    expect(store.get().time.getTime()).toBe(Date.UTC(2026, 6, 15, 12, 30));
    expect(store.get()).toMatchObject({ live: false, playing: false });
  });

  it('slider on DST day (2026-03-08) maps across the gap', () => {
    store.set({ time: new Date(Date.UTC(2026, 2, 8, 19)) }); // 13:00 MDT
    const sl = q<HTMLInputElement>('time-slider');
    sl.value = '60'; // 01:00 MST
    sl.dispatchEvent(new Event('input'));
    expect(store.get().time.getTime()).toBe(Date.UTC(2026, 2, 8, 8, 0));
    sl.value = '180'; // 03:00 MDT
    sl.dispatchEvent(new Event('input'));
    expect(store.get().time.getTime()).toBe(Date.UTC(2026, 2, 8, 9, 0));
  });

  it('does not overwrite slider while dragging', () => {
    const sl = q<HTMLInputElement>('time-slider');
    sl.dispatchEvent(new Event('pointerdown'));
    store.set({ time: new Date(Date.UTC(2026, 6, 15, 20, 0)) });
    expect(sl.value).toBe('720');
    window.dispatchEvent(new Event('pointerup'));
    expect(sl.value).toBe('840');
  });

  it('date input keeps local minute-of-day across DST', () => {
    store.set({ time: new Date(Date.UTC(2026, 6, 15, 18, 34)), live: true }); // 12:34 MDT
    const di = q<HTMLInputElement>('date-input');
    di.value = '2026-12-01';
    di.dispatchEvent(new Event('change'));
    expect(store.get().time.getTime()).toBe(Date.UTC(2026, 11, 1, 19, 34)); // 12:34 MST
    expect(store.get().live).toBe(false);
  });
});

describe('steps, seasons, keyboard', () => {
  it('step buttons', () => {
    const t0 = store.get().time.getTime();
    q('time-plus-hour').click();
    expect(store.get().time.getTime()).toBe(t0 + H);
    q('time-minus-hour').click();
    q('time-plus-day').click();
    expect(store.get().time.getTime()).toBe(t0 + 24 * H);
    q('time-now').click();
    expect(Math.abs(store.get().time.getTime() - Date.now())).toBeLessThan(1000);
  });

  it('season buttons jump to the real equinox and solstice of the displayed year', () => {
    const ev = seasons(2026).map((m) => m.date.getTime());
    const MIN = 60_000;
    // Known 2026 instants (UTC), to the minute.
    expect(Math.abs(ev[0] - Date.UTC(2026, 2, 20, 14, 46))).toBeLessThan(2 * MIN);
    expect(Math.abs(ev[2] - Date.UTC(2026, 8, 23, 0, 5))).toBeLessThan(2 * MIN);

    store.set({ playing: true });
    q('time-season-sep').click();
    expect(store.get().time.getTime()).toBe(ev[2]); // Sep 22 18:05 MDT, not a fixed "Sep 22" at the old clock time
    expect(store.get()).toMatchObject({ live: false, playing: false });
    q('time-season-dec').click();
    expect(store.get().time.getTime()).toBe(ev[3]);
    q('time-season-mar').click();
    expect(store.get().time.getTime()).toBe(ev[0]);
    q('time-season-jun').click();
    expect(store.get().time.getTime()).toBe(ev[1]);

    // Another displayed year: that year's events.
    store.set({ time: new Date(Date.UTC(2031, 4, 1, 12)) });
    q('time-season-sep').click();
    expect(store.get().time.getTime()).toBe(seasons(2031)[2].date.getTime());
  });

  it('season button titles give the local date of the event, which differs by zone', () => {
    expect(q('time-season-sep').title).toBe('September equinox: 22 Sep 2026, 18:05 MDT');
    expect(q('time-season-sep').getAttribute('aria-label')).toBe(q('time-season-sep').title);
    expect(q('time-season-dec').title).toContain('December solstice: 21 Dec 2026, 13:50 MST');
    store.set({ location: { lat: 35.68, lon: 139.65, name: 'Tokyo', timeZone: 'Asia/Tokyo' } });
    expect(q('time-season-sep').title).toContain('September equinox: 23 Sep 2026, 09:05');
    expect(q('time-season-dec').title).toContain('December solstice: 22 Dec 2026, 05:50');
    expect(q('time-season-mar').title).toContain('March equinox: 20 Mar 2026, 23:45');
  });

  it('the date box takes years 100 to 9999 only', () => {
    const di = q<HTMLInputElement>('date-input');
    expect(di.min).toBe('0100-01-01');
    expect(di.max).toBe('9999-12-31');
    const t0 = store.get().time.getTime();
    for (const v of ['0050-06-21', '0000-01-01', '0099-12-31']) {
      di.value = v;
      di.dispatchEvent(new Event('change', { bubbles: true }));
      expect(store.get().time.getTime(), v).toBe(t0); // Date.UTC would have turned 0050 into 1950
    }
    di.value = '0100-06-21';
    di.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.get().time.getUTCFullYear()).toBe(100);
  });

  it('keyboard shortcuts', () => {
    key(' ');
    expect(store.get().playing).toBe(true);
    key(' ');
    expect(store.get().playing).toBe(false);
    const t0 = store.get().time.getTime();
    key('ArrowRight');
    expect(store.get().time.getTime()).toBe(t0 + H);
    key('ArrowLeft');
    expect(store.get().time.getTime()).toBe(t0);
    store.set({ time: new Date(Date.UTC(2026, 2, 8, 18)) }); // Mar 8 12:00 MDT
    key('ArrowLeft', { shiftKey: true });
    expect(store.get().time.getTime()).toBe(Date.UTC(2026, 2, 7, 19)); // Mar 7 12:00 MST (23 h)
    key('l');
    expect(store.get().live).toBe(true);
  });

  it('ignores shortcuts while typing in inputs', () => {
    const t0 = store.get().time.getTime();
    key('ArrowRight', {}, q('date-input'));
    key(' ', {}, q('time-speed'));
    expect(store.get().time.getTime()).toBe(t0);
    expect(store.get().playing).toBe(false);
  });

  it('destroy removes listeners and DOM', () => {
    comp.destroy();
    key(' ');
    expect(store.get().playing).toBe(false);
    expect(el.children.length).toBe(0);
    comp = { destroy() {} };
  });
});

describe('DayAt / gradient', () => {
  it('fetches only on local date or location change', async () => {
    expect(DayAt).toHaveBeenCalledTimes(1);
    expect(DayAt).toHaveBeenLastCalledWith(39.7392, -104.9903, Date.UTC(2026, 6, 15, 18));
    store.set({ time: new Date(Date.UTC(2026, 6, 16, 5, 59)) }); // 23:59 MDT same day
    store.set({ speed: 60, playing: true });
    expect(DayAt).toHaveBeenCalledTimes(1);
    store.set({ time: new Date(Date.UTC(2026, 6, 16, 6, 0)) }); // 00:00 next day
    expect(DayAt).toHaveBeenCalledTimes(2);
    store.set({ location: { lat: 51.5, lon: 0, name: 'London', timeZone: 'Europe/London' } });
    expect(DayAt).toHaveBeenCalledTimes(3);
    store.set({ location: { lat: 51.5, lon: 0, name: 'London', timeZone: 'Europe/London' } });
    expect(DayAt).toHaveBeenCalledTimes(3);
  });

  it('renders sunrise/sunset markers after DayAt resolves', async () => {
    await flush();
    const rise = q('time-sunrise-mark');
    const set = q('time-sunset-mark');
    expect(rise.hidden).toBe(false);
    expect(rise.style.left).toBe(`${((342 / 1440) * 100).toFixed(3)}%`);
    expect(set.style.left).toBe(`${((1228 / 1440) * 100).toFixed(3)}%`);
  });

  it('dayPhases / dayGradient', () => {
    const ph = dayPhases(mkDay(), DEN);
    expect(ph[0]).toBe('night');
    expect(ph[5 * 60 + 20]).toBe('twilight');
    expect(ph[12 * 60]).toBe('day');
    expect(ph[20 * 60 + 40]).toBe('twilight');
    expect(ph[1439]).toBe('night');
    expect(dayPhases(mkDay({ polarDay: true, sunrise: 0, sunset: 0 }), DEN).every((p) => p === 'day')).toBe(true);
    expect(dayPhases(mkDay({ polarNight: true, sunrise: 0, sunset: 0, civilDawn: 0, civilDusk: 0 }), DEN)
      .every((p) => p === 'night')).toBe(true);
    // White night: sun sets but civil twilight never ends.
    const wn = dayPhases(mkDay({ civilDawn: 0, civilDusk: 0 }), DEN);
    expect(wn[0]).toBe('twilight');
    const g = dayGradient(mkDay(), DEN);
    expect(g.startsWith('linear-gradient(90deg, ')).toBe(true);
    expect(g).toContain(PHASE_COLORS.day);
    expect(g).toContain(PHASE_COLORS.twilight);
  });
});
