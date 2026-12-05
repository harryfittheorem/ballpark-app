/**
 * Owner-chosen per-payment ceiling, enforced by the billing handlers at the
 * point of charge. Set only by dispatch; an outside caller adding it can only
 * restrict itself.
 */
export const AGENT_CEILING_HEADER = 'x-clubhouse-agent-max-amount-cents';

/** Shared billing-boundary check. Null = allowed; fails closed on an unknown amount. */
export function ceilingDenial(ceilingHeader: string | null, amountCents: unknown): string | null {
  if (ceilingHeader === null || ceilingHeader === '') return null;
  const ceiling = Number(ceilingHeader);
  if (!Number.isFinite(ceiling) || ceiling < 0) return 'This agent connection has an invalid payment limit.';
  if (typeof amountCents !== 'number' || !Number.isFinite(amountCents)) return 'The amount to be charged could not be confirmed, so this agent connection’s payment limit cannot be checked. Nothing was charged.';
  if (amountCents > ceiling) return `The amount due ($${(amountCents / 100).toFixed(2)}) is above this agent connection’s owner-chosen limit of $${(ceiling / 100).toFixed(2)}. Nothing was charged.`;
  return null;
}
