// Settings: the "Data sources" section. One row per source with its switch,
// what it shows, coverage, licence, the credit shown on the map, and a live
// status. Sources that need a key get a key field (saved to the system key
// store by the backend, never kept by the page), numbered instructions, and a
// button that opens the provider's sign-up page in the system browser.
import './settings.css';
import { h, type Component, type Mount } from './component';
import type { Backend } from '../types';
import { SOURCES, type Feature, type Source } from '../sources/registry';
import { sourcePrefs, type SourcePrefsStore } from '../sources/prefs';
import { sourceStatus, type SourceStatus, type StatusStore } from '../sources/status';
import type { KeyController } from '../sources/keys';

export interface SettingsDeps {
  prefs: SourcePrefsStore;
  status: StatusStore;
  keys: KeyController;
}

const GROUPS: { title: string; hint: string; features: Feature[] }[] = [
  { title: 'Weather timeline', hint: 'One week back to one week ahead. Past pictures are observed; future ones are forecasts.', features: ['weather'] },
  { title: 'Earth and sky, live', hint: 'Shown on the map at the time selected on the time bar.', features: ['quakes', 'aurora', 'storms', 'satellites'] },
  { title: 'Daily satellite imagery', hint: 'Drawn over the base map for the selected day.', features: ['overlays'] },
  { title: 'Base map', hint: 'The base maps are NASA GIBS unless you add your own MapTiler key.', features: ['basemap'] },
  { title: 'Other accounts', hint: '', features: ['account'] },
];

const STATE_LABEL: Record<SourceStatus['state'], string> = {
  off: 'Off', waiting: 'On', loading: 'Checking', ok: 'Working', 'needs-key': 'Needs a key', error: 'Error',
};

const ICON_GEAR = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/></g></svg>';

let opener: (() => void) | null = null;
/** Open the settings dialog from anywhere (no-op until it is mounted). */
export function openSettings(): void { opener?.(); }

export function createSettingsMount(deps: SettingsDeps): Mount {
  return (el, ctx) => mountWith(el, ctx.backend, deps);
}

function mountWith(el: HTMLElement, backend: Backend, { prefs, status, keys }: SettingsDeps): Component {
  const offs: (() => void)[] = [];
  const on = (t: EventTarget, ev: string, f: (e: Event) => void) => {
    t.addEventListener(ev, f);
    offs.push(() => t.removeEventListener(ev, f));
  };

  const openBtn = h('button', { type: 'button', class: 'ge-icon ge-settings-open', 'data-testid': 'settings-open', title: 'Settings and data sources', 'aria-label': 'Settings and data sources' });
  openBtn.innerHTML = ICON_GEAR;
  el.append(openBtn);

  const closeBtn = h('button', { type: 'button', class: 'ge-icon', 'data-testid': 'settings-close', title: 'Close', 'aria-label': 'Close settings' }, '×');
  const body = h('div', { class: 'ge-set-body' });
  const dialog = h('div', { class: 'ge-set-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Settings', tabindex: -1 },
    h('header', { class: 'ge-set-head' }, h('h2', {}, 'Settings'), closeBtn),
    body);
  const overlay = h('div', { class: 'ge-set-overlay', 'data-testid': 'settings', hidden: true }, dialog);
  (el.ownerDocument?.body ?? el).append(overlay);

  body.append(
    h('h3', { class: 'ge-set-section' }, 'Data sources'),
    h('p', { class: 'ge-set-intro' },
      'Each source is contacted only while its switch is on. Keys are kept in this computer’s key store '
      + '(Windows Credential Manager or the macOS Keychain), never in a file, and are sent only to the service they belong to.'),
  );

  interface Row { src: Source; sw: HTMLInputElement; pill: HTMLElement; detail: HTMLElement; keyNote?: HTMLElement; removeBtn?: HTMLButtonElement; testBtn?: HTMLButtonElement; layerInputs: Map<string, HTMLInputElement> }
  const rows: Row[] = [];

  const linkBtn = (src: Source, kind: 'signup' | 'docs', label: string, testid: string) => {
    const b = h('button', { type: 'button', class: 'ge-set-link', 'data-testid': testid, title: 'Opens in your web browser' }, `${label} ↗`);
    on(b, 'click', () => { void backend.OpenSourceLink(src.id, kind).catch(() => { /* nothing to open */ }); });
    return b;
  };

  const buildRow = (src: Source): HTMLElement => {
    const sw = h('input', { type: 'checkbox', class: 'ge-layers-input', 'data-testid': `source-switch-${src.id}`, 'aria-label': `${src.name}: on or off` });
    if (src.planned) sw.disabled = true;
    on(sw, 'change', () => prefs.setOn(src.id, sw.checked));
    const pill = h('span', { class: 'ge-set-pill', 'data-testid': `source-status-${src.id}` });
    const detail = h('div', { class: 'ge-set-detail', 'data-testid': `source-detail-${src.id}` });
    const row: Row = { src, sw, pill, detail, layerInputs: new Map() };

    const head = h('div', { class: 'ge-set-rowhead' },
      h('label', { class: 'ge-set-switch' }, sw, h('span', { class: 'ge-layers-switch', 'aria-hidden': 'true' })),
      h('div', { class: 'ge-set-name' }, h('strong', {}, src.name), h('span', { class: 'ge-set-provider' }, src.provider)),
      pill);
    const facts = h('dl', { class: 'ge-set-facts' },
      h('dt', {}, 'Coverage'), h('dd', {}, src.coverage),
      h('dt', {}, 'Licence'), h('dd', {}, src.licence),
      h('dt', {}, 'Credit on the map'), h('dd', {}, src.attribution),
      ...(src.note ? [h('dt', {}, 'Note'), h('dd', {}, src.note)] : []));
    const el = h('section', { class: 'ge-set-row', 'data-testid': `source-${src.id}` },
      head, h('p', { class: 'ge-set-what' }, src.what), detail, facts);

    if (src.layers?.length) {
      const chips = src.layers.map((l) => {
        const inp = h('input', { type: 'checkbox', 'data-testid': `source-layer-${l.id}` });
        on(inp, 'change', () => prefs.setLayer(l.id, inp.checked));
        row.layerInputs.set(l.id, inp);
        return h('label', { class: 'ge-set-chip', title: l.what }, inp, h('span', {}, l.name));
      });
      el.append(h('div', { class: 'ge-set-chips', role: 'group', 'aria-label': 'Layers' }, ...chips));
    }

    if (src.key) {
      const input = h('input', {
        type: 'password', class: 'ge-set-key', 'data-testid': `source-key-${src.id}`, placeholder: 'Paste your key',
        autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': `${src.name} key`,
      });
      const save = h('button', { type: 'button', class: 'ge-primary', 'data-testid': `source-save-${src.id}` }, 'Save key');
      const test = h('button', { type: 'button', 'data-testid': `source-test-${src.id}` }, 'Test key');
      const remove = h('button', { type: 'button', 'data-testid': `source-remove-${src.id}` }, 'Remove');
      const note = h('div', { class: 'ge-set-keynote', 'data-testid': `source-keynote-${src.id}`, role: 'status' });
      row.keyNote = note;
      row.removeBtn = remove;
      row.testBtn = test;
      const say = (msg: string, kind: 'ok' | 'bad' | '' = '') => {
        note.textContent = msg;
        note.dataset.kind = kind;
      };
      const busy = async (btn: HTMLButtonElement, f: () => Promise<void>) => {
        btn.disabled = true;
        try { await f(); } finally { btn.disabled = false; render(); }
      };
      on(save, 'click', () => void busy(save, async () => {
        try {
          await keys.save(src.id, input.value);
          input.value = ''; // the page does not keep the key
          say('Saved in the system key store.', 'ok');
        } catch (e) { say(e instanceof Error ? e.message : 'Could not save the key.', 'bad'); }
      }));
      on(test, 'click', () => void busy(test, async () => {
        say('Checking…');
        const r = await keys.test(src.id, input.value);
        say(r.message, r.ok ? 'ok' : 'bad');
      }));
      on(remove, 'click', () => void busy(remove, async () => {
        try { await keys.clear(src.id); say('The saved key was removed.'); } catch (e) { say(e instanceof Error ? e.message : 'Could not remove the key.', 'bad'); }
      }));
      on(input, 'keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') save.click(); });
      el.append(h('div', { class: 'ge-set-keybox' },
        h('div', { class: 'ge-set-keyrow' }, input, save, test, remove),
        note,
        h('div', { class: 'ge-set-howto' },
          h('div', { class: 'ge-set-howto-title' }, 'How to get a key'),
          h('ol', {}, ...src.key.steps.map((s) => h('li', {}, s))),
          h('p', { class: 'ge-set-allowance' }, src.key.allowance),
          linkBtn(src, 'signup', 'Open the sign-up page', `source-signup-${src.id}`))));
    }
    el.append(h('div', { class: 'ge-set-links' }, linkBtn(src, 'docs', 'Terms and documentation', `source-docs-${src.id}`)));
    rows.push(row);
    return el;
  };

  for (const g of GROUPS) {
    const list = SOURCES.filter((s) => g.features.includes(s.feature));
    if (!list.length) continue;
    body.append(h('div', { class: 'ge-set-group' },
      h('h4', {}, g.title), g.hint ? h('p', { class: 'ge-set-hint' }, g.hint) : null, ...list.map(buildRow)));
  }

  // About: which build this is, the licence, and what the app is made of.
  const versionEl = h('p', { class: 'ge-set-version', 'data-testid': 'about-version' }, 'Sunnen');
  body.append(
    h('h3', { class: 'ge-set-section' }, 'About'),
    h('div', { class: 'ge-set-about', 'data-testid': 'settings-about' },
      versionEl,
      h('p', {}, '© 2026 AgenticWork LLC. Open source under the MIT licence.'),
      h('p', {}, 'Sun positions follow the NOAA Solar Calculator method (Jean Meeus, Astronomical Algorithms). '
        + 'Default imagery: NASA EOSDIS GIBS. Terrain: AWS Terrain Tiles (Mapzen, with data from USGS, NASA and others). '
        + 'Place search without a MapTiler key: OpenStreetMap Nominatim, © OpenStreetMap contributors. '
        + 'Each data source above lists its own credit and licence.'),
      h('p', {}, 'Built with MapLibre GL JS (BSD 3-Clause), three.js (MIT), Astronomy Engine (MIT), Wails (MIT), '
        + 'tzf (MIT) and go-keyring (MIT). Earth and Moon pictures in the Space view: Solar System Scope (CC BY 4.0). '
        + 'Star positions: Yale Bright Star Catalogue. '
        + 'The full notices are in THIRD_PARTY_NOTICES.md, which ships with the source.')));
  const showVersion = () => {
    void Promise.resolve().then(() => backend.AppInfo()).then((info) => {
      const build = info?.build && info.build !== 'dev' ? ` (build ${info.build})` : info?.build === 'dev' ? ' (development build)' : '';
      versionEl.textContent = `Sunnen ${info?.version ?? ''}${build}`.trim();
    }).catch(() => { /* keep the plain name */ });
  };

  function render() {
    const p = prefs.get();
    for (const r of rows) {
      if (r.src.planned) {
        r.pill.textContent = 'Not built yet';
        r.pill.dataset.state = 'planned';
        r.detail.textContent = 'Listed only: this source is not contacted and cannot be switched on in this version.';
        continue;
      }
      const isOn = p.on[r.src.id] === true;
      if (r.sw.checked !== isOn) r.sw.checked = isOn;
      const st = isOn ? status.of(r.src.id) : { state: 'off' as const };
      const shown = st.state === 'off' && isOn ? { state: 'waiting' as const } : st;
      r.pill.textContent = STATE_LABEL[shown.state];
      r.pill.dataset.state = shown.state;
      r.detail.textContent = shown.detail ?? (shown.state === 'off' ? 'Off: this source is not contacted.' : '');
      for (const [id, inp] of r.layerInputs) {
        const v = p.layers[id] === true;
        if (inp.checked !== v) inp.checked = v;
        inp.disabled = !isOn;
      }
      if (r.src.key) {
        const k = keys.info(r.src.id);
        if (r.removeBtn) r.removeBtn.hidden = !(k?.hasKey && k.from === 'keystore');
        if (r.keyNote && !r.keyNote.textContent && k?.hasKey) {
          r.keyNote.textContent = k.from === 'env'
            ? `Using the key from the ${k.env} environment variable. It overrides a saved key.`
            : 'A key is saved in the system key store.';
        }
      }
    }
  }

  let lastFocus: HTMLElement | null = null;
  const open = () => {
    if (!overlay.hidden) return;
    lastFocus = (el.ownerDocument?.activeElement as HTMLElement | null) ?? null;
    overlay.hidden = false;
    void keys.refresh();
    showVersion();
    render();
    dialog.focus();
  };
  const close = () => {
    if (overlay.hidden) return;
    overlay.hidden = true;
    lastFocus?.focus?.();
  };
  opener = open;

  on(openBtn, 'click', open);
  on(closeBtn, 'click', close);
  on(overlay, 'mousedown', (e) => { if (e.target === overlay) close(); });
  // While the dialog is open it owns the keyboard: Escape closes it wherever
  // the focus is, and typing a key never reaches the time bar's shortcuts.
  on(overlay, 'keydown', (e) => {
    e.stopPropagation();
    if ((e as KeyboardEvent).key === 'Escape') close();
  });
  const doc = el.ownerDocument ?? document;
  const outside = (e: Event) => {
    if (overlay.hidden || !overlay.isConnected || overlay.contains(e.target as Node)) return;
    e.stopPropagation();
    if ((e as KeyboardEvent).key === 'Escape') close(); else dialog.focus();
  };
  doc.addEventListener('keydown', outside, true);
  offs.push(() => doc.removeEventListener('keydown', outside, true));

  const unsubs = [prefs.subscribe(render), status.subscribe(render), keys.subscribe(render)];
  render();

  return {
    destroy() {
      if (opener === open) opener = null;
      unsubs.forEach((f) => f());
      offs.forEach((f) => f());
      overlay.remove();
      openBtn.remove();
    },
  };
}

/** Used by tests and by main.ts, which supplies the key controller. */
export function settingsDefaults(keys: KeyController): SettingsDeps {
  return { prefs: sourcePrefs, status: sourceStatus, keys };
}
