// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { svgEl, polyline, niceTicks, polarXY, zoneParts, SVG_NS } from './svg';

const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

describe('svg helpers', () => {
  it('svgEl creates namespaced elements with attrs and children', () => {
    const t = svgEl('text', { x: 3, y: 4.5, class: 'a', skip: undefined }, 'hi');
    expect(t.namespaceURI).toBe(SVG_NS);
    expect(t.getAttribute('x')).toBe('3');
    expect(t.getAttribute('y')).toBe('4.5');
    expect(t.hasAttribute('skip')).toBe(false);
    expect(t.textContent).toBe('hi');
    const g = svgEl('g', {}, t);
    expect(g.firstChild).toBe(t);
  });

  it('polarXY: north up, east right, zenith center', () => {
    let [x, y] = polarXY(0, 0, 100); close(x, 0); close(y, -100); // top
    [x, y] = polarXY(90, 0, 100); close(x, 100); close(y, 0);     // right
    [x, y] = polarXY(180, 0, 100); close(x, 0); close(y, 100);    // bottom
    [x, y] = polarXY(270, 0, 100); close(x, -100); close(y, 0);   // left
    [x, y] = polarXY(123, 90, 100); close(x, 0); close(y, 0);     // zenith
    [x, y] = polarXY(90, 45, 100); close(x, 50); close(y, 0);     // linear in elevation
  });

  it('polyline builds a path and breaks on NaN gaps', () => {
    expect(polyline([])).toBe('');
    expect(polyline([[0, 0], [1, 2], [3, 4]])).toBe('M0 0L1 2L3 4');
    expect(polyline([[0, 0], [1, 1], [NaN, 5], [2, 2], [3, 3]])).toBe('M0 0L1 1M2 2L3 3');
    expect(polyline([[NaN, NaN], [1, 1]])).toBe('M1 1');
    expect(polyline([[0.123456, 1], [2, Infinity], [5, 5]])).toBe('M0.12 1M5 5');
  });

  it('niceTicks', () => {
    expect(niceTicks(0, 24, 6)).toEqual([0, 5, 10, 15, 20]);
    expect(niceTicks(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceTicks(3, 97, 4)).toEqual([20, 40, 60, 80]);
    expect(niceTicks(-10, 10, 4)).toEqual([-10, -5, 0, 5, 10]);
    expect(niceTicks(10, 0, 2)).toEqual([0, 5, 10]);
    expect(niceTicks(5, 5, 4)).toEqual([5]);
  });

  it('zoneParts gives local calendar date and fractional hour', () => {
    const t = Date.UTC(2026, 9, 5, 3, 30); // 03:30Z = 21:30 MDT on Oct 4
    const p = zoneParts(t, 'America/Denver');
    expect(p).toMatchObject({ year: 2026, month: 10, day: 4, dateISO: '2026-10-04' });
    close(p.hour, 21.5);
    expect(zoneParts(t, 'bogus/zone').dateISO).toBe('2026-10-05');
  });
});
