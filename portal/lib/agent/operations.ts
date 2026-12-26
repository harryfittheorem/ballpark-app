import { execution,auditFields,visible } from './requestScope';
import { outside } from './accessContext';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { ActiveGrant } from './grants';
import { derivedIdempotencyKey, validIdempotencyKey } from './tokens';
import type { DispatchResult } from './dispatch';

/**
 * Durable operation ledger for agent commands.
 *
 * - One row per logical command, unique per (person, idempotency key), so
 *   duplicate or retried requests converge on the same operation.
 * - A lease marks work in flight. If the process dies mid-operation the lease
 *   expires and the operation becomes `needs_reconciliation`; it is never
 *   silently re-run unless the command is replay-safe.
 * - A business target key stops two operations racing on the same record.
 * - Agent-reported approval is stored for audit only and labelled as such.
 */

export type OperationStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'blocked' | 'needs_reconciliation' | 'cancelled';

export interface OperationRecord {
  grant_id?:string; covered_location_ids?:string[];effective_role?:string;
  id: string;
  command: string;
  status: OperationStatus;
  summary: string[];
  result: unknown;
  error: string | null;
  attempts: number;
  reported_approval: unknown;
  authorization_basis: unknown;
  idempotency_key: string;
  target_key: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  client_label: string | null;
  lease_until: string | null;
  request: unknown;
}

export const LEASE_MS = 2 * 60_000;
const SELECT = 'grant_id,effective_role,covered_location_ids,id, command, status, summary, result, error, attempts, reported_approval, authorization_basis, idempotency_key, target_key, created_at, updated_at, completed_at, client_label, lease_until, request';
const db = (): SupabaseClient => createServiceClient() as unknown as SupabaseClient;

const SENSITIVE = /^(email|phone|to|text|body|message|subject|note|notes|parent_email|parent_phone|parentEmail|parentPhone|adult_name|athlete_name|athleteName|contact_name|message_text|messageText|signature_image_data|signatureImageData|body_text|html|body_html|recipients|recipientEmail|test_emails|test_phones|client_secret|clientSecret|access_token|auth_token|token|app_password|cc|bcc|sent|endpoint|feedback|description)$/i;

/** Keep identifiers and choices; replace contact details and message text with their length. */
export function redact(value: unknown, key = ''): unknown {
  if (typeof value === 'string') return SENSITIVE.test(key) ? `[redacted ${value.length} chars]` : value.slice(0, 200);
  if (Array.isArray(value)) return value.slice(0, 50).map(item => redact(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 60).map(([k, v]) => [k, redact(v, k)]));
  }
  return value;
}

/**
 * What the agent says about its own approval conversation (e.g. a Slack
 * thread). Stored verbatim-but-bounded as agent-reported, never verified,
 * and never consulted for authorization.
 */
export function reportedApproval(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const pick = (k: string, max = 200) => typeof raw[k] === 'string' ? (raw[k] as string).slice(0, max) : undefined;
  return {
    provenance: 'agent_reported',
    verified_by_clubhouse: false,
    approver: pick('approver'),
    channel: pick('channel'),
    reference: pick('reference'),
    decided_at: pick('decided_at', 40),
    statement: pick('statement', 500),
  };
}

export function authorizationBasis(grant: ActiveGrant, role: string, tenantId: string | null) {
  return {
    mechanism: 'owner_agent_delegation',
    grant_id: grant.id,
    client: grant.clientName,
    connection_label: grant.label,
    delegated_by: grant.userId,
    current_role: role,
    current_tenant: tenantId,
    capability_groups: grant.capabilityGroups ?? 'full_delegation',
    owner_limits: grant.limits,
    evaluated_at: new Date().toISOString(),
  };
}

/**
 * A refusal the server made before doing anything: a per-action rate limit
 * (`rateLimited: true`, set by rateLimitResponse) or an explicit
 * `notPerformed: true` (e.g. the billing-safety lock). These are definite
 * failures, not uncertain outcomes, even when the HTTP status is 429/503.
 */
export function definiteRefusal(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const b = body as { rateLimited?: unknown; notPerformed?: unknown };
  return b.rateLimited === true || b.notPerformed === true;
}

export function statusFromHttp(status: number, replaySafe: boolean, body?: unknown): { status: OperationStatus; transient: boolean } {
  if (status === 202) return { status: 'queued', transient: false };
  if (status >= 200 && status < 300) return { status: 'succeeded', transient: false };
  // Nothing happened, so there is nothing to reconcile. Rate limits clear on their own.
  if (definiteRefusal(body)) return { status: 'failed', transient: status === 429 };
  if (status >= 500 || status === 429) return replaySafe ? { status: 'failed', transient: true } : { status: 'needs_reconciliation', transient: true };
  return { status: 'failed', transient: false };
}

function messageOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { error?: unknown; message?: unknown };
  if (typeof b.error === 'string') return b.error.slice(0, 400);
  // Some handlers answer { error: { code, message } } or { message }.
  const nested = (b.error as { message?: unknown } | null | undefined)?.message;
  if (typeof nested === 'string') return nested.slice(0, 400);
  if (typeof b.message === 'string') return b.message.slice(0, 400);
  return null;
}

export interface RunInput {
  grant: ActiveGrant;
  role: string;
  tenantId: string | null;
  command: string;
  args: Record<string, unknown>;
  summary: string[];
  idempotencyKey?: unknown;
  approvalContext?: unknown;
  targetKey?: string | null;
  replaySafe: boolean;
  execute: (operationId: string) => Promise<DispatchResult>;
  /** Domain meaning of a 2xx response; HTTP success alone is not always the requested outcome. */
  interpret?: (body: unknown) => DomainOutcome | null;
}

/** Override for a 2xx response whose business outcome is not (yet) the one requested. */
export interface DomainOutcome { status: OperationStatus; error: string }

/**
 * Membership activation answers 200 even when Stripe billing was created but
 * the first payment is not confirmed (incomplete / needs customer
 * authentication). The membership stays inactive in that case, so it must
 * not be reported as succeeded. Not retryable under the same key (it would
 * create a second subscription): the agent checks the record later and
 * records the real outcome with operation_reconcile.
 */
export function activationOutcome(body: unknown): DomainOutcome | null {
  const b = (body ?? {}) as { ok?: unknown; stripe_skipped?: unknown; subscription_status?: unknown; recovery_intent?: { payment_status?: unknown } };
  if (b.ok !== true) return { status: 'needs_reconciliation', error: 'Activation response was not a confirmed success. Check the membership before trying again.' };
  if (b.stripe_skipped === true) return null;
  if (b.subscription_status === 'active' || b.subscription_status === 'trialing') return null;
  const payment = typeof b.recovery_intent?.payment_status === 'string' ? ` (payment: ${b.recovery_intent.payment_status})` : '';
  return {
    status: 'needs_reconciliation',
    error: `Billing was created but the first payment is not confirmed (subscription: ${String(b.subscription_status ?? 'unknown')}${payment}). The membership is NOT active yet. The family may need to authenticate the payment; check the membership later and record the result with operation_reconcile. Do not activate again.`,
  };
}

/** A retried invoice is only paid when Stripe says "paid". */
export function paymentRetryOutcome(body: unknown): DomainOutcome | null {
  const b = (body ?? {}) as { ok?: unknown; status?: unknown };
  if (b.ok === true && b.status === 'paid') return null;
  return {
    status: 'needs_reconciliation',
    error: `The invoice was not confirmed paid (status: ${String(b.status ?? 'unknown')}). It may need customer authentication or still be processing. Check the payment later and record the result with operation_reconcile; do not retry with a new key until then.`,
  };
}

/**
 * A POS sale is complete only when Stripe reports the PaymentIntent
 * succeeded and the order was recorded. Anything else (requires_action,
 * processing) is not a sale yet.
 */
export function posSaleOutcome(body: unknown): DomainOutcome | null {
  const b = (body ?? {}) as { status?: unknown; order_id?: unknown };
  if (b.status === 'succeeded') return null;
  return {
    status: 'needs_reconciliation',
    error: `The card charge is not confirmed (status: ${String(b.status ?? 'unknown')}). The sale is NOT complete. Check it with pos_confirm_sale for order ${String(b.order_id ?? 'unknown')}; do not ring the sale up again.`,
  };
}

/** A refund is done only when Stripe reports it succeeded; pending is not done, failed is failed. */
export function refundOutcome(body: unknown): DomainOutcome | null {
  const state = ((body ?? {}) as { result?: { state?: unknown } }).result?.state;
  if (state === 'succeeded') return null;
  if (state === 'pending') return { status: 'queued', error: 'Stripe accepted the refund and it is still pending. Check the transaction later; do not refund again.' };
  if (state === 'failed' || state === 'canceled') return { status: 'failed', error: `Stripe reports the refund ${state}. No money was returned.` };
  return { status: 'needs_reconciliation', error: `The refund outcome is not confirmed (state: ${String(state ?? 'unknown')}). Check the payment before trying again.` };
}

/**
 * Staff enrollment creates a membership that stays pending until the family
 * completes card setup and the first payment on their own secure link.
 * Creation is therefore never "active and paid".
 */
export function enrollmentOutcome(body: unknown): DomainOutcome | null {
  const b = (body ?? {}) as { membership_id?: unknown; link?: { ok?: unknown; emailSent?: unknown; error?: unknown } };
  if (typeof b.membership_id !== 'string') return { status: 'needs_reconciliation', error: 'The enrollment response did not include a membership. Check the family before trying again.' };
  if (b.link?.ok === true && b.link.emailSent === true) {
    return { status: 'queued', error: `Enrollment created; membership ${b.membership_id} is PENDING until the family completes card setup and the first payment on the emailed secure link. It is not active or paid yet. Check it later with get_member_detail.` };
  }
  return { status: 'needs_reconciliation', error: `Enrollment created (membership ${b.membership_id}, pending), but the secure enrollment link was not emailed${typeof b.link?.error === 'string' ? `: ${b.link.error}` : ''}. Send it with enrollment_send_link.` };
}

/** A resent enrollment link means the outcome is pending on the family, never paid. */
export function enrollmentLinkOutcome(body: unknown): DomainOutcome | null {
  const b = (body ?? {}) as { ok?: unknown; emailSent?: unknown };
  if (b.ok === true && b.emailSent === true) return { status: 'queued', error: 'The secure enrollment link was emailed. The membership stays pending until the family enters their card and the first payment succeeds.' };
  return { status: 'needs_reconciliation', error: 'The link was not confirmed as emailed. Check email delivery before sending again.' };
}

export interface RunOutcome {
  operation_id: string;
  status: OperationStatus;
  replayed: boolean;
  result: unknown;
  error: string | null;
  next_step?: string;
}

function outcome(row: OperationRecord, replayed: boolean): RunOutcome {
  const next = row.status === 'needs_reconciliation'
    ? 'The result is uncertain (the system did not confirm it). Check the record with a read tool, then call operation_reconcile with what you found. Replay-safe commands can instead be repeated with the same idempotencyKey. Do not repeat with a NEW key until you have checked.'
    : row.status === 'running' ? 'Still running. Call operation_status with this operation_id.'
    : row.status === 'queued' && row.command === 'crm.send_text' ? 'Queued, not delivered. Read the conversation later; do not repeat the send.'
    : row.status === 'queued' ? 'Pending on the family or the payment provider. Check the record later with a read tool, then call operation_reconcile with what you found. Do not repeat the action.'
    : row.status === 'blocked' ? 'Another operation is changing the same record. Check operation_list, then retry with the same idempotencyKey.'
    : undefined;
  return { operation_id: row.id, status: row.status, replayed, result: row.result, error: row.error, ...(next ? { next_step: next } : {}) };
}

/** Team tokens issued by one superadmin go to different people, so their request keys must not collide. */
export function ledgerKey(key: string, grant: Pick<ActiveGrant, 'id' | 'teamRole'>) {
  return grant.teamRole && !key.startsWith('confirm:') ? `agent:${grant.id}:${key}` : `agent:${key}`;
}

export async function runOperation(input: RunInput): Promise<RunOutcome> {
  const client = db();
  const key = validIdempotencyKey(input.idempotencyKey) ? ledgerKey(input.idempotencyKey, input.grant) : derivedIdempotencyKey(input.grant.id, input.command, input.args);
  const now = new Date();
  const insert = await client.from('agent_operations').insert({
    ...auditFields(),tenant_id: input.tenantId, grant_id: input.grant.id, actor_user_id: input.grant.userId, client_label: input.grant.label,
    command: input.command, idempotency_key: key, target_key: input.targetKey ?? null, summary: input.summary,
    request: redact(input.args), status: 'running', attempts: 1,
    reported_approval: reportedApproval(input.approvalContext),
    authorization_basis: authorizationBasis(input.grant, input.role, input.tenantId),
    lease_until: new Date(now.getTime() + LEASE_MS).toISOString(),
  }).select(SELECT).single();

  let row = insert.data as OperationRecord | null;
  if (!row) {
    if (insert.error?.code !== '23505') throw new Error('Could not record the operation');
    const { data } = await client.from('agent_operations').select(SELECT).eq('actor_user_id', input.grant.userId).eq('idempotency_key', key).single();
    const existing = data as OperationRecord;
    if(execution.getStore()&&!visible(existing))outside();
    if (existing.command !== input.command) throw new Error('That idempotencyKey was already used for a different command.');
    const leaseLive = existing.lease_until && new Date(existing.lease_until).getTime() > Date.now();
    if (existing.status === 'running' && !leaseLive) {
      // The worker that held this died mid-flight. Never guess: mark uncertain.
      const { data: marked } = await client.from('agent_operations').update({ status: 'needs_reconciliation', error: 'Interrupted before the result was confirmed.', updated_at: new Date().toISOString(), lease_until: null })
        .eq('id', existing.id).eq('status', 'running').select(SELECT).maybeSingle();
      return outcome((marked as OperationRecord | null) ?? existing, true);
    }
    const transientFailure = existing.status === 'failed' && (existing.result as { transient?: boolean } | null)?.transient === true;
    // Re-run under the same key only when that cannot double the effect:
    // blocked work never started; replay-safe commands dedupe or set values.
    const retryable = existing.status === 'blocked' || (input.replaySafe && (transientFailure || existing.status === 'needs_reconciliation'));
    if (!retryable) return outcome(existing, true);
    const { data: claimed } = await client.from('agent_operations').update({ status: 'running', attempts: existing.attempts + 1, lease_until: new Date(Date.now() + LEASE_MS).toISOString(), updated_at: new Date().toISOString() })
      .eq('id', existing.id).eq('status', existing.status).select(SELECT).maybeSingle();
    if (!claimed) return outcome(existing, true);
    row = claimed as OperationRecord;
  }
  return execute(row, input);
}

async function execute(row: OperationRecord, input: Pick<RunInput, 'grant' | 'targetKey' | 'replaySafe' | 'execute' | 'interpret'>): Promise<RunOutcome> {
  const client = db();
  if (input.targetKey) {
    const { data: busy } = await client.from('agent_operations').select('id').eq('target_key', input.targetKey).eq('status', 'running')
      .neq('id', row.id).gt('lease_until', new Date().toISOString()).limit(1);
    if (busy?.length) return finish(row.id, 'blocked', {}, 'Another operation is changing this record right now.');
  }
  // Emergency stop and revocation are re-read immediately before dispatch.
  const { data: grant, error: grantError } = await client.from('agent_grants').select('stopped_at, revoked_at').eq('id', input.grant.id).maybeSingle();
  if (grantError) return finish(row.id, 'blocked', { transient: true }, 'The connection could not be checked right now. Nothing was changed; try again.');
  if (!grant || grant.revoked_at) return finish(row.id, 'cancelled', null, 'Connection revoked.');
  if (grant.stopped_at) return finish(row.id, 'blocked', null, 'This connection is emergency-stopped. Its owner must resume it in Clubhouse before it can make changes.');

  let result: DispatchResult;
  try {
    result = await input.execute(row.id);
  } catch (error) {
    console.error('[agent] operation failed:', row.command, error instanceof Error ? error.message : error);
    return input.replaySafe
      ? finish(row.id, 'failed', { transient: true }, 'The operation failed unexpectedly before completing. Retrying with the same idempotencyKey is safe.')
      : finish(row.id, 'needs_reconciliation', { transient: true }, 'The operation was interrupted and its effect is uncertain.');
  }
  const mapped = statusFromHttp(result.status, input.replaySafe, result.body);
  const domain = mapped.status === 'succeeded' && input.interpret ? input.interpret(result.body) : null;
  if (domain) return finish(row.id, domain.status, { http_status: result.status, transient: false, domain_outcome: true, response: redactResponse(result.body) }, domain.error);
  const error = mapped.status === 'succeeded' || mapped.status === 'queued' ? null : messageOf(result.body) ?? `Request ended with status ${result.status}`;
  return finish(row.id, mapped.status, { http_status: result.status, transient: mapped.transient, response: redactResponse(result.body) }, error);
}

/** Responses can echo contact details; keep ids, status and counts. */
function redactResponse(body: unknown): unknown {
  return redact(body, '');
}

async function finish(id: string, status: OperationStatus, result: unknown, error: string | null): Promise<RunOutcome> {
  const terminal = status !== 'running' && status !== 'queued';
  const { data } = await db().from('agent_operations').update({
    status, result, error, updated_at: new Date().toISOString(), lease_until: null, ...(terminal ? { completed_at: new Date().toISOString() } : {}),
  }).eq('id', id).select(SELECT).single();
  return outcome(data as OperationRecord, false);
}

/**
 * Record the outcome of an uncertain operation after the agent checked the
 * source record. Labelled as agent-verified; Clubhouse did not observe it.
 */
export async function resolveUncertain(userId: string, id: string, applied: boolean, evidence: string) {
  const { data } = await db().from('agent_operations').update({
    status: applied ? 'succeeded' : 'failed',
    error: applied ? null : 'Agent checked the record and reported the change was not applied.',
    result: { resolution: applied ? 'applied' : 'not_applied', provenance: 'agent_checked_source_record', evidence: evidence.slice(0, 300) },
    updated_at: new Date().toISOString(), completed_at: new Date().toISOString(), lease_until: null,
  }).eq('id', id).eq('actor_user_id', userId).in('status', ['needs_reconciliation', 'queued']).select(SELECT).maybeSingle();
  return data as OperationRecord | null;
}

export async function getOperation(userId: string, id: string): Promise<OperationRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await db().from('agent_operations').select(SELECT).eq('id', id).eq('actor_user_id', userId).maybeSingle();
  const row = data as OperationRecord | null;
  if (row?.status === 'running' && row.lease_until && new Date(row.lease_until).getTime() < Date.now()) {
    await db().from('agent_operations').update({ status: 'needs_reconciliation', error: 'Interrupted before the result was confirmed.', lease_until: null, updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'running');
    return { ...row, status: 'needs_reconciliation', error: 'Interrupted before the result was confirmed.' };
  }
  return row;
}

export async function listOperations(userId: string, filter: { status?: string; grantId?: string; before?: string; limit: number }) {
  let query = db().from('agent_operations').select(SELECT).eq('actor_user_id', userId).order('created_at', { ascending: false }).limit(filter.limit + 1);
  const scope=execution.getStore();
  if(scope)query=query.containedBy('covered_location_ids',scope.ctx.effectiveLocationIds).eq('effective_role',scope.ctx.effectiveRole);
  if (filter.status) query = query.eq('status', filter.status);
  if (filter.grantId) query = query.eq('grant_id', filter.grantId);
  if (filter.before) query = query.lt('created_at', filter.before);
  const { data } = await query;
  const rows = (data ?? []) as OperationRecord[];
  const page = rows.slice(0, filter.limit);
  return { operations: page, next_cursor: rows.length > filter.limit ? page[page.length - 1].created_at : null };
}

/**
 * Close an operation that has not run, or record that an uncertain one was
 * resolved outside Clubhouse. Never claims to undo an effect that happened.
 */
export async function cancelOperation(userId: string, id: string, reason: string) {
  const { data } = await db().from('agent_operations').update({
    status: 'cancelled', error: `Closed by agent: ${reason.slice(0, 200)}`, updated_at: new Date().toISOString(), completed_at: new Date().toISOString(), lease_until: null,
  }).eq('id', id).eq('actor_user_id', userId).in('status', ['queued', 'blocked', 'needs_reconciliation']).select(SELECT).maybeSingle();
  return data as OperationRecord | null;
}
