// Bottom time-scrubber bar: live/play controls, speed, day slider with a
// night/twilight/day gradient, date picker, step buttons and season jumps.
import './timebar.css';
import { h, type Mount } from './component';
import type { AppState } from '../state';
import type { Day } from '../types';
import { clock, dateLabel, safeZone, zoneAbbrev } from './format';
import { seasonInstants } from '../space/astro';
import { tzOffsetMs, zonedParts, zonedToUtc, minuteOfDay } from './tztime';

export const SPEEDS: [string, number][] = [
  ['1×', 1], ['1 min/s', 60], ['10 min/s', 600], ['1 h/s', 3600],
  ['6 h/s', 21600], ['1 day/s', 86400], ['1 wk/s', 604800],
];

export const PHASE_COLORS = { night: '#0b1526', twilight: '#3b4a7a', day: '#e9a645' } as const;
type Phase = keyof typeof PHASE_COLORS;

/** In the order of seasonInstants(year). The date of each depends on the year and the zone. */
const SEASONS: { id: string; label: string; name: string }[] = [
  { id: 'mar', label: 'Mar Eq', name: 'March equinox' },
  { id: 'jun', label: 'Jun Sol', name: 'June solstice' },
  { id: 'sep', label: 'Sep Eq', name: 'September equinox' },
  { id: 'dec', label: 'Dec Sol', name: 'December solstice' },
];
/** The date box and everything behind it work for years 100 to 9999. */
const MIN_YEAR = 100;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "22 Sep 2026, 18:05 MDT" in `tz`. */
function whenLabel(unixMs: number, tz: string): string {
  const p = zonedParts(unixMs, tz);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${clock(unixMs, tz)} ${zoneAbbrev(unixMs, tz)}`;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const H_MS = 3600_000;

/** Interval test on wall minutes; either end may be missing (-1). null = no info. */
function interval(a: number, b: number): ((x: number) => boolean) | null {
  if (a >= 0 && b >= 0) return a <= b ? (x) => x >= a && x < b : (x) => x >= a || x < b;
  if (a >= 0) return (x) => x >= a;
  if (b >= 0) return (x) => x < b;
  return null;
}

/** Per-minute phase of a local day (wall-clock minutes in `tz`). */
export function dayPhases(day: Day, tz: string): Phase[] {
  const m = (t: number) => (t ? minuteOfDay(t, tz) : -1);
  const isDay = interval(m(day.sunrise), m(day.sunset));
  const isTw = interval(m(day.civilDawn), m(day.civilDusk));
  const phase = (x: number): Phase => {
    if (day.polarDay) return 'day';
    if (isDay?.(x)) return 'day';
    if (isTw) return isTw(x) ? 'twilight' : 'night';
    // No civil events: either never brighter than night, or never darker than civil twilight.
    return day.polarNight || !isDay ? 'night' : 'twilight';
  };
  return Array.from({ length: 1440 }, (_, x) => phase(x));
}

/** CSS linear-gradient for the day track (hard stops between phases). */
export function dayGradient(day: Day, tz: string): string {
  const ph = dayPhases(day, tz);
  const stops: string[] = [];
  let start = 0;
  for (let x = 1; x <= 1440; x++) {
    if (x === 1440 || ph[x] !== ph[start]) {
      const c = PHASE_COLORS[ph[start]];
      stops.push(`${c} ${((start / 1440) * 100).toFixed(3)}%`, `${c} ${((x / 1440) * 100).toFixed(3)}%`);
      start = x;
    }
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

const ICON_PLAY = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect fill="currentColor" x="6" y="4.5" width="4" height="15" rx="1"/><rect fill="currentColor" x="14" y="4.5" width="4" height="15" rx="1"/></svg>';

function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable;
}

export const mountTimebar: Mount = (el, { store, backend }) => {
  const btn = (testid: string, label: string, title: string, cls = '') =>
    h('button', { type: 'button', class: `ge-time-btn ${cls}`.trim(), 'data-testid': testid, title, 'aria-label': title }, label);

  // --- readout
  const clockEl = h('span', { class: 'ge-time-clock', 'data-testid': 'time-clock' });
  const zoneEl = h('span', { class: 'ge-time-zone', 'data-testid': 'time-zone' });
  const dateEl = h('span', { class: 'ge-time-date', 'data-testid': 'time-date' });
  const utcEl = h('span', { class: 'ge-time-utc', 'data-testid': 'time-utc' });
  const readout = h('div', { class: 'ge-time-readout' },
    h('div', { class: 'ge-time-main' }, clockEl, zoneEl),
    h('div', { class: 'ge-time-sub' }, dateEl, h('span', { class: 'ge-time-sep' }, '·'), utcEl));

  // --- controls
  const liveBtn = h('button', { type: 'button', class: 'ge-time-btn ge-time-live', 'data-testid': 'time-live', title: 'Follow the current time (L)', 'aria-pressed': 'false' },
    h('span', { class: 'ge-time-dot' }), 'LIVE');
  const playBtn = h('button', { type: 'button', class: 'ge-time-btn ge-time-play', 'data-testid': 'time-play', title: 'Play / pause (Space)', 'aria-label': 'Play', 'aria-pressed': 'false' });
  playBtn.innerHTML = ICON_PLAY;
  const speedSel = h('select', { class: 'ge-time-speed', 'data-testid': 'time-speed', title: 'Playback speed', 'aria-label': 'Playback speed' },
    ...SPEEDS.map(([l, v]) => h('option', { value: v }, l)));
  const minusDay = btn('time-minus-day', '−1d', 'Back 1 day (Shift+←)');
  const minusHour = btn('time-minus-hour', '−1h', 'Back 1 hour (←)');
  const nowBtn = btn('time-now', 'Now', 'Jump to now', 'ge-time-nowbtn');
  const plusHour = btn('time-plus-hour', '+1h', 'Forward 1 hour (→)');
  const plusDay = btn('time-plus-day', '+1d', 'Forward 1 day (Shift+→)');
  const controls = h('div', { class: 'ge-time-controls' },
    liveBtn, playBtn, speedSel,
    h('div', { class: 'ge-time-steps' }, minusDay, minusHour, nowBtn, plusHour, plusDay));

  // --- date + seasons
  const dateInput = h('input', {
    type: 'date', class: 'ge-time-dateinput', 'data-testid': 'date-input', 'aria-label': 'Date',
    min: `${pad(MIN_YEAR, 4)}-01-01`, max: '9999-12-31',
  });
  const seasonBtns = SEASONS.map((s) => btn(`time-season-${s.id}`, s.label, s.name, 'ge-time-season'));
  const datebox = h('div', { class: 'ge-time-datebox' }, dateInput, h('div', { class: 'ge-time-seasons' }, ...seasonBtns));

  // --- track
  const grad = h('div', { class: 'ge-time-grad', 'data-testid': 'time-gradient' });
  const riseMk = h('div', { class: 'ge-time-mark ge-time-mark--rise', 'data-testid': 'time-sunrise-mark', title: 'Sunrise' });
  const setMk = h('div', { class: 'ge-time-mark ge-time-mark--set', 'data-testid': 'time-sunset-mark', title: 'Sunset' });
  riseMk.hidden = setMk.hidden = true;
  const slider = h('input', { type: 'range', min: 0, max: 1439, step: 1, class: 'ge-time-slider', 'data-testid': 'time-slider', 'aria-label': 'Time of day' });
  const ticks = h('div', { class: 'ge-time-ticks' },
    ...[0, 3, 6, 9, 12, 15, 18, 21, 24].map((hh) => h('span', {
      class: `ge-time-tick${hh % 6 ? ' ge-time-tick--minor' : ''}`, style: `left:${(hh / 24) * 100}%`,
    }, hh % 6 ? '' : pad(hh))));
  const track = h('div', { class: 'ge-time-track' },
    h('div', { class: 'ge-time-rail' }, grad, riseMk, setMk), slider, ticks);

  const root = h('div', { class: 'ge-time', role: 'group', 'aria-label': 'Time controls' },
    h('div', { class: 'ge-time-top' }, readout, controls, datebox), track);
  el.append(root);

  // --- actions
  const cur = () => {
    const s = store.get();
    const tz = safeZone(s.location.timeZone);
    const t = s.time.getTime();
    return { s, tz, t, p: zonedParts(t, tz) };
  };
  const shiftDays = (n: number) => {
    const { tz, p } = cur();
    store.set({ live: false, time: new Date(zonedToUtc(p.year, p.month, p.day + n, p.hour, p.minute, tz) + p.second * 1000) });
  };
  const shiftHours = (n: number) => store.set({ live: false, time: new Date(store.get().time.getTime() + n * H_MS) });
  const goLive = () => store.set({ live: true, playing: false, time: new Date() });
  const togglePlay = () => store.set(store.get().playing ? { playing: false } : { playing: true, live: false });

  const on = <K extends keyof HTMLElementEventMap>(t: HTMLElement | Document | Window, ev: K, f: (e: HTMLElementEventMap[K]) => void) => {
    t.addEventListener(ev, f as EventListener);
    offs.push(() => t.removeEventListener(ev, f as EventListener));
  };
  const offs: (() => void)[] = [];

  on(liveBtn, 'click', goLive);
  on(playBtn, 'click', togglePlay);
  on(speedSel, 'change', () => { const v = Number(speedSel.value); if (v > 0) store.set({ speed: v }); });
  on(minusDay, 'click', () => shiftDays(-1));
  on(plusDay, 'click', () => shiftDays(1));
  on(minusHour, 'click', () => shiftHours(-1));
  on(plusHour, 'click', () => shiftHours(1));
  on(nowBtn, 'click', () => store.set({ live: false, time: new Date() }));
  // Each season button goes to the instant of that equinox or solstice in the displayed year.
  SEASONS.forEach((_se, i) => on(seasonBtns[i], 'click', () => {
    store.set({ live: false, playing: false, time: new Date(seasonInstants(cur().p.year)[i]) });
  }));

  let dragging = false;
  on(slider, 'pointerdown', () => { dragging = true; });
  const endDrag = () => { if (dragging) { dragging = false; render(store.get()); } };
  on(window, 'pointerup', endDrag);
  on(window, 'pointercancel', endDrag);
  on(slider, 'input', () => {
    const v = Math.min(1439, Math.max(0, Math.round(Number(slider.value))));
    const { tz, p } = cur();
    store.set({ live: false, playing: false, time: new Date(zonedToUtc(p.year, p.month, p.day, Math.floor(v / 60), v % 60, tz)) });
  });
  on(dateInput, 'change', () => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput.value);
    if (!m || +m[1] < MIN_YEAR) return;
    const { tz, p } = cur();
    store.set({ live: false, time: new Date(zonedToUtc(+m[1], +m[2], +m[3], p.hour, p.minute, tz) + p.second * 1000) });
  });
  on(document, 'keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); goLive(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (e.shiftKey) shiftDays(-1); else shiftHours(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (e.shiftKey) shiftDays(1); else shiftHours(1); }
  });

  // --- rendering (only touch the DOM when a value changed)
  const last: Record<string, string> = {};
  const changed = (k: string, v: string) => (last[k] === v ? false : ((last[k] = v), true));
  const text = (node: HTMLElement, k: string, v: string) => { if (changed(k, v)) node.textContent = v; };

  let daySeq = 0;
  let destroyed = false;
  const applyDay = (d: Day, tz: string) => {
    grad.style.backgroundImage = dayGradient(d, tz);
    const mark = (mk: HTMLElement, t: number) => {
      const show = !!t && !d.polarDay && !d.polarNight;
      mk.hidden = !show;
      if (show) mk.style.left = `${((minuteOfDay(t, tz) / 1440) * 100).toFixed(3)}%`;
    };
    mark(riseMk, d.sunrise);
    mark(setMk, d.sunset);
  };

  function render(s: AppState) {
    const tz = safeZone(s.location.timeZone);
    const t = s.time.getTime();
    const p = zonedParts(t, tz);
    const iso = `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;

    text(clockEl, 'clock', `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`);
    if (changed('zoneKey', `${tz}|${tzOffsetMs(t, tz)}`)) zoneEl.textContent = zoneAbbrev(t, tz);
    if (changed('dateKey', `${tz}|${iso}`)) dateEl.textContent = dateLabel(t, tz);
    if (changed('seasonKey', `${tz}|${p.year}`)) {
      const at = seasonInstants(p.year);
      SEASONS.forEach((se, i) => {
        const title = `${se.name}: ${whenLabel(at[i], tz)}`;
        seasonBtns[i].title = title;
        seasonBtns[i].setAttribute('aria-label', title);
      });
    }
    const d = s.time;
    text(utcEl, 'utc', `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`);

    if (changed('live', String(s.live))) {
      root.classList.toggle('is-live', s.live);
      liveBtn.classList.toggle('is-active', s.live);
      liveBtn.setAttribute('aria-pressed', String(s.live));
    }
    if (changed('playing', String(s.playing))) {
      root.classList.toggle('is-playing', s.playing);
      playBtn.innerHTML = s.playing ? ICON_PAUSE : ICON_PLAY;
      playBtn.setAttribute('aria-pressed', String(s.playing));
      playBtn.setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    }
    if (changed('speed', String(s.speed))) {
      const v = String(s.speed);
      if (!Array.from(speedSel.options).some((o) => o.value === v)) speedSel.append(h('option', { value: v }, `${v}×`));
      speedSel.value = v;
    }
    if (!dragging) {
      const v = String(p.hour * 60 + p.minute);
      if (slider.value !== v) slider.value = v;
    }
    if (document.activeElement !== dateInput && dateInput.value !== iso) dateInput.value = iso;

    const { lat, lon } = s.location;
    if (changed('dayKey', `${lat},${lon},${tz},${iso}`)) {
      const seq = ++daySeq;
      backend.DayAt(lat, lon, t).then((day) => {
        if (!destroyed && seq === daySeq) applyDay(day, tz);
      }).catch(() => { /* keep previous gradient */ });
    }
  }

  render(store.get());
  const unsub = store.subscribe((s) => render(s));

  return {
    destroy() {
      destroyed = true;
      unsub();
      offs.forEach((f) => f());
      root.remove();
    },
  };
};
