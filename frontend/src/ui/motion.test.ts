import { describe, expect, it, vi } from 'vitest';
import { fetchWeather } from './motion';

const hourly = {
  time: Array.from({ length: 24 }, (_, h) => `2026-01-15T${String(h).padStart(2, '0')}:00`),
  temperature_2m: Array.from({ length: 24 }, (_, h) => -10 + h * 0.5),
  surface_pressure: Array.from({ length: 24 }, () => 1002.5),
  cloud_cover: Array.from({ length: 24 }, () => 40),
};

describe('fetchWeather', () => {
  it('uses the ERA5 archive for old dates and picks the nearest hour', async () => {
    const f = vi.fn(async (_u: string) => new Response(JSON.stringify({ hourly })));
    const w = await fetchWeather(51.4779, -0.0015, new Date('2026-01-15T13:40:00Z'), f as unknown as typeof fetch);
    expect(f.mock.calls[0][0]).toContain('archive-api.open-meteo.com');
    expect(w).toEqual({ tempC: -10 + 14 * 0.5, pressureHPa: 1002.5, cloudPct: 40, source: 'Open-Meteo ERA5 reanalysis' });
  });

  it('returns null when the service fails', async () => {
    const f = vi.fn(async () => { throw new Error('offline'); });
    expect(await fetchWeather(10, 10, new Date('2025-03-01T00:00:00Z'), f as unknown as typeof fetch)).toBeNull();
  });

  it('has no data beyond the 16-day forecast', async () => {
    const f = vi.fn();
    expect(await fetchWeather(10, 10, new Date(Date.now() + 40 * 86_400_000), f as unknown as typeof fetch)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});
