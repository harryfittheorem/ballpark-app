import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Token helpers for delegated agent access. Pure functions (no database), so
 * they are unit-tested directly. Tokens are opaque random strings; only their
 * SHA-256 hash is stored, and they are valid only for the Clubhouse MCP
 * resource they were issued for (never passed to Supabase, Stripe or others).
 */

export const ACCESS_TTL_SECONDS = 60 * 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;
export const CODE_TTL_SECONDS = 5 * 60;

/** Only an explicit null means "never expires"; a missing or unreadable expiry counts as expired. */
export function isExpired(expiresAt: unknown, now = Date.now()): boolean {
  if (expiresAt === null) return false;
  return !(typeof expiresAt === 'string' && Date.parse(expiresAt) > now);
}

export type TokenPrefix = 'cha' | 'chr' | 'chc';

/** cha_ = access token, chr_ = refresh token, chc_ = authorization code. */
export function newToken(prefix: TokenPrefix): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}

export function isAgentToken(value: string): boolean {
  return /^cha_[A-Za-z0-9_-]{43}$/.test(value);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/** RFC 7636 S256 only; plain challenges are refused. */
export function verifyPkce(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const expected = Buffer.from(pkceChallenge(verifier));
  const given = Buffer.from(challenge);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function validChallenge(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/** https, or http on the loopback interface (native/desktop agents). No fragments. */
export function validRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 500) return false;
  try {
    const url = new URL(uri);
    if (url.hash || url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

/** The audience every token is bound to. */
export function mcpResource(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/mcp`;
}

/**
 * Team tokens carry their own audience. Portal versions that predate role
 * limits compare the plain audience, so they refuse these tokens instead of
 * running them with the issuing superadmin's full authority.
 */
export function teamAudience(origin: string): string {
  return `${mcpResource(origin)}#team`;
}

/** Deterministic JSON (sorted keys) so equal requests hash equally. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .filter(key => (value as Record<string, unknown>)[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Idempotency identity when the agent does not send its own key: the same
 * command with the same arguments on the same connection (grant) inside one
 * 10-minute window converges on one operation, so a retried or duplicated
 * request never runs twice. The grant is part of the key so the same person's
 * call on another connection (e.g. Ask or jump, then an external MCP agent) is
 * a separate request, not a silent replay. Agents that intend a genuine repeat
 * send a new idempotencyKey.
 */
export function derivedIdempotencyKey(grantId: string, command: string, args: unknown, now = Date.now(), windowMinutes = 10): string {
  const bucket = Math.floor(now / (windowMinutes * 60_000));
  return `auto:${createHash('sha256').update(`${grantId}|${command}|${canonicalJson(args)}|${bucket}`).digest('hex').slice(0, 40)}`;
}

export function validIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(value);
}
