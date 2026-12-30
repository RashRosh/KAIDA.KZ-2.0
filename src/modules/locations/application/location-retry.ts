// Process-local only. Pending requests cover cache validation too, so a deleted
// location cannot trigger multiple inserts when several retries arrive together.
export function createLocationRetryGuard<T>({ now = Date.now, capacity = 500, ttlMs = 300_000 } = {}) {
  const pending = new Map<string, Promise<T>>();
  const completed = new Map<string, { result: T; expires: number }>();

  return function run(userId: string, requestId: string | undefined, create: () => Promise<T>, exists: (result: T) => Promise<boolean>) {
    if (!requestId) return create();
    const key = userId + ':' + requestId.toLowerCase();
    const active = pending.get(key);
    if (active) return active;

    const operation = Promise.resolve().then(async () => {
      const saved = completed.get(key);
      if (saved && saved.expires > now() && await exists(saved.result)) {
        completed.delete(key);
        completed.set(key, saved);
        return saved.result;
      }
      completed.delete(key);
      const result = await create();
      if (completed.size >= capacity) completed.delete(completed.keys().next().value!);
      completed.set(key, { result, expires: now() + ttlMs });
      return result;
    }).finally(() => pending.delete(key));
    pending.set(key, operation);
    return operation;
  };
}
