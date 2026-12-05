// Small key/value cache with TTL.
// Uses Upstash Redis (REST) when its URL and token are set (see below),
// so every serverless instance shares it. Otherwise falls back to an in-memory map per instance,
// which still helps a lot because warm instances are reused between requests.

const memory = new Map<string, { value: string; expires: number }>();
const MAX_MEMORY_KEYS = 500;

// Accepts Upstash's own variable names, or the KV_* names that Vercel's Upstash integration sets.
const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
export const sharedCacheEnabled = Boolean(url && token);

async function redis(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${url}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
    signal: AbortSignal.timeout(3000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
  return res.json();
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (sharedCacheEnabled) {
    try {
      const data = await redis(`/get/${encodeURIComponent(key)}`);
      return data?.result ? (JSON.parse(data.result) as T) : null;
    } catch {
      // fall through to memory
    }
  }
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    memory.delete(key);
    return null;
  }
  return JSON.parse(hit.value) as T;
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const raw = JSON.stringify(value);
  if (sharedCacheEnabled) {
    try {
      await redis(`/set/${encodeURIComponent(key)}?EX=${ttlSeconds}`, { method: "POST", body: raw });
      return;
    } catch {
      // fall through to memory
    }
  }
  if (memory.size >= MAX_MEMORY_KEYS) {
    const oldest = memory.keys().next().value;
    if (oldest) memory.delete(oldest);
  }
  memory.set(key, { value: raw, expires: Date.now() + ttlSeconds * 1000 });
}

/** Fixed-window counter. Returns the count after incrementing. */
export async function incrementWindow(key: string, windowSeconds: number): Promise<number> {
  if (sharedCacheEnabled) {
    try {
      const data = await redis("/pipeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([["INCR", key], ["EXPIRE", key, String(windowSeconds), "NX"]]),
      });
      const n = Number(data?.[0]?.result);
      if (Number.isFinite(n)) return n;
    } catch {
      // fall through to memory
    }
  }
  const now = Date.now();
  const hit = memory.get(key);
  const count = hit && hit.expires > now ? Number(hit.value) + 1 : 1;
  memory.set(key, { value: String(count), expires: hit && hit.expires > now ? hit.expires : now + windowSeconds * 1000 });
  return count;
}
