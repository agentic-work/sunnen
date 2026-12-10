// Bounds for values read from a remote answer. A feed is trusted for what it
// says, never for its shape: a time far outside this century would otherwise
// reach Date formatting (which throws beyond +/-8.64e15 ms) and stop every
// live layer, not only the one it came from.

export const MIN_TIME_MS = Date.UTC(2000, 0, 1);
export const MAX_TIME_MS = Date.UTC(2100, 0, 1);

/** A finite Unix-ms instant between 2000 and 2100. */
export function saneTime(ms: unknown): ms is number {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= MIN_TIME_MS && ms <= MAX_TIME_MS;
}

/** "14:35 UTC", or a dash for an instant that cannot be formatted. */
export function hhmmUtc(ms: unknown): string {
  return saneTime(ms) ? `${new Date(ms).toISOString().slice(11, 16)} UTC` : '—';
}
