import { describe, it, expect } from 'vitest';
import { compass, deg, latLon, duration, clock, safeZone } from './format';

describe('format', () => {
  it('compass', () => {
    expect(compass(0)).toBe('N');
    expect(compass(359)).toBe('N');
    expect(compass(90)).toBe('E');
    expect(compass(202.5)).toBe('SSW');
    expect(compass(-90)).toBe('W');
  });
  it('deg/latLon/duration', () => {
    expect(deg(42.123)).toBe('42.1°');
    expect(latLon(39.7392, -104.9903)).toBe('39.7392° N, 104.9903° W');
    expect(duration(13 * 3600 + 42 * 60)).toBe('13h 42m');
  });
  it('clock in zone', () => {
    const t = Date.UTC(2026, 9, 4, 18, 30); // 18:30Z
    expect(clock(t, 'America/Denver')).toBe('12:30');
    expect(clock(t, 'UTC')).toBe('18:30');
    expect(clock(0, 'UTC')).toBe('—');
    expect(safeZone('Not/AZone')).toBe('UTC');
  });
  it('fixed-offset UTC±H names (browser fallback) map to Etc/GMT zones', () => {
    const t = Date.UTC(2026, 5, 21, 2, 0);
    expect(safeZone('UTC+10')).toBe('Etc/GMT-10');
    expect(safeZone('UTC-7')).toBe('Etc/GMT+7');
    expect(safeZone('UTC+0')).toBe('Etc/GMT');
    expect(clock(t, 'UTC+10')).toBe('12:00');
    expect(clock(t, 'UTC-7')).toBe('19:00');
  });
});
