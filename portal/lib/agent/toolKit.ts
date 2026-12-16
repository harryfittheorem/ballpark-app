import type { AssistantContext } from '@/lib/assistant/context';
import { ToolInputError, type JsonSchema } from '@/lib/assistant/toolKit';
import { dispatch, routeFor, type DispatchResult } from './dispatch';
import { actionFor, runAction } from './actionBridge';
import type { ActiveGrant } from './grants';
import { runOperation, type DomainOutcome } from './operations';
import { policyDenial, type CapabilityGroup } from './scopes';

/**
 * Shared building blocks for delegated-agent tools. Every write runs through
 * the durable operation ledger and reaches ONLY an allow-listed route handler
 * or server action, as the delegating person's current session.
 */

export interface DelegatedContext {
  ctx: AssistantContext;
  grant: ActiveGrant;
  origin: string;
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
export const owners = (ctx: AssistantContext) => ctx.role === 'owner';
export const ownerOrAdmin = (ctx: AssistantContext) => ctx.role === 'owner' || ctx.role === 'admin';
export const locationStaff = (ctx: AssistantContext) => ctx.role !== 'hq';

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
export const today = () => new Date().toISOString().slice(0, 10);
export const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

export function deny(d: DelegatedContext, group: CapabilityGroup, amountCents?: number | null) {
  const reason = policyDenial({ capability_groups: d.grant.capabilityGroups, limits: d.grant.limits }, group, amountCents);
  if (reason) throw new ToolInputError(reason);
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
  steps?: { replaySafe: boolean; routes: [WriteMethod, string][]; run: (operationId: string, call: (method: WriteMethod | 'GET', path: string, body: unknown) => Promise<DispatchResult>) => Promise<DispatchResult> };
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
  return runOperation({
    grant: d.grant, role: d.ctx.role, tenantId: d.ctx.tenantId, command: spec.command, args: rest, summary: spec.summary,
    idempotencyKey, approvalContext, targetKey: spec.targetKey ?? null, replaySafe, interpret: spec.interpret,
    execute: async (operationId): Promise<DispatchResult> => {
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

