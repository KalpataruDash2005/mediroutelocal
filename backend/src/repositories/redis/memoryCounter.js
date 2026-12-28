// In-process fallback for counters while Redis is down. Per instance, so limits are only approximate
// across several instances. Bounded so hostile keys cannot exhaust memory.
const MAX_KEYS = 10_000;

export function createMemoryCounter() {
  const entries = new Map();

  const live = (key) => {
    const entry = entries.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      entries.delete(key);
      return undefined;
    }
    return entry;
  };

  return {
    increment(key, ttlSeconds, { refresh = false } = {}) {
      let entry = live(key);
      if (!entry) {
        if (entries.size >= MAX_KEYS) entries.delete(entries.keys().next().value);
        entry = { count: 0, expiresAt: Date.now() + ttlSeconds * 1000 };
        entries.set(key, entry);
      } else if (refresh) {
        entry.expiresAt = Date.now() + ttlSeconds * 1000;
      }
      entry.count += 1;
      return { count: entry.count, ttlSeconds: Math.ceil((entry.expiresAt - Date.now()) / 1000) };
    },
    get(key) {
      const entry = live(key);
      return entry
        ? { count: entry.count, ttlSeconds: Math.ceil((entry.expiresAt - Date.now()) / 1000) }
        : { count: 0, ttlSeconds: 0 };
    },
    delete: (key) => entries.delete(key),
  };
}
