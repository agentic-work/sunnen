// "Daylight over the year" chart: sunrise→sunset band per day in local clock time.
import './charts.css';
import { h, type Mount } from '../ui/component';
import type { DaySummary } from '../types';
import { clock, duration } from '../ui/format';
import { localDateISO } from '../ui/tztime';
import { seasonInstants } from '../space/astro';
import { utcMs } from '../utc';
import { svgEl, setAttrs, polyline, uniqueId, zoneParts, MONTHS, shortDate, fmt, type ZoneParts } from './svg';

const W = 720;
const H = 300;
const M = { l: 42, r: 42, t: 22, b: 26 };
const PW = W - M.l - M.r;
const PH = H - M.t - M.b;
const DAY = 864e5;

/** Labels for seasonInstants(year): March, June, September, December. */
const EVENT_LABELS = ['Equinox', 'Solstice', 'Equinox', 'Solstice'];

export function daysInYear(y: number): number {
  return Math.round((utcMs(y + 1, 0, 1) - utcMs(y, 0, 1)) / DAY);
}

/** 0-based day of year of "YYYY-MM-DD" relative to Jan 1 of `year`. */
export function dayIndex(dateISO: string, year: number): number {
  const [y, m, d] = dateISO.split('-').map(Number);
  return Math.round((utcMs(y, m - 1, d) - utcMs(year, 0, 1)) / DAY);
}

const yOf = (hour: number) => M.t + PH * (1 - hour / 24);

export const mountYearChart: Mount = (el, { store, backend }) => {
  const gradId = uniqueId('ge-year-grad');
  const title = h('div', { class: 'ge-chart-title' });
  const summary = h('div', { class: 'ge-chart-summary' });
  const status = h('div', { class: 'ge-chart-status' });
  const tip = h('div', { class: 'ge-chart-tip' });
  tip.hidden = true;

  const svg = svgEl('svg', {
    class: 'ge-chart-svg', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet',
    role: 'img', 'aria-label': 'Daylight over the year',
  });
  const defs = svgEl('defs', {},
    svgEl('linearGradient', { id: gradId, x1: 0, y1: M.t + PH, x2: 0, y2: M.t, gradientUnits: 'userSpaceOnUse' },
      svgEl('stop', { offset: '0', 'stop-color': '#b45309' }),
      svgEl('stop', { offset: '0.3', 'stop-color': '#f59e0b' }),
      svgEl('stop', { offset: '0.5', 'stop-color': '#ffd166' }),
      svgEl('stop', { offset: '0.7', 'stop-color': '#f59e0b' }),
      svgEl('stop', { offset: '1', 'stop-color': '#b45309' })));
  const night = svgEl('rect', { class: 'ge-chart-night', x: M.l, y: M.t, width: PW, height: PH, rx: 3 });
  const gDays = svgEl('g', { class: 'ge-chart-days' });
  const gGrid = svgEl('g', { class: 'ge-chart-grid' });
  const gLines = svgEl('g');
  const gAxes = svgEl('g', { class: 'ge-chart-axes' });
  const today = svgEl('line', { class: 'ge-chart-today', 'data-testid': 'year-today', y1: M.t - 4, y2: M.t + PH });
  const todayLabel = svgEl('text', { class: 'ge-chart-today-label', y: M.t - 6, 'text-anchor': 'middle' }, 'Today');
  const cross = svgEl('line', { class: 'ge-chart-cross', y1: M.t, y2: M.t + PH, visibility: 'hidden' });
  svg.append(defs, night, gDays, gGrid, gLines, gAxes, today, todayLabel, cross);

  const legend = h('div', { class: 'ge-chart-legend' },
    h('span', { class: 'ge-chart-key ge-chart-key-day' }, 'Daylight'),
    h('span', { class: 'ge-chart-key ge-chart-key-noon' }, 'Solar noon'),
    h('span', { class: 'ge-chart-key ge-chart-key-len' }, 'Day length (right axis)'));
  const root = h('div', { class: 'ge-chart ge-chart-year', 'data-testid': 'chart-year' },
    h('div', { class: 'ge-chart-head' }, title, summary), h('div', { class: 'ge-chart-body' }, svg, tip), legend, status);
  el.append(root);

  let destroyed = false;
  let reqSeq = 0;
  let fetchKey = '';
  let year = 0;
  let tz = 'UTC';
  let n = 365;
  let data: DaySummary[] | null = null;
  const byIndex: (DaySummary | undefined)[] = [];

  const xOf = (i: number) => M.l + (i * PW) / n;
  const hourOf = (ms: number) => zoneParts(ms, tz).hour;

  function drawAxes() {
    gGrid.replaceChildren();
    gAxes.replaceChildren();
    for (let hr = 0; hr <= 24; hr += 3) {
      const y = fmt(yOf(hr));
      gGrid.append(svgEl('line', { x1: M.l, x2: M.l + PW, y1: y, y2: y, class: hr % 6 ? 'ge-chart-grid-minor' : undefined }));
      if (hr % 6 === 0) {
        gAxes.append(
          svgEl('text', { x: M.l - 6, y: fmt(yOf(hr) + 3.5), 'text-anchor': 'end' }, `${String(hr).padStart(2, '0')}:00`),
          svgEl('text', { x: M.l + PW + 6, y: fmt(yOf(hr) + 3.5), class: 'ge-chart-axis-len' }, `${hr}h`));
      }
    }
    for (let m = 0; m < 12; m++) {
      const i0 = dayIndex(`${year}-${String(m + 1).padStart(2, '0')}-01`, year);
      const i1 = m === 11 ? n : dayIndex(`${year}-${String(m + 2).padStart(2, '0')}-01`, year);
      const x = fmt(xOf(i0));
      if (m > 0) gGrid.append(svgEl('line', { x1: x, x2: x, y1: M.t, y2: M.t + PH, class: 'ge-chart-grid-minor' }));
      gAxes.append(svgEl('text', { x: fmt(xOf((i0 + i1) / 2)), y: M.t + PH + 16, 'text-anchor': 'middle' }, MONTHS[m]));
    }
    // Each event on the local calendar day it falls on in this year and zone.
    seasonInstants(year).forEach((at, k) => {
      const iso = localDateISO(at, tz);
      const x = fmt(xOf(dayIndex(iso, year) + 0.5));
      gGrid.append(svgEl('line', { x1: x, x2: x, y1: M.t, y2: M.t + PH, class: 'ge-chart-event', 'data-date': iso }));
      gAxes.append(svgEl('text', { x, y: M.t - 6, 'text-anchor': 'middle', class: 'ge-chart-event-label' }, EVENT_LABELS[k]));
    });
  }

  function drawData() {
    gDays.replaceChildren();
    gLines.replaceChildren();
    byIndex.length = 0;
    summary.replaceChildren();
    if (!data) return;
    const cw = PW / n;
    const noon: [number, number][] = new Array(n).fill([NaN, NaN]);
    const len: [number, number][] = new Array(n).fill([NaN, NaN]);
    const col = (i: number, from: number, to: number, cls = 'ge-chart-day') =>
      gDays.append(svgEl('rect', {
        class: cls, x: fmt(xOf(i)), width: fmt(cw + 0.4), y: fmt(yOf(to)), height: fmt(Math.max(0, yOf(from) - yOf(to))),
        fill: `url(#${gradId})`,
      }));
    for (const d of data) {
      const i = dayIndex(d.dateISO, year);
      if (i < 0 || i >= n) continue;
      byIndex[i] = d;
      const cx = xOf(i + 0.5);
      len[i] = [cx, yOf(Math.min(24, d.dayLengthSec / 3600))];
      if (d.solarNoon) noon[i] = [cx, yOf(hourOf(d.solarNoon))];
      if (d.polarNight) continue;
      if (d.polarDay) { col(i, 0, 24); continue; }
      if (!d.sunrise && !d.sunset) continue;
      const rise = d.sunrise ? hourOf(d.sunrise) : 0;
      const set = d.sunset ? hourOf(d.sunset) : 24;
      if (set >= rise) col(i, rise, set);
      else { col(i, rise, 24); col(i, 0, set, 'ge-chart-day-wrap'); } // daylight spans local midnight
    }
    gLines.append(
      svgEl('path', { class: 'ge-chart-noon', d: polyline(noon) }),
      svgEl('path', { class: 'ge-chart-len', d: polyline(len) }));

    let longest: DaySummary | undefined;
    let shortest: DaySummary | undefined;
    for (const d of data) {
      if (!longest || d.dayLengthSec > longest.dayLengthSec) longest = d;
      if (!shortest || d.dayLengthSec < shortest.dayLengthSec) shortest = d;
    }
    if (longest && shortest) {
      summary.append(
        h('span', {}, 'Longest ', h('b', {}, duration(longest.dayLengthSec)), ` · ${shortDate(longest.dateISO)}`),
        h('span', {}, 'Shortest ', h('b', {}, duration(shortest.dayLengthSec)), ` · ${shortDate(shortest.dateISO)}`));
    }
  }

  function draw() {
    n = daysInYear(year);
    title.textContent = `Daylight · ${year}`;
    drawAxes();
    drawData();
  }

  function updateToday(zp: ZoneParts) {
    const vis = zp.year === year ? 'visible' : 'hidden';
    const x = fmt(xOf(dayIndex(zp.dateISO, year) + zp.hour / 24));
    setAttrs(today, { x1: x, x2: x, visibility: vis });
    setAttrs(todayLabel, { x, visibility: vis });
  }

  function load(lat: number, lon: number) {
    const seq = ++reqSeq;
    status.textContent = 'Loading…';
    backend.YearDaylight(lat, lon, year).then(
      (d) => {
        if (destroyed || seq !== reqSeq) return;
        status.textContent = '';
        data = d ?? [];
        drawData();
      },
      () => {
        if (destroyed || seq !== reqSeq) return;
        status.textContent = 'Could not load daylight data.';
      });
  }

  function sync() {
    const s = store.get();
    const { lat, lon, timeZone } = s.location;
    const zp = zoneParts(s.time.getTime(), timeZone);
    const key = `${lat},${lon},${zp.year}`;
    if (key !== fetchKey) {
      fetchKey = key;
      year = zp.year;
      tz = timeZone;
      data = null;
      draw();
      load(lat, lon);
    } else if (timeZone !== tz) {
      tz = timeZone;
      draw();
    }
    updateToday(zp);
  }

  function onMove(e: PointerEvent | MouseEvent) {
    const r = svg.getBoundingClientRect();
    if (!r.width) return;
    const x = ((e.clientX - r.left) * W) / r.width;
    const i = Math.floor(((x - M.l) / PW) * n);
    const d = byIndex[i];
    if (i < 0 || i >= n || !d) { onLeave(); return; }
    const cx = fmt(xOf(i + 0.5));
    setAttrs(cross, { x1: cx, x2: cx, visibility: 'visible' });
    const row = (k: string, v: string) => h('div', { class: 'ge-chart-tip-row' }, h('span', {}, k), h('b', {}, v));
    tip.replaceChildren(
      h('div', { class: 'ge-chart-tip-title' }, shortDate(d.dateISO) + ` ${d.dateISO.slice(0, 4)}`),
      ...(d.polarDay ? [h('div', {}, 'Polar day — sun never sets')]
        : d.polarNight ? [h('div', {}, 'Polar night — sun never rises')]
          : [row('Sunrise', clock(d.sunrise, tz)), row('Sunset', clock(d.sunset, tz))]),
      row('Day length', duration(d.dayLengthSec)));
    const frac = (xOf(i + 0.5) / W) * 100;
    tip.style.left = `${frac}%`;
    tip.style.transform = frac > 65 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)';
    tip.hidden = false;
  }
  function onLeave() {
    tip.hidden = true;
    setAttrs(cross, { visibility: 'hidden' });
  }
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerleave', onLeave);

  const unsub = store.subscribe(sync);
  sync();

  return {
    destroy() {
      destroyed = true;
      unsub();
      svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerleave', onLeave);
      root.remove();
    },
  };
};
