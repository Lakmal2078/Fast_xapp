// Distributed rate limiter: shared D1 counters for live receipt requests;
// in-memory implementation and Durable Objects adapter for tests/alternate deployments.
// Never stores client credentials, tokens, or PII — only opaque string keys (e.g. CF-Connecting-IP).

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
}

export interface DistributedRateLimiter {
  /**
   * Check and consume one unit of budget for the given key.
   * @param key   Opaque rate-limit key (e.g. hashed IP or UID). Max 256 chars.
   * @param uid   Request actor UID (for per-actor sub-limits). Max 128 chars.
   * @param budget Maximum requests allowed in the current time window.
   */
  checkRateLimit(key: string, uid: string, budget: number): Promise<RateLimitResult>;
}

// ---- In-memory implementation (for local tests and Worker single-isolate use) ----

interface Bucket {
  count: number;
  resetAt: number;
}

export interface MemoryRateLimiterOptions {
  windowMs?: number;
  maxTrackedKeys?: number;
}

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_TRACKED_KEYS = 2048;

/**
 * Creates a local in-memory rate limiter suitable for single-process tests.
 * Not suitable for multi-instance Worker deployments; use the Durable Objects
 * stub in production (see createDurableObjectsRateLimiterStub).
 */
export function createMemoryRateLimiter(options: MemoryRateLimiterOptions = {}): DistributedRateLimiter {
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const maxTrackedKeys = options.maxTrackedKeys ?? DEFAULT_MAX_TRACKED_KEYS;
  const buckets = new Map<string, Bucket>();

  return {
    async checkRateLimit(key: string, _uid: string, budget: number): Promise<RateLimitResult> {
      if (typeof key !== 'string' || key.length > 256 || budget < 1) {
        return { allowed: false, remaining: 0 };
      }

      const now = Date.now();
      const existing = buckets.get(key);

      if (!existing || existing.resetAt <= now) {
        // Evict expired entries before inserting new ones
        if (buckets.size >= maxTrackedKeys) {
          for (const [k, v] of buckets) {
            if (v.resetAt <= now) buckets.delete(k);
          }
          // If still too large, evict the oldest insertion-order entry
          if (buckets.size >= maxTrackedKeys) {
            const oldest = buckets.keys().next().value;
            if (oldest !== undefined) buckets.delete(oldest);
          }
        }
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return { allowed: true, remaining: budget - 1 };
      }

      if (existing.count >= budget) {
        return { allowed: false, remaining: 0 };
      }

      existing.count += 1;
      return { allowed: true, remaining: budget - existing.count };
    },
  };
}

// ---- Durable Objects stub (live production interface — no implementation here) ----

/**
 * Returns a stub DistributedRateLimiter that delegates to a Durable Object
 * via a Cloudflare Worker Service Binding.
 *
 * The Durable Object must expose a fetch-based API compatible with:
 *   POST /check  body: { key, uid, budget }  → { allowed, remaining }
 *
 * This stub is NOT exercised in local tests (inject createMemoryRateLimiter instead).
 * Only the interface contract is enforced; the DO implementation lives in a separate Worker.
 */
export function createDurableObjectsRateLimiterStub(
  binding: { fetch(url: string | Request, init?: RequestInit): Promise<Response> }
): DistributedRateLimiter {
  return {
    async checkRateLimit(key: string, uid: string, budget: number): Promise<RateLimitResult> {
      try {
        const res = await binding.fetch('https://rate-limiter/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, uid, budget }),
        });
        if (!res.ok) return { allowed: false, remaining: 0 };
        const body = await res.json<{ allowed: boolean; remaining: number }>();
        if (typeof body?.allowed !== 'boolean' || typeof body?.remaining !== 'number') {
          return { allowed: false, remaining: 0 };
        }
        return { allowed: body.allowed, remaining: Math.max(0, body.remaining) };
      } catch {
        // Fail closed: if the DO is unreachable, deny the request
        return { allowed: false, remaining: 0 };
      }
    },
  };
}

// Each D1 write is atomic across Worker instances sharing the same database.
// Fixed UTC-minute windows, with bounded cleanup of expired pseudonymous keys.
export function createD1RateLimiter(
  db: D1Database,
  options: { clock?: () => number } = {}
): DistributedRateLimiter {
  const clock = options.clock ?? Date.now;
  return {
    async checkRateLimit(key, _uid, budget) {
      if (typeof key !== 'string' || !key || key.length > 256 ||
          !Number.isSafeInteger(budget) || budget < 1 || budget > 10000)
        return { allowed: false, remaining: 0 };
      const window = Math.floor(clock() / 60000);
      if (!Number.isSafeInteger(window) || window < 0) throw new Error('Rate limit clock unavailable');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('receipt-edge:v1:'+key));
      const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
      // Keep current and previous minute; bounded cleanup cannot evict active limits.
      await db.prepare(`DELETE FROM edge_rate_limits WHERE key_hash IN
        (SELECT key_hash FROM edge_rate_limits WHERE minute_window < ? ORDER BY minute_window LIMIT 32)`)
        .bind(window-1).run();
      const row = await db.prepare(`
        INSERT INTO edge_rate_limits(key_hash,minute_window,request_count) VALUES(?,?,1)
        ON CONFLICT(key_hash) DO UPDATE SET
          request_count=CASE WHEN minute_window=excluded.minute_window THEN request_count+1 ELSE 1 END,
          minute_window=excluded.minute_window
        WHERE minute_window<excluded.minute_window OR
          (minute_window=excluded.minute_window AND request_count<?)
        RETURNING request_count
      `).bind(hash,window,budget).first<{request_count:number}>();
      return row ? {allowed:true,remaining:Math.max(0,budget-row.request_count)} :
        {allowed:false,remaining:0};
    }
  };
}
