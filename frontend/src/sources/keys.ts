// Keys for the sources that need one. The page never holds a saved key: it
// hands a typed key to the backend, which validates it and puts it in the
// system key store, and afterwards only learns whether a key exists.
import type { Backend, KeyTest, SourceKey } from '../types';
import { SOURCES, sourceById, validSourceKey } from './registry';
import type { SourcePrefsStore } from './prefs';
import type { StatusStore } from './status';

export const BAD_KEY = "That does not look like a valid key (letters, digits, '-' and '_' only).";

export const NO_STORE = 'This computer’s key store is locked or missing, so a key cannot be saved.';

export interface KeyController {
  /** Ask the backend which keys exist and update each keyed source's status. */
  refresh(): Promise<void>;
  save(id: string, key: string): Promise<void>;
  clear(id: string): Promise<void>;
  /** Check a typed key, or the saved one when key is ''. */
  test(id: string, key: string): Promise<KeyTest>;
  info(id: string): SourceKey | undefined;
  subscribe(f: () => void): () => void;
}

export interface KeyDeps {
  backend: Backend;
  prefs: SourcePrefsStore;
  status: StatusStore;
  /** Called after a key was saved or removed (the map re-reads its imagery key). */
  onChange?: (id: string) => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' && e ? e : 'That did not work.');

export function createKeyController(d: KeyDeps): KeyController {
  const known = new Map<string, SourceKey>();
  const tested = new Map<string, KeyTest>();
  const subs = new Set<() => void>();

  const publish = () => {
    for (const s of SOURCES) {
      if (!s.key) continue;
      const k = known.get(s.id);
      if (!d.prefs.isOn(s.id)) { d.status.set(s.id, { state: 'off' }); continue; }
      if (!k?.hasKey) {
        d.status.set(s.id, k?.storeOk === false
          ? { state: 'error', detail: `${NO_STORE} Until it is, set the ${k.env} environment variable and restart.` }
          : { state: 'needs-key', detail: 'Needs your key.' });
        continue;
      }
      const t = tested.get(s.id);
      const where = k.from === 'env' ? `Using the key from ${k.env}.` : 'Key saved in the system key store.';
      if (t) d.status.set(s.id, t.ok ? { state: 'ok', detail: `Working. ${t.message}` } : { state: 'error', detail: t.message });
      else d.status.set(s.id, { state: 'waiting', detail: `${where} Not checked yet: press Test key.` });
    }
    subs.forEach((f) => f());
  };

  async function refresh() {
    try {
      const rows = await d.backend.SourceKeys();
      known.clear();
      for (const r of rows ?? []) if (sourceById(r.id)?.key) known.set(r.id, r);
    } catch { /* keep what was known */ }
    publish();
  }

  const unsub = d.prefs.subscribe(publish);
  void unsub;

  return {
    refresh,
    async save(id, key) {
      const k = key.trim();
      if (!validSourceKey(id, k)) throw new Error(BAD_KEY);
      try { await d.backend.SetSourceKey(id, k); } catch (e) { throw new Error(message(e)); }
      tested.delete(id);
      await refresh();
      d.onChange?.(id);
    },
    async clear(id) {
      try { await d.backend.ClearSourceKey(id); } catch (e) { throw new Error(message(e)); }
      tested.delete(id);
      await refresh();
      d.onChange?.(id);
    },
    async test(id, key) {
      const k = key.trim();
      if (k && !validSourceKey(id, k)) return { ok: false, message: BAD_KEY };
      let r: KeyTest;
      try {
        r = await d.backend.TestSourceKey(id, k);
      } catch (e) {
        r = { ok: false, message: message(e) };
      }
      // Only a check of the key in use says anything about the source's status.
      if (!k) { tested.set(id, r); publish(); }
      return r;
    },
    info: (id) => known.get(id),
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
