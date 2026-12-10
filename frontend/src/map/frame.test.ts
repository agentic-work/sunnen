import { describe, it, expect } from 'vitest';
import { createCoalescer, type Scheduler } from './frame';
import type { AppState } from '../state';

function manual() {
  let next = 1;
  const q = new Map<number, () => void>();
  const sched: Scheduler = { request: (cb) => { q.set(next, cb); return next++; }, cancel: (id) => { q.delete(id); } };
  const tick = () => { const cbs = [...q.values()]; q.clear(); cbs.forEach((f) => f()); };
  return { sched, tick, size: () => q.size };
}
const st = (n: number) => ({ speed: n } as unknown as AppState);

describe('createCoalescer', () => {
  it('collapses many pushes in a frame into one flush(latest, firstPrev)', () => {
    const m = manual();
    const out: [number, number][] = [];
    const c = createCoalescer((s, p) => out.push([s.speed, p.speed]), m.sched);
    c.push(st(1), st(0)); c.push(st(2), st(1)); c.push(st(3), st(2));
    expect(m.size()).toBe(1);
    expect(c.pending).toBe(true);
    expect(out).toEqual([]);
    m.tick();
    expect(out).toEqual([[3, 0]]);
    expect(c.pending).toBe(false);
  });
  it('schedules a fresh frame after flushing', () => {
    const m = manual();
    const out: number[] = [];
    const c = createCoalescer((s) => out.push(s.speed), m.sched);
    c.push(st(1), st(0)); m.tick();
    c.push(st(5), st(1)); m.tick();
    expect(out).toEqual([1, 5]);
  });
  it('cancel drops the pending flush', () => {
    const m = manual();
    const out: number[] = [];
    const c = createCoalescer((s) => out.push(s.speed), m.sched);
    c.push(st(1), st(0)); c.cancel(); m.tick();
    expect(out).toEqual([]);
    expect(m.size()).toBe(0);
  });
});
