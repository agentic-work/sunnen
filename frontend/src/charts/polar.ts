// Polar sun-path (sky) chart: zenith at center, horizon at the rim, north up, east right.
import './charts.css';
import { h, type Mount } from '../ui/component';
import type { Sample } from '../types';
import { compass, dateLabel, deg } from '../ui/format';
import { svgEl, setAttrs, polyline, polarXY, zoneParts, fmt } from './svg';

const R = 150;
const PAD = 36;
const CARDINALS: [number, string][] = [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']];

/** Linear interpolation of az/el at `t` (azimuth wraps across north). Null when out of range. */
export function interpolateSample(samples: Sample[], t: number): Sample | null {
  const n = samples.length;
  if (!n || t < samples[0].unixMs || t > samples[n - 1].unixMs) return null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].unixMs <= t) lo = mid; else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = b.unixMs - a.unixMs;
  const f = span > 0 ? Math.min(1, Math.max(0, (t - a.unixMs) / span)) : 0;
  const dAz = ((((b.azimuth - a.azimuth) % 360) + 540) % 360) - 180;
  return {
    unixMs: t,
    azimuth: (((a.azimuth + f * dAz) % 360) + 360) % 360,
    elevation: a.elevation + f * (b.elevation - a.elevation),
  };
}

/** Path points: above-horizon samples projected, below-horizon ones break the line. */
function skyPoints(samples: Sample[]): [number, number][] {
  return samples.map((s) => (s.elevation > 0 ? polarXY(s.azimuth, s.elevation, R) : [NaN, NaN]));
}

/** Interpolated samples at each local whole hour within the day's sample range. */
function hourMarks(samples: Sample[], tz: string): { s: Sample; hour: number }[] {
  if (samples.length < 2) return [];
  const first = samples[0].unixMs;
  const last = samples[samples.length - 1].unixMs;
  const seen = new Set<number>();
  const out: { s: Sample; hour: number }[] = [];
  for (const smp of samples) {
    const hr = zoneParts(smp.unixMs, tz).hour;
    const t = Math.round((smp.unixMs - (hr - Math.floor(hr)) * 3600e3) / 60e3) * 60e3;
    if (t < first || t > last || seen.has(t)) continue;
    seen.add(t);
    const s = interpolateSample(samples, t);
    if (s && s.elevation > 0) out.push({ s, hour: Math.round(zoneParts(t, tz).hour) % 24 });
  }
  return out;
}

export const mountPolarChart: Mount = (el, { store, backend }) => {
  const title = h('div', { class: 'ge-chart-title' });
  const summary = h('div', { class: 'ge-chart-summary' });
  const status = h('div', { class: 'ge-chart-status' });
  const S = R + PAD;
  const svg = svgEl('svg', {
    class: 'ge-chart-svg', viewBox: `${-S} ${-S} ${2 * S} ${2 * S}`, preserveAspectRatio: 'xMidYMid meet',
    role: 'img', 'aria-label': 'Sun path sky chart',
  });

  // Static grid
  const grid = svgEl('g', { class: 'ge-chart-grid-polar' });
  grid.append(svgEl('circle', { class: 'ge-chart-sky', r: R }));
  for (let az = 0; az < 360; az += 30) {
    const [x, y] = polarXY(az, 0, R);
    grid.append(svgEl('line', { class: 'ge-chart-spoke', x1: 0, y1: 0, x2: fmt(x), y2: fmt(y) }));
  }
  for (const e of [30, 60]) grid.append(svgEl('circle', { class: 'ge-chart-ring', r: fmt((R * (90 - e)) / 90) }));
  grid.append(svgEl('circle', { class: 'ge-chart-horizon', r: R }));
  for (const e of [0, 30, 60]) {
    const [x, y] = polarXY(15, e, R);
    grid.append(svgEl('text', { x: fmt(x + 2), y: fmt(y + 3), class: 'ge-chart-ring-label' }, `${e}°`));
  }
  for (const [az, label] of CARDINALS) {
    const [x, y] = polarXY(az, 0, R + 14);
    grid.append(svgEl('text', { x: fmt(x), y: fmt(y + 4), 'text-anchor': 'middle', class: 'ge-chart-cardinal' }, label));
  }

  const gRefs = svgEl('g');
  const gPath = svgEl('g');
  const gHours = svgEl('g');
  const shadow = svgEl('line', { class: 'ge-chart-shadow', x1: 0, y1: 0, x2: 0, y2: 0, visibility: 'hidden' });
  const glow = svgEl('circle', { class: 'ge-chart-sun-glow', r: 13, visibility: 'hidden' });
  const sun = svgEl('circle', { class: 'ge-chart-sun', 'data-testid': 'polar-sun', r: 6.5, visibility: 'hidden' });
  const below = svgEl('text', { class: 'ge-chart-below-label', 'text-anchor': 'middle', y: R + 30 });
  svg.append(grid, gRefs, gPath, gHours, shadow, glow, sun, below);

  const legend = h('div', { class: 'ge-chart-legend' },
    h('span', { class: 'ge-chart-key ge-chart-key-path' }, 'Today'),
    h('span', { class: 'ge-chart-key ge-chart-key-ref' }, 'Solstices'),
    h('span', { class: 'ge-chart-key ge-chart-key-shadow' }, 'Shadow'));
  const root = h('div', { class: 'ge-chart ge-chart-polar', 'data-testid': 'chart-polar' },
    h('div', { class: 'ge-chart-head' }, title, summary), h('div', { class: 'ge-chart-body' }, svg), legend, status);
  el.append(root);

  let destroyed = false;
  let todaySeq = 0;
  let refSeq = 0;
  let todayKey = '';
  let refKey = '';
  let tz = 'UTC';
  let today: Sample[] = [];

  function drawToday() {
    gPath.replaceChildren(svgEl('path', { class: 'ge-chart-path', d: polyline(skyPoints(today)) }));
    gHours.replaceChildren();
    for (const { s, hour } of hourMarks(today, tz)) {
      const [x, y] = polarXY(s.azimuth, s.elevation, R);
      const [lx, ly] = polarXY(s.azimuth, s.elevation - 7, R);
      gHours.append(
        svgEl('circle', { class: 'ge-chart-hour', cx: fmt(x), cy: fmt(y), r: 2.6 }),
        svgEl('text', { class: 'ge-chart-hour-label', x: fmt(lx), y: fmt(ly + 3), 'text-anchor': 'middle' },
          String(hour).padStart(2, '0')));
    }
  }

  function drawRefs(paths: [string, Sample[]][]) {
    gRefs.replaceChildren();
    for (const [label, samples] of paths) {
      gRefs.append(svgEl('path', { class: 'ge-chart-ref', d: polyline(skyPoints(samples)) }));
      const top = samples.reduce<Sample | null>((m, s) => (!m || s.elevation > m.elevation ? s : m), null);
      if (top && top.elevation > 0) {
        const [x, y] = polarXY(top.azimuth, top.elevation, R);
        gRefs.append(svgEl('text', { class: 'ge-chart-ref-label', x: fmt(x), y: fmt(y - 5), 'text-anchor': 'middle' }, label));
      }
    }
  }

  function updateSun(t: number) {
    const s = interpolateSample(today, t);
    if (!s) {
      for (const e of [sun, glow, shadow]) setAttrs(e, { visibility: 'hidden' });
      below.textContent = '';
      summary.textContent = '';
      return;
    }
    const up = s.elevation > 0;
    const [x, y] = polarXY(s.azimuth, up ? s.elevation : 0, R);
    for (const e of [sun, glow]) {
      setAttrs(e, { cx: fmt(x), cy: fmt(y), visibility: 'visible' });
      e.classList.toggle('ge-chart-below', !up);
    }
    if (up) {
      // Shadow length ∝ cot(elevation), capped at the horizon ring.
      const len = Math.max(6, Math.min(R, (R * 0.3) / Math.tan((s.elevation * Math.PI) / 180)));
      const [sx, sy] = polarXY(s.azimuth + 180, 0, len);
      setAttrs(shadow, { x2: fmt(sx), y2: fmt(sy), visibility: 'visible' });
      below.textContent = '';
    } else {
      setAttrs(shadow, { visibility: 'hidden' });
      below.textContent = 'Sun below horizon';
    }
    summary.textContent = `Az ${deg(s.azimuth)} ${compass(s.azimuth)} · El ${deg(s.elevation)}`;
  }

  function loadToday(lat: number, lon: number, t: number) {
    const seq = ++todaySeq;
    status.textContent = 'Loading…';
    backend.SunPath(lat, lon, t, 5).then(
      (d) => {
        if (destroyed || seq !== todaySeq) return;
        status.textContent = '';
        today = d ?? [];
        drawToday();
        updateSun(store.get().time.getTime());
      },
      () => {
        if (destroyed || seq !== todaySeq) return;
        status.textContent = 'Could not load sun path.';
      });
  }

  function loadRefs(lat: number, lon: number, year: number) {
    const seq = ++refSeq;
    // Approximate local solar noon on each solstice so the instant falls on that local date.
    const at = (m: number) => Date.UTC(year, m, 21, 12) - (lon / 15) * 3600e3;
    Promise.all([backend.SunPath(lat, lon, at(5), 5), backend.SunPath(lat, lon, at(11), 5)]).then(
      ([jun, dec]) => {
        if (destroyed || seq !== refSeq) return;
        drawRefs([['Jun 21', jun ?? []], ['Dec 21', dec ?? []]]);
      },
      () => { /* reference paths are decorative; ignore failures */ });
  }

  function sync() {
    const s = store.get();
    const { lat, lon, timeZone } = s.location;
    const t = s.time.getTime();
    const zp = zoneParts(t, timeZone);
    tz = timeZone;
    const tk = `${lat},${lon},${timeZone},${zp.dateISO}`;
    if (tk !== todayKey) {
      todayKey = tk;
      title.textContent = `Sun path · ${dateLabel(t, timeZone)}`;
      loadToday(lat, lon, t);
    }
    const rk = `${lat},${lon},${zp.year}`;
    if (rk !== refKey) {
      refKey = rk;
      loadRefs(lat, lon, zp.year);
    }
    updateSun(t);
  }

  const unsub = store.subscribe(sync);
  sync();

  return {
    destroy() {
      destroyed = true;
      unsub();
      root.remove();
    },
  };
};
