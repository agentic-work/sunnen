// Analemma chart: the sun's position at the same instant of every day of the
// year, the figure-8 traced by axial tilt + orbital eccentricity. "The same
// instant" is the displayed clock time at the UTC offset in force on the
// displayed day, held all year: a clock that follows daylight time moves by
// an hour twice a year and would cut the figure in two.
import { h, type Mount } from '../ui/component';
import { clock, compass, safeZone, zoneAbbrev } from '../ui/format';
import { tzOffsetMs } from '../ui/tztime';
import { seasonInstants } from '../space/astro';
import { utcMs } from '../utc';
import type { Location } from '../state';
import type { Sample } from '../types';
import { svgEl, polyline, niceTicks } from './svg';

const BUCKET_MIN = 15;
const DEBOUNCE_MS = 250;
const W = 320, H = 240;
const M = { l: 34, r: 12, t: 22, b: 34 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WINTER: [number, number, number] = [0x5a, 0xb0, 0xff];
const SUMMER: [number, number, number] = [0xff, 0xb0, 0x20];
/** Labels for seasonInstants(year): March, June, September, December. */
const EVENT_LABELS = ['Mar equinox', 'Jun solstice', 'Sep equinox', 'Dec solstice'];

/** Offset minutes -> "UTC−6", "UTC+5:30", "UTC". */
export function offsetLabel(min: number): string {
  if (!min) return 'UTC';
  const a = Math.abs(min);
  return `UTC${min < 0 ? '−' : '+'}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`;
}

interface Parts { year: number; month: number; day: number; hour: number; minute: number; dateISO: string }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function localParts(unixMs: number, timeZone: string): Parts {
  const tz = safeZone(timeZone);
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    fmtCache.set(tz, f);
  }
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(unixMs))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    year: o.year, month: o.month, day: o.day, hour: o.hour % 24, minute: o.minute,
    dateISO: `${o.year}-${pad(o.month)}-${pad(o.day)}`,
  };
}

/** Instant of the start of the 15-minute local-clock bucket containing unixMs. */
function bucketStart(unixMs: number, timeZone: string): number {
  const p = localParts(unixMs, timeZone);
  const intoMinute = ((unixMs % 60_000) + 60_000) % 60_000;
  return unixMs - intoMinute - (p.minute % BUCKET_MIN) * 60_000;
}

/** Refetch key: location, local year and local clock time floored to 15 minutes. */
export function analemmaKey(loc: Pick<Location, 'lat' | 'lon' | 'timeZone'>, unixMs: number): string {
  const p = localParts(unixMs, loc.timeZone);
  const m = Math.floor(p.minute / BUCKET_MIN) * BUCKET_MIN;
  return `${loc.lat},${loc.lon},${p.year},${String(p.hour).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function dayOfYear(p: Parts): number {
  return Math.round((utcMs(p.year, p.month - 1, p.day) - utcMs(p.year, 0, 1)) / 864e5);
}

/** 0 = deep winter (blue) .. 1 = high summer (gold), hemisphere aware. */
function seasonColor(doy: number, lat: number): string {
  let s = (1 + Math.cos((2 * Math.PI * (doy - 171)) / 365.25)) / 2;
  if (lat < 0) s = 1 - s;
  const c = WINTER.map((w, i) => Math.round(w + (SUMMER[i] - w) * s));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const r1 = (v: number) => Math.round(v * 10) / 10;

interface Data { samples: Sample[]; loc: Location; reqMs: number }

function buildSvg(d: Data, todayISO: string): SVGSVGElement {
  const tz = d.loc.timeZone;
  const parts = d.samples.map((s) => localParts(s.unixMs, tz));

  // Unwrap azimuths around their circular mean so a figure straddling north stays contiguous.
  let sx = 0, sy = 0;
  for (const s of d.samples) { sx += Math.sin((s.azimuth * Math.PI) / 180); sy += Math.cos((s.azimuth * Math.PI) / 180); }
  const mean = (Math.atan2(sx, sy) * 180) / Math.PI;
  const az = d.samples.map((s) => mean + wrap180(s.azimuth - mean));
  const el = d.samples.map((s) => s.elevation);

  const range = (vals: number[], minSpan: number, padFrac: number): [number, number] => {
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < minSpan) { const c = (lo + hi) / 2; lo = c - minSpan / 2; hi = c + minSpan / 2; }
    const pad = (hi - lo) * padFrac;
    return [lo - pad, hi + pad];
  };
  const [x0, x1] = range(az, 6, 0.22);
  const [y0, y1] = range(el, 10, 0.1);
  const pw = W - M.l - M.r, ph = H - M.t - M.b;
  const X = (v: number) => M.l + ((v - x0) / (x1 - x0)) * pw;
  const Y = (v: number) => M.t + (1 - (v - y0) / (y1 - y0)) * ph;
  const cx = X((Math.min(...az) + Math.max(...az)) / 2);

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`, class: 'ge-chart-svg', role: 'img', preserveAspectRatio: 'xMidYMid meet',
    'aria-label': `Analemma: sun position at the same clock time on each day of the year`,
  }) as SVGSVGElement;

  // Grid + axes
  const grid = svgEl('g', { class: 'ge-an-axes' });
  for (const t of niceTicks(x0, x1, 5)) {
    if (t < x0 || t > x1) continue;
    const x = X(t);
    const a = ((Math.round(t) % 360) + 360) % 360;
    grid.append(
      svgEl('line', { class: 'ge-an-grid', x1: x, x2: x, y1: M.t, y2: M.t + ph }),
      svgEl('text', { class: 'ge-an-axis-label', x, y: H - M.b + 12, 'text-anchor': 'middle' }, `${a}°`),
      svgEl('text', { class: 'ge-an-axis-label', x, y: H - M.b + 23, 'text-anchor': 'middle' }, compass(a)),
    );
  }
  for (const t of niceTicks(y0, y1, 5)) {
    if (t < y0 || t > y1) continue;
    const y = Y(t);
    grid.append(
      svgEl('line', { class: 'ge-an-grid', x1: M.l, x2: M.l + pw, y1: y, y2: y }),
      svgEl('text', { class: 'ge-an-axis-label', x: M.l - 5, y: y + 3, 'text-anchor': 'end' }, `${t}°`),
    );
  }
  svg.append(grid);

  // Below-horizon shading + horizon line
  if (y0 < 0) {
    const yz = Math.max(M.t, Math.min(M.t + ph, Y(0)));
    svg.append(svgEl('rect', { class: 'ge-an-below', x: M.l, y: yz, width: pw, height: M.t + ph - yz }));
    if (y1 > 0) {
      svg.append(
        svgEl('line', { class: 'ge-an-horizon', x1: M.l, x2: M.l + pw, y1: yz, y2: yz }),
        svgEl('text', { class: 'ge-an-axis-label', x: M.l + pw - 3, y: yz - 3, 'text-anchor': 'end' }, 'Horizon'),
      );
    }
  }

  // Connected path
  const pts: [number, number][] = az.map((a, i) => [X(a), Y(el[i])]);
  const closed = pts.length >= 360 ? [...pts, pts[0]] : pts;
  svg.append(svgEl('path', { class: 'ge-an-path', d: polyline(closed) }));

  // Daily points, seasonally coloured
  const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: safeZone(tz), day: 'numeric', month: 'short' });
  const dots = svgEl('g', { class: 'ge-an-points' });
  pts.forEach(([x, y], i) => {
    const c = svgEl('circle', {
      class: 'ge-an-pt', cx: r1(x), cy: r1(y), r: 1.7, fill: seasonColor(dayOfYear(parts[i]), d.loc.lat),
    });
    c.append(svgEl('title', {}, `${dateFmt.format(new Date(d.samples[i].unixMs))} · az ${r1(d.samples[i].azimuth)}° · el ${r1(el[i])}°`));
    dots.append(c);
  });
  svg.append(dots);

  // Month labels on the 1st, pushed away from the figure's centre line
  const labels = svgEl('g', { class: 'ge-an-months' });
  parts.forEach((p, i) => {
    if (p.day !== 1) return;
    const [x, y] = pts[i];
    const right = x >= cx;
    labels.append(svgEl('text', {
      class: 'ge-an-month', x: r1(x + (right ? 5 : -5)), y: r1(y + 3), 'text-anchor': right ? 'start' : 'end',
    }, MONTHS[p.month - 1]));
  });
  svg.append(labels);

  // Solstice / equinox markers
  const yMid = (Math.min(...el) + Math.max(...el)) / 2;
  const marks = svgEl('g', { class: 'ge-an-markers' });
  // Each on the sample of the local day the event falls on in this year and zone.
  seasonInstants(localParts(d.reqMs, tz).year).forEach((at, k) => {
    const iso = localParts(at, tz).dateISO;
    const i = parts.findIndex((p) => p.dateISO === iso);
    if (i < 0) return;
    const label = EVENT_LABELS[k];
    const [x, y] = pts[i];
    const m = svgEl('circle', { class: 'ge-an-marker', 'data-date': iso, cx: r1(x), cy: r1(y), r: 4 });
    m.append(svgEl('title', {}, `${label} · el ${r1(el[i])}°`));
    marks.append(m);
    if (label.includes('solstice')) {
      const above = el[i] >= yMid;
      marks.append(svgEl('text', {
        class: 'ge-an-marker-label', x: r1(x), y: r1(above ? y - 8 : y + 14), 'text-anchor': 'middle',
      }, label));
    }
  });
  svg.append(marks);

  // Today
  const ti = parts.findIndex((p) => p.dateISO === todayISO);
  if (ti >= 0) {
    const [x, y] = pts[ti];
    const dot = svgEl('circle', {
      class: 'ge-an-today', 'data-testid': 'analemma-today', 'data-date': todayISO, cx: r1(x), cy: r1(y), r: 4,
    });
    dot.append(svgEl('title', {}, `Today · az ${r1(d.samples[ti].azimuth)}° · el ${r1(el[ti])}°`));
    svg.append(svgEl('g', { class: 'ge-an-today-g' },
      svgEl('circle', { class: 'ge-an-today-ring', cx: r1(x), cy: r1(y), r: 8 }),
      dot,
    ));
  }
  return svg;
}

export const mountAnalemmaChart: Mount = (el, { store, backend }) => {
  const caption = h('div', { class: 'ge-analemma-caption' });
  const plot = h('div', { class: 'ge-analemma-plot' });
  const note = h('div', { class: 'ge-analemma-note' },
    "Shape from Earth's 23.44° axial tilt and elliptical orbit",
  );
  const held = h('div', { class: 'ge-analemma-note', 'data-testid': 'analemma-offset' });
  const legend = h('div', { class: 'ge-an-legend' },
    h('span', {}, 'Winter'), h('i', { class: 'ge-an-legend-bar' }), h('span', {}, 'Summer'),
  );
  const status = h('div', { class: 'ge-analemma-status', role: 'status', 'aria-live': 'polite' }, 'Loading…');
  const root = h('div', { class: 'ge-analemma ge-chart is-loading', 'data-testid': 'chart-analemma' },
    caption, plot, legend, note, held, status);
  el.append(root);

  let data: Data | null = null;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;
  let lastKey = '';
  let lastToday = '';

  const todayOf = (loc: Location) => localParts(store.get().time.getTime(), loc.timeZone).dateISO;

  function draw() {
    if (!data) return;
    lastToday = todayOf(data.loc);
    const year = localParts(data.reqMs, data.loc.timeZone).year;
    const off = offsetLabel(Math.round(tzOffsetMs(data.reqMs, data.loc.timeZone) / 60_000));
    const abbrev = zoneAbbrev(data.reqMs, data.loc.timeZone);
    caption.textContent = `Sun at ${clock(data.reqMs, data.loc.timeZone)} ${off}, every day of ${year}`;
    // The zone's own name for the offset, when it has one ("MDT"); not "GMT-6" again.
    held.textContent = `Clock held at ${off}${/^[A-Z]{2,5}$/.test(abbrev) && abbrev !== 'UTC' && abbrev !== 'GMT' ? ` (${abbrev})` : ''} all year: no daylight-time shift.`;
    plot.replaceChildren(data.samples.length ? buildSvg(data, lastToday) : '');
  }

  function fetchNow() {
    timer = undefined;
    const s = store.get();
    const loc = s.location;
    const reqMs = bucketStart(s.time.getTime(), loc.timeZone);
    const id = ++seq;
    root.classList.add('is-loading');
    backend.Analemma(loc.lat, loc.lon, reqMs).then(
      (samples) => {
        if (destroyed || id !== seq) return;
        data = { samples: samples ?? [], loc, reqMs };
        root.classList.remove('is-loading');
        status.className = 'ge-analemma-status';
        status.textContent = data.samples.length ? '' : 'No analemma data for this location.';
        draw();
      },
      (err: unknown) => {
        if (destroyed || id !== seq) return;
        root.classList.remove('is-loading');
        status.className = 'ge-analemma-status ge-analemma-status--error';
        status.textContent = `Analemma unavailable: ${err instanceof Error ? err.message : String(err)}`;
      },
    );
  }

  function onState() {
    const s = store.get();
    const key = analemmaKey(s.location, s.time.getTime());
    if (key !== lastKey) {
      lastKey = key;
      clearTimeout(timer);
      root.classList.add('is-loading');
      timer = setTimeout(fetchNow, DEBOUNCE_MS);
    } else if (data && todayOf(data.loc) !== lastToday) {
      draw(); // same clock bucket but a different calendar day: move the highlight
    }
  }

  lastKey = analemmaKey(store.get().location, store.get().time.getTime());
  fetchNow();
  const unsub = store.subscribe(onState);

  return {
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      unsub();
      root.remove();
    },
  };
};
