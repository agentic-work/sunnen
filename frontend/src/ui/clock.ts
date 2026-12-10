// Drives store.time: wall clock when live, time-lapse when playing.
import type { Store } from '../state';

/** Live mode updates at most this often (ms of `now()` time) — ~10 Hz. */
export const LIVE_INTERVAL_MS = 100;
/** Max real seconds credited per frame (e.g. after tab sleep). */
export const MAX_DT_SEC = 0.25;

export function startClock(
  store: Store,
  now: () => number = () => performance.now(),
  raf: (cb: FrameRequestCallback) => number = (cb) => requestAnimationFrame(cb),
  caf: (id: number) => void = (id) => cancelAnimationFrame(id),
): () => void {
  let last = now();
  let lastLive = -Infinity;
  let stopped = false;
  let id = 0;

  const tick = () => {
    if (stopped) return;
    const t = now();
    const dt = Math.min(Math.max((t - last) / 1000, 0), MAX_DT_SEC);
    last = t;
    const s = store.get();
    if (s.live) {
      if (t - lastLive >= LIVE_INTERVAL_MS) {
        lastLive = t;
        store.set({ time: new Date() });
      }
    } else if (s.playing) {
      lastLive = -Infinity;
      if (dt > 0) store.set({ time: new Date(s.time.getTime() + dt * s.speed * 1000) });
    } else {
      lastLive = -Infinity;
    }
    id = raf(tick);
  };
  id = raf(tick);

  return () => { stopped = true; caf(id); };
}
