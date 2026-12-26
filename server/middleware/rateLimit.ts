import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../environment.js';

interface TokenBucket {
  tokens: number;
  lastRefillMs: number;
}

const MAX_BUCKETS = 2000;
const buckets = new Map<string, TokenBucket>();

/** Resets in-memory rate limit buckets (for unit tests). */
export function clearRateLimitBuckets(): void {
  buckets.clear();
}

function clientIp(c: Context, trustProxy?: string): string {
  const mode = (trustProxy ?? 'cloudflare').trim().toLowerCase();
  if (mode === 'cloudflare') {
    const cfIp = c.req.header('cf-connecting-ip')?.trim();
    if (cfIp) return cfIp;
  } else if (mode === 'proxy') {
    const xff = c.req.header('x-forwarded-for');
    if (xff) {
      // Take the last hop added by the trusted reverse proxy rather than a client-spoofable leftmost IP.
      const parts = xff
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const last = parts.at(-1);
      if (last) return last;
    }
  }
  const connIp = (c.get('clientIp' as never) as string | undefined)?.trim();
  if (connIp) return connIp;
  return 'local';
}

function parseRpm(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(600, Math.max(1, Math.floor(n)));
}

/**
 * Lightweight per-IP token-bucket rate limiter for public self-hosted instances.
 * Inactive unless `RATE_LIMIT_RPM` is configured to a positive integer (e.g. `30`).
 */
export function rateLimitByIp(
  getEnv: () => AppEnv,
  nowMs: () => number = () => Date.now(),
): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') return next();
    const env = getEnv();
    const rpm = parseRpm(env.RATE_LIMIT_RPM);
    if (!rpm) return next();

    const ip = clientIp(c, env.TRUST_PROXY);
    const now = nowMs();
    const refillPerMs = rpm / 60_000;
    const burst = Math.max(2, Math.min(rpm, Math.ceil(rpm / 2) + 1));

    let bucket = buckets.get(ip);
    if (!bucket) {
      if (buckets.size >= MAX_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      bucket = { tokens: burst, lastRefillMs: now };
    } else {
      const elapsed = Math.max(0, now - bucket.lastRefillMs);
      bucket.tokens = Math.min(burst, bucket.tokens + elapsed * refillPerMs);
      bucket.lastRefillMs = now;
      // Refresh insertion order for LRU eviction
      buckets.delete(ip);
    }

    if (bucket.tokens < 1) {
      buckets.set(ip, bucket);
      const retryAfterSec = Math.max(1, Math.ceil((1 - bucket.tokens) / refillPerMs / 1000));
      c.header('Retry-After', String(retryAfterSec));
      c.header('X-RateLimit-Limit', String(rpm));
      c.header('X-RateLimit-Remaining', '0');
      return c.json(
        {
          error: 'Zu viele Anfragen in kurzer Zeit. Bitte kurz warten und erneut versuchen.',
          retryAfterSec,
        },
        429,
      );
    }

    bucket.tokens -= 1;
    buckets.set(ip, bucket);
    c.header('X-RateLimit-Limit', String(rpm));
    c.header('X-RateLimit-Remaining', String(Math.floor(bucket.tokens)));
    return next();
  };
}
