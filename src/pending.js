import crypto from 'node:crypto';

export function createPendingStore({ ttlMs = 20 * 60 * 1000, max = 50 } = {}) {
  const items = new Map();

  function prune(now = Date.now()) {
    for (const [id, item] of items) {
      if (item.expiresAt <= now) items.delete(id);
    }
    while (items.size > max) {
      const oldest = [...items.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
      if (!oldest) break;
      items.delete(oldest[0]);
    }
  }

  function create(data) {
    prune();
    const id = crypto.randomBytes(18).toString('base64url');
    const now = Date.now();
    const item = {
      id,
      ...data,
      createdAt: now,
      expiresAt: now + ttlMs,
    };
    items.set(id, item);
    prune(now);
    return item;
  }

  function get(id) {
    if (typeof id !== 'string') return null;
    const item = items.get(id);
    if (!item) return null;
    if (item.expiresAt <= Date.now()) {
      items.delete(id);
      return null;
    }
    return item;
  }

  function remove(id) {
    return items.delete(id);
  }

  return { create, get, remove, prune, size: () => items.size };
}
