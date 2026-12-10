// Right-hand "Sun at this place" panel.
import './info.css';
import { h, type Mount } from './component';
import { compass, deg, latLon, duration, clock, zoneAbbrev, safeZone } from './format';
import type { Sun, Day } from '../types';
import type { AppState } from '../state';

const SUN_THROTTLE_MS = 200; // max ~5 SunAt calls / sec
const SVG_NS = 'http://www.w3.org/2000/svg';
const DASH = '—';

/** Local calendar date (YYYY-MM-DD) of an instant in an IANA zone. */
export function localDateISO(unixMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: safeZone(timeZone), year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(unixMs));
}

/**
 * Geometric elevation of the Sun's centre at sunrise and sunset: the upper
 * limb on the horizon with standard refraction. The event times use it.
 */
export const SUN_UP_ELEVATION = -0.833;

/**
 * Sky state from the geometric elevation of the Sun's centre (degrees), the
 * same scale and thresholds as the sunrise, sunset, golden-hour and twilight
 * times listed below it, so the chip changes when those times say it does.
 */
export function sunStatus(el: number): { label: string; key: string } {
  if (el >= 6) return { label: 'Day', key: 'day' };
  if (el >= SUN_UP_ELEVATION) return { label: 'Golden hour', key: 'golden' };
  if (el >= -6) return { label: 'Civil twilight', key: 'civil' };
  if (el >= -12) return { label: 'Nautical twilight', key: 'nautical' };
  if (el >= -18) return { label: 'Astronomical twilight', key: 'astro' };
  return { label: 'Night', key: 'night' };
}

/** Equation of time in minutes -> "+11m 02s" / "−3m 15s". */
export function formatEoT(min: number): string {
  const total = Math.round(Math.abs(min) * 60);
  const sign = min < 0 && total > 0 ? '−' : '+';
  return `${sign}${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`;
}

/** Shadow length of a 1 m vertical object. */
export function shadowLength(el: number): string {
  if (!(el > 0)) return DASH;
  const r = 1 / Math.tan((el * Math.PI) / 180);
  if (!isFinite(r) || r > 1000) return '∞';
  return `${r.toFixed(r < 10 ? 2 : 1)} m`;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function buildDial() {
  const root = svg('svg', { viewBox: '0 0 100 100', class: 'ge-info-dial', 'aria-hidden': 'true' });
  root.append(svg('circle', { cx: 50, cy: 50, r: 44, class: 'ge-info-dial-ring' }));
  for (let a = 0; a < 360; a += 30) {
    const t = svg('line', { x1: 50, y1: 6, x2: 50, y2: a % 90 === 0 ? 13 : 10, class: 'ge-info-dial-tick' });
    t.setAttribute('transform', `rotate(${a} 50 50)`);
    root.append(t);
  }
  const labels: [string, number, number][] = [['N', 50, 22], ['E', 80, 53.5], ['S', 50, 85], ['W', 20, 53.5]];
  for (const [txt, x, y] of labels) {
    const t = svg('text', { x, y, class: 'ge-info-dial-label', 'text-anchor': 'middle' });
    t.textContent = txt;
    root.append(t);
  }
  const shadow = svg('g', { class: 'ge-info-dial-shadow' });
  shadow.append(
    svg('line', { x1: 50, y1: 50, x2: 50, y2: 18 }),
    svg('polygon', { points: '50,12 45.5,21 54.5,21' }),
  );
  const sun = svg('g', { class: 'ge-info-dial-sun' });
  sun.append(
    svg('line', { x1: 50, y1: 50, x2: 50, y2: 10, class: 'ge-info-dial-needle' }),
    svg('circle', { cx: 50, cy: 6, r: 5, class: 'ge-info-dial-sundot' }),
  );
  root.append(shadow, sun, svg('circle', { cx: 50, cy: 50, r: 2.5, class: 'ge-info-dial-hub' }));
  return {
    root,
    set(az: number | null, up: boolean) {
      root.classList.toggle('ge-info-dial-empty', az == null);
      root.classList.toggle('ge-info-dial-down', !up);
      const a = az ?? 0;
      sun.setAttribute('transform', `rotate(${a.toFixed(2)} 50 50)`);
      shadow.setAttribute('transform', `rotate(${(a + 180).toFixed(2)} 50 50)`);
    },
  };
}

export const mountInfo: Mount = (el, ctx) => {
  const { store, backend } = ctx;
  let destroyed = false;

  // ---- DOM ------------------------------------------------------------
  const vals = new Map<string, HTMLElement>();
  const v = (id: string, testid?: string) => {
    const e = h('span', { class: 'ge-info-val', 'data-testid': testid });
    vals.set(id, e);
    return e;
  };
  const row = (label: string, id: string, testid?: string) =>
    h('div', { class: 'ge-info-row' }, h('span', { class: 'ge-info-key' }, label), v(id, testid));
  const section = (title: string, ...rows: HTMLElement[]) => {
    const d = h('details', { class: 'ge-info-section', open: true },
      h('summary', { class: 'ge-info-label' }, title), ...rows);
    return d;
  };

  const locName = h('span', { class: 'ge-info-locname' });
  const locCoords = h('span', { class: 'ge-info-coords' });
  const locEl = h('div', { class: 'ge-info-location', 'data-testid': 'info-location' }, locName, locCoords);
  const tzEl = h('div', { class: 'ge-info-tz' });

  const dial = buildDial();
  const azEl = h('span', { class: 'ge-info-big', 'data-testid': 'info-azimuth' }, DASH);
  const azDir = h('span', { class: 'ge-info-dir' });
  const elEl = h('span', { class: 'ge-info-big', 'data-testid': 'info-elevation' }, DASH);
  const chip = h('span', { class: 'ge-info-chip', 'data-testid': 'info-status' }, DASH);

  const hero = h('div', { class: 'ge-info-hero' },
    dial.root,
    h('div', { class: 'ge-info-readouts' },
      h('div', { class: 'ge-info-readout' },
        h('span', { class: 'ge-info-label' }, 'Azimuth'),
        h('div', { class: 'ge-info-bigrow' }, azEl, azDir)),
      h('div', { class: 'ge-info-readout' },
        h('span', { class: 'ge-info-label' }, 'Elevation'),
        h('div', { class: 'ge-info-bigrow' }, elEl)),
      chip));

  el.append(h('div', { class: 'ge-info' },
    h('header', { class: 'ge-info-header' }, locEl, tzEl),
    hero,
    section('Shadow',
      row('Direction', 'shadowDir', 'info-shadow-dir'),
      row('Length (1 m object)', 'shadowLen', 'info-shadow-len')),
    section('Today',
      row('Sunrise', 'sunrise', 'info-sunrise'),
      row('Sunset', 'sunset', 'info-sunset'),
      row('Day length', 'dayLength', 'info-daylength'),
      row('Solar noon', 'noon', 'info-noon'),
      row('Noon elevation', 'noonEl', 'info-noon-elevation'),
      row('Golden hour (AM)', 'goldenAm', 'info-golden-am'),
      row('Golden hour (PM)', 'goldenPm', 'info-golden-pm'),
      row('Civil dawn / dusk', 'civil', 'info-civil'),
      row('Nautical dawn / dusk', 'nautical', 'info-nautical'),
      row('Astro dawn / dusk', 'astro', 'info-astro')),
    section('Earth & Sun',
      row('Declination', 'decl', 'info-declination'),
      row('Subsolar point', 'subsolar', 'info-subsolar'),
      row('Equation of time', 'eot', 'info-eot'),
      row('Earth–Sun distance', 'dist', 'info-distance'),
      row("Earth's axial tilt now", 'obl', 'info-obliquity')),
  ));

  const set = (id: string, text: string) => { vals.get(id)!.textContent = text; };

  // ---- Rendering ------------------------------------------------------
  function renderHeader(s: AppState) {
    const { location: loc, time } = s;
    locName.textContent = loc.name || 'Selected point';
    locCoords.textContent = latLon(loc.lat, loc.lon);
    tzEl.textContent = `${safeZone(loc.timeZone)} · ${zoneAbbrev(time.getTime(), loc.timeZone)}`;
  }

  function renderSun(sun: Sun | null) {
    if (!sun) {
      azEl.textContent = DASH; azDir.textContent = '';
      elEl.textContent = DASH; elEl.classList.remove('ge-info-below');
      chip.textContent = DASH; chip.dataset.status = '';
      dial.set(null, false);
      for (const id of ['shadowDir', 'shadowLen', 'decl', 'subsolar', 'eot', 'dist', 'obl']) set(id, DASH);
      return;
    }
    const az = ((sun.azimuth % 360) + 360) % 360;
    azEl.textContent = deg(az, 1);
    azDir.textContent = compass(az);
    elEl.textContent = deg(sun.elevation, 1);
    elEl.classList.toggle('ge-info-below', sun.elevation < 0);
    const st = sunStatus(sun.geometricElevation);
    chip.textContent = st.label;
    chip.dataset.status = st.key;
    // "Up" as the sunrise and sunset times define it, not refracted elevation > 0.
    const up = sun.geometricElevation >= SUN_UP_ELEVATION;
    dial.set(az, up);
    const sh = (az + 180) % 360;
    set('shadowDir', up ? `${deg(sh, 1)} ${compass(sh)}` : DASH);
    // With the disc on the horizon the shadow has a direction but no end.
    set('shadowLen', up && !(sun.elevation > 0) ? '∞' : shadowLength(sun.elevation));
    set('decl', deg(sun.declination, 2));
    set('subsolar', latLon(sun.subsolarLat, sun.subsolarLon, 2));
    set('eot', formatEoT(sun.equationOfTime));
    set('dist', `${sun.distanceAU.toFixed(5)} AU`);
    set('obl', deg(sun.obliquity, 4));
  }

  function renderDay(day: Day | null, tz: string) {
    const ids = ['sunrise', 'sunset', 'dayLength', 'noon', 'noonEl', 'goldenAm', 'goldenPm', 'civil', 'nautical', 'astro'];
    if (!day) { for (const id of ids) set(id, DASH); return; }
    const c = (t: number) => clock(t, tz);
    const pair = (a: number, b: number) => (a || b ? `${c(a)} / ${c(b)}` : DASH);
    const span = (a: number, b: number) => (a && b ? `${c(a)}–${c(b)}` : DASH);
    set('sunrise', c(day.sunrise));
    set('sunset', c(day.sunset));
    set('dayLength', day.polarDay ? '24h 00m — polar day'
      : day.polarNight ? '0h 00m — polar night' : duration(day.dayLengthSec));
    set('noon', c(day.solarNoon));
    set('noonEl', deg(day.noonElevation, 1));
    set('goldenAm', span(day.sunrise, day.goldenAmEnd));
    set('goldenPm', span(day.goldenPmStart, day.sunset));
    set('civil', pair(day.civilDawn, day.civilDusk));
    set('nautical', pair(day.nauticalDawn, day.nauticalDusk));
    set('astro', pair(day.astroDawn, day.astroDusk));
  }

  // ---- SunAt: throttled (leading + trailing), stale-safe ---------------
  let sunSeq = 0;       // id of the most recent request issued
  let sunApplied = 0;   // id of the most recent response rendered
  let lastSunCall = -Infinity;
  let sunTimer: ReturnType<typeof setTimeout> | undefined;

  function fireSun() {
    lastSunCall = Date.now();
    const { time, location } = store.get();
    const id = ++sunSeq;
    let p: Promise<Sun>;
    try { p = backend.SunAt(location.lat, location.lon, time.getTime()); }
    catch (e) { p = Promise.reject(e); }
    p.then(
      (sun) => { if (destroyed || id < sunApplied) return; sunApplied = id; renderSun(sun); },
      () => { if (destroyed || id < sunApplied) return; sunApplied = id; renderSun(null); },
    );
  }

  function requestSun() {
    const wait = SUN_THROTTLE_MS - (Date.now() - lastSunCall);
    if (wait <= 0 && sunTimer === undefined) fireSun();
    else if (sunTimer === undefined) {
      sunTimer = setTimeout(() => { sunTimer = undefined; fireSun(); }, Math.max(0, wait));
    }
  }

  // ---- DayAt: only on location / local-date change ----------------------
  let dayKey = '';
  let daySeq = 0;

  function maybeRequestDay(s: AppState) {
    const { location: loc, time } = s;
    const key = `${loc.lat},${loc.lon},${loc.timeZone},${localDateISO(time.getTime(), loc.timeZone)}`;
    if (key === dayKey) return;
    dayKey = key;
    const id = ++daySeq;
    const tz = loc.timeZone;
    let p: Promise<Day>;
    try { p = backend.DayAt(loc.lat, loc.lon, time.getTime()); }
    catch (e) { p = Promise.reject(e); }
    p.then(
      (day) => { if (!destroyed && id === daySeq) renderDay(day, tz); },
      () => { if (!destroyed && id === daySeq) renderDay(null, tz); },
    );
  }

  // ---- Wiring -----------------------------------------------------------
  const init = store.get();
  renderHeader(init);
  renderSun(null);
  renderDay(null, init.location.timeZone);
  requestSun();
  maybeRequestDay(init);

  const unsub = store.subscribe((s, prev) => {
    if (s.time === prev.time && s.location === prev.location) return;
    renderHeader(s);
    requestSun();
    maybeRequestDay(s);
  });

  return {
    destroy() {
      destroyed = true;
      unsub();
      if (sunTimer !== undefined) clearTimeout(sunTimer);
      sunTimer = undefined;
      el.replaceChildren();
    },
  };
};
