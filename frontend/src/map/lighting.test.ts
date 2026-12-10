import { describe, it, expect } from 'vitest';
import { sunToLight, hillshadePaint, applyLighting, type LightingTarget } from './lighting';

const alpha = (rgba: string) => Number(rgba.match(/,\s*([\d.]+)\)$/)![1]);

describe('sunToLight', () => {
  it('maps az/el to [1.5, az, 90-el] anchored to the map', () => {
    expect(sunToLight(135, 30)).toMatchObject({ anchor: 'map', position: [1.5, 135, 60] });
    expect(sunToLight(0, 90).position).toEqual([1.5, 0, 0]);
    expect(sunToLight(270, -10).position).toEqual([1.5, 270, 100]);
  });
  it('normalises azimuth into [0, 360)', () => {
    expect(sunToLight(-90, 10).position[1]).toBe(270);
    expect(sunToLight(720.5, 10).position[1]).toBe(0.5);
  });
  it('dims at night and warms a low sun', () => {
    expect(sunToLight(0, -20).intensity).toBeCloseTo(0.15);
    expect(sunToLight(0, 60).intensity).toBeCloseTo(0.5);
    expect(sunToLight(0, 5).color).toBe('#ffd2a1');
    expect(sunToLight(0, 45).color).toBe('#ffffff');
  });
});

describe('hillshadePaint', () => {
  it('direction = azimuth with map anchor', () => {
    const p = hillshadePaint(212.25, 40);
    expect(p['hillshade-illumination-anchor']).toBe('map');
    expect(p['hillshade-illumination-direction']).toBe(212.25);
    expect(p['hillshade-illumination-altitude']).toBe(40);
  });
  it('relief strengthens as the sun gets lower (above horizon)', () => {
    const ex = [80, 45, 20, 5].map((e) => hillshadePaint(180, e)['hillshade-exaggeration']);
    for (let i = 1; i < ex.length; i++) expect(ex[i]).toBeGreaterThan(ex[i - 1]);
    expect(hillshadePaint(180, 90)['hillshade-exaggeration']).toBeCloseTo(0.25);
    expect(hillshadePaint(180, 0)['hillshade-exaggeration']).toBeCloseTo(0.6);
  });
  it('is continuous across the horizon', () => {
    const a = hillshadePaint(90, 0.001), b = hillshadePaint(90, -0.001);
    expect(a['hillshade-exaggeration']).toBeCloseTo(b['hillshade-exaggeration'], 2);
  });
  it('fades highlights and darkens shadows below the horizon', () => {
    const dusk = hillshadePaint(270, -3), night = hillshadePaint(270, -10);
    expect(alpha(dusk['hillshade-highlight-color'])).toBeGreaterThan(0);
    expect(alpha(night['hillshade-highlight-color'])).toBe(0);
    expect(alpha(night['hillshade-shadow-color'])).toBeGreaterThan(alpha(dusk['hillshade-shadow-color']));
    expect(night['hillshade-exaggeration']).toBeLessThan(dusk['hillshade-exaggeration']);
    expect(night['hillshade-illumination-altitude']).toBeGreaterThan(0);
  });
});

describe('applyLighting', () => {
  it('evaluates the sun at the map centre and pushes light + paint', () => {
    const paint: Record<string, unknown> = {};
    let light: unknown;
    const seen: number[][] = [];
    const map: LightingTarget = {
      getCenter: () => ({ lat: 39.7, lng: -105.6 }),
      getLayer: (id) => (id === 'hs' ? {} : undefined),
      setPaintProperty: (_l, k, v) => { paint[k] = v; },
      setLight: (l) => { light = l; },
    };
    const r = applyLighting(map, new Date(0), 'hs', (_d, lat, lon) => { seen.push([lat, lon]); return { azimuth: 200, elevation: 25 }; });
    expect(seen).toEqual([[39.7, -105.6]]);
    expect(r).toEqual({ azimuth: 200, elevation: 25 });
    expect((light as any).position).toEqual([1.5, 200, 65]);
    expect(paint['hillshade-illumination-direction']).toBe(200);
  });
});
