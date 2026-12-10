import { describe, expect, it } from 'vitest';
import { seasonAt, daylightText } from './seasonsBar';

describe('daylightText', () => {
  const day = (dayLengthSec: number, over = {}) => ({ dayLengthSec, polarDay: false, polarNight: false, ...over });
  it('never prints 60 minutes', () => {
    expect(daylightText(day(46790))).toBe('13 h 00 m of daylight'); // 12 h 59 m 50 s
    expect(daylightText(day(12 * 3600 + 59 * 60 + 29))).toBe('12 h 59 m of daylight');
    expect(daylightText(day(3570))).toBe('1 h 00 m of daylight');
    for (let s = 0; s <= 86400; s += 7) expect(daylightText(day(s)), String(s)).not.toMatch(/ 60 m/);
  });
  it('names polar day and polar night', () => {
    expect(daylightText(day(86400, { polarDay: true }))).toBe('24 h daylight');
    expect(daylightText(day(0, { polarNight: true }))).toBe('no sunrise');
  });
});

describe('seasonAt', () => {
  it('uses the astronomical season boundaries for each hemisphere', () => {
    const cases: [string, string, string][] = [
      ['2026-01-15T00:00:00Z', 'Winter', 'Summer'],
      ['2026-03-19T12:00:00Z', 'Winter', 'Summer'],
      ['2026-03-21T12:00:00Z', 'Spring', 'Autumn'],
      ['2026-07-04T00:00:00Z', 'Summer', 'Winter'],
      ['2026-10-06T00:00:00Z', 'Autumn', 'Spring'],
      ['2026-12-25T00:00:00Z', 'Winter', 'Summer'],
    ];
    for (const [iso, north, south] of cases) {
      expect(seasonAt(new Date(iso), false), iso).toBe(north);
      expect(seasonAt(new Date(iso), true), iso).toBe(south);
    }
  });
});
