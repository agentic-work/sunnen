// The data-source registry. internal/sources/sources.json is the ONE list of
// outside services and hosts: the Go fetcher embeds it, this module reads it,
// and the page's Content-Security-Policy is generated from it at build time
// (vite.config.mts). A host that is not in that file cannot be reached.
import raw from '../../../internal/sources/sources.json';

export type Feature = 'basemap' | 'weather' | 'overlays' | 'quakes' | 'aurora' | 'storms' | 'satellites' | 'account';

export interface KeySpec {
  pattern: string;
  env: string;
  signupUrl: string;
  allowance: string;
  steps: string[];
}

export interface SourceLayer { id: string; name: string; what: string }

export interface Source {
  id: string;
  name: string;
  provider: string;
  feature: Feature;
  what: string;
  coverage: string;
  licence: string;
  attribution: string;
  attributionUrl: string;
  docsUrl: string;
  defaultOn: boolean;
  hosts: string[];
  /** Listed for the user but not built yet: not on the allow-list, cannot be switched on. */
  planned?: boolean;
  note?: string;
  key?: KeySpec;
  layers?: SourceLayer[];
}

export type SourceId =
  | 'maptiler' | 'gibs-imerg' | 'gibs-overlays' | 'iem' | 'rainviewer' | 'openmeteo'
  | 'accuweather' | 'usgs' | 'swpc' | 'nhc' | 'celestrak';

interface RegistryDoc { coreHosts: string[]; corePaths?: Record<string, string>; sources: Source[] }
const doc = raw as unknown as RegistryDoc;

export const SOURCES: readonly Source[] = doc.sources;
export const CORE_HOSTS: readonly string[] = doc.coreHosts;
/** A shared core host is only allowed below one folder (host -> '/folder/'). */
export const CORE_PATHS: Readonly<Record<string, string>> = doc.corePaths ?? {};

const byId = new Map(SOURCES.map((s) => [s.id, s]));

export function sourceById(id: string): Source | undefined {
  return byId.get(id);
}

/** Every host the app may talk to: the core hosts plus each source's. Sorted, unique. */
export const ALLOWED_HOSTS: readonly string[] =
  [...new Set([...CORE_HOSTS, ...SOURCES.filter((s) => !s.planned).flatMap((s) => s.hosts)])].sort();

const allowed = new Set(ALLOWED_HOSTS);

/** The lower-case host of an absolute https URL on the standard port, else null. */
export function httpsHost(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (u.port && u.port !== '443') return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True for an https URL whose host is on the allow-list (and, for a shared host, below its one folder). */
export function urlAllowed(url: string): boolean {
  const h = httpsHost(url);
  if (h === null || !allowed.has(h)) return false;
  const folder = CORE_PATHS[h];
  // URL() has already resolved any "/../", so the prefix cannot be escaped.
  return !folder || new URL(url).pathname.startsWith(folder);
}

/** True for an https URL whose host belongs to that source. */
export function urlBelongsTo(id: string, url: string): boolean {
  const h = httpsHost(url);
  const s = byId.get(id);
  return h !== null && !!s && !s.planned && s.hosts.includes(h);
}

/** A key has the right shape for its source. Anything else is refused before it goes anywhere. */
export function validSourceKey(id: string, key: unknown): key is string {
  const spec = byId.get(id)?.key;
  return !!spec && typeof key === 'string' && new RegExp(spec.pattern).test(key);
}

/** The sources' defaults: which are switched on in a fresh install. */
export function defaultOn(): Record<string, boolean> {
  return Object.fromEntries(SOURCES.map((s) => [s.id, s.defaultOn]));
}
