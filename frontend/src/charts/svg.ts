// Shared SVG helpers for Sunnen charts. Keep exports stable (used by other charts).
import { safeZone } from '../ui/format';

export const SVG_NS = 'http://www.w3.org/2000/svg';

type Attr = string | number | boolean | undefined | null;

/** Create a namespaced SVG element: svgEl('circle', {cx: 1, r: 2}, child...). */
export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, Attr> = {},
  ...children: (Node | string | null | undefined)[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  setAttrs(el, attrs);
  for (const c of children) if (c != null) el.append(c);
  return el;
}

/** Set/remove several attributes at once (undefined/null/false removes). */
export function setAttrs(el: Element, attrs: Record<string, Attr>): void {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) el.removeAttribute(k);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

/** Compact number formatting for path data (≤2 decimals, no trailing zeros). */
export function fmt(n: number): string {
  const r = Math.round(n * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
}

/** Points -> SVG path `d`. Non-finite points break the line into separate segments. */
export function polyline(points: [number, number][]): string {
  let d = '';
  let pen = false;
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`;
    pen = true;
  }
  return d;
}

/** "Nice" round tick values (steps of 1/2/5 × 10^n) inside [min, max], about `count` intervals. */
export function niceTicks(min: number, max: number, count: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(count > 0)) return [];
  if (min > max) [min, max] = [max, min];
  if (min === max) return [min];
  const raw = (max - min) / count;
  const power = Math.floor(Math.log10(raw));
  const err = raw / 10 ** power;
  const f = err >= Math.sqrt(50) ? 10 : err >= Math.sqrt(10) ? 5 : err >= Math.SQRT2 ? 2 : 1;
  const out: number[] = [];
  if (power >= 0) {
    const step = f * 10 ** power;
    for (let i = Math.ceil(min / step); i <= Math.floor(max / step); i++) out.push(i * step + 0);
  } else {
    const inv = 10 ** -power / f; // divide by an integer-ish to avoid 0.30000000000000004
    for (let i = Math.ceil(min * inv); i <= Math.floor(max * inv); i++) out.push(i / inv + 0);
  }
  return out;
}

/**
 * Sky-chart projection: zenith at (0,0), horizon at radius r, north up, east right.
 * Azimuth is clockwise from north; radius is linear in zenith angle (90 - el).
 */
export function polarXY(az: number, el: number, r: number): [number, number] {
  const rr = (r * (90 - el)) / 90;
  const a = (az * Math.PI) / 180;
  return [rr * Math.sin(a), -rr * Math.cos(a)];
}

export interface ZoneParts {
  year: number; month: number; day: number;
  /** Fractional local hour of day, 0 ≤ hour < 24. */
  hour: number;
  /** Local calendar date "YYYY-MM-DD". */
  dateISO: string;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();

/** Local calendar date + fractional hour of an instant in an IANA zone (bad zone -> UTC). */
export function zoneParts(unixMs: number, timeZone: string): ZoneParts {
  const tz = safeZone(timeZone);
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    fmtCache.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(unixMs))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  const ms = ((unixMs % 1000) + 1000) % 1000;
  const hour = ((p.hour % 24) + p.minute / 60 + (p.second + ms / 1000) / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    year: p.year, month: p.month, day: p.day, hour,
    dateISO: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
  };
}

let uid = 0;
/** Unique id for <defs> (gradients/filters) so multiple chart instances don't collide. */
export function uniqueId(prefix: string): string {
  return `${prefix}-${++uid}`;
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-06-21" -> "21 Jun". */
export function shortDate(dateISO: string): string {
  const [, m, d] = dateISO.split('-').map(Number);
  return `${d} ${MONTHS[m - 1] ?? ''}`.trim();
}
