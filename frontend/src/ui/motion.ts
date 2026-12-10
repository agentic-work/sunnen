// "Earth in motion" sidebar card: the numbers behind the 3D views. Earth's
// spin and orbit, the Moon, the Sun's path through the galaxy, a live
// cross-check of the Sun's position by two independent methods, and the
// actual air at the place (Open-Meteo), which sets how much the atmosphere
// bends sunlight at sunrise and sunset.
import './motion.css';
import { h, type Mount } from './component';
import { sunPosition } from '../sun';
import {
  aeSunAltAz, earthOrbitalSpeedKmS, earthSunDistanceAU, galacticYearMyr, gastDeg, modelSunAltAz, moonDistanceKm,
  moonPhase, refractionDeg, seasons, sunGalacticSpeedKmS, sunriseShiftSec, AU_KM, SIDEREAL_DAY_MS, EARTH_RADIUS_KM, GALAXY,
} from '../space/astro';
import { safeZone, dateLabel } from './format';
import type { AppState } from '../state';
import { detectGpu, gpuLabel } from '../gpu';
import { sourcePrefs } from '../sources/prefs';

const DASH = '—';
const THROTTLE_MS = 250;
/** The weather lookup waits until place and hour have been still this long. */
const WEATHER_SETTLE_MS = 1000;
/** Playback faster than this (simulated seconds per second) makes no weather lookups. */
const WEATHER_MAX_PLAY_SPEED = 60;
const WEATHER_ROWS = ['temp', 'pres', 'cloud', 'refr', 'shift'];

/** Equatorial spin speed: one sidereal day per circumference. */
const EQ_SPEED_KMH = (2 * Math.PI * EARTH_RADIUS_KM) / (SIDEREAL_DAY_MS / 3_600_000);

function hms(deg: number): string {
  const s = Math.round((((deg % 360) + 360) % 360) / 15 * 3600);
  return `${Math.floor(s / 3600)}h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}m ${String(s % 60).padStart(2, '0')}s`;
}
const arcsec = (deg: number) => `${(deg * 3600).toFixed(1)}″`;
const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

interface Weather { tempC: number; pressureHPa: number; cloudPct: number; source: string }
/** One UTC day of hourly values per place, newest last. Only answers are kept, never failures. */
const weatherCache = new Map<string, Promise<Weather | null>>();
const WEATHER_CACHE_MAX = 32;
const WEATHER_TIMEOUT_MS = 10_000;
/** The request on the wire, if any: a newer request replaces it. */
let weatherInFlight: AbortController | null = null;

/**
 * Hourly temperature, surface pressure and cloud cover from Open-Meteo for the hour nearest `t`.
 * The place is sent rounded to two decimals (about 1 km), which is also how it is cached.
 * One request runs at a time: starting another cancels the one before it. A request that
 * fails, is refused or takes longer than 10 s gives null and is asked again next time.
 */
export function fetchWeather(lat: number, lon: number, t: Date, fetchFn: typeof fetch = fetch): Promise<Weather | null> {
  const date = t.toISOString().slice(0, 10);
  const key = `${lat.toFixed(2)},${lon.toFixed(2)},${date}`;
  const hit = weatherCache.get(key);
  if (hit) return hit.then((w) => w && pickHour(w, t));
  const ageDays = (Date.now() - t.getTime()) / 86_400_000;
  let base: string, source: string;
  if (ageDays <= 90 && ageDays >= -15) { base = 'https://api.open-meteo.com/v1/forecast'; source = ageDays > 0 ? 'Open-Meteo (recent)' : 'Open-Meteo forecast'; }
  else if (ageDays > 5) { base = 'https://archive-api.open-meteo.com/v1/archive'; source = 'Open-Meteo ERA5 reanalysis'; }
  else return Promise.resolve(null);
  const url = `${base}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=temperature_2m,surface_pressure,cloud_cover&start_date=${date}&end_date=${date}&timezone=GMT`;

  weatherInFlight?.abort();
  const ctrl = new AbortController();
  weatherInFlight = ctrl;
  const timeout = setTimeout(() => ctrl.abort(), WEATHER_TIMEOUT_MS);
  let req: Promise<Response>;
  try { req = fetchFn(url, { signal: ctrl.signal }); } catch (e) { req = Promise.reject(e); }
  const p: Promise<Weather | null> = req
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!j?.hourly?.time) return null;
      return { tempC: NaN, pressureHPa: NaN, cloudPct: NaN, source, hourly: j.hourly } as Weather & { hourly: Hourly };
    })
    .catch(() => null)
    .then((w) => {
      clearTimeout(timeout);
      if (weatherInFlight === ctrl) weatherInFlight = null;
      // A failure is not an answer: forget it so the next look asks again.
      if (!w && weatherCache.get(key) === p) weatherCache.delete(key);
      return w;
    });
  weatherCache.set(key, p);
  while (weatherCache.size > WEATHER_CACHE_MAX) weatherCache.delete(weatherCache.keys().next().value as string);
  return p.then((w) => w && pickHour(w, t));
}
interface Hourly { time: string[]; temperature_2m: (number | null)[]; surface_pressure: (number | null)[]; cloud_cover: (number | null)[] }
function pickHour(w: Weather, t: Date): Weather | null {
  const hr = (w as Weather & { hourly: Hourly }).hourly;
  const i = Math.max(0, Math.min(hr.time.length - 1, t.getUTCHours() + (t.getUTCMinutes() >= 30 ? 1 : 0)));
  const tempC = hr.temperature_2m[i], pressureHPa = hr.surface_pressure[i], cloudPct = hr.cloud_cover[i];
  if (tempC == null || pressureHPa == null) return null;
  return { tempC, pressureHPa, cloudPct: cloudPct ?? NaN, source: w.source };
}

export const mountMotion: Mount = (el, ctx) => {
  const { store } = ctx;
  const vals = new Map<string, HTMLElement>();
  const row = (label: string, id: string, hint?: string) => {
    const v = h('span', { class: 'ge-motion-val', 'data-testid': `motion-${id}` }, DASH);
    vals.set(id, v);
    return h('div', { class: 'ge-motion-row', title: hint }, h('span', { class: 'ge-motion-key' }, label), v);
  };
  const section = (title: string, ...rows: HTMLElement[]) =>
    h('details', { class: 'ge-motion-section', open: true }, h('summary', { class: 'ge-motion-label' }, title), ...rows);
  const note = (text: string) => h('p', { class: 'ge-motion-note' }, text);

  const root = h('div', { class: 'ge-motion' },
    section('Spin',
      row('Spin angle (sidereal time)', 'gast', 'Greenwich apparent sidereal time: how far Earth has turned relative to the stars'),
      row('Your speed from the spin', 'spinspeed', 'Speed of the ground at this latitude, carried east by Earth’s rotation'),
      row('One turn vs the stars', 'sidereal'),
      row('One turn vs the Sun', 'solar'),
      note('Earth must turn ~1° extra each day to face the Sun again, because it has moved ~1° along its orbit. That is the 3 m 56 s difference — switch “Holding” in Space view to see it.')),
    section('Orbit',
      row('Distance to the Sun', 'dist'),
      row('Speed around the Sun', 'orbspeed'),
      row('Next season', 'season'),
      note('Earth’s axis keeps pointing at the same spot among the stars (near Polaris) all year. As Earth goes around the Sun, first one hemisphere then the other leans toward it — that, not distance, makes the seasons.')),
    section('Moon',
      row('Phase', 'phase'),
      row('Distance', 'moondist')),
    section('Sun through the galaxy',
      row('Speed around the Milky Way', 'galspeed'),
      row('One lap (galactic year)', 'galyear'),
      row('Distance covered per day', 'galday'),
      row('Toward nearby stars (apex)', 'apex')),
    section('Check the math',
      row('Sun elevation (NOAA, this app)', 'el-noaa'),
      row('Sun elevation (VSOP87, independent)', 'el-ae'),
      row('Difference (elevation / azimuth)', 'el-diff'),
      row('3D globe vs sky numbers', 'model-diff', 'The Sun direction drawn in Space view, read back as elevation at this place, compared with the sky numbers'),
      note('Also checked against NASA/JPL Horizons and the US Naval Observatory for 2026: worst error 51″ in position, 31 s in sunrise (docs/ACCURACY.md).')),
    section('Air at this place',
      row('Temperature', 'temp'),
      row('Surface pressure', 'pres'),
      row('Cloud cover', 'cloud'),
      row('Refraction at the horizon', 'refr', 'How much the air lifts the Sun’s image at the horizon. Standard air: 1010 hPa, 10 °C'),
      row('Sunrise/sunset shift vs standard air', 'shift'),
      h('p', { class: 'ge-motion-note', 'data-testid': 'motion-wsource' }, 'Weather: Open-Meteo (needs internet).')),
    section('This computer',
      row('Graphics', 'gpu', 'The GPU the app is drawing with (it asks for the high-performance one)'),
      row('Rendering', 'gpumode')),
  );
  el.append(root);

  const set = (id: string, text: string) => { const e = vals.get(id); if (e && e.textContent !== text) e.textContent = text; };
  const gpu = detectGpu();
  set('gpu', gpuLabel(gpu));
  set('gpumode', !gpu.available ? 'No WebGL: 3D views unavailable' : gpu.software ? 'Software (no GPU): reduced detail' : `GPU accelerated · WebGL ${gpu.webgl2 ? 2 : 1}`);
  const wsrc = root.querySelector<HTMLElement>('[data-testid="motion-wsource"]')!;

  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wSeq = 0;
  let wKey = '';
  let wTimer: ReturnType<typeof setTimeout> | null = null;

  function render(s: AppState) {
    const t = s.time;
    const { lat, lon, timeZone } = s.location;
    set('gast', `${hms(gastDeg(t))} (${gastDeg(t).toFixed(2)}°)`);
    set('spinspeed', `${fmt(EQ_SPEED_KMH * Math.cos(lat * Math.PI / 180))} km/h east`);
    set('sidereal', '23 h 56 m 4.1 s');
    set('solar', '24 h (on average)');

    const au = earthSunDistanceAU(t);
    set('dist', `${au.toFixed(5)} AU · ${fmt(au * AU_KM / 1e6, 2)} million km`);
    set('orbspeed', `${earthOrbitalSpeedKmS(t).toFixed(2)} km/s · ${fmt(earthOrbitalSpeedKmS(t) * 3600)} km/h`);
    const next = [...seasons(t.getUTCFullYear()), ...seasons(t.getUTCFullYear() + 1)].find((x) => x.date.getTime() > t.getTime());
    if (next) {
      const days = (next.date.getTime() - t.getTime()) / 86_400_000;
      set('season', `${next.name}, ${dateLabel(next.date.getTime(), safeZone(timeZone))} (in ${days < 1 ? `${Math.round(days * 24)} h` : `${Math.round(days)} d`})`);
    }

    const ph = moonPhase(t);
    set('phase', `${ph.name}, ${Math.round(ph.illum * 100)}% lit`);
    set('moondist', `${fmt(moonDistanceKm(t))} km`);

    const v = sunGalacticSpeedKmS();
    set('galspeed', `≈ ${fmt(v)} km/s (${fmt(v * 3600)} km/h)`);
    set('galyear', `≈ ${fmt(galacticYearMyr())} million years`);
    set('galday', `≈ ${fmt(v * 86_400 / 1e6, 1)} million km`);
    set('apex', `${GALAXY.apexSpeedKmS} km/s toward Hercules (near Vega)`);

    const noaa = sunPosition(t, lat, lon);
    const ae = aeSunAltAz(t, lat, lon);
    const model = modelSunAltAz(t, lat, lon);
    set('el-noaa', `${noaa.geometricElevation.toFixed(4)}°`);
    set('el-ae', `${ae.el.toFixed(4)}°`);
    const dAz = Math.abs(((noaa.azimuth - ae.az + 540) % 360) - 180) * Math.cos(noaa.geometricElevation * Math.PI / 180);
    set('el-diff', `${arcsec(Math.abs(noaa.geometricElevation - ae.el))} / ${arcsec(dAz)}`);
    set('model-diff', arcsec(Math.abs(model.el - noaa.geometricElevation)));

    weather(s);
  }

  const clearWeather = (why: string) => {
    for (const id of WEATHER_ROWS) set(id, DASH);
    wsrc.textContent = why;
  };

  /**
   * Weather for the displayed place and hour. A time-lapse faster than
   * 1 min/s shows a new day every few frames, and each new day would be a new
   * request to a free public service: nothing is asked while one runs. At
   * other times the lookup waits until the place and hour have been still
   * for a second, so stepping or dragging through dates asks once, at the end.
   */
  function weather(s: AppState) {
    // Open-Meteo is a data source like any other: off means no request at all.
    if (!sourcePrefs.isOn('openmeteo')) {
      if (wTimer) { clearTimeout(wTimer); wTimer = null; }
      if (wKey !== 'off') {
        wKey = 'off';
        wSeq++;
        clearWeather('Weather: Open-Meteo is switched off in Settings.');
      }
      return;
    }
    if (s.playing && s.speed > WEATHER_MAX_PLAY_SPEED) {
      if (wTimer) { clearTimeout(wTimer); wTimer = null; }
      if (wKey !== 'paused') {
        wKey = 'paused';
        wSeq++; // an answer still on its way belongs to a date no longer shown
        clearWeather('Weather: paused during fast playback.');
      }
      return;
    }
    const t = s.time;
    const { lat, lon } = s.location;
    const key = `${lat.toFixed(2)},${lon.toFixed(2)},${t.toISOString().slice(0, 13)}`;
    if (key === wKey) return;
    wKey = key;
    const seq = ++wSeq;
    if (wTimer) clearTimeout(wTimer);
    wTimer = setTimeout(() => {
      wTimer = null;
      void fetchWeather(lat, lon, t).then((w) => {
        if (seq !== wSeq) return;
        if (!w) {
          clearWeather('Weather: no data for this date (Open-Meteo covers 1940 → 16 days ahead; needs internet).');
          return;
        }
        set('temp', `${w.tempC.toFixed(1)} °C`);
        set('pres', `${w.pressureHPa.toFixed(1)} hPa`);
        set('cloud', Number.isFinite(w.cloudPct) ? `${Math.round(w.cloudPct)}%${w.cloudPct > 80 ? ' (Sun likely hidden)' : ''}` : DASH);
        set('refr', `${refractionDeg(0, w.pressureHPa, w.tempC).toFixed(3)}° (standard ${refractionDeg(0).toFixed(3)}°)`);
        const sh = sunriseShiftSec(lat, sunPosition(t, lat, lon).declination, w.pressureHPa, w.tempC);
        set('shift', sh == null ? DASH : `${Math.abs(sh).toFixed(0)} s ${sh >= 0 ? 'earlier rise / later set' : 'later rise / earlier set'}`);
        wsrc.textContent = `Weather: ${w.source}, hour nearest the displayed time.`;
      });
    }, WEATHER_SETTLE_MS);
  }

  const schedule = (s: AppState) => {
    const now = Date.now();
    if (now - last >= THROTTLE_MS) { last = now; render(s); return; }
    if (timer) return;
    timer = setTimeout(() => { timer = null; last = Date.now(); render(store.get()); }, THROTTLE_MS);
  };
  render(store.get());
  const unsubPrefs = sourcePrefs.subscribe(() => weather(store.get()));
  const unsub = store.subscribe((s, p) => {
    if (s.time !== p.time || s.location !== p.location || s.playing !== p.playing || s.speed !== p.speed) schedule(s);
  });
  return {
    destroy() {
      unsub();
      unsubPrefs();
      if (timer) clearTimeout(timer);
      if (wTimer) clearTimeout(wTimer);
      wSeq++;
      root.remove();
    },
  };
};
