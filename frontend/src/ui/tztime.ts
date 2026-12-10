// Pure, Intl-based time-zone helpers (DST-correct, no dependencies).
import { safeZone } from './format';
import { utcMs } from '../utc';

export interface ZonedParts {
  year: number; month: number; day: number; hour: number; minute: number; second: number;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: safeZone(tz), hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Wall-clock fields of an instant in an IANA zone (month 1-12). */
export function zonedParts(unixMs: number, tz: string): ZonedParts {
  const out: ZonedParts = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of fmt(tz).formatToParts(new Date(unixMs))) {
    if (p.type in out) (out as unknown as Record<string, number>)[p.type] = Number(p.value);
  }
  if (out.hour === 24) out.hour = 0; // defensive (older engines)
  return out;
}

/** Zone offset (local - UTC) in ms at an instant. */
export function tzOffsetMs(unixMs: number, tz: string): number {
  const p = zonedParts(unixMs, tz);
  const asUtc = utcMs(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(unixMs / 1000) * 1000;
}

/**
 * Local wall-clock time in `tz` -> unix ms. Month 1-12; out-of-range fields
 * normalise like Date.UTC (but a year below 100 is that year, not 19xx). Ambiguous (DST overlap) times resolve to the earlier
 * instant; nonexistent (DST gap) times shift forward by the gap length.
 */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, tz: string): number {
  const guess = utcMs(year, month - 1, day, hour, minute);
  // Iterate the offset: the offset at the guess, then at the corrected instant.
  const o1 = tzOffsetMs(guess, tz);
  const o2 = tzOffsetMs(guess - o1, tz);
  const offsets = new Set([o1, o2, tzOffsetMs(guess - o2, tz)]);
  const valid: number[] = [];
  for (const o of offsets) if (tzOffsetMs(guess - o, tz) === o) valid.push(guess - o);
  if (valid.length) return Math.min(...valid);
  // Gap: use the pre-transition (smaller) offset -> lands after the gap.
  return guess - Math.min(o1, o2);
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 'YYYY-MM-DD' of the instant in `tz`. */
export function localDateISO(unixMs: number, tz: string): string {
  const p = zonedParts(unixMs, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** Wall-clock minute of day 0..1439 in `tz`. */
export function minuteOfDay(unixMs: number, tz: string): number {
  const p = zonedParts(unixMs, tz);
  return p.hour * 60 + p.minute;
}

/** Unix ms of local midnight (start of the local day) containing the instant. */
export function dayStartUtc(unixMs: number, tz: string): number {
  const p = zonedParts(unixMs, tz);
  return zonedToUtc(p.year, p.month, p.day, 0, 0, tz);
}
