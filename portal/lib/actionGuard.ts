/**
 * Shared backend safeguard helper for high-impact action endpoints:
 *  - Sliding-window rate limiting with last-triggered & next-allowed metadata
 *  - Per-recipient / per-payload cooldown deduplication
 *  - Idempotency-Key in-flight lock + completed-response replay
 *
 * Works per server instance (same deployment model as portal/lib/rateLimit.ts).
 */

export interface ActionLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  lastTriggeredAt: string | null;
  nextAllowedAt: string | null;
}

export interface IdempotencyEntry {
  status: 'in_flight' | 'completed';
  createdAt: number;
  expiresAt: number;
  responseStatus?: number;
  responseBody?: unknown;
}

export type IdempotencyClaimResult =
  | { state: 'acquired' }
  | { state: 'in_flight' }
  | { state: 'replay'; responseStatus: number; responseBody: unknown };

const limitWindows = new Map<string, number[]>();
const lastTriggeredMap = new Map<string, number>();
const idempotencyStore = new Map<string, IdempotencyEntry>();

export function formatWaitTime(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (rem === 0) return `${mins} minute${mins === 1 ? '' : 's'}`;
  return `${mins}m ${rem}s`;
}

/**
 * Inspect a sliding-window rate limit WITHOUT consuming a slot.
 * Useful for checking cooldown status or showing last-triggered time.
 */
export function inspectActionLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  now = Date.now(),
): ActionLimitResult {
  const windowStart = now - windowMs;
  const prev = limitWindows.get(key) ?? [];
  const hits = prev.filter((t) => t > windowStart);
  const lastTs = lastTriggeredMap.get(key) ?? (hits.length ? hits[hits.length - 1] : null);
  const lastTriggeredAt = lastTs ? new Date(lastTs).toISOString() : null;

  if (hits.length >= maxRequests) {
    const oldest = hits[0]!;
    const nextAllowedMs = oldest + windowMs;
    const retryAfterSec = Math.max(1, Math.ceil((nextAllowedMs - now) / 1000));
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      retryAfterSec,
      lastTriggeredAt,
      nextAllowedAt: new Date(nextAllowedMs).toISOString(),
    };
  }

  return {
    allowed: true,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - hits.length),
    retryAfterSec: 0,
    lastTriggeredAt,
    nextAllowedAt: null,
  };
}

/**
 * Check and consume one slot in a sliding-window rate limit.
 */
export function consumeActionLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  now = Date.now(),
): ActionLimitResult {
  const windowStart = now - windowMs;
  const prev = limitWindows.get(key) ?? [];
  const hits = prev.filter((t) => t > windowStart);
  const lastTs = lastTriggeredMap.get(key) ?? (hits.length ? hits[hits.length - 1] : null);

  if (hits.length >= maxRequests) {
    const oldest = hits[0]!;
    const nextAllowedMs = oldest + windowMs;
    const retryAfterSec = Math.max(1, Math.ceil((nextAllowedMs - now) / 1000));
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      retryAfterSec,
      lastTriggeredAt: lastTs ? new Date(lastTs).toISOString() : null,
      nextAllowedAt: new Date(nextAllowedMs).toISOString(),
    };
  }

  hits.push(now);
  limitWindows.set(key, hits);
  lastTriggeredMap.set(key, now);

  if (limitWindows.size > 5000) {
    const cutoff = now - windowMs * 2;
    for (const [k, ts] of limitWindows.entries()) {
      if (!ts.some((t) => t > cutoff)) {
        limitWindows.delete(k);
        lastTriggeredMap.delete(k);
      }
    }
  }

  return {
    allowed: true,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - hits.length),
    retryAfterSec: 0,
    lastTriggeredAt: new Date(now).toISOString(),
    nextAllowedAt: null,
  };
}

/**
 * Extract an idempotency key from standard headers or body fields.
 */
export function readIdempotencyKey(
  req: Request,
  body?: { idempotencyKey?: unknown; requestId?: unknown; request_id?: unknown } | null,
): string | null {
  const raw =
    req.headers.get('Idempotency-Key') ??
    req.headers.get('X-Idempotency-Key') ??
    (typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : null) ??
    (typeof body?.requestId === 'string' ? body.requestId : null) ??
    (typeof body?.request_id === 'string' ? body.request_id : null);
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || trimmed.length > 160) return null;
  return trimmed;
}

/**
 * Claim an idempotency key before executing a non-idempotent side effect.
 * - Returns `acquired` if this request should execute the action.
 * - Returns `in_flight` if another concurrent request with the same key is still running.
 * - Returns `replay` if a previous request with the same key already succeeded.
 */
export function claimIdempotencyKey(
  scopedKey: string,
  ttlMs = 10 * 60_000,
  now = Date.now(),
): IdempotencyClaimResult {
  const existing = idempotencyStore.get(scopedKey);
  if (existing && existing.expiresAt > now) {
    if (existing.status === 'in_flight') return { state: 'in_flight' };
    return {
      state: 'replay',
      responseStatus: existing.responseStatus ?? 200,
      responseBody: existing.responseBody ?? { ok: true, duplicate: true },
    };
  }

  idempotencyStore.set(scopedKey, {
    status: 'in_flight',
    createdAt: now,
    expiresAt: now + ttlMs,
  });

  if (idempotencyStore.size > 5000) {
    for (const [k, entry] of idempotencyStore.entries()) {
      if (entry.expiresAt <= now) idempotencyStore.delete(k);
    }
  }

  return { state: 'acquired' };
}

export function completeIdempotencyKey(
  scopedKey: string,
  responseStatus: number,
  responseBody: unknown,
  ttlMs = 10 * 60_000,
  now = Date.now(),
): void {
  idempotencyStore.set(scopedKey, {
    status: 'completed',
    createdAt: now,
    expiresAt: now + ttlMs,
    responseStatus,
    responseBody,
  });
}

/**
 * Release an in-flight claim so the same key can be retried after a failure.
 * A completed entry is left in place, so a duplicate of a successful request
 * still replays the original response instead of repeating the side effect.
 */
export function releaseIdempotencyKey(scopedKey: string): void {
  const existing = idempotencyStore.get(scopedKey);
  if (existing && existing.status === 'in_flight') idempotencyStore.delete(scopedKey);
}

/** Holds the key a request has actually acquired (never a key another request owns). */
export interface IdempotencyHold {
  key: string | null;
}

/**
 * Run a route handler and release its acquired idempotency claim on every
 * exit that did not call `completeIdempotencyKey`: early error returns,
 * thrown errors and unexpected rejections. Set `hold.key` only after
 * `claimIdempotencyKey` returns `acquired`.
 */
export async function withIdempotencyHold<T>(run: (hold: IdempotencyHold) => Promise<T>): Promise<T> {
  const hold: IdempotencyHold = { key: null };
  try {
    return await run(hold);
  } finally {
    if (hold.key) releaseIdempotencyKey(hold.key);
  }
}

/**
 * Build a standardized 429 JSON response with Retry-After and UX metadata.
 */
export function rateLimitResponse(
  result: ActionLimitResult,
  actionDescription: string,
): Response {
  const wait = formatWaitTime(result.retryAfterSec);
  return Response.json(
    {
      ok: false,
      error: `${actionDescription} is temporarily rate-limited. Please wait ${wait} before trying again.`,
      rateLimited: true,
      retryAfterSec: result.retryAfterSec,
      lastTriggeredAt: result.lastTriggeredAt,
      nextAllowedAt: result.nextAllowedAt,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(result.retryAfterSec),
        'Cache-Control': 'no-store',
      },
    },
  );
}

/**
 * Test-only reset helper so unit tests start with clean windows and idempotency state.
 */
export function resetActionGuardState(): void {
  limitWindows.clear();
  lastTriggeredMap.clear();
  idempotencyStore.clear();
}
