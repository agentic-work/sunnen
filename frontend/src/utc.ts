// Date.UTC, without its two-digit-year rule.

/** The Gregorian calendar repeats exactly every 400 years (146 097 days). */
const MS_400_YEARS = 146_097 * 86_400_000;

/**
 * Unix ms of a UTC calendar date and time (month0 is 0-11). Unlike Date.UTC,
 * years 0 to 99 mean years 0 to 99, not 1900 to 1999. Out-of-range fields
 * normalise exactly as in Date.UTC (day 0, month 12, hour 24 and so on).
 */
export function utcMs(year: number, month0: number, day = 1, hour = 0, minute = 0, second = 0): number {
  if (year >= 0 && year <= 99) return Date.UTC(year + 400, month0, day, hour, minute, second) - MS_400_YEARS;
  return Date.UTC(year, month0, day, hour, minute, second);
}
