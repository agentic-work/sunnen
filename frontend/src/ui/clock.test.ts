import { describe, it, expect, vi, afterEach } from 'vitest';
import { createStore, type AppState } from '../state';
import { startClock } from './clock';

function mkStore(p: Partial<AppState> = {}) {
  return createStore({
    time: new Date(Date.UTC(2026, 0, 1)), live: false, playing: false, speed: 3600,
    location: { lat: 0, lon: 0, name: 'x', timeZone: 'UTC' }, basemap: 'dark',
    showNight: true, showSunPath: true, showRays: true, show3D: true, globe: true, view: 'map', spaceScale: 'earth', spaceFrame: 'sun', ...p,
  });
}

function fakeFrames() {
  let t = 0;
  let cb: FrameRequestCallback | null = null;
  let nextId = 1;
  const raf = vi.fn((f: FrameRequestCallback) => { cb = f; return nextId++; });
  const caf = vi.fn(() => { cb = null; });
  const step = (ms: number) => { t += ms; const f = cb; cb = null; f?.(t); };
  return { now: () => t, raf, caf, step, pending: () => cb !== null };
}

afterEach(() => vi.useRealTimers());

describe('startClock', () => {
  it('advances time by dt*speed while playing', () => {
    const s = mkStore({ playing: true, speed: 3600 });
    const f = fakeFrames();
    const stop = startClock(s, f.now, f.raf, f.caf);
    const t0 = s.get().time.getTime();
    f.step(100); // 0.1 s real -> 360 s sim
    expect(s.get().time.getTime() - t0).toBe(360_000);
    f.step(50);
    expect(s.get().time.getTime() - t0).toBe(540_000);
    stop();
  });

  it('clamps dt to 0.25 s after a long gap', () => {
    const s = mkStore({ playing: true, speed: 1 });
    const f = fakeFrames();
    startClock(s, f.now, f.raf, f.caf);
    const t0 = s.get().time.getTime();
    f.step(60_000);
    expect(s.get().time.getTime() - t0).toBe(250);
  });

  it('does nothing when paused and not live', () => {
    const s = mkStore();
    const set = vi.spyOn(s, 'set');
    const f = fakeFrames();
    startClock(s, f.now, f.raf, f.caf);
    for (let i = 0; i < 10; i++) f.step(16);
    expect(set).not.toHaveBeenCalled();
  });

  it('live tracks wall clock at most ~10 Hz', () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 9, 4, 12, 0, 0));
    const s = mkStore({ live: true });
    const set = vi.spyOn(s, 'set');
    const f = fakeFrames();
    startClock(s, f.now, f.raf, f.caf);
    for (let i = 0; i < 60; i++) f.step(1000 / 60); // 1 s of frames
    expect(set.mock.calls.length).toBeGreaterThanOrEqual(9);
    expect(set.mock.calls.length).toBeLessThanOrEqual(11);
    expect(s.get().time.getTime()).toBe(Date.UTC(2026, 9, 4, 12, 0, 0));
  });

  it('live takes precedence over playing', () => {
    const s = mkStore({ live: true, playing: true, speed: 1e6 });
    const f = fakeFrames();
    startClock(s, f.now, f.raf, f.caf);
    f.step(200);
    expect(Math.abs(s.get().time.getTime() - Date.now())).toBeLessThan(1000);
  });

  it('stop cancels the loop', () => {
    const s = mkStore({ playing: true });
    const f = fakeFrames();
    const stop = startClock(s, f.now, f.raf, f.caf);
    f.step(16);
    stop();
    expect(f.caf).toHaveBeenCalled();
    const t = s.get().time.getTime();
    f.step(16);
    expect(s.get().time.getTime()).toBe(t);
    expect(f.pending()).toBe(false);
  });
});
