// Seasons bar for the Earth and Solar system views: the year as a track with
// the four astronomical seasons for the observer's hemisphere, the equinoxes
// and solstices, and a thumb at the displayed date. Drag to move through the
// year (keeping the time of day); "Play year" runs a week per second.
// Live readouts: which hemisphere leans toward the Sun and by how much (the
// solar declination), the noon Sun height and day length at the place.
import type { Store, AppState } from '../state';
import { sunPosition, dayEvents } from '../sun';
import { seasons } from './astro';
import { safeZone } from '../ui/format';
import { localDateISO, tzOffsetMs } from '../ui/tztime';

const DAY_MS = 86_400_000;
const WEEK_PER_SEC = 604_800;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const NORTH = ['Spring', 'Summer', 'Autumn', 'Winter'];
const SOUTH = ['Autumn', 'Winter', 'Spring', 'Summer'];
const SEASON_CLASS: Record<string, string> = { Spring: 'spring', Summer: 'summer', Autumn: 'autumn', Winter: 'winter' };

/** Season at `t` for a hemisphere, from the astronomical season boundaries. */
export function seasonAt(t: Date, south: boolean): string {
  const y = t.getUTCFullYear();
  const marks = [...seasons(y - 1).slice(3), ...seasons(y)];
  let i = 0;
  for (let k = 0; k < marks.length; k++) if (marks[k].date.getTime() <= t.getTime()) i = k;
  // marks[0] = previous Dec solstice → winter (north); then Mar, Jun, Sep, Dec.
  const idx = (i + 3) % 4;
  return (south ? SOUTH : NORTH)[idx];
}

/** Day length as "12 h 59 m of daylight", rounded to the minute as a whole (never "60 m"). */
export function daylightText(day: { dayLengthSec: number; polarDay: boolean; polarNight: boolean }): string {
  if (day.polarDay) return '24 h daylight';
  if (day.polarNight) return 'no sunrise';
  const mins = Math.round(day.dayLengthSec / 60);
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} m of daylight`;
}

export interface SeasonsBar { el: HTMLElement; destroy(): void }

export function mountSeasonsBar(store: Store): SeasonsBar {
  const root = el('div', 'ge-seasons');
  root.dataset.testid = 'seasons-bar';
  const head = el('div', 'ge-seasons-head');
  const title = el('span', 'ge-seasons-title');
  const lean = el('span', 'ge-seasons-lean');
  lean.dataset.testid = 'seasons-lean';
  const noon = el('span', 'ge-seasons-noon');
  const play = el('button', 'ge-seasons-play', '▶ Play year');
  play.type = 'button';
  play.dataset.testid = 'seasons-play';
  head.append(title, lean, noon, play);

  const track = el('div', 'ge-seasons-track');
  const bands = el('div', 'ge-seasons-bands');
  const marks = el('div', 'ge-seasons-marks');
  const months = el('div', 'ge-seasons-months');
  const thumb = el('div', 'ge-seasons-thumb');
  track.append(bands, marks, thumb);
  root.append(head, track, months);

  ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'].forEach((m, i) => {
    const s = el('span', '', m);
    s.style.left = `${((i + 0.5) / 12) * 100}%`;
    months.append(s);
  });

  let year = NaN;
  let south: boolean | null = null;
  let y0 = 0, y1 = 0;
  const frac = (ms: number) => (ms - y0) / (y1 - y0);

  function buildYear(y: number, isSouth: boolean) {
    year = y; south = isSouth;
    y0 = Date.UTC(y, 0, 1); y1 = Date.UTC(y + 1, 0, 1);
    bands.textContent = ''; marks.textContent = '';
    const ev = seasons(y);
    const names = isSouth ? SOUTH : NORTH;
    // Segments: Jan 1 → Mar eq (winter/summer), Mar → Jun, Jun → Sep, Sep → Dec, Dec → Dec 31.
    const edges = [y0, ...ev.map((e) => e.date.getTime()), y1];
    const segSeason = [names[3], names[0], names[1], names[2], names[3]];
    for (let i = 0; i < 5; i++) {
      const b = el('div', `ge-seasons-band ge-seasons-band--${SEASON_CLASS[segSeason[i]]}`);
      b.style.left = `${frac(edges[i]) * 100}%`;
      b.style.width = `${(frac(edges[i + 1]) - frac(edges[i])) * 100}%`;
      if (i > 0 && i < 4) b.textContent = segSeason[i];
      bands.append(b);
    }
    for (const e of ev) {
      const m = el('div', 'ge-seasons-mark');
      m.style.left = `${frac(e.date.getTime()) * 100}%`;
      m.title = `${e.name}: ${e.date.toUTCString()}`;
      const mon = e.date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
      m.append(el('span', '', `${mon} ${e.date.getUTCDate()}`));
      marks.append(m);
    }
  }

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  function render(s: AppState) {
    const t = s.time;
    const { lat, lon, timeZone, name } = s.location;
    const isSouth = lat < 0;
    if (t.getUTCFullYear() !== year || isSouth !== south) buildYear(t.getUTCFullYear(), isSouth);
    thumb.style.left = `${Math.max(0, Math.min(1, frac(t.getTime()))) * 100}%`;

    const season = seasonAt(t, isSouth);
    title.textContent = `${year} · ${isSouth ? 'Southern' : 'Northern'} ${season.toLowerCase()}`;
    const dec = sunPosition(t, lat, lon).declination;
    lean.textContent = Math.abs(dec) < 0.05
      ? 'Neither hemisphere leans toward the Sun (equinox)'
      : `${dec > 0 ? 'North' : 'South'} leans toward the Sun by ${Math.abs(dec).toFixed(1)}°`;

    const tz = safeZone(timeZone);
    const day = dayEvents(localDateISO(t.getTime(), tz), lat, lon, tzOffsetMs(t.getTime(), tz) / 60_000);
    const place = name.split(',')[0];
    noon.textContent = `${place}: noon Sun ${day.noonElevation.toFixed(1)}° high · ${daylightText(day)}`;

    const playingYear = s.playing && s.speed === WEEK_PER_SEC;
    play.textContent = playingYear ? '❚❚ Pause' : '▶ Play year';
    play.classList.toggle('is-active', playingYear);
  }
  const schedule = (s: AppState) => {
    const now = Date.now();
    if (now - last >= 120) { last = now; render(s); return; }
    if (!timer) timer = setTimeout(() => { timer = null; last = Date.now(); render(store.get()); }, 120);
  };

  play.addEventListener('click', () => {
    const s = store.get();
    if (s.playing && s.speed === WEEK_PER_SEC) store.set({ playing: false });
    else store.set({ live: false, playing: true, speed: WEEK_PER_SEC });
  });

  // Drag along the track: same time of day, different date.
  let dragging = false;
  const seek = (clientX: number) => {
    const r = track.getBoundingClientRect();
    const f = Math.max(0, Math.min(0.99999, (clientX - r.left) / r.width));
    const cur = store.get().time.getTime();
    const tod = ((cur % DAY_MS) + DAY_MS) % DAY_MS;
    const dayStart = y0 + Math.floor((f * (y1 - y0)) / DAY_MS) * DAY_MS;
    store.set({ time: new Date(dayStart + tod), live: false, playing: false });
  };
  const onDown = (e: PointerEvent) => { dragging = true; try { track.setPointerCapture(e.pointerId); } catch { /* synthetic */ } seek(e.clientX); };
  const onMove = (e: PointerEvent) => { if (dragging) seek(e.clientX); };
  const onUp = () => { dragging = false; };
  track.addEventListener('pointerdown', onDown);
  track.addEventListener('pointermove', onMove);
  track.addEventListener('pointerup', onUp);
  track.addEventListener('pointercancel', onUp);

  render(store.get());
  const unsub = store.subscribe((s, p) => { if (s.time !== p.time || s.location !== p.location || s.playing !== p.playing || s.speed !== p.speed) schedule(s); });
  return {
    el: root,
    destroy() { unsub(); if (timer) clearTimeout(timer); root.remove(); },
  };
}
