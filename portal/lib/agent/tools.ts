import type { SupabaseClient } from '@supabase/supabase-js';
import type { AssistantContext } from '@/lib/assistant/context';
import type { ActionProposal } from '@/lib/assistant/actions';
import { ActionScopeError } from '@/lib/assistant/actions';
import { ToolInputError, type JsonSchema } from '@/lib/assistant/toolKit';
import { callTool, compact, toolsFor } from '@/lib/assistant/tools';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  getBillingData, getCancelledMemberships, getCoachHours, getExpiringPacks, getLowBalancePacks, getLTVData,
  getPauseAnalytics, getRevenueTransactions,
} from '@/lib/supabase/ownerQueries';
import { dispatch, routeFor, type DispatchResult } from './dispatch';
import type { ActiveGrant } from './grants';
import { listGrantsForUser, revokeGrant, setStopped } from './grants';
import {
  activationOutcome, cancelOperation, getOperation, listOperations, paymentRetryOutcome, resolveUncertain, runOperation,
  type DomainOutcome, type OperationRecord,
} from './operations';
import { CAPABILITY_GROUPS, policyDenial, type CapabilityGroup } from './scopes';

/**
 * Tools for an OAuth-delegated agent. Every write runs through the durable
 * operation ledger and an allow-listed existing route handler, as the
 * delegating person's current session. There is no confirmation step: the
 * delegation is the authority, and the handler's own rules are the checks.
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

const WRITE_PROPS = {
  idempotencyKey: { type: 'string', description: 'Optional stable key (8-128 chars of A-Z a-z 0-9 . _ : -). Repeating a call with the same key never repeats its effect. Without it, identical calls within 10 minutes are treated as one.' },
  approvalContext: {
    type: 'object',
    description: 'Optional: what happened in YOUR approval conversation (e.g. a Slack thread). Recorded for audit as agent-reported. It is never verified by Clubhouse and never adds authority.',
    properties: { approver: { type: 'string' }, channel: { type: 'string' }, reference: { type: 'string' }, decided_at: { type: 'string' }, statement: { type: 'string' } },
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const owners = (ctx: AssistantContext) => ctx.role === 'owner';
const ownerOrAdmin = (ctx: AssistantContext) => ctx.role === 'owner' || ctx.role === 'admin';
const locationStaff = (ctx: AssistantContext) => ctx.role !== 'hq';

function reqStr(args: Record<string, unknown>, key: string, max = 500): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) throw new ToolInputError(`${key} is required.`);
  return value.trim().slice(0, max);
}
function optStr(args: Record<string, unknown>, key: string, max = 500): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
}
function reqId(args: Record<string, unknown>, key: string): string {
  const value = reqStr(args, key, 40);
  if (!UUID.test(value)) throw new ToolInputError(`${key} must be an id returned by a Clubhouse tool.`);
  return value;
}
function isoDay(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ToolInputError('Dates must be YYYY-MM-DD.');
  return value;
}
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function deny(d: DelegatedContext, group: CapabilityGroup, amountCents?: number | null) {
  const reason = policyDenial({ capability_groups: d.grant.capabilityGroups, limits: d.grant.limits }, group, amountCents);
  if (reason) throw new ToolInputError(reason);
}

interface WriteSpec {
  command: string;
  group: CapabilityGroup;
  summary: string[];
  method: 'POST' | 'PATCH';
  path: string;
  body: (operationId: string) => unknown;
  targetKey?: string | null;
  amountCents?: number | null;
  /** Shape the handler response for the agent (drop contact details). */
  shape?: (body: unknown) => unknown;
  interpret?: (body: unknown) => DomainOutcome | null;
}

async function write(d: DelegatedContext, args: Record<string, unknown>, spec: WriteSpec) {
  deny(d, spec.group, spec.amountCents);
  const route = routeFor(spec.method, spec.path.split('?')[0]);
  if (!route) throw new ToolInputError('That operation is not available to agents.');
  const { idempotencyKey, approvalContext, ...rest } = args;
  return runOperation({
    grant: d.grant, role: d.ctx.role, tenantId: d.ctx.tenantId, command: spec.command, args: rest, summary: spec.summary,
    idempotencyKey, approvalContext, targetKey: spec.targetKey ?? null, replaySafe: route.spec.replaySafe, interpret: spec.interpret,
    execute: async (operationId): Promise<DispatchResult> => {
      const result = await dispatch(d.origin, spec.method, spec.path, spec.body(operationId), operationId, d.grant.limits.max_amount_cents ?? null);
      return spec.shape && result.status < 300 ? { status: result.status, body: spec.shape(result.body) } : result;
    },
  });
}

async function read(d: DelegatedContext, path: string): Promise<unknown> {
  deny(d, 'read');
  const result = await dispatch(d.origin, 'GET', path, null, 'read');
  if (result.status >= 300) {
    const message = (result.body as { error?: string } | null)?.error ?? `Request failed (${result.status})`;
    throw new ToolInputError(message);
  }
  return result.body;
}

// ── CRM shaping: never hand phone numbers or message bodies to the model unless asked for a specific thread.
type Thread = { id: string; parent: string; athlete: string; stage: string; revision: number; hold: string | null; consent: boolean; verified: boolean; owner: string | null; booking: unknown; events?: { id: string; kind: string; status: string; at: string; author: string; body?: string }[] };
function threadSummary(thread: Thread, withEvents = false) {
  return {
    id: thread.id, parent: thread.parent, athlete: thread.athlete, stage: thread.stage, revision: thread.revision,
    sms_consent: thread.consent, verified_family: thread.verified, hold: thread.hold, owner: thread.owner, booking: thread.booking,
    ...(withEvents ? { recent_events: (thread.events ?? []).slice(-8).map(e => ({ id: e.id, kind: e.kind, status: e.status, at: e.at, author: e.author })) } : {}),
  };
}
function crmStateSummary(body: unknown, threadId?: string) {
  const state = (body as { state?: { location?: Record<string, unknown>; threads?: Thread[] } } | null)?.state;
  if (!state) return body;
  const thread = threadId ? state.threads?.find(t => t.id === threadId) : undefined;
  return {
    location: state.location ? { id: state.location.id, name: state.location.name, timezone: state.location.timezone, sender_connection: state.location.connection, simulated: state.location.simulated } : null,
    ...(thread ? { thread: threadSummary(thread, true) } : { threads: (state.threads ?? []).length }),
  };
}
function suiteSummary(body: unknown) {
  const suite = (body as { suite?: Record<string, unknown> } | null)?.suite as {
    workflows?: { id: string; name: string; trigger: string; version: number; status: string; pause_new: boolean; pause_outbound: boolean; reentry: string; steps: unknown[]; published_steps: unknown[]; authority?: string; approved_sms?: boolean; filters?: unknown }[];
    opportunities?: { id: string; thread_id: string; athlete: string; stage: string; owner: string | null; program: string; source: string; next_action: string; due_at: string | null; booking_id: string | null; enrollment_id: string | null }[];
    records?: { id: string; kind: string; data: Record<string, unknown> }[];
    stages?: string[]; reports?: unknown[]; timezone?: string; generated_at?: string; capabilities?: unknown;
    affected_records?: number; preview?: boolean; preview_reason?: string; audience?: { included: unknown[]; excluded: unknown[] }; simulation?: unknown;
  } | undefined;
  if (!suite) return body;
  return {
    generated_at: suite.generated_at, timezone: suite.timezone, capabilities: suite.capabilities, stages: suite.stages,
    workflows: (suite.workflows ?? []).map(w => ({ id: w.id, name: w.name, trigger: w.trigger, version: w.version, status: w.status, pause_new: w.pause_new, pause_outbound: w.pause_outbound, reentry: w.reentry, authority: w.authority, approved_sms: w.approved_sms, filters: w.filters, draft_steps: w.steps, published_steps: w.published_steps })),
    opportunities: (suite.opportunities ?? []).map(o => ({ id: o.id, thread_id: o.thread_id, athlete: o.athlete, stage: o.stage, owner: o.owner, program: o.program, source: o.source, next_action: o.next_action, due_at: o.due_at, booking_id: o.booking_id, enrollment_id: o.enrollment_id })),
    workflow_runs: (suite.records ?? []).filter(r => r.kind === 'run').slice(0, 100).map(r => ({ id: r.id, workflow_id: r.data.workflow_id, version: r.data.version, thread_id: r.data.thread_id, status: r.data.status, next_at: r.data.next_at })),
    ...(suite.affected_records !== undefined ? { affected_records: suite.affected_records } : {}),
    ...(suite.preview !== undefined ? { preview: suite.preview, preview_reason: suite.preview_reason } : {}),
    ...(suite.audience ? { audience: { included: suite.audience.included.length, excluded: suite.audience.excluded.length } } : {}),
    ...(suite.simulation ? { simulation: suite.simulation } : {}),
  };
}

const locationParam = (args: Record<string, unknown>) => {
  const id = optStr(args, 'location_id', 40);
  if (id && !UUID.test(id)) throw new ToolInputError('location_id must be an id returned by crm_overview.');
  return id;
};
const LOCATION_PROP = { location_id: { type: 'string', description: 'CRM location id from crm_overview. Defaults to your first authorized location.' } };

async function threadRevision(d: DelegatedContext, location: string | undefined, threadId: string) {
  const body = await read(d, `/api/crm${location ? `?location_id=${location}` : ''}`) as { state?: { threads?: Thread[] }; location_id?: string };
  const thread = body.state?.threads?.find(t => t.id === threadId);
  if (!thread) throw new ToolInputError('That conversation was not found at this location.');
  return { revision: thread.revision, location: location ?? body.location_id };
}

function suiteWrite(command: string, summary: (a: Record<string, unknown>) => string[], fields: (a: Record<string, unknown>) => Record<string, unknown>, target?: (a: Record<string, unknown>) => string | null) {
  return async (d: DelegatedContext, args: Record<string, unknown>) => {
    const location = locationParam(args);
    const extra = fields(args);
    return write(d, args, {
      command: `crm.${command}`, group: 'crm', summary: summary(args), method: 'POST', path: '/api/crm/suite',
      body: operationId => ({ ...(location ? { location_id: location } : {}), command: { kind: command, key: operationId, ...extra } }),
      targetKey: target ? target(args) : null, shape: suiteSummary,
    });
  };
}

const STEP_SCHEMA = {
  type: 'array',
  description: 'Workflow steps. Types: wait (minutes), branch (field stage|consent|verified|hold, equals, yes/no/unknown step ids), reply_or_timeout (minutes), task (text), tag (tag_id), draft (text, staff sends), sms (text, sends automatically only when authority is "delegated" and approved_sms is true), exit.',
  items: { type: 'object', properties: { id: { type: 'string' }, type: { type: 'string', enum: ['wait', 'branch', 'reply_or_timeout', 'task', 'tag', 'draft', 'sms', 'exit'] }, text: { type: 'string' }, minutes: { type: 'number' }, field: { type: 'string' }, equals: { type: 'string' }, yes: { type: 'string' }, no: { type: 'string' }, unknown: { type: 'string' }, tag_id: { type: 'string' } }, required: ['id', 'type'] },
};

async function ownerRead<T>(d: DelegatedContext, fn: (client: SupabaseClient, tenantId: string) => Promise<T>): Promise<T> {
  deny(d, 'read');
  if (!d.ctx.tenantId) throw new ToolInputError('This report is per location.');
  // Same as the owner pages: the role was verified from the current session above.
  return fn(createServiceClient() as unknown as SupabaseClient, d.ctx.tenantId);
}

function opView(row: OperationRecord) {
  return {
    operation_id: row.id, command: row.command, status: row.status, summary: row.summary, error: row.error, result: row.result,
    attempts: row.attempts, connection: row.client_label, created_at: row.created_at, completed_at: row.completed_at,
    approval: row.reported_approval ?? { provenance: 'none_reported' },
    authorized_by: row.authorization_basis,
  };
}

export const AGENT_TOOLS: AgentTool[] = [
  // ── Connection and operations control ──
  {
    name: 'connection_info', title: 'This connection', kind: 'control', group: null,
    description: 'Who this agent acts for, their current role and location, what the connection allows, owner-chosen limits, expiry and emergency-stop state.',
    inputSchema: { type: 'object', properties: {} },
    run: async d => ({
      acting_for: { user_id: d.ctx.userId, email: d.ctx.email, current_role: d.ctx.role, location: d.ctx.tenantId },
      agent: { client: d.grant.clientName, connection_label: d.grant.label, grant_id: d.grant.id },
      access: d.grant.capabilityGroups ? d.grant.capabilityGroups.map(g => CAPABILITY_GROUPS[g]) : 'Full delegation: everything this person’s account can currently do',
      owner_limits: d.grant.limits, emergency_stopped: d.grant.stopped, expires_at: d.grant.expiresAt,
      approvals: 'No Clubhouse confirmation is needed. Any approval conversation you run is yours; report it in approvalContext for the audit trail.',
    }),
  },
  {
    name: 'connection_revoke', title: 'Disconnect this agent', kind: 'control', group: null,
    description: 'Permanently revoke this connection. All tokens stop working immediately and queued work is cancelled.',
    inputSchema: { type: 'object', properties: { reason: { type: 'string' } } },
    run: async (d, args) => { await revokeGrant(d.grant.id, d.ctx.userId, optStr(args, 'reason', 200) ?? 'revoked by agent on request'); return { revoked: true }; },
  },
  {
    name: 'emergency_stop', title: 'Emergency stop', kind: 'control', group: null,
    description: 'Immediately block all changes by this connection (scope "this") or by every agent connected to this person (scope "all"). Reading still works. Only the person can resume, from Connected agents in Clubhouse.',
    inputSchema: { type: 'object', properties: { scope: { type: 'string', enum: ['this', 'all'] } } },
    run: async (d, args) => {
      if (args.scope === 'all') {
        const grants = await listGrantsForUser(d.ctx.userId);
        const active = grants.filter(g => !g.revoked_at);
        await Promise.all(active.map(g => setStopped(g.id, d.ctx.userId, true)));
        return { stopped_connections: active.length };
      }
      await setStopped(d.grant.id, d.ctx.userId, true);
      return { stopped_connections: 1 };
    },
  },
  {
    name: 'operation_status', title: 'Operation status', kind: 'control', group: null,
    description: 'The durable record of a change: status (running, succeeded, failed, blocked, needs_reconciliation, cancelled), redacted request, result, who authorized it and any agent-reported approval.',
    inputSchema: { type: 'object', properties: { operation_id: { type: 'string' } }, required: ['operation_id'] },
    run: async (d, args) => {
      const row = await getOperation(d.ctx.userId, reqId(args, 'operation_id'));
      if (!row) throw new ToolInputError('Operation not found.');
      return opView(row);
    },
  },
  {
    name: 'operation_list', title: 'Recent operations', kind: 'control', group: null,
    description: 'Changes made by agents acting for this person, newest first. Filter by status; page with cursor.',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['running', 'succeeded', 'failed', 'blocked', 'needs_reconciliation', 'cancelled', 'queued'] }, this_connection_only: { type: 'boolean' }, cursor: { type: 'string' }, limit: { type: 'number' } } },
    run: async (d, args) => {
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
      const page = await listOperations(d.ctx.userId, { status: optStr(args, 'status', 30), grantId: args.this_connection_only ? d.grant.id : undefined, before: optStr(args, 'cursor', 40), limit });
      return { operations: page.operations.map(opView), next_cursor: page.next_cursor };
    },
  },
  {
    name: 'operation_cancel', title: 'Close an operation', kind: 'control', group: null,
    description: 'Close a queued, blocked or uncertain operation so it will not be retried. This does not undo anything that already happened.',
    inputSchema: { type: 'object', properties: { operation_id: { type: 'string' }, reason: { type: 'string' } }, required: ['operation_id', 'reason'] },
    run: async (d, args) => {
      const row = await cancelOperation(d.ctx.userId, reqId(args, 'operation_id'), reqStr(args, 'reason', 200));
      if (!row) throw new ToolInputError('Only queued, blocked or uncertain operations can be closed.');
      return opView(row);
    },
  },
  {
    name: 'operation_reconcile', title: 'Record what actually happened', kind: 'control', group: null,
    description: 'For an operation in needs_reconciliation: after checking the real record with a read tool, record whether the change was applied. Recorded as agent-checked. Replay-safe commands can instead be repeated with the same idempotencyKey.',
    inputSchema: { type: 'object', properties: { operation_id: { type: 'string' }, applied: { type: 'boolean' }, evidence: { type: 'string', description: 'What you checked, e.g. "membership status is paused in get_member_detail".' } }, required: ['operation_id', 'applied', 'evidence'] },
    run: async (d, args) => {
      if (typeof args.applied !== 'boolean') throw new ToolInputError('applied must be true or false.');
      const row = await resolveUncertain(d.ctx.userId, reqId(args, 'operation_id'), args.applied, reqStr(args, 'evidence', 300));
      if (!row) throw new ToolInputError('Only operations in needs_reconciliation can be resolved.');
      return opView(row);
    },
  },

  // ── CRM ──
  {
    name: 'crm_overview', title: 'CRM conversations, pipeline and workflows', kind: 'read', group: 'read', allowed: locationStaff,
    description: 'Authorized CRM locations, conversations (consent, stage, revision), opportunities by stage, workflows with draft and published versions, workflow runs, and stage names. Pass thread_id for one conversation’s recent message statuses.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, thread_id: { type: 'string' }, search: { type: 'string', description: 'Filter conversations by parent or athlete name.' } } },
    run: async (d, args) => {
      const location = locationParam(args);
      const q = location ? `?location_id=${location}` : '';
      const [crm, suite] = await Promise.all([read(d, `/api/crm${q}`), read(d, `/api/crm/suite${q}`).catch((e: Error) => ({ unavailable: e.message }))]);
      const body = crm as { state?: { location?: Record<string, unknown>; threads?: Thread[] }; locations?: unknown; location_id?: string };
      const threadId = optStr(args, 'thread_id', 40);
      const search = optStr(args, 'search', 80)?.toLowerCase();
      const threads = (body.state?.threads ?? []).filter(t => !search || `${t.parent} ${t.athlete}`.toLowerCase().includes(search));
      return {
        locations: body.locations, location_id: body.location_id,
        ...(threadId ? crmStateSummary(crm, threadId) as Record<string, unknown> : { location: (crmStateSummary(crm) as { location?: unknown }).location, conversations: threads.slice(0, 100).map(t => threadSummary(t)), conversations_total: threads.length }),
        suite: 'unavailable' in (suite as object) ? suite : suiteSummary(suite),
      };
    },
  },
  {
    name: 'crm_send_text', title: 'Text a CRM contact', kind: 'write', group: 'messaging', allowed: locationStaff,
    description: 'Send an SMS from the location’s own number to a CRM conversation. The CRM checks consent, STOP/opt-out, contact windows, content policy, rate limits and sender readiness at sending time; the returned thread shows queued/sent/delivered/failed.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, thread_id: { type: 'string' }, text: { type: 'string' }, send_at: { type: 'string', description: 'Optional ISO time to schedule instead of sending now.' }, ...WRITE_PROPS }, required: ['thread_id', 'text'] },
    run: async (d, args) => {
      deny(d, 'messaging');
      const threadId = reqId(args, 'thread_id');
      const text = reqStr(args, 'text', 1200);
      const sendAt = optStr(args, 'send_at', 40);
      if (sendAt && Number.isNaN(Date.parse(sendAt))) throw new ToolInputError('send_at must be an ISO date-time.');
      const { revision, location } = await threadRevision(d, locationParam(args), threadId);
      return write(d, args, {
        command: 'crm.send_text', group: 'messaging', summary: [`Text conversation ${threadId}${sendAt ? ` at ${sendAt}` : ''}`], method: 'POST', path: '/api/crm',
        body: operationId => ({ location_id: location, command: { kind: sendAt ? 'send_later' : 'send', key: operationId, thread_id: threadId, revision, text, ...(sendAt ? { scheduled_at: new Date(sendAt).toISOString() } : {}) } }),
        targetKey: `crm-thread:${threadId}`, shape: body => crmStateSummary(body, threadId),
      });
    },
  },
  {
    name: 'crm_create_opportunity', title: 'Create a CRM opportunity', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'Create a lead/opportunity (adult contact + athlete) in the pipeline. The CRM detects duplicates by source_id and phone; it never links a family by guessing.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, adult_name: { type: 'string' }, athlete_name: { type: 'string' }, age: { type: 'number' }, phone: { type: 'string' }, program: { type: 'string' }, source: { type: 'string', description: 'e.g. walk-in, phone, website, referral, meta' }, source_id: { type: 'string', description: 'Optional external id for duplicate detection.' }, recipient_timezone: { type: 'string' }, ...WRITE_PROPS }, required: ['adult_name', 'athlete_name', 'phone'] },
    run: suiteWrite('intake', a => [`New opportunity for ${String(a.athlete_name ?? '')}`], a => ({
      adult_name: reqStr(a, 'adult_name', 120), athlete_name: reqStr(a, 'athlete_name', 120), age: Number(a.age) || null, phone: reqStr(a, 'phone', 40),
      program: optStr(a, 'program', 120) ?? '', source: optStr(a, 'source', 60) ?? 'agent', source_id: optStr(a, 'source_id', 120) ?? `agent:${optStr(a, 'idempotencyKey', 128) ?? `${a.adult_name}|${a.phone}`}`,
      ...(optStr(a, 'recipient_timezone', 60) ? { recipient_timezone: optStr(a, 'recipient_timezone', 60) } : {}),
    })),
  },
  {
    name: 'crm_move_stage', title: 'Move an opportunity to a pipeline stage', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'Change an opportunity’s pipeline stage with a reason and next action. Stage-triggered workflows run only under their own published rules and consent checks.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, thread_id: { type: 'string', description: 'The opportunity’s thread_id from crm_overview.' }, stage: { type: 'string' }, reason: { type: 'string' }, next_action: { type: 'string' }, due_at: { type: 'string' }, owner: { type: 'string' }, ...WRITE_PROPS }, required: ['thread_id', 'stage', 'reason'] },
    run: suiteWrite('move_stage', a => [`Move ${String(a.thread_id)} to ${String(a.stage)}`], a => ({
      thread_id: reqId(a, 'thread_id'), stage: reqStr(a, 'stage', 80), reason: reqStr(a, 'reason', 300), next_action: optStr(a, 'next_action', 300) ?? '',
      due_at: optStr(a, 'due_at', 40) ? new Date(optStr(a, 'due_at', 40)!).toISOString() : null, ...(optStr(a, 'owner', 120) ? { owner: optStr(a, 'owner', 120) } : {}),
    }), a => `crm-thread:${String(a.thread_id)}`),
  },
  {
    name: 'crm_workflow_save', title: 'Create or edit a workflow draft', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'Save a workflow draft (new when id is omitted). Drafts never run; publish to activate. Trigger: lead_created, stage_changed, tag_changed, booking, attendance or enrollment.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, name: { type: 'string' }, trigger: { type: 'string', enum: ['lead_created', 'stage_changed', 'tag_changed', 'booking', 'attendance', 'enrollment'] }, steps: STEP_SCHEMA, reentry: { type: 'string', description: 'never (default) or another supported re-entry rule' }, filters: { type: 'object', properties: { source: { type: 'string' }, program: { type: 'string' }, stage: { type: 'string' } } }, authority: { type: 'string', enum: ['draft', 'delegated'], description: '"draft" = messages wait for staff; "delegated" = approved SMS steps send automatically.' }, approved_sms: { type: 'boolean' }, ...WRITE_PROPS }, required: ['name', 'trigger', 'steps'] },
    run: suiteWrite('workflow_save', a => [`${a.id ? 'Edit' : 'Create'} workflow draft “${String(a.name)}”`], a => {
      if (!Array.isArray(a.steps) || !a.steps.length || a.steps.length > 40) throw new ToolInputError('steps must be a list of 1-40 steps.');
      const id = optStr(a, 'id', 40);
      if (id && !UUID.test(id)) throw new ToolInputError('id must be a workflow id from crm_overview.');
      return { ...(id ? { id } : {}), name: reqStr(a, 'name', 120), trigger: reqStr(a, 'trigger', 40), steps: a.steps, reentry: optStr(a, 'reentry', 40) ?? 'never', filters: a.filters && typeof a.filters === 'object' ? a.filters : {}, authority: a.authority === 'delegated' ? 'delegated' : 'draft', approved_sms: a.approved_sms === true };
    }, a => a.id ? `crm-workflow:${String(a.id)}` : null),
  },
  {
    name: 'crm_workflow_validate', title: 'Validate / simulate a workflow', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'Run the CRM’s validator and a no-side-effect simulation of a workflow against one conversation. Nothing is sent.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, thread_id: { type: 'string' }, ...WRITE_PROPS }, required: ['id', 'thread_id'] },
    run: suiteWrite('workflow_simulate', a => [`Simulate workflow ${String(a.id)}`], a => ({ id: reqId(a, 'id'), thread_id: reqId(a, 'thread_id') })),
  },
  {
    name: 'crm_workflow_publish', title: 'Publish (activate) a workflow', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'Publish the current draft as a new version so it runs on new triggers. The CRM validates steps and consent rules; already-enrolled runs stay pinned to their version.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, ...WRITE_PROPS }, required: ['id'] },
    run: suiteWrite('workflow_publish', a => [`Publish workflow ${String(a.id)}`], a => ({ id: reqId(a, 'id') }), a => `crm-workflow:${String(a.id)}`),
  },
  {
    name: 'crm_workflow_pause', title: 'Pause, resume or retire a workflow', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'pause_new stops new enrollments; pause_outbound holds not-yet-sent messages (already-sent messages are not recalled). Set both true to retire it.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, pause_new: { type: 'boolean' }, pause_outbound: { type: 'boolean' }, ...WRITE_PROPS }, required: ['id', 'pause_new', 'pause_outbound'] },
    run: suiteWrite('workflow_pause', a => [`Workflow ${String(a.id)}: new runs ${a.pause_new ? 'paused' : 'on'}, outreach ${a.pause_outbound ? 'held' : 'on'}`], a => ({ id: reqId(a, 'id'), pause_new: a.pause_new === true, pause_outbound: a.pause_outbound === true }), a => `crm-workflow:${String(a.id)}`),
  },
  {
    name: 'crm_workflow_enroll', title: 'Enroll a contact in a workflow', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'Enroll one conversation in a published workflow. The CRM refuses duplicate enrollment and applies re-entry and consent rules.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, thread_id: { type: 'string' }, ...WRITE_PROPS }, required: ['id', 'thread_id'] },
    run: suiteWrite('workflow_enroll', a => [`Enroll ${String(a.thread_id)} in workflow ${String(a.id)}`], a => ({ id: reqId(a, 'id'), thread_id: reqId(a, 'thread_id') }), a => `crm-thread:${String(a.thread_id)}`),
  },
  {
    name: 'crm_workflow_remove', title: 'Remove a contact from a workflow', kind: 'write', group: 'crm', allowed: locationStaff,
    description: 'Cancel a workflow run (from crm_overview workflow_runs). Its unsent steps are suppressed; anything already sent stays sent.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, run_id: { type: 'string' }, reason: { type: 'string' }, ...WRITE_PROPS }, required: ['run_id', 'reason'] },
    run: suiteWrite('run_cancel', a => [`Remove run ${String(a.run_id)} from its workflow`], a => ({ id: reqId(a, 'run_id'), reason: reqStr(a, 'reason', 300) }), a => `crm-run:${String(a.run_id)}`),
  },

  // ── Payments ──
  {
    name: 'payment_retry', title: 'Retry a failed membership payment', kind: 'write', group: 'payments', allowed: ownerOrAdmin,
    description: 'Charge the outstanding invoice on the membership’s saved card through the location’s Stripe account. Returns the real result (paid, declined, needs customer authentication).',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, ...WRITE_PROPS }, required: ['membership_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      // Any owner-chosen ceiling is checked by the handler against the actual invoice amount before it charges.
      return write(d, args, { command: 'payments.retry', group: 'payments', summary: [`Retry payment for membership ${id}`], method: 'POST', path: `/api/owner/memberships/${id}/retry-payment`, body: () => ({}), targetKey: `membership:${id}`, interpret: paymentRetryOutcome });
    },
  },
  {
    name: 'payment_waive', title: 'Waive a failed payment', kind: 'write', group: 'payments', allowed: owners,
    description: 'Mark a failed payment (payment_event id from get_failed_payments) as waived. No money moves.',
    inputSchema: { type: 'object', properties: { payment_event_id: { type: 'string' }, ...WRITE_PROPS }, required: ['payment_event_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'payment_event_id');
      return write(d, args, { command: 'payments.waive', group: 'payments', summary: [`Waive failed payment ${id}`], method: 'POST', path: '/api/owner/payments/waive', body: () => ({ paymentEventId: id }), targetKey: `payment-event:${id}` });
    },
  },
  {
    name: 'payment_change_billing_date', title: 'Change a membership billing date', kind: 'write', group: 'payments', allowed: owners,
    description: 'Move a recurring membership’s billing day (1-28), permanently or for one cycle. Stripe proration follows the existing rules and is reported back.',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, new_anchor_day: { type: 'number' }, change_type: { type: 'string', enum: ['permanent', 'one_time'] }, ...WRITE_PROPS }, required: ['membership_id', 'new_anchor_day', 'change_type'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      return write(d, args, { command: 'payments.billing_date', group: 'payments', summary: [`Billing day → ${String(args.new_anchor_day)} (${String(args.change_type)}) for ${id}`], method: 'POST', path: `/api/owner/memberships/${id}/billing-date`, body: () => ({ new_anchor_day: Number(args.new_anchor_day), change_type: args.change_type }), targetKey: `membership:${id}` });
    },
  },
  {
    name: 'payment_reset_failures', title: 'Reset a membership’s payment-failure count', kind: 'write', group: 'payments', allowed: ownerOrAdmin,
    description: 'Clear the failed-payment counter (e.g. after the family paid another way), with a note.',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, note: { type: 'string' }, ...WRITE_PROPS }, required: ['membership_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      return write(d, args, { command: 'payments.reset_failures', group: 'payments', summary: [`Reset failure count for ${id}`], method: 'POST', path: `/api/owner/memberships/${id}/reset-failure-count`, body: () => ({ note: optStr(args, 'note', 300) }), targetKey: `membership:${id}` });
    },
  },
  {
    name: 'membership_activate', title: 'Activate a pending membership', kind: 'write', group: 'payments', allowed: ownerOrAdmin,
    description: 'Activate a pending membership using the family’s saved payment method (and optional promo code). Returns paid, requires customer authentication, or declined; a card setup alone is not treated as payment.',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, promo_code: { type: 'string' }, ...WRITE_PROPS }, required: ['membership_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      // Any owner-chosen ceiling is enforced by the handler before billing starts (fails closed).
      return write(d, args, { command: 'memberships.activate', group: 'payments', summary: [`Activate membership ${id}`], method: 'POST', path: '/api/memberships/activate', body: () => ({ membership_id: id, ...(optStr(args, 'promo_code', 60) ? { promo_code: optStr(args, 'promo_code', 60) } : {}) }), targetKey: `membership:${id}`, interpret: activationOutcome });
    },
  },
  {
    name: 'pack_assign', title: 'Record a session-pack sale', kind: 'write', group: 'memberships', allowed: owners,
    description: 'Create a session pack for an athlete (finding the family by email or creating it) and record the price. This records a sale taken outside Clubhouse; it does not charge a card.',
    inputSchema: { type: 'object', properties: { athlete_name: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, session_type_id: { type: 'string' }, sessions: { type: 'number' }, price_cents: { type: 'number' }, notes: { type: 'string' }, ...WRITE_PROPS }, required: ['athlete_name', 'email', 'session_type_id', 'sessions', 'price_cents'] },
    run: async (d, args) => {
      const price = Math.round(Number(args.price_cents));
      if (!Number.isFinite(price) || price < 0) throw new ToolInputError('price_cents must be zero or more.');
      return write(d, args, { command: 'packs.assign', group: 'memberships', summary: [`${String(args.sessions)}-session pack for ${String(args.athlete_name)} at $${(price / 100).toFixed(2)}`], method: 'POST', path: '/api/owner/packs/assign', amountCents: price,
        body: () => ({ athleteName: reqStr(args, 'athlete_name', 120), email: reqStr(args, 'email', 200), phone: optStr(args, 'phone', 40) ?? null, sessionTypeId: reqId(args, 'session_type_id'), sessions: Number(args.sessions), priceCents: price, notes: optStr(args, 'notes', 500) ?? null }) });
    },
  },

  // ── Reporting ──
  {
    name: 'report_meta_ads', title: 'Meta (Facebook/Instagram) ads report', kind: 'read', group: 'read', allowed: locationStaff,
    description: 'Live Meta ads results for an authorized location: spend, impressions, clicks, leads, CPL/CTR/CPC by day and by campaign (or ad set/ad with level+parent). Includes currency, account timezone, attribution, freshness and whether the window includes an incomplete day. No ROAS/CAC is inferred.',
    inputSchema: { type: 'object', properties: { location_id: { type: 'string' }, from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' }, level: { type: 'string', enum: ['campaign', 'adset', 'ad'] }, parent: { type: 'string', description: 'Campaign id (for adset) or ad set id (for ad).' } } },
    run: async (d, args) => {
      const q = new URLSearchParams();
      for (const key of ['location', 'from', 'to', 'level', 'parent'] as const) {
        const value = optStr(args, key === 'location' ? 'location_id' : key, 60);
        if (value) q.set(key, value);
      }
      const body = await read(d, `/api/owner/marketing/meta?${q.toString()}`) as Record<string, unknown>;
      const { campaign_daily: _daily, ...rest } = body;
      return { ...rest, source: 'Meta Marketing API via Clubhouse marketing report', revenue_attribution: 'not available: no verified CRM/payment linkage' };
    },
  },
  {
    name: 'report_revenue_transactions', title: 'Revenue transactions', kind: 'read', group: 'read', allowed: owners,
    description: 'Payment transactions between two dates (default last 30 days), with totals by type. Paged.',
    inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, offset: { type: 'number' }, limit: { type: 'number' } } },
    run: (d, args) => ownerRead(d, async (client, tenant) => {
      const from = isoDay(args.from, daysAgo(30)), to = isoDay(args.to, today());
      const rows = await getRevenueTransactions(client, tenant, from, to);
      const offset = Math.max(0, Number(args.offset) || 0), limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
      return { window: { from, to }, total_rows: rows.length, rows: rows.slice(offset, offset + limit), next_offset: offset + limit < rows.length ? offset + limit : null, source: 'payment_events (same as Revenue reports page)' };
    }),
  },
  {
    name: 'report_billing', title: 'Billing and collections', kind: 'read', group: 'read', allowed: owners,
    description: 'Billing overview as on the Billing page: upcoming, failed and collected payments.',
    inputSchema: { type: 'object', properties: {} },
    run: d => ownerRead(d, async (client, tenant) => ({ ...(compact(await getBillingData(client, tenant)) as object), source: 'Billing page data' })),
  },
  {
    name: 'report_retention', title: 'Retention, lifetime value and pauses', kind: 'read', group: 'read', allowed: owners,
    description: 'Lifetime value and pause analytics (last 90 days) as on the Retention page, plus cancellations since a date.',
    inputSchema: { type: 'object', properties: { cancellations_since: { type: 'string', description: 'YYYY-MM-DD, default 90 days ago' } } },
    run: (d, args) => ownerRead(d, async (client, tenant) => {
      const since = isoDay(args.cancellations_since, daysAgo(90));
      const [ltv, pauses, cancelled] = await Promise.all([getLTVData(client, tenant), getPauseAnalytics(client, tenant).catch(() => null), getCancelledMemberships(d.ctx.userClient, tenant, new Date(`${since}T00:00:00Z`))]);
      return compact({ ltv, pauses, cancellations: { since, count: cancelled.length, rows: cancelled.slice(0, 100) }, source: 'Retention and Cancellations pages' });
    }),
  },
  {
    name: 'report_packs', title: 'Expiring and low-balance packs', kind: 'read', group: 'read', allowed: owners,
    description: 'Session packs expiring soon and packs with few sessions left.',
    inputSchema: { type: 'object', properties: {} },
    run: d => ownerRead(d, async (client, tenant) => compact({ expiring: await getExpiringPacks(client, tenant), low_balance: await getLowBalancePacks(client, tenant), source: 'Expiring packs and Low-balance packs pages' })),
  },
  {
    name: 'report_coach_hours', title: 'Coach hours', kind: 'read', group: 'read', allowed: owners,
    description: 'Coaching hours and sessions per coach between two dates (default last 30 days).',
    inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } } },
    run: async (d, args) => {
      deny(d, 'read');
      const from = isoDay(args.from, daysAgo(30)), to = isoDay(args.to, today());
      const rows = await getCoachHours(d.ctx.userClient, d.ctx.tenantId ?? '', from, to);
      if (rows === null) throw new ToolInputError('Coach hours are not available right now.');
      return { window: { from, to }, rows, source: 'Coach hours page' };
    },
  },
  {
    name: 'report_crm_cohorts', title: 'CRM lead and conversion report', kind: 'read', group: 'read', allowed: locationStaff,
    description: 'The CRM’s lead, response and conversion reports with definitions and exclusions, for a facility date range.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, date_from: { type: 'string' }, date_to: { type: 'string' }, source: { type: 'string' } } },
    run: async (d, args) => {
      const q = new URLSearchParams();
      const location = locationParam(args);
      if (location) q.set('location_id', location);
      for (const key of ['date_from', 'date_to', 'source']) { const v = optStr(args, key, 40); if (v) q.set(key, v); }
      const body = await read(d, `/api/crm/suite?${q.toString()}`) as { suite?: { reports?: unknown; timezone?: string; generated_at?: string } };
      return { generated_at: body.suite?.generated_at, timezone: body.suite?.timezone, reports: body.suite?.reports, source: 'CRM reports' };
    },
  },
];

/**
 * Bookings: the booking RPC deduplicates on (actor, request_id). The proposal
 * generates a fresh random request_id on every call, so it is ALWAYS replaced
 * with the durable operation id; a retry after a lost ledger write then
 * returns the original booking instead of booking (and charging credit) twice.
 */
export function bookingBody(body: Record<string, unknown>, operationId: string): Record<string, unknown> {
  return { ...body, request_id: operationId };
}

/** Description prefix for portal actions that execute directly for delegated agents. */
const EXECUTES = 'Executes immediately under your delegated authority (no confirmation in Clubhouse). The server applies its usual rules and returns the real result with an operation_id. ';

function wrapPortalAction(name: string, title: string, description: string, inputSchema: JsonSchema): AgentTool {
  return {
    name: name.replace(/^propose_/, ''), title, kind: 'write', group: null,
    description: EXECUTES + description.replace(/\b(Propose|Prepare)s?\b/g, 'Do').replace(/[^.]*confirm[^.]*\.\s*/gi, ' ').replace(/propose_/g, '').replace(/\s+/g, ' ').trim(),
    inputSchema: { ...inputSchema, properties: { ...(inputSchema.properties ?? {}), ...WRITE_PROPS } } as JsonSchema,
    run: async (d, args) => {
      const { idempotencyKey: _k, approvalContext: _a, ...toolArgs } = args;
      const tool = toolsFor(d.ctx).find(t => t.name === name);
      if (!tool) throw new ToolInputError('Not available to this account.');
      let proposal: ActionProposal;
      try {
        proposal = await tool.run(d.ctx, toolArgs) as ActionProposal;
      } catch (error) {
        if (error instanceof ActionScopeError) throw new ToolInputError(error.message);
        throw error;
      }
      const method = proposal.method ?? 'POST';
      const route = routeFor(method, proposal.endpoint);
      if (!route) throw new ToolInputError('That operation is not available to agents.');
      const body = proposal.body;
      const target = ['booking_id', 'membership_id', 'membershipId', 'kidId'].map(k => body[k]).find(v => typeof v === 'string');
      const isBooking = /^\/api\/owner\/bookings\/(create|series)$/.test(proposal.endpoint);
      return write(d, args, {
        command: name.replace(/^propose_/, ''), group: route.spec.group,
        summary: [proposal.title, ...proposal.details.filter(item => item.label !== 'To').map(item => `${item.label}: ${item.value}`)],
        method, path: proposal.endpoint,
        body: operationId => isBooking ? bookingBody(body, operationId) : body,
        targetKey: target ? `${proposal.endpoint.replace(/\/[0-9a-f-]{36}\//, '/:id/')}:${target}` : null,
      });
    },
  };
}

export function agentToolsFor(ctx: AssistantContext): AgentTool[] {
  const base = toolsFor(ctx).map((tool): AgentTool => tool.kind === 'action'
    ? wrapPortalAction(tool.name, tool.title.replace(/^Propose:\s*/, ''), tool.description, tool.inputSchema)
    : { name: tool.name, title: tool.title, description: tool.description.replace(/propose_/g, ''), inputSchema: tool.inputSchema, kind: 'read', group: 'read',
        run: async (d, args) => {
          deny(d, 'read');
          const result = await callTool(d.ctx, tool.name, args);
          if (!result.ok) throw new ToolInputError(result.error);
          return result.data;
        } });
  const names = new Set(base.map(t => t.name));
  return [...base, ...AGENT_TOOLS.filter(t => !names.has(t.name) && (!t.allowed || t.allowed(ctx)))];
}

export type AgentToolResult = { ok: true; data: unknown } | { ok: false; error: string };

export async function callAgentTool(d: DelegatedContext, name: string, args: unknown): Promise<AgentToolResult> {
  const tool = agentToolsFor(d.ctx).find(t => t.name === name);
  if (!tool) return { ok: false, error: `Tool "${name}" is not available to this account.` };
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  try {
    return { ok: true, data: await tool.run(d, input) };
  } catch (error) {
    if (error instanceof ToolInputError) return { ok: false, error: error.message };
    console.error(`[agent] tool ${name} failed:`, error instanceof Error ? error.message : error);
    return { ok: false, error: error instanceof Error && /idempotencyKey/.test(error.message) ? error.message : 'The request could not be completed right now.' };
  }
}
