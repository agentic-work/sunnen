// A cached remote value: fetched when asked for, kept for a time-to-live,
// never fetched twice at once, and not retried in a tight loop after a failure.

export interface Resource<T> {
  /** The last good value, however old. */
  peek(): T | undefined;
  state(): 'empty' | 'loading' | 'ok' | 'error';
  /** Why the last attempt failed. */
  error(): string | undefined;
  /** When the last good value arrived, Unix ms (0 if never). */
  fetchedAt(): number;
  /** Start a load if the value is missing or stale and none is running. True if one started. */
  ensure(now: number): boolean;
  /** Forget everything (the source was switched off). In-flight answers are dropped. */
  clear(): void;
}

export interface ResourceOpts {
  /** A good value is reused for this long. */
  ttlMs: number;
  /** After a failure, wait this long before trying again. */
  retryMs: number;
  /** Called whenever the value or state changes. */
  onChange?: () => void;
}

export function createResource<T>(load: () => Promise<T>, opts: ResourceOpts): Resource<T> {
  let value: T | undefined;
  let fetchedAt = 0;
  let failedAt = 0;
  let err: string | undefined;
  let loading = false;
  let generation = 0;

  return {
    peek: () => value,
    state: () => (loading ? 'loading' : err ? 'error' : value !== undefined ? 'ok' : 'empty'),
    error: () => err,
    fetchedAt: () => fetchedAt,
    ensure(now) {
      if (loading) return false;
      if (value !== undefined && !err && now - fetchedAt < opts.ttlMs) return false;
      if (err && now - failedAt < opts.retryMs) return false;
      loading = true;
      const gen = generation;
      load().then((v) => {
        if (gen !== generation) return;
        value = v; fetchedAt = now; err = undefined; loading = false;
        opts.onChange?.();
      }, (e: unknown) => {
        if (gen !== generation) return;
        err = e instanceof Error ? e.message : String(e);
        failedAt = now; loading = false;
        opts.onChange?.();
      });
      opts.onChange?.();
      return true;
    },
    clear() {
      generation++;
      value = undefined; fetchedAt = 0; failedAt = 0; err = undefined; loading = false;
    },
  };
}
