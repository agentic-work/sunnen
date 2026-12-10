import { describe, it, expect } from 'vitest';
import { zonedParts, zonedToUtc, localDateISO, minuteOfDay, dayStartUtc, tzOffsetMs } from './tztime';

const DEN = 'America/Denver';
const H = 3600_000;

describe('tztime', () => {
  it('zonedParts across Denver spring-forward', () => {
    expect(zonedParts(Date.UTC(2026, 2, 8, 8, 59, 30), DEN))
      .toEqual({ year: 2026, month: 3, day: 8, hour: 1, minute: 59, second: 30 });
    expect(zonedParts(Date.UTC(2026, 2, 8, 9, 0), DEN))
      .toEqual({ year: 2026, month: 3, day: 8, hour: 3, minute: 0, second: 0 });
  });

  it('zonedToUtc Denver spring-forward (gap shifts forward)', () => {
    expect(zonedToUtc(2026, 3, 8, 1, 0, DEN)).toBe(Date.UTC(2026, 2, 8, 8, 0));
    expect(zonedToUtc(2026, 3, 8, 3, 0, DEN)).toBe(Date.UTC(2026, 2, 8, 9, 0));
    expect(zonedToUtc(2026, 3, 8, 2, 30, DEN)).toBe(Date.UTC(2026, 2, 8, 9, 30)); // = 03:30 MDT
  });

  it('zonedToUtc Denver fall-back (overlap -> earlier)', () => {
    expect(zonedToUtc(2026, 11, 1, 0, 30, DEN)).toBe(Date.UTC(2026, 10, 1, 6, 30));
    expect(zonedToUtc(2026, 11, 1, 1, 30, DEN)).toBe(Date.UTC(2026, 10, 1, 7, 30)); // MDT occurrence
    expect(zonedToUtc(2026, 11, 1, 3, 0, DEN)).toBe(Date.UTC(2026, 10, 1, 10, 0));
  });

  it('round-trips every 15 min across both Denver transitions', () => {
    for (const start of [Date.UTC(2026, 2, 7, 12), Date.UTC(2026, 9, 31, 12)]) {
      for (let t = start; t < start + 48 * H; t += 15 * 60_000) {
        const p = zonedParts(t, DEN);
        const back = zonedToUtc(p.year, p.month, p.day, p.hour, p.minute, DEN);
        // Overlap hour resolves to the earlier instant; otherwise exact.
        expect([t, t - H]).toContain(back);
      }
    }
  });

  it('Asia/Kolkata +5:30', () => {
    expect(zonedToUtc(2026, 1, 1, 0, 0, 'Asia/Kolkata')).toBe(Date.UTC(2025, 11, 31, 18, 30));
    expect(minuteOfDay(Date.UTC(2026, 0, 1, 0, 0), 'Asia/Kolkata')).toBe(5 * 60 + 30);
    expect(localDateISO(Date.UTC(2025, 11, 31, 18, 29), 'Asia/Kolkata')).toBe('2025-12-31');
    expect(localDateISO(Date.UTC(2025, 11, 31, 18, 30), 'Asia/Kolkata')).toBe('2026-01-01');
  });

  it('Pacific/Chatham +12:45 / +13:45', () => {
    expect(zonedToUtc(2026, 7, 1, 12, 45, 'Pacific/Chatham')).toBe(Date.UTC(2026, 6, 1, 0, 0));
    expect(zonedParts(Date.UTC(2026, 0, 1, 0, 0), 'Pacific/Chatham')).toMatchObject({ day: 1, hour: 13, minute: 45 });
    expect(dayStartUtc(Date.UTC(2026, 6, 1, 0, 0), 'Pacific/Chatham')).toBe(Date.UTC(2026, 5, 30, 11, 15));
  });

  it('UTC', () => {
    const t = Date.UTC(2026, 9, 4, 23, 59, 59);
    expect(localDateISO(t, 'UTC')).toBe('2026-10-04');
    expect(minuteOfDay(t, 'UTC')).toBe(1439);
    expect(dayStartUtc(t, 'UTC')).toBe(Date.UTC(2026, 9, 4));
    expect(zonedToUtc(2026, 10, 4, 12, 0, 'UTC')).toBe(Date.UTC(2026, 9, 4, 12));
  });

  it('dayStartUtc and day lengths on DST days', () => {
    const nov1 = dayStartUtc(Date.UTC(2026, 10, 1, 18), DEN);
    expect(nov1).toBe(Date.UTC(2026, 10, 1, 6, 0));
    expect(dayStartUtc(nov1 + 25 * H, DEN) - nov1).toBe(25 * H);
    const mar8 = dayStartUtc(Date.UTC(2026, 2, 8, 18), DEN);
    expect(mar8).toBe(Date.UTC(2026, 2, 8, 7, 0));
    expect(dayStartUtc(mar8 + 23 * H, DEN) - mar8).toBe(23 * H);
  });

  it('years 0 to 99 stay years 0 to 99 (Date.UTC would make them 1900 to 1999)', () => {
    const t = zonedToUtc(50, 6, 21, 12, 0, 'UTC');
    expect(new Date(t).toISOString()).toBe('0050-06-21T12:00:00.000Z');
    expect(tzOffsetMs(t, 'UTC')).toBe(0);
    expect(zonedParts(t, 'UTC')).toEqual({ year: 50, month: 6, day: 21, hour: 12, minute: 0, second: 0 });
    expect(localDateISO(t, 'UTC')).toBe('0050-06-21');
    expect(dayStartUtc(t, 'UTC')).toBe(t - 12 * H);
    // A zone on local mean time that long ago: the round trip still holds.
    const d = zonedToUtc(99, 12, 31, 23, 59, DEN);
    expect(zonedParts(d, DEN)).toMatchObject({ year: 99, month: 12, day: 31, hour: 23, minute: 59 });
    expect(Math.abs(tzOffsetMs(d, DEN))).toBeLessThan(12 * H);
  });

  it('invalid zone falls back to UTC', () => {
    expect(minuteOfDay(Date.UTC(2026, 0, 1, 1, 2), 'Not/AZone')).toBe(62);
  });
});
