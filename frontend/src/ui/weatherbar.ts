// The live-data bar: a timeline one week either side of now, with "now" in
// the middle. Dragging it moves the app's one clock (store.time), so the sun,
// the weather picture, earthquakes and everything else stay on the same
// instant. Next to it: what the weather layer is showing, from which source,
// for what time, and whether that is OBSERVED or a FORECAST.
import './weatherbar.css';
import { h, type Component, type Mount } from './component';
import type { AppState } from '../state';
import { clock, safeZone, zoneAbbrev } from './format';
import { SOURCES, sourceById } from '../sources/registry';
import { sourcePrefs, type SourcePrefsStore } from '../sources/prefs';
import { liveReadout, type LiveReadout, type ReadoutStore } from '../sources/status';
import { openSettings } from './settings';

export const STEP_MS = 5 * 60_000;
export const WEEK_MS = 7 * 86_400_000;
export const STEPS = WEEK_MS / STEP_MS; // 2016 steps each side
/** Timeline features: any of these being on shows the bar. */
const TIMELINE = new Set(['weather', 'quakes', 'aurora', 'storms', 'satellites']);

export interface WeatherBarDeps {
  prefs: SourcePrefsStore;
  readout: ReadoutStore;
  now?: () => number;
  openSettings?: () => void;
  /** Where the folded state is remembered (default: localStorage; null: nowhere). */
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null;
  /** Window height used to decide whether the timeline starts folded (default: window.innerHeight). */
  viewportHeight?: number;
  /** Called after the bar changed height (folded or unfolded). */
  onResize?: () => void;
}

export const FOLD_KEY = 'sunnen.wx.folded.v1';
/** A window shorter than this starts with the timeline folded. */
export const FOLD_BELOW_PX = 760;

function browserStorage(): WeatherBarDeps['storage'] {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

/** Slider position for an instant: 5-minute steps from now, or null outside the week. */
export function sliderValue(t: number, now: number): number | null {
  const v = Math.round((t - now) / STEP_MS);
  return Math.abs(v) > STEPS ? null : v;
}

/** "in 3 h", "2 days ago", "now". */
export function relative(t: number, now: number): string {
  const d = t - now;
  const a = Math.abs(d);
  if (a < 150_000) return 'now';
  const text = a < 90 * 60_000 ? `${Math.round(a / 60_000)} min`
    : a < 36 * 3_600_000 ? `${Math.round(a / 3_600_000)} h`
    : `${(a / 86_400_000).toFixed(1).replace(/\.0$/, '')} days`;
  return d > 0 ? `in ${text}` : `${text} ago`;
}

function dayMonth(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ms));
}

export function createWeatherBarMount(deps: WeatherBarDeps): Mount {
  return (el, ctx) => mountWith(el, ctx.store, deps);
}

function mountWith(el: HTMLElement, store: { get(): AppState; set(p: Partial<AppState>): void; subscribe(f: (s: AppState, p: AppState) => void): () => void }, d: WeatherBarDeps): Component {
  const now = d.now ?? Date.now;
  const open = d.openSettings ?? openSettings;
  const offs: (() => void)[] = [];
  const on = (t: EventTarget, ev: string, f: (e: Event) => void) => {
    t.addEventListener(ev, f);
    offs.push(() => t.removeEventListener(ev, f));
  };

  const srcBtn = h('button', { type: 'button', class: 'ge-wx-sources', 'data-testid': 'wx-sources', title: 'Choose data sources' }, 'Live data');
  const offNote = h('span', { class: 'ge-wx-off', 'data-testid': 'wx-off' },
    'Weather, earthquakes and aurora are off. Choose which sources to switch on.');

  const marks = h('div', { class: 'ge-wx-marks', 'aria-hidden': 'true' });
  const slider = h('input', {
    type: 'range', min: -STEPS, max: STEPS, step: 1, class: 'ge-wx-slider', 'data-testid': 'wx-slider',
    'aria-label': 'Weather timeline: one week back to one week ahead',
  });
  const ticks = h('div', { class: 'ge-wx-ticks', 'aria-hidden': 'true' },
    ...[-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7].map((dd) => h('span', {
      class: `ge-wx-tick${dd === 0 ? ' ge-wx-tick--now' : ''}`, style: `left:${((dd + 7) / 14) * 100}%`,
    }, dd === 0 ? 'now' : Math.abs(dd) === 7 || Math.abs(dd) % 2 === 1 ? `${dd > 0 ? '+' : '−'}${Math.abs(dd)}d` : '')));
  const track = h('div', { class: 'ge-wx-track' },
    h('div', { class: 'ge-wx-rail' },
      h('div', { class: 'ge-wx-past', title: 'Past: observed' }, h('span', {}, 'observed')),
      h('div', { class: 'ge-wx-future', title: 'Future: forecast' }, h('span', {}, 'forecast')),
      marks),
    slider, ticks);

  const kindEl = h('span', { class: 'ge-wx-kind', 'data-testid': 'wx-kind' });
  const labelEl = h('span', { class: 'ge-wx-label', 'data-testid': 'wx-label' });
  const timeEl = h('span', { class: 'ge-wx-time', 'data-testid': 'wx-time' });
  const noteEl = h('div', { class: 'ge-wx-note', 'data-testid': 'wx-note' });
  const extrasEl = h('div', { class: 'ge-wx-extras', 'data-testid': 'wx-extras' });
  const readoutEl = h('div', { class: 'ge-wx-readout', 'data-testid': 'wx-readout', role: 'status', 'aria-live': 'polite' },
    h('div', { class: 'ge-wx-line' }, kindEl, labelEl, timeEl), noteEl, extrasEl);

  const foldBtn = h('button', { type: 'button', class: 'ge-wx-fold', 'data-testid': 'wx-fold' });
  const root = h('div', { class: 'ge-wx', 'data-testid': 'weatherbar', role: 'group', 'aria-label': 'Live data timeline' },
    srcBtn, offNote, track, readoutEl, foldBtn);
  el.append(root);

  // The timeline can be folded away to one line. In a short window it starts
  // folded; the choice is remembered once the user has made one.
  const storage = d.storage === undefined ? browserStorage() : d.storage;
  let folded = false;
  try {
    const saved = storage?.getItem(FOLD_KEY);
    folded = saved === '1' || (saved !== '0' && (d.viewportHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 900)) < FOLD_BELOW_PX);
  } catch { /* no storage */ }
  const showFold = () => {
    root.setAttribute('data-folded', String(folded));
    foldBtn.textContent = folded ? '▴' : '▾';
    const label = folded ? 'Show the live-data timeline' : 'Hide the live-data timeline';
    foldBtn.title = label;
    foldBtn.setAttribute('aria-label', label);
    foldBtn.setAttribute('aria-expanded', String(!folded));
  };
  showFold();
  on(foldBtn, 'click', () => {
    folded = !folded;
    try { storage?.setItem(FOLD_KEY, folded ? '1' : '0'); } catch { /* private mode */ }
    showFold();
    d.onResize?.();
  });

  on(srcBtn, 'click', () => open());
  let dragging = false;
  on(slider, 'pointerdown', () => { dragging = true; });
  const endDrag = () => { if (dragging) { dragging = false; render(); } };
  on(window, 'pointerup', endDrag);
  on(window, 'pointercancel', endDrag);
  on(slider, 'input', () => {
    const v = Math.max(-STEPS, Math.min(STEPS, Math.round(Number(slider.value))));
    if (v === 0) { store.set({ live: true, playing: false, time: new Date(now()) }); return; }
    const t = Math.round((now() + v * STEP_MS) / STEP_MS) * STEP_MS;
    store.set({ live: false, playing: false, time: new Date(t) });
  });

  const last: Record<string, string> = {};
  const put = (node: HTMLElement, k: string, v: string) => { if (last[k] !== v) { last[k] = v; node.textContent = v; } };
  const attr = (node: HTMLElement, k: string, name: string, v: string) => { if (last[k] !== v) { last[k] = v; node.setAttribute(name, v); } };

  function render() {
    const s = store.get();
    const p = d.prefs.get();
    const r: LiveReadout = d.readout.get();
    const n = now();
    const t = s.time.getTime();
    const active = SOURCES.some((src) => p.on[src.id] && TIMELINE.has(src.feature));
    attr(root, 'active', 'data-active', String(active));
    if (!active) return;

    const v = sliderValue(t, n);
    attr(root, 'range', 'data-range', v === null ? (t < n ? 'before' : 'after') : 'in');
    if (!dragging) {
      const sv = String(v ?? (t < n ? -STEPS : STEPS));
      if (slider.value !== sv) slider.value = sv;
    }

    const tz = safeZone(s.location.timeZone);
    const w = r.weather;
    attr(root, 'kind', 'data-kind', w.kind);
    if (w.kind === 'none') {
      put(kindEl, 'kindText', v === null ? 'OUT OF RANGE' : 'NO PICTURE');
      put(labelEl, 'label', '');
      put(timeEl, 'time', '');
      put(noteEl, 'note', v === null ? 'The weather timeline covers one week either side of now.' : w.note);
    } else {
      put(kindEl, 'kindText', w.kind === 'forecast' ? 'FORECAST' : 'OBSERVED');
      const provider = sourceById(w.source)?.provider ?? '';
      put(labelEl, 'label', `${w.label} · ${provider}`);
      put(timeEl, 'time', `${dayMonth(w.time, tz)} ${clock(w.time, tz)} ${zoneAbbrev(w.time, tz)} (${relative(w.time, n)})`);
      put(noteEl, 'note', w.note);
    }

    const bits: string[] = [];
    if (r.quakes) bits.push(r.quakes.shown === r.quakes.total ? `${r.quakes.total} earthquakes (M2.5+) in the past week` : `${r.quakes.shown} of the past week's ${r.quakes.total} earthquakes (M2.5+) had happened by this time`);
    if (r.aurora) bits.push(r.aurora.shown ? `Aurora forecast shown (peak ${r.aurora.peak}%)` : 'Aurora: only forecast for about now');
    if (r.storms) bits.push(r.storms.count ? `Storms: ${r.storms.names.join(', ')}` : 'No active tropical storms (Atlantic, East and Central Pacific)');
    if (r.satellites) bits.push(r.satellites.nextPass || `${r.satellites.count} satellites`);
    put(extrasEl, 'extras', bits.join('  ·  '));
    // Compact layouts cut these lines short; the whole text is in the tooltip.
    attr(readoutEl, 'tip', 'title', [labelEl.textContent, timeEl.textContent, noteEl.textContent, ...bits].filter(Boolean).join(' · '));

    // Marks on the rail for the stronger earthquakes of the past week.
    const strong = r.quakes?.strong ?? [];
    const key = strong.map((q) => `${Math.round((q.time - n) / (30 * 60_000))}:${q.mag}`).join(',');
    if (last.marks !== key) {
      last.marks = key;
      marks.replaceChildren(...strong.filter((q) => Math.abs(q.time - n) <= WEEK_MS).map((q) => h('i', {
        class: `ge-wx-mark${q.mag >= 6.5 ? ' ge-wx-mark--big' : ''}`,
        style: `left:${(((q.time - n) / WEEK_MS + 1) / 2) * 100}%`, title: `M ${q.mag.toFixed(1)} earthquake`,
      })));
    }
  }

  render();
  const unsubs = [store.subscribe(() => render()), d.prefs.subscribe(() => render()), d.readout.subscribe(() => render())];

  return {
    destroy() {
      unsubs.forEach((f) => f());
      offs.forEach((f) => f());
      root.remove();
    },
  };
}

export const mountWeatherBar: Mount = createWeatherBarMount({ prefs: sourcePrefs, readout: liveReadout });
