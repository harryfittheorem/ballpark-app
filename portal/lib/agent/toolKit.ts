import {AssistantAccessError} from './accessContext';
import {execution} from './requestScope';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AssistantContext } from '@/lib/assistant/context';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { ToolInputError, type JsonSchema } from '@/lib/assistant/toolKit';
import { dispatch, routeFor, type DispatchResult } from './dispatch';
import { actionFor, runAction } from './actionBridge';
import type { ActiveGrant } from './grants';
import { runOperation, type DomainOutcome } from './operations';
import { approval, confirmKey, gate } from './confirmations';
import { policyDenial, type CapabilityGroup } from './scopes';

/**
 * Shared building blocks for delegated-agent tools. Every write runs through
 * the durable operation ledger and reaches ONLY an allow-listed route handler
 * or server action, as the delegating person's current session.
 */

export interface DelegatedContext {
  recentReads?: Map<string,{until:number;value:unknown}>;
  ctx: AssistantContext;
  grant: ActiveGrant;
  origin: string; source?:'mcp'|'ask_or_jump';
  /** Set by callAgentTool for the call in progress: the tool and the exact arguments a confirmation is bound to. */
  tool?: string; args?: Record<string, unknown>;
  /** Where a confirmation card belongs. Display only, never authority. */
  mobile?: boolean; thread?: string | null; request?: string | null; question?: string;
  /** Set once a handler was reached, so a lost answer is never reported as "nothing changed". */
  trace?: { dispatched?: boolean };
}

export interface AgentTool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  kind: 'read' | 'write' | 'control';
  /** Null = decided per call (wrapped portal actions). */
  group: CapabilityGroup | null;
  allowed?: (ctx: AssistantContext) => boolean;
  run: (d: DelegatedContext, args: Record<string, unknown>) => Promise<unknown>;
}

export const WRITE_PROPS = {
  idempotencyKey: { type: 'string', description: 'Optional stable key (8-128 chars of A-Z a-z 0-9 . _ : -). Repeating a call with the same key never repeats its effect. Without it, identical calls within 10 minutes are treated as one.' },
  approvalContext: {
    type: 'object',
    description: 'Optional: what happened in YOUR approval conversation (e.g. a Slack thread). Recorded for audit as agent-reported. It is never verified by Clubhouse and never adds authority.',
    properties: { approver: { type: 'string' }, channel: { type: 'string' }, reference: { type: 'string' }, decided_at: { type: 'string' }, statement: { type: 'string' } },
  },
};

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export {superAdminOnly,ownerOrSuperAdmin,adminOrAbove,frontDeskOrAbove,coachOrAbove,coachPersonalOnly} from './policy';

export function reqStr(args: Record<string, unknown>, key: string, max = 500): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) throw new ToolInputError(`${key} is required.`);
  return value.trim().slice(0, max);
}
export function optStr(args: Record<string, unknown>, key: string, max = 500): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
}
export function reqId(args: Record<string, unknown>, key: string): string {
  const value = reqStr(args, key, 40);
  if (!UUID.test(value)) throw new ToolInputError(`${key} must be an id returned by a Clubhouse tool.`);
  return value;
}
export function isoDay(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ToolInputError('Dates must be YYYY-MM-DD.');
  return value;
}
/** Facilities run on Central time; "today" is the location's calendar day, never UTC's. */
export const LOCATION_TIME_ZONE = 'America/Chicago';
/** YYYY-MM-DD of an instant in a time zone. */
export function dayIn(instant: Date, timeZone = LOCATION_TIME_ZONE): string {
  let zone = timeZone;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: zone }); } catch { zone = LOCATION_TIME_ZONE; }
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export const today = (timeZone = LOCATION_TIME_ZONE) => dayIn(new Date(), timeZone);
export const daysAgo = (n: number, timeZone = LOCATION_TIME_ZONE) => {
  const [y, m, d] = today(timeZone).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - n * 86_400_000).toISOString().slice(0, 10);
};

export function deny(d: DelegatedContext, group: CapabilityGroup, amountCents?: number | null) {
  const reason = policyDenial({ capability_groups: d.grant.capabilityGroups, limits: d.grant.limits }, group, amountCents);
  if(reason&&execution.getStore())throw new AssistantAccessError(403,reason,undefined,/owner-chosen/.test(reason)?undefined:'limited');
  if (reason) throw new ToolInputError(reason);
}

/**
 * Card charges happen on the Stripe account of the location where the sale
 * happens (a membership's family's home location). Refuse up front, naming
 * that location, when it is not connected; nothing is charged or recorded.
 * Reads only connection status, never keys.
 */
export async function requireStripeLocation(ref: { tenantId: string | null; locationId?: string | null; membershipId?: string | null }): Promise<void> {
  const db = createServiceClient() as unknown as SupabaseClient;
  let locationId = ref.locationId ?? null;
  if (!locationId && ref.membershipId) {
    let membership = db.from('memberships').select('family_id').eq('id', ref.membershipId);
    if (ref.tenantId) membership = membership.eq('tenant_id', ref.tenantId);
    const { data: m } = await membership.maybeSingle();
    const familyId = (m as { family_id?: string } | null)?.family_id;
    if (!familyId) return; // The handler reports a missing membership in its own words.
    const { data: f } = await db.from('families').select('primary_location_id').eq('id', familyId).maybeSingle();
    locationId = (f as { primary_location_id?: string | null } | null)?.primary_location_id ?? null;
  }
  if (!locationId) return;
  let query = db.from('locations').select('id, name, stripe_account_id, stripe_onboarding_status').eq('id', locationId);
  if (ref.tenantId) query = query.eq('tenant_id', ref.tenantId);
  const { data } = await query.maybeSingle();
  const location = data as { name?: string | null; stripe_account_id?: string | null; stripe_onboarding_status?: string | null } | null;
  if (!location) return; // Wrong or unknown location: the handler refuses it.
  if (location.stripe_account_id && location.stripe_onboarding_status === 'connected') return;
  const status = !location.stripe_account_id ? 'no Stripe account connected' : `Stripe status: ${location.stripe_onboarding_status ?? 'unknown'}`;
  throw new ToolInputError(`${location.name || 'This location'} is not connected to Stripe for card payments (${status}), so the card cannot be charged there. Nothing was charged. An owner can finish setup with stripe_connect_link for ${location.name || 'that location'}.`);
}

export type WriteMethod = 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface WriteSpec {
  command: string;
  group: CapabilityGroup;
  summary: string[];
  /** Allow-listed route (method + path) ... */
  method?: WriteMethod;
  path?: string;
  body?: (operationId: string) => unknown;
  /** ... or an allow-listed server action (see actionBridge). Exactly one target is used. */
  action?: { name: string; input: (operationId: string) => unknown };
  /** Multi-step composition of allow-listed routes; must state its own replay safety. */
  steps?: { replaySafe: boolean; routes: [WriteMethod | 'GET', string][]; run: (operationId: string, call: (method: WriteMethod | 'GET', path: string, body: unknown) => Promise<DispatchResult>) => Promise<DispatchResult> };
  targetKey?: string | null;
  amountCents?: number | null;
  /** Shape the handler response for the agent (drop contact details). */
  shape?: (body: unknown) => unknown;
  interpret?: (body: unknown) => DomainOutcome | null;
}

export async function write(d: DelegatedContext, args: Record<string, unknown>, spec: WriteSpec) {
  deny(d, spec.group, spec.amountCents);
  const ceiling = d.grant.limits.max_amount_cents ?? null;
  let replaySafe: boolean;
  let run: (operationId: string) => Promise<DispatchResult>;
  if (spec.action) {
    const action = actionFor(spec.action.name);
    if (!action || action.read) throw new ToolInputError('That operation is not available to agents.');
    deny(d, action.group, spec.amountCents);
    replaySafe = action.replaySafe;
    const input = spec.action.input;
    run = operationId => runAction(spec.action!.name, input(operationId), operationId);
  } else if (spec.steps) {
    // Every route a multi-step tool may call is declared and checked up front, so
    // a narrowed grant refuses the whole tool before anything is created.
    const declared = new Set<string>();
    for (const [method, path] of spec.steps.routes) {
      const route = routeFor(method, path);
      if (!route) throw new ToolInputError('That operation is not available to agents.');
      deny(d, route.spec.group, spec.amountCents);
      declared.add(`${method} ${path}`);
    }
    replaySafe = spec.steps.replaySafe;
    const steps = spec.steps;
    run = operationId => steps.run(operationId, async (method, path, body) => {
      if (!declared.has(`${method} ${path.split('?')[0]}`)) return { status: 403, body: { error: 'That operation is not available to agents.' } };
      return dispatch(d.origin, method, path, body, operationId, ceiling);
    });
  } else {
    const method = spec.method ?? 'POST';
    const path = spec.path ?? '';
    const route = routeFor(method, path.split('?')[0]);
    if (!route) throw new ToolInputError('That operation is not available to agents.');
    deny(d, route.spec.group, spec.amountCents);
    replaySafe = route.spec.replaySafe;
    const body = spec.body ?? (() => ({}));
    run = operationId => dispatch(d.origin, method, path, body(operationId), operationId, ceiling);
  }
  const { idempotencyKey, approvalContext, ...rest } = args;
  // Every check above passed. Critical actions stop here until the person taps (see confirmations.ts).
  const waiting = await gate(d, replaySafe);
  if (waiting) return waiting;
  const approved = approval.getStore();
  return runOperation({
    grant: d.grant, role: d.ctx.role, tenantId: d.ctx.tenantId, command: spec.command, args: rest, summary: spec.summary,
    idempotencyKey: approved ? confirmKey(approved.row.id) : idempotencyKey, approvalContext, targetKey: spec.targetKey ?? null, replaySafe, interpret: spec.interpret,
    execute: async (operationId): Promise<DispatchResult> => {
      if (d.trace) d.trace.dispatched = true;
      const result = await run(operationId);
      return spec.shape && result.status < 300 ? { status: result.status, body: spec.shape(result.body) } : result;
    },
  });
}

export async function read(d: DelegatedContext, path: string): Promise<unknown> {
  deny(d, 'read');
  // Reads never move money or change records; the path must still be allow-listed for GET.
  const result = await dispatch(d.origin, 'GET', path, null, 'read');
  if (result.status >= 300) {
    const message = (result.body as { error?: string } | null)?.error ?? `Request failed (${result.status})`;
    throw new ToolInputError(message);
  }
  return result.body;
}

/** Read through an allow-listed server action (no operation record; nothing changes). */
export async function readAction(d: DelegatedContext, name: string, input: unknown): Promise<unknown> {
  deny(d, 'read');
  const action = actionFor(name);
  if (!action || !action.read) throw new ToolInputError('That lookup is not available to agents.');
  const result = await runAction(name, input, 'read');
  if (result.status >= 300) throw new ToolInputError((result.body as { error?: string } | null)?.error ?? `Request failed (${result.status})`);
  return result.body;
}

/** Build a query string from allowed string/number/boolean args. */
export function queryFrom(args: Record<string, unknown>, keys: readonly string[], extra: Record<string, string | undefined> = {}): string {
  const q = new URLSearchParams();
  for (const key of keys) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) q.set(key, value.trim().slice(0, 200));
    else if (typeof value === 'number' && Number.isFinite(value)) q.set(key, String(value));
    else if (typeof value === 'boolean') q.set(key, value ? '1' : '0');
  }
  for (const [key, value] of Object.entries(extra)) if (value) q.set(key, value);
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** A plain JSON object argument (agent-supplied fields the handler validates). */
export function objArg(args: Record<string, unknown>, key: string, required = true): Record<string, unknown> {
  const value = args[key];
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (required) throw new ToolInputError(`${key} must be an object.`);
  return {};
}

/** Whole cents, positive, within the handler's own bounds. */
export function cents(args: Record<string, unknown>, key: string, { min = 0, required = true } = {}): number | undefined {
  const raw = args[key];
  if (raw === undefined || raw === null || raw === '') {
    if (required) throw new ToolInputError(`${key} is required (whole cents).`);
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min) throw new ToolInputError(`${key} must be a whole number of cents${min > 0 ? ` of at least ${min}` : ''}.`);
  return value;
}

