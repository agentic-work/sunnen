// Floating place / coordinate search box (Google-Earth-like).
import './search.css';
import { h, type Mount } from './component';
import { latLon } from './format';
import type { Place } from '../types';

const DEBOUNCE_MS = 300;
const MIN_CHARS = 2;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Map zoom appropriate for a geocoder result kind. */
export function zoomFor(kind: string): number {
  switch ((kind || '').toLowerCase()) {
    case 'country':
      return 4;
    case 'state':
    case 'region':
    case 'province':
      return 6;
    case 'city':
    case 'town':
      return 10;
    case 'village':
    case 'suburb':
      return 13;
    default:
      return 15;
  }
}

export type CoordParse = { lat: number; lon: number } | 'out-of-range' | null;

const COORD_RE = /^\s*([+-]?\d+(?:\.\d+)?)\s*(?:,\s*|\s+)([+-]?\d+(?:\.\d+)?)\s*$/;

/**
 * Parse "lat, lon" or "lat lon" (decimals / negatives allowed).
 * Returns null if the text is not a coordinate pair, 'out-of-range' if it is
 * one but lat/lon are outside [-90,90] / [-180,180].
 */
export function parseLatLon(q: string): CoordParse {
  const m = COORD_RE.exec(q);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return 'out-of-range';
  return { lat, lon };
}

function svgIcon(paths: string[], cls: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', cls);
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

let idSeq = 0;

export const mountSearch: Mount = (el, ctx) => {
  const uid = `ge-search-${++idSeq}`;
  const input = h('input', {
    class: 'ge-search-input',
    type: 'text',
    'data-testid': 'search-input',
    placeholder: 'Search places or enter lat, lon',
    autocomplete: 'off',
    spellcheck: 'false',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': `${uid}-list`,
    'aria-label': 'Search places or coordinates',
  });
  const clearBtn = h('button', {
    class: 'ge-search-clear',
    type: 'button',
    'data-testid': 'search-clear',
    'aria-label': 'Clear search',
    title: 'Clear',
    hidden: true,
  }, svgIcon(['M6 6l12 12', 'M18 6L6 18'], 'ge-search-clear-icon'));
  const spinner = h('span', { class: 'ge-search-spinner', 'aria-hidden': 'true', hidden: true });
  const bar = h('div', { class: 'ge-search-bar' },
    svgIcon(['M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z', 'M21 21l-5.2-5.2'], 'ge-search-icon'),
    input, spinner, clearBtn);
  const list = h('div', { class: 'ge-search-list', id: `${uid}-list`, role: 'listbox' });
  const status = h('div', { class: 'ge-search-status', 'data-testid': 'search-status', role: 'status' });
  const dropdown = h('div', { class: 'ge-search-dropdown', hidden: true }, status, list);
  const root = h('div', { class: 'ge-search' }, bar, dropdown);
  el.append(root);

  let results: Place[] = [];
  let active = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let querySeq = 0; // increments on every query change; stale responses are dropped
  let selectSeq = 0;
  let destroyed = false;
  // Search-as-you-type only with MapTiler, whose API allows autocomplete. The
  // public Nominatim server's usage policy forbids it, so with Nominatim (the
  // default, and the browser build) or an unknown provider a search is sent
  // only when the user presses Enter. Read at mount and again on focus, since
  // Settings can switch the geocoder while the app runs.
  let typeAhead = false;
  let providerSeq = 0;
  const refreshProvider = () => {
    const seq = ++providerSeq;
    void Promise.resolve().then(() => ctx.backend.AppInfo())
      .then((info) => { if (seq === providerSeq) typeAhead = info?.geocoderProvider === 'maptiler'; })
      .catch(() => { if (seq === providerSeq) typeAhead = false; });
  };
  refreshProvider();

  const setLoading = (on: boolean) => {
    spinner.hidden = !on;
    root.classList.toggle('ge-search-loading', on);
  };

  const open = () => {
    dropdown.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  const close = () => {
    dropdown.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const setStatus = (text: string, kind: 'info' | 'error' | 'loading' = 'info') => {
    status.textContent = text;
    status.hidden = !text;
    status.className = `ge-search-status ge-search-status-${kind}`;
  };

  const highlight = (i: number) => {
    const items = list.querySelectorAll<HTMLElement>('[data-testid="search-result"]');
    active = items.length ? Math.max(0, Math.min(i, items.length - 1)) : -1;
    items.forEach((it, j) => {
      const on = j === active;
      it.classList.toggle('ge-search-active', on);
      it.setAttribute('aria-selected', String(on));
      if (on) {
        input.setAttribute('aria-activedescendant', it.id);
        it.scrollIntoView?.({ block: 'nearest' });
      }
    });
    if (active < 0) input.removeAttribute('aria-activedescendant');
  };

  const render = (places: Place[]) => {
    results = places;
    active = -1;
    list.replaceChildren(
      ...places.map((p, i) => {
        const tagText = [p.kind, p.country].filter(Boolean).join(' · ');
        const item = h('div', {
          class: 'ge-search-result',
          'data-testid': 'search-result',
          role: 'option',
          id: `${uid}-opt-${i}`,
          'aria-selected': 'false',
        },
        h('div', { class: 'ge-search-result-main' },
          h('span', { class: 'ge-search-result-name' }, p.name || p.displayName),
          tagText ? h('span', { class: 'ge-search-result-tag' }, tagText) : null),
        p.displayName && p.displayName !== p.name
          ? h('div', { class: 'ge-search-result-detail', title: p.displayName }, p.displayName)
          : null);
        item.addEventListener('mousedown', (e) => e.preventDefault()); // keep input focus
        item.addEventListener('click', () => void select(p));
        item.addEventListener('mouseenter', () => highlight(i));
        return item;
      }),
    );
  };

  const reset = () => {
    render([]);
    setStatus('');
    setLoading(false);
    close();
  };

  const runSearch = async (q: string) => {
    const seq = querySeq;
    setLoading(true);
    render([]);
    setStatus('Searching…', 'loading');
    open();
    try {
      const places = await ctx.backend.Search(q);
      if (destroyed || seq !== querySeq) return;
      render(Array.isArray(places) ? places : []);
      setStatus(results.length ? '' : 'No results');
    } catch (err) {
      if (destroyed || seq !== querySeq) return;
      render([]);
      setStatus(`Search failed${err instanceof Error && err.message ? `: ${err.message}` : ''}`, 'error');
    } finally {
      if (!destroyed && seq === querySeq) setLoading(false);
    }
  };

  const onInput = () => {
    const q = input.value.trim();
    clearBtn.hidden = input.value === '';
    querySeq++;
    clearTimeout(timer);
    timer = undefined;
    setLoading(false);

    const coord = parseLatLon(q);
    if (coord === 'out-of-range') {
      render([]);
      setStatus('Coordinates out of range (lat ±90, lon ±180)', 'error');
      open();
      return;
    }
    if (coord) {
      const label = latLon(coord.lat, coord.lon);
      render([{
        name: label, displayName: `Go to ${label}`, lat: coord.lat, lon: coord.lon,
        kind: 'coordinates', country: '', bbox: [0, 0, 0, 0], timeZone: '',
      }]);
      setStatus('');
      open();
      highlight(0);
      return;
    }
    if (q.length < MIN_CHARS) {
      reset();
      return;
    }
    if (!typeAhead) {
      render([]);
      setStatus('Press Enter to search');
      open();
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      void runSearch(q);
    }, DEBOUNCE_MS);
  };

  async function select(p: Place) {
    const seq = ++selectSeq;
    const { lat, lon } = p;
    // A geocoder row is outside data: never put an impossible place in the store.
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      setStatus('That result has no usable position', 'error');
      return;
    }
    let timeZone = p.timeZone;
    if (!timeZone) {
      try {
        timeZone = (await ctx.backend.TimeZoneAt(lat, lon, Date.now()))?.name || 'UTC';
      } catch {
        timeZone = 'UTC';
      }
      if (destroyed || seq !== selectSeq) return;
    }
    const name = p.name || p.displayName;
    ctx.store.set({ location: { lat, lon, name, timeZone } });
    ctx.flyTo(lat, lon, zoomFor(p.kind));
    // Supersede any in-flight search so it can't reopen the dropdown.
    querySeq++;
    clearTimeout(timer);
    timer = undefined;
    input.value = name;
    clearBtn.hidden = name === '';
    setLoading(false);
    close();
  }

  const onKeyDown = (e: KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
        if (!results.length) return;
        e.preventDefault();
        open();
        highlight(active < 0 ? 0 : (active + 1) % results.length);
        break;
      case 'ArrowUp':
        if (!results.length) return;
        e.preventDefault();
        open();
        highlight(active <= 0 ? results.length - 1 : active - 1);
        break;
      case 'Enter': {
        e.preventDefault();
        if (results.length) {
          void select(results[active >= 0 ? active : 0]);
        } else {
          // Search now (flushing any pending debounce), unless the text is too
          // short, is coordinates, or its search is already running.
          const q = input.value.trim();
          if (q.length < MIN_CHARS || parseLatLon(q) !== null || !spinner.hidden) break;
          clearTimeout(timer);
          timer = undefined;
          void runSearch(q);
        }
        break;
      }
      case 'Escape':
        if (!dropdown.hidden) {
          e.preventDefault();
          close();
        }
        break;
    }
  };

  const onFocus = () => {
    refreshProvider();
    if (results.length || status.textContent) open();
  };

  const onClear = () => {
    input.value = '';
    querySeq++;
    clearTimeout(timer);
    timer = undefined;
    clearBtn.hidden = true;
    reset();
    input.focus();
  };

  const onDocPointer = (e: Event) => {
    if (!root.contains(e.target as Node)) close();
  };

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('focus', onFocus);
  clearBtn.addEventListener('click', onClear);
  document.addEventListener('mousedown', onDocPointer, true);
  document.addEventListener('touchstart', onDocPointer, true);

  return {
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      timer = undefined;
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeyDown);
      input.removeEventListener('focus', onFocus);
      clearBtn.removeEventListener('click', onClear);
      document.removeEventListener('mousedown', onDocPointer, true);
      document.removeEventListener('touchstart', onDocPointer, true);
      root.remove();
    },
  };
};
