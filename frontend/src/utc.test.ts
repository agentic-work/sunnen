import { describe, it, expect } from 'vitest';
import { utcMs } from './utc';

describe('utcMs', () => {
  it('equals Date.UTC from year 100 on, overflow included', () => {
    const cases: [number, number, number, number, number, number][] = [
      [2026, 5, 21, 12, 30, 15], [1970, 0, 1, 0, 0, 0], [2024, 1, 29, 23, 59, 59], [100, 0, 1, 0, 0, 0],
      [2023, 0, 61, 0, 0, 0], [2026, 12, 0, 24, 60, 60], [1899, 11, 31, 0, 0, 0], [-50, 3, 4, 5, 6, 7],
    ];
    for (const a of cases) expect(utcMs(...a), a.join()).toBe(Date.UTC(...a));
  });

  it('treats years 0 to 99 as written', () => {
    expect(new Date(utcMs(50, 5, 21, 12)).toISOString()).toBe('0050-06-21T12:00:00.000Z');
    expect(new Date(utcMs(0, 0, 1)).toISOString()).toBe('0000-01-01T00:00:00.000Z');
    expect(new Date(utcMs(99, 11, 31, 23, 59, 59)).toISOString()).toBe('0099-12-31T23:59:59.000Z');
    expect(utcMs(100, 0, 1) - utcMs(99, 11, 31)).toBe(86_400_000);
    // Year 0 is a leap year in the proleptic Gregorian calendar, year 1900 is not.
    expect(new Date(utcMs(0, 1, 29)).toISOString()).toBe('0000-02-29T00:00:00.000Z');
    // Day overflow counts through the right year.
    expect(new Date(utcMs(4, 0, 61)).toISOString()).toBe('0004-03-01T00:00:00.000Z');
    expect(new Date(utcMs(5, 0, 61)).toISOString()).toBe('0005-03-02T00:00:00.000Z');
  });
});
