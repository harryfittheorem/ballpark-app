/**
 * Owner-side membership pause scheduling.
 *
 * A pause whose start date is today (or earlier) takes effect immediately:
 * the membership becomes `paused`. A pause that starts later is *scheduled*:
 * the membership stays `active` (the family keeps access) with `pause_start`
 * / `pause_end` stored, and the daily resume-paused-memberships job flips it
 * to `paused` on the start date. Resuming either kind clears the pause dates.
 */

import { todayAt } from '@/lib/assistant/zonedTime';

/** Owner pauses, the agent tools and the daily job all use the business's local day. */
export const PAUSE_TIME_ZONE = 'America/Chicago';

export const pauseToday = () => todayAt(PAUSE_TIME_ZONE);

const ENDED = ['cancelled', 'canceled', 'expired', 'ended'];

export type PauseMembershipRow = {
  id: string;
  status: string | null;
  pause_start?: string | null;
  pause_end?: string | null;
};

export class PauseRuleError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

/** Business rules shared by the pause endpoint and the agent tools. Throws PauseRuleError. */
export function checkPauseRequest(row: PauseMembershipRow, startDate: string, resumeDate: string | null, today: string): 'immediate' | 'scheduled' {
  const status = String(row.status ?? '');
  if (status === 'paused') throw new PauseRuleError('That membership is already paused.', 409);
  if (ENDED.includes(status)) throw new PauseRuleError(`That membership is ${status}, so it cannot be paused.`);
  // Same rule as the pause_membership RPC: only active memberships can be paused
  // (never pending enrolment or payment overdue, which must not become active).
  if (status !== 'active') throw new PauseRuleError(`Only active memberships can be paused; this one is ${status || 'unknown'}.`);
  if (hasPendingPause(row)) {
    throw new PauseRuleError(`That membership already has a pause scheduled from ${row.pause_start?.slice(0, 10)}. Resume it first to cancel that pause.`, 409);
  }
  const effectiveStart = startDate < today ? today : startDate;
  if (resumeDate && resumeDate <= effectiveStart) throw new PauseRuleError('The resume date must be after the pause start date.');
  return startDate > today ? 'scheduled' : 'immediate';
}

/** The columns written for a pause request. A scheduled pause leaves status alone (always 'active', guarded by the update). */
export function pauseUpdate(kind: 'immediate' | 'scheduled', startDate: string, resumeDate: string | null, now = new Date()) {
  return kind === 'scheduled'
    ? { pause_start: startDate, pause_end: resumeDate, paused_at: null }
    : { status: 'paused', pause_start: startDate, pause_end: resumeDate, paused_at: now.toISOString() };
}

/**
 * True when an active membership still carries pause dates, i.e. a pause is
 * scheduled (or its start date arrived and the daily job has not run yet).
 * Resuming such a membership cancels the pause instead of calling Stripe.
 */
export function hasPendingPause(row: Pick<PauseMembershipRow, 'status' | 'pause_start'>): boolean {
  return row.status === 'active' && !!row.pause_start;
}

/** Columns that cancel a scheduled pause. Guard the update with status = 'active'. */
export const CANCEL_SCHEDULED_PAUSE = { pause_start: null, pause_end: null, paused_at: null } as const;

const STRIPE_API_VERSION = '2024-06-20';

/**
 * Pause Stripe collection on a subscription so no invoice is charged while the
 * membership is paused (same call the daily job makes when a scheduled pause
 * starts). Invoices are voided; Stripe resumes collection on the resume date.
 * Throws with Stripe's message on failure.
 */
export async function pauseStripeCollection(opts: {
  subscriptionId: string;
  secretKey: string;
  resumeDate: string | null;
  connectedAccountId?: string | null;
}): Promise<void> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.secretKey}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Stripe-Version': STRIPE_API_VERSION,
  };
  const body = new URLSearchParams({ 'pause_collection[behavior]': 'void' });
  if (opts.resumeDate) body.set('pause_collection[resumes_at]', String(Math.floor(new Date(`${opts.resumeDate}T00:00:00Z`).getTime() / 1000)));
  const post = (stripeAccount?: string | null) => {
    const nextHeaders = { ...headers };
    if (stripeAccount) nextHeaders['Stripe-Account'] = stripeAccount;
    else delete nextHeaders['Stripe-Account'];
    return fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(opts.subscriptionId)}`, {
      method: 'POST',
      headers: nextHeaders,
      body: body.toString(),
    });
  };
  // Destination-charge subscriptions live on the platform account. Legacy
  // direct-charge subscriptions still live on the connected account.
  let res = await post(null);
  if (!res.ok && opts.connectedAccountId) {
    const missing = res.status === 404;
    if (missing) res = await post(opts.connectedAccountId);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? `Stripe error ${res.status}`);
  }
}
