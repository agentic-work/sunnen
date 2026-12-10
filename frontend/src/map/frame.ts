// rAF coalescer: many store changes within one frame collapse into a
// single flush(s, prev) where `prev` is the state before the FIRST change of
// the frame and `s` is the latest state. Scheduler is injectable for tests.
import type { AppState } from '../state';

export type Scheduler = { request(cb: () => void): number; cancel(id: number): void };

export const rafScheduler: Scheduler = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
};

export interface Coalescer {
  push(s: AppState, prev: AppState): void;
  cancel(): void;
  readonly pending: boolean;
}

export function createCoalescer(
  flush: (s: AppState, prev: AppState) => void,
  sched: Scheduler = rafScheduler,
): Coalescer {
  let id: number | null = null;
  let first: AppState | null = null;
  let latest: AppState | null = null;
  return {
    push(s, prev) {
      if (first === null) first = prev;
      latest = s;
      if (id !== null) return;
      id = sched.request(() => {
        id = null;
        const p = first!, c = latest!;
        first = latest = null;
        flush(c, p);
      });
    },
    cancel() {
      if (id !== null) sched.cancel(id);
      id = null; first = latest = null;
    },
    get pending() { return id !== null; },
  };
}
