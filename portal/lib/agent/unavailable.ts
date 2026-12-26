/**
 * The database or auth server could not answer. Never report this as an
 * invalid token or a permission refusal: the caller should simply retry.
 * `stage` and `code` are safe to log; they never hold tokens or personal data.
 */
export class AgentUnavailableError extends Error {
  readonly status = 503;
  constructor(public stage: string, public code = 'unknown') {
    super('Clubhouse is temporarily unavailable. Try again in a few seconds.');
  }
}

/** No code = the request never got a database answer. The rest are connection, resource and timeout classes. */
const TEMPORARY = /^(08|40|53|55P03|57|58|XX|PGRST00|E[A-Z]{3}|UND_)/;

/** Throw when a query failed temporarily; definite answers (bad id, no row) are left to the caller. */
export function assertReachable(stage: string, error: { code?: string } | null | undefined): void {
  if (error && (!error.code || TEMPORARY.test(error.code))) throw new AgentUnavailableError(stage, error.code || undefined);
}

/** The auth server gave no verdict (network failure, 5xx, rate limit), as opposed to rejecting the session. */
export function authUnreachable(error: { status?: number } | null | undefined): boolean {
  return !!error && (!error.status || error.status >= 500 || error.status === 429 || error.status === 408);
}
