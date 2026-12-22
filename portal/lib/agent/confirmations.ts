import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { ToolInputError } from '@/lib/assistant/toolKit';
import { logEvent, who } from '@/lib/assistant/eventLog';
import { toolWords } from '@/lib/assistant/toolWords';
import { canonicalJson, validIdempotencyKey } from './tokens';
import { canNeedConfirmation, prepareConfirmation, type ConfirmCard } from './confirmCards';
import type { DelegatedContext } from './toolKit';
import { ledgerKey, type RunOutcome } from './operations';

/**
 * Server-enforced confirmations for critical actions. `gate()` runs inside
 * write(), after every permission, connection and payment-limit check and
 * before the ledger. The first call stores the exact arguments and returns a
 * card; only `approval.run(...)` (the confirm button or an external agent's
 * second call) lets the same action through, once.
 */
export const CONFIRM_TTL_MS = 10 * 60_000;
export type ConfirmationStatus = 'pending' | 'confirmed' | 'declined' | 'expired' | 'replaced' | 'rejected';
export interface ConfirmationRow {
  id: string; user_id: string; grant_id: string; tenant_id: string | null; source: string; tool: string;
  thread_id: string | null; request_id: string | null; question_hash: string | null;
  args: Record<string, unknown> | null; args_hash: string; request_hash: string; snapshot_hash: string; card: ConfirmCard;
  status: ConfirmationStatus; created_at: string; expires_at: string; decided_at: string | null; replaced_by: string | null; outcome: unknown;
}
export interface ConfirmationRequired {
  status: 'confirmation_required';
  confirmation_id: string;
  summary: { action: string; person: string | null; location: string | null; amount: string | null; consequence: string };
  confirm_button: string;
  expires_at: string;
  how_to_confirm: string;
}

export interface Approval { row: ConfirmationRow; claimed: boolean; replacedBy: ConfirmationRequired | null; settled: RunOutcome | null }
export const approval = new AsyncLocalStorage<Approval>();

const db = () => createServiceClient() as unknown as SupabaseClient;
export const confirmationsTable = () => db().from('agent_confirmations');
const sha = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : canonicalJson(value)).digest('hex');
export const questionHash = (question: string) => sha(question.trim());

const CONTROL = new Set(['idempotencyKey', 'approvalContext', 'confirmation_id', 'decision']);
/** Notes and reasons a model rewords between tries; they never make a second action. */
const FREE_TEXT = new Set(['reason', 'note', 'notes', 'description']);
const without = (args: Record<string, unknown>, drop: Set<string>) => Object.fromEntries(Object.entries(args).filter(([key]) => !drop.has(key)));
export const argsHash = (tool: string, args: Record<string, unknown>) => sha({ tool, args: without(args, CONTROL) });
const requestHash = (tool: string, args: Record<string, unknown>) => sha({ tool, args: without(without(args, CONTROL), FREE_TEXT) });

const missingTable = (code?: string) => code === 'PGRST205' || code === '42P01';
export function storageError(error: { code?: string } | null | undefined, tool: string): void {
  if (!error) return;
  if (!missingTable(error.code)) throw new Error(`confirmation storage failed: ${error.code ?? 'unknown'}`);
  const words = toolWords(tool);
  throw new ToolInputError('This action needs a one-tap confirmation, and confirmations are not installed yet. Nothing was changed.', { code: 'confirm_unavailable', params: { action: words.action, changedText: words.nothing } });
}

export const isExpiredRow = (row: Pick<ConfirmationRow, 'expires_at' | 'status'>, now = Date.now()) => row.status === 'pending' && Date.parse(row.expires_at) <= now;

export function confirmationReply(row: ConfirmationRow, source: DelegatedContext['source']): ConfirmationRequired {
  const { action, person, location, amount, consequence, confirmLabel } = row.card;
  return {
    status: 'confirmation_required', confirmation_id: row.id, summary: { action, person, location, amount, consequence }, confirm_button: confirmLabel, expires_at: row.expires_at,
    how_to_confirm: source === 'ask_or_jump'
      ? 'NOT RUN. A card with this summary and buttons is now shown to the person. Only that button runs it: a typed "yes" does not, and neither does calling the tool again.'
      : 'NOT RUN. Show this summary to the person and get their approval. Then call this tool again with exactly the same arguments plus confirmation_id. To decline, send confirmation_id with decision "decline", or let it expire.',
  };
}

type OperationRow = { id: string; status: RunOutcome['status']; result: unknown; error: string | null; created_at: string };
async function operation(userId: string, key: string): Promise<OperationRow | null> {
  const { data, error } = await db().from('agent_operations').select('id,status,result,error,created_at').eq('actor_user_id', userId).eq('idempotency_key', key).maybeSingle();
  if (error) throw new Error('confirmation ledger lookup failed');
  return data as OperationRow | null;
}
export const confirmKey = (id: string) => `confirm:${id}`;
/** The ledger's saved result for a confirmation that was already used. */
export async function savedOperation(row: ConfirmationRow): Promise<RunOutcome | null> {
  const op = await operation(row.user_id, `agent:${confirmKey(row.id)}`);
  return op && { operation_id: op.id, status: op.status, replayed: true, result: op.result, error: op.error };
}
/** Used, but the result is not known yet. After two minutes with no ledger row, nothing ran. */
export async function usedResult(row: ConfirmationRow): Promise<RunOutcome | null> {
  const saved = await savedOperation(row);
  if (saved) return saved;
  return Date.parse(row.decided_at ?? row.created_at) > Date.now() - 2 * 60_000
    ? { operation_id: row.id, status: 'running', replayed: true, result: null, error: null } : null;
}
const unresolved = (status: string) => status === 'needs_reconciliation' || status === 'running' || status === 'queued';

/** Settle once: only the caller that moves the row out of `pending` gets true. */
export async function settle(row: ConfirmationRow, status: Exclude<ConfirmationStatus, 'pending'>, extra: Record<string, unknown> = {}): Promise<boolean> {
  let query = confirmationsTable().update({ status, decided_at: new Date().toISOString(), args: null, ...extra }).eq('id', row.id).eq('status', 'pending');
  if (status === 'confirmed') query = query.gt('expires_at', new Date().toISOString());
  const { data, error } = await query.select('id');
  if (error) throw new Error('confirmation storage failed');
  return ((data ?? []) as unknown[]).length === 1;
}

async function sweep(d: DelegatedContext, tool: string) {
  const { data, error } = await confirmationsTable().update({ status: 'expired', args: null, decided_at: new Date().toISOString() })
    .eq('user_id', d.ctx.userId).eq('status', 'pending').lte('expires_at', new Date().toISOString()).select('id,tool');
  storageError(error, tool);
  for (const row of (data ?? []) as { id: string; tool: string }[]) logEvent('confirm_expired', { ...who(d.ctx), confirmation_id: row.id, tool: row.tool, changed: 'nothing' });
}

/** Null = go ahead. Anything else is the reply to give instead of running. */
export async function gate(d: DelegatedContext, replaySafe: boolean): Promise<RunOutcome | ConfirmationRequired | null> {
  const tool = d.tool ?? '', args = d.args ?? {};
  if (!canNeedConfirmation(tool)) return null;
  const going = approval.getStore();
  if (going?.claimed) return null;
  const key = !going && d.source !== 'ask_or_jump' && validIdempotencyKey(args.idempotencyKey) ? args.idempotencyKey : null;
  if (key) {
    // Same key as an earlier call: the ledger replays its result, nothing runs again. A row it could re-run needs a tap.
    const op = await operation(d.ctx.userId, ledgerKey(key, d.grant));
    const rerun = op && (op.status === 'blocked' || (replaySafe && (op.status === 'needs_reconciliation' || (op.status === 'failed' && (op.result as { transient?: boolean } | null)?.transient === true))));
    if (op && !rerun) return null;
  }
  const { prepared, repeat } = await check(d, tool, args, going?.row);
  if (repeat) { if (going) going.settled = repeat; return repeat; }
  if (!prepared) {
    if (!going) return null;
    if (tool !== going.row.tool || argsHash(tool, args) !== going.row.args_hash) throw mismatch();
    return claim(going);
  }
  const snapshot = sha({ card: prepared.card, snapshot: prepared.snapshot });
  if (going) {
    if (argsHash(tool, args) !== going.row.args_hash || tool !== going.row.tool) throw mismatch();
    if (snapshot !== going.row.snapshot_hash) {
      // A tap in another tab may have run it already; then show that result, never a second card.
      if (!await settle(going.row, 'replaced')) return claim(going);
      going.replacedBy = await store(d, tool, args, prepared.card, snapshot, going.row);
      logEvent('confirm_changed', { ...who(d.ctx), confirmation_id: going.row.id, tool, changed: 'nothing', outcome: 'replaced' });
      return going.replacedBy;
    }
    return claim(going);
  }
  return store(d, tool, args, prepared.card, snapshot);
}

export const mismatch = () => new ToolInputError('That confirmation_id belongs to different arguments. Nothing was changed. Call the tool again without confirmation_id to get a new summary.', { code: 'confirm_changed', params: { nextStep: 'Ask again to see the new details.' } });
/** Exactly one caller wins; anyone else gets the saved result. */
async function claim(going: Approval): Promise<RunOutcome | null> {
  going.claimed = await settle(going.row, 'confirmed');
  if (going.claimed) return null;
  const now = await loadConfirmation(going.row.id);
  const saved = now?.status === 'confirmed' ? await usedResult(now) : null;
  if (saved) { going.settled = saved; return saved; }
  throw new ToolInputError('That confirmation was already used or has expired. Nothing new was changed.', { code: 'confirm_expired' });
}

async function check(d: DelegatedContext, tool: string, args: Record<string, unknown>, current?: ConfirmationRow) {
  // Refusals and "this one is routine" come before anything is stored.
  const { data, error } = await confirmationsTable().select('*').eq('user_id', d.ctx.userId).eq('grant_id', d.grant.id)
    .eq('request_hash', requestHash(tool, args)).eq('status', 'confirmed').order('created_at', { ascending: false }).limit(5);
  if (error && !missingTable(error.code)) storageError(error, tool);
  for (const row of (data ?? []) as ConfirmationRow[]) {
    if (row.id === current?.id) continue;
    const saved = await usedResult(row);
    if (!saved) continue;
    const recent = Date.parse(row.decided_at ?? row.created_at) > Date.now() - CONFIRM_TTL_MS;
    if (unresolved(saved.status) || (recent && saved.status === 'succeeded')) return { repeat: saved, prepared: null };
  }
  return { repeat: null, prepared: await prepareConfirmation(d, tool, args) };
}

async function store(d: DelegatedContext, tool: string, args: Record<string, unknown>, card: ConfirmCard, snapshot: string, replaces?: ConfirmationRow): Promise<ConfirmationRequired> {
  await sweep(d, tool);
  const exact = argsHash(tool, args), similar = requestHash(tool, args);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data: open, error } = await confirmationsTable().select('*').eq('user_id', d.ctx.userId).eq('grant_id', d.grant.id).eq('request_hash', similar).eq('status', 'pending').maybeSingle();
    storageError(error, tool);
    const row = open as ConfirmationRow | null;
    // A person sees the same card once. An external agent must send the same arguments it was shown.
    if (row && row.snapshot_hash === snapshot && (row.args_hash === exact || d.source === 'ask_or_jump')) return confirmationReply(row, d.source);
    if (row) await settle(row, 'replaced');
    const now = Date.now();
    const created = await confirmationsTable().insert({
      user_id: d.ctx.userId, grant_id: d.grant.id, tenant_id: d.ctx.tenantId, source: d.mobile ? 'mobile' : d.source ?? 'mcp', thread_id: d.thread ?? replaces?.thread_id ?? null,
      request_id: d.request ?? replaces?.request_id ?? null, question_hash: d.question ? questionHash(d.question) : replaces?.question_hash ?? null, tool, args: without(args, CONTROL), args_hash: exact, request_hash: similar,
      snapshot_hash: snapshot, card, status: 'pending', created_at: new Date(now).toISOString(), expires_at: new Date(now + CONFIRM_TTL_MS).toISOString(),
    }).select('*').single();
    if (created.error?.code === '23505') continue; // Another tab prepared the same card first.
    storageError(created.error, tool);
    const saved = created.data as ConfirmationRow;
    const old = [replaces, row].filter((r): r is ConfirmationRow => !!r);
    for (const r of old) await confirmationsTable().update({ replaced_by: saved.id }).eq('id', r.id).eq('status', 'replaced');
    logEvent('confirm_prepared', { ...who(d.ctx), confirmation_id: saved.id, tool, thread_id: saved.thread_id, request_id: saved.request_id, source: saved.source, changed: 'nothing' });
    return confirmationReply(saved, d.source);
  }
  throw new Error('confirmation could not be prepared');
}

export async function loadConfirmation(id: string, tool = 'unknown'): Promise<ConfirmationRow | null> {
  const { data, error } = await confirmationsTable().select('*').eq('id', id).maybeSingle();
  storageError(error, tool);
  return data as ConfirmationRow | null;
}

/** Safe display result for reopened chats. Best effort: the ledger stays the source of truth. */
export async function saveOutcome(row: ConfirmationRow, outcome: Record<string, unknown>): Promise<void> {
  const { error } = await confirmationsTable().update({ outcome }).eq('id', row.id);
  if (error) console.error('[ask] could not save a confirmation result:', error.code);
}
