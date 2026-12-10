// The one way the frontend reads a data source. Every request is checked
// first: the source must be switched on and the URL must be https on one of
// that source's own hosts. In the desktop app the request is made by the Go
// side (FetchSource: no CORS, one User-Agent, keys added there); in a plain
// browser it is a fetch with the same timeout and size limit.
import { sourceById, urlBelongsTo } from './registry';

export const FETCH_TIMEOUT_MS = 20_000;
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

export type SourceErrorCode = 'off' | 'refused' | 'timeout' | 'too-large' | 'http' | 'network' | 'parse';

export class SourceError extends Error {
  constructor(message: string, readonly code: SourceErrorCode, readonly status?: number) {
    super(message);
    this.name = 'SourceError';
  }
}

export interface FetchOpts { timeoutMs?: number; maxBytes?: number }

export interface Net {
  getText(sourceId: string, url: string, opts?: FetchOpts): Promise<string>;
  getJSON<T = unknown>(sourceId: string, url: string, opts?: FetchOpts): Promise<T>;
}

type NativeFetch = (url: string) => Promise<{ status: number; body: string }>;

export interface NetDeps {
  /** Is the source switched on? An off source makes no request at all. */
  isOn(id: string): boolean;
  /** The Go-side fetcher, looked up at call time (null in a plain browser). */
  native?: () => NativeFetch | null;
  fetchImpl?: typeof fetch;
}

/** Normalize anything thrown (Go errors arrive as strings) to a short message. */
function messageOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string' && e) return e;
  return 'request failed';
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) {
    const text = await res.text();
    if (text.length > maxBytes) throw new SourceError('the response is too large', 'too-large');
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => {});
      throw new SourceError('the response is too large', 'too-large');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

export function createNet(deps: NetDeps): Net {
  async function getText(sourceId: string, url: string, opts: FetchOpts = {}): Promise<string> {
    const src = sourceById(sourceId);
    if (!src) throw new SourceError(`unknown source ${sourceId}`, 'refused');
    if (!deps.isOn(sourceId)) throw new SourceError(`${src.name} is switched off`, 'off');
    if (!urlBelongsTo(sourceId, url)) throw new SourceError(`${src.name}: that address is not on the allow-list`, 'refused');
    const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
    const maxBytes = opts.maxBytes ?? MAX_BODY_BYTES;

    const native = deps.native?.() ?? null;
    if (native) {
      let r: { status: number; body: string };
      try {
        r = await native(url);
      } catch (e) {
        const msg = messageOf(e);
        throw new SourceError(msg, /timed out/.test(msg) ? 'timeout' : 'network');
      }
      if (r.status < 200 || r.status > 299) throw new SourceError(`${src.provider} answered HTTP ${r.status}`, 'http', r.status);
      if (r.body.length > maxBytes) throw new SourceError('the response is too large', 'too-large');
      return r.body;
    }

    const doFetch = deps.fetchImpl ?? fetch;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      let res: Response;
      try {
        res = await doFetch(url, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow' });
      } catch (e) {
        if (ctrl.signal.aborted) throw new SourceError(`timed out after ${Math.round(timeoutMs / 1000)} s`, 'timeout');
        throw new SourceError(`could not reach ${src.provider}`, 'network');
      }
      if (!res.ok) throw new SourceError(`${src.provider} answered HTTP ${res.status}`, 'http', res.status);
      try {
        return await readCapped(res, maxBytes);
      } catch (e) {
        if (e instanceof SourceError) throw e;
        if (ctrl.signal.aborted) throw new SourceError(`timed out after ${Math.round(timeoutMs / 1000)} s`, 'timeout');
        throw new SourceError(`could not read the answer from ${src.provider}`, 'network');
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    getText,
    async getJSON<T>(sourceId: string, url: string, opts?: FetchOpts): Promise<T> {
      const text = await getText(sourceId, url, opts);
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new SourceError(`${sourceById(sourceId)?.provider ?? sourceId} sent something that is not JSON`, 'parse');
      }
    },
  };
}

type GoWindow = { go?: { main?: { App?: Record<string, unknown> } } };

/** The Go-side fetcher of a window, if it is there right now. */
export function nativeFetchOf(win: unknown): NativeFetch | null {
  const fn = (win as GoWindow | undefined)?.go?.main?.App?.FetchSource;
  return typeof fn === 'function' ? (fn as NativeFetch) : null;
}
