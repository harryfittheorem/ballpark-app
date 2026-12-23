import { allowedTool, actionGroup, networkTool } from './policy';
import { scopedExecution } from './scopedExecution';
import { AssistantAccessError } from './accessContext';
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
import { routeFor } from './dispatch';
import { listGrantsForUser, revokeGrant, setStopped } from './grants';
import { AgentUnavailableError } from './unavailable';
import {
  activationOutcome, cancelOperation, getOperation, listOperations, paymentRetryOutcome, resolveUncertain,
  type OperationRecord,
} from './operations';
import { CAPABILITY_GROUPS, TEAM_ROLE_NAME, isTeamRole } from './scopes';

/**
 * Tools for an OAuth-delegated agent. Every write runs through the durable
 * operation ledger and an allow-listed existing route handler, as the
 * delegating person's current session. Critical actions
 * (confirmCards.ts) stop once for a confirmation; everything else runs at once.
 */

import {
  WRITE_PROPS, UUID, adminOrAbove, ownerOrSuperAdmin, reqStr, optStr, reqId, isoDay, today, daysAgo, deny, write, read,
  type DelegatedContext, type AgentTool,
} from './toolKit';
import { EXTENDED_TOOLS } from './extendedTools';
import { approval, isExpiredRow, loadConfirmation, mismatch, saveOutcome, settle, usedResult, type Approval, type ConfirmationRequired, type ConfirmationRow } from './confirmations';
import { canNeedConfirmation } from './confirmCards';
import { absoluteLinks } from '@/lib/assistant/links';
import { explain, type CallFacts } from '@/lib/assistant/outcome';
import { toolWords } from '@/lib/assistant/toolWords';
import { userMessage, type UserMessage } from '@/lib/assistant/userMessages';
import { logEvent, who } from '@/lib/assistant/eventLog';

export type { DelegatedContext, AgentTool } from './toolKit';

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
    workflow_runs: (suite.records ?? []).filter(r => r.kind === 'run').map(r => ({ id: r.id, workflow_id: r.data.workflow_id, version: r.data.version, thread_id: r.data.thread_id, status: r.data.status, next_at: r.data.next_at })),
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

function opportunityAge(age:unknown) {
  if (typeof age !== 'number' || !Number.isInteger(age) || age < 1 || age > 120) throw new ToolInputError('age must be a whole number from 1 to 120.');
  return age;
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
      effective_role:d.ctx.effectiveRole,allowed_location_ids:d.ctx.effectiveLocationIds,locations:d.ctx.allowedLocations,read_only:!!d.grant.readOnly,capability_groups:d.grant.capabilityGroups,
      acting_for: isTeamRole(d.grant.teamRole)
        ? { team_token: d.grant.label, role: TEAM_ROLE_NAME[d.grant.teamRole], issued_by: 'Clubhouse HQ' }
        : { user_id: d.ctx.userId, email: d.ctx.email, current_role: d.ctx.role, location: d.ctx.tenantId },
      agent: { client: d.grant.clientName, connection_label: d.grant.label, grant_id: d.grant.id },
      access: d.grant.capabilityGroups ? d.grant.capabilityGroups.map(g => CAPABILITY_GROUPS[g]) : isTeamRole(d.grant.teamRole) ? `Everything the ${TEAM_ROLE_NAME[d.grant.teamRole]} role can do at these locations` : 'Full delegation: everything this person’s account can currently do',
      owner_limits: d.grant.limits, emergency_stopped: d.grant.stopped, expires_at: d.grant.expiresAt, never_expires: d.grant.expiresAt === null,
      approvals: 'Most changes run immediately. Critical ones (money, cancellations, bulk sends, deletions, prices) return confirmation_required first: get the person’s approval, then repeat the call with the same arguments plus confirmation_id. Report any approval conversation in approvalContext for the audit trail.',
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
      const page = await listOperations(d.ctx.userId, { status: optStr(args, 'status', 30), grantId: d.grant.id, before: optStr(args, 'cursor', 40), limit });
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
    description: 'For an operation in needs_reconciliation, or queued while waiting on a family (e.g. enrollment link) or Stripe (pending refund): after checking the real record with a read tool, record whether the change was applied. Recorded as agent-checked. Replay-safe commands can instead be repeated with the same idempotencyKey.',
    inputSchema: { type: 'object', properties: { operation_id: { type: 'string' }, applied: { type: 'boolean' }, evidence: { type: 'string', description: 'What you checked, e.g. "membership status is paused in get_member_detail".' } }, required: ['operation_id', 'applied', 'evidence'] },
    run: async (d, args) => {
      if (typeof args.applied !== 'boolean') throw new ToolInputError('applied must be true or false.');
      const row = await resolveUncertain(d.ctx.userId, reqId(args, 'operation_id'), args.applied, reqStr(args, 'evidence', 300));
      if (!row) throw new ToolInputError('Only operations in needs_reconciliation or queued can be resolved.');
      return opView(row);
    },
  },

  // ── CRM ──
  {
    name: 'crm_overview', title: 'CRM conversations, pipeline and workflows', kind: 'read', group: 'read', allowed: adminOrAbove,
    description: 'Authorized CRM locations, conversations (consent, stage, revision), opportunities by stage, workflows with draft and published versions, workflow runs, and stage names. Pass thread_id for recent statuses. Use detail=true for full fields. Offset pages conversations, opportunities, workflows and runs together.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, detail:{type:'boolean'}, offset:{type:'integer',minimum:0}, limit:{type:'integer',minimum:1,maximum:50}, thread_id: { type: 'string' }, search: { type: 'string', description: 'Filter conversations by parent or athlete name.' } } },
    run: async (d, args) => {
      const location = locationParam(args);
      const q = location ? `?location_id=${location}` : '';
      const [crm, suite] = await Promise.all([read(d, `/api/crm${q}`), read(d, `/api/crm/suite${q}`).catch((e: Error) => ({ unavailable: e.message }))]);
      const body = crm as { state?: { location?: Record<string, unknown>; threads?: Thread[] }; locations?: unknown; location_id?: string };
      const threadId = optStr(args, 'thread_id', 40);
      const search = optStr(args, 'search', 80)?.toLowerCase();
      const threads = (body.state?.threads ?? []).filter(t => !search || `${t.parent} ${t.athlete}`.toLowerCase().includes(search));
      const start = Number.isSafeInteger(args.offset) ? Math.max(0,Number(args.offset)) : 0;
      const end = start + (Number.isSafeInteger(args.limit) ? Math.max(1,Math.min(50,Number(args.limit))) : 8);
      const summary = ('unavailable' in (suite as object) ? suite : suiteSummary(suite)) as Record<string,unknown>;
      const paged = {...summary};
      for (const key of ['workflows','opportunities','workflow_runs']) {
        const rows = summary[key]; if (!Array.isArray(rows)) continue;
        paged[key+'_total'] = rows.length;
        paged[key] = rows.slice(start,end).map(row => args.detail === true ? row :
          {id:row.id,name:row.name,thread_id:row.thread_id,stage:row.stage,status:row.status,workflow_id:row.workflow_id});
      }
      return {
        locations: d.ctx.allowedLocations, location_id: body.location_id,
        ...(threadId ? crmStateSummary(crm, threadId) as Record<string, unknown> : { location: (crmStateSummary(crm) as { location?: unknown }).location, conversations: threads.slice(start,end).map(t => args.detail === true ? threadSummary(t) : {id:t.id,parent:t.parent,athlete:t.athlete,stage:t.stage,revision:t.revision}), conversations_total: threads.length }),
        suite: paged, offset:start, limit:end-start,
      };
    },
  },
  {
    name: 'crm_send_text', title: 'Text a CRM contact', kind: 'write', group: 'messaging', allowed: adminOrAbove,
    description: 'Queue an SMS for CRM delivery. A STOP/DND or policy refusal is terminal: report it immediately, never retry. Queued is not sent.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, thread_id: { type: 'string' }, text: { type: 'string' }, send_at: { type: 'string', description: 'Optional ISO time to schedule instead of sending now.' }, ...WRITE_PROPS }, required: ['thread_id', 'text'] },
    run: async (d, args) => {
      deny(d, 'messaging');
      const threadId = reqId(args, 'thread_id');
      const text = reqStr(args, 'text', 1200);
      const sendAt = optStr(args, 'send_at', 40);
      if (sendAt && Number.isNaN(Date.parse(sendAt))) throw new ToolInputError('send_at must be an ISO date-time.');
      const location = locationParam(args);
      return write(d, args, {
        command:'crm.send_text', group:'messaging', summary:[`Text conversation ${threadId}`], targetKey:`crm-thread:${threadId}`,
        steps:{replaySafe:false, routes:[['GET','/api/crm'],['POST','/api/crm']], run:async (key,call) => {
          // Only read before enqueue; never poll a worker or await provider delivery.
          let timer: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<{status:number; body:unknown}>(resolve => {
            timer=setTimeout(()=>resolve({status:504,body:{notPerformed:true,error:'Conversation lookup timed out. Nothing was sent.'}}),5000);
          });
          const snapshot = await Promise.race([call('GET', `/api/crm${location ? `?location_id=${location}` : ''}`, null), timeout])
            .finally(()=>clearTimeout(timer));
          if (snapshot.status >= 300) return snapshot;
          const data = snapshot.body as { state?: { threads?: Thread[] }; location_id?: string };
          const thread = data.state?.threads?.find(t=>t.id===threadId);
          if (!thread || thread.hold === 'STOP') return {status:422,body:{notPerformed:true,error:thread ? 'Contact is on DND (replied STOP). Nothing was sent.' : 'Conversation not found.'}};
          const enqueue = call('POST','/api/crm',{location_id:location ?? data.location_id, command:{kind:sendAt?'send_later':'send', key,
            thread_id:threadId,revision:thread.revision,text,...(sendAt?{scheduled_at:new Date(sendAt).toISOString()}:{})}});
          const deadline = new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('CRM enqueue not confirmed')),8000);});
          const result = await Promise.race([enqueue,deadline]).finally(()=>clearTimeout(timer));
          if (result.status >= 300) return result;
          const after = (result.body as {state?:{threads?:Thread[]}}).state?.threads?.find(t=>t.id===threadId);
          const latest = after?.events?.at(-1);
          const isNew = latest && !thread.events?.some(event=>event.id===latest.id);
          if (isNew && latest.author === 'staff' && latest.body === text && /sms|dispatch/i.test(latest.kind)) {
            if (/^(held|suppressed|blocked|failed)/i.test(latest.status)) return {status:422,body:{error:latest.status}};
            if (!sendAt && !(result.body as {state?:{location?:{simulated?:boolean}}}).state?.location?.simulated && /^(sent|delivered)$/i.test(latest.status)) return {status:200,body:{delivery:latest.status}};
          }
          return {status:202,body:{...crmStateSummary(result.body,threadId) as object,delivery:sendAt?'scheduled':'queued',message:'Queued for CRM policy checks. Delivery not confirmed.'}};
        }},
      });
    },
  },
  {
    name: 'crm_create_opportunity', title: 'Create a CRM opportunity', kind: 'write', group: 'crm', allowed: adminOrAbove,
    description: 'Create a lead/opportunity (adult contact + athlete) in the pipeline. The CRM detects duplicates by source_id and phone; it never links a family by guessing.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, adult_name: { type: 'string' }, athlete_name: { type: 'string' }, age: { type: 'integer', minimum:1, maximum:120 }, phone: { type: 'string' }, program: { type: 'string' }, source: { type: 'string', description: 'e.g. walk-in, phone, website, referral, meta' }, source_id: { type: 'string', description: 'Optional external id for duplicate detection.' }, recipient_timezone: { type: 'string' }, ...WRITE_PROPS }, required: ['adult_name', 'athlete_name', 'age', 'phone'] },
    run: suiteWrite('intake', a => [`New opportunity for ${String(a.athlete_name ?? '')}`], a => ({
      adult_name: reqStr(a, 'adult_name', 120), athlete_name: reqStr(a, 'athlete_name', 120), age: opportunityAge(a.age), phone: reqStr(a, 'phone', 40),
      program: optStr(a, 'program', 120) ?? '', source: optStr(a, 'source', 60) ?? 'agent', source_id: optStr(a, 'source_id', 120) ?? `agent:${optStr(a, 'idempotencyKey', 128) ?? `${a.adult_name}|${a.phone}`}`,
      ...(optStr(a, 'recipient_timezone', 60) ? { recipient_timezone: optStr(a, 'recipient_timezone', 60) } : {}),
    })),
  },
  {
    name: 'crm_move_stage', title: 'Move an opportunity to a pipeline stage', kind: 'write', group: 'crm', allowed: adminOrAbove,
    description: 'Change an opportunity’s pipeline stage with a reason and next action. Stage-triggered workflows run only under their own published rules and consent checks.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, thread_id: { type: 'string', description: 'The opportunity’s thread_id from crm_overview.' }, stage: { type: 'string' }, reason: { type: 'string' }, next_action: { type: 'string' }, due_at: { type: 'string' }, owner: { type: 'string' }, ...WRITE_PROPS }, required: ['thread_id', 'stage', 'reason'] },
    run: suiteWrite('move_stage', a => [`Move ${String(a.thread_id)} to ${String(a.stage)}`], a => ({
      thread_id: reqId(a, 'thread_id'), stage: reqStr(a, 'stage', 80), reason: reqStr(a, 'reason', 300), next_action: optStr(a, 'next_action', 300) ?? '',
      due_at: optStr(a, 'due_at', 40) ? new Date(optStr(a, 'due_at', 40)!).toISOString() : null, ...(optStr(a, 'owner', 120) ? { owner: optStr(a, 'owner', 120) } : {}),
    }), a => `crm-thread:${String(a.thread_id)}`),
  },
  {
    name: 'crm_workflow_save', title: 'Create or edit a workflow draft', kind: 'write', group: 'crm', allowed: adminOrAbove,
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
    name: 'crm_workflow_validate', title: 'Validate / simulate a workflow', kind: 'write', group: 'crm', allowed: adminOrAbove,
    description: 'Run the CRM’s validator and a no-side-effect simulation of a workflow against one conversation. Nothing is sent.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, thread_id: { type: 'string' }, ...WRITE_PROPS }, required: ['id', 'thread_id'] },
    run: suiteWrite('workflow_simulate', a => [`Simulate workflow ${String(a.id)}`], a => ({ id: reqId(a, 'id'), thread_id: reqId(a, 'thread_id') })),
  },
  {
    name: 'crm_workflow_publish', title: 'Publish (activate) a workflow', kind: 'write', group: 'crm', allowed: adminOrAbove,
    description: 'Publish the current draft as a new version so it runs on new triggers. The CRM validates steps and consent rules; already-enrolled runs stay pinned to their version.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, ...WRITE_PROPS }, required: ['id'] },
    run: suiteWrite('workflow_publish', a => [`Publish workflow ${String(a.id)}`], a => ({ id: reqId(a, 'id') }), a => `crm-workflow:${String(a.id)}`),
  },
  {
    name: 'crm_workflow_pause', title: 'Pause, resume or retire a workflow', kind: 'write', group: 'crm', allowed: adminOrAbove,
    description: 'pause_new stops new enrollments; pause_outbound holds not-yet-sent messages (already-sent messages are not recalled). Set both true to retire it.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, pause_new: { type: 'boolean' }, pause_outbound: { type: 'boolean' }, ...WRITE_PROPS }, required: ['id', 'pause_new', 'pause_outbound'] },
    run: suiteWrite('workflow_pause', a => [`Workflow ${String(a.id)}: new runs ${a.pause_new ? 'paused' : 'on'}, outreach ${a.pause_outbound ? 'held' : 'on'}`], a => ({ id: reqId(a, 'id'), pause_new: a.pause_new === true, pause_outbound: a.pause_outbound === true }), a => `crm-workflow:${String(a.id)}`),
  },
  {
    name: 'crm_workflow_enroll', title: 'Enroll a contact in a workflow', kind: 'write', group: 'crm', allowed: adminOrAbove,
    description: 'Enroll one conversation in a published workflow. The CRM refuses duplicate enrollment and applies re-entry and consent rules.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, id: { type: 'string' }, thread_id: { type: 'string' }, ...WRITE_PROPS }, required: ['id', 'thread_id'] },
    run: suiteWrite('workflow_enroll', a => [`Enroll ${String(a.thread_id)} in workflow ${String(a.id)}`], a => ({ id: reqId(a, 'id'), thread_id: reqId(a, 'thread_id') }), a => `crm-thread:${String(a.thread_id)}`),
  },
  {
    name: 'crm_workflow_remove', title: 'Remove a contact from a workflow', kind: 'write', group: 'crm', allowed: adminOrAbove,
    description: 'Cancel a workflow run (from crm_overview workflow_runs). Its unsent steps are suppressed; anything already sent stays sent.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, run_id: { type: 'string' }, reason: { type: 'string' }, ...WRITE_PROPS }, required: ['run_id', 'reason'] },
    run: suiteWrite('run_cancel', a => [`Remove run ${String(a.run_id)} from its workflow`], a => ({ id: reqId(a, 'run_id'), reason: reqStr(a, 'reason', 300) }), a => `crm-run:${String(a.run_id)}`),
  },

  // ── Payments ──
  {
    name: 'payment_retry', title: 'Retry a failed membership payment', kind: 'write', group: 'payments', allowed: adminOrAbove,
    description: 'Charge the outstanding invoice on the membership’s saved card through the Stripe account of the family’s home location (refused, naming that location, when it is not connected). Returns the real result (paid, declined, needs customer authentication).',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, ...WRITE_PROPS }, required: ['membership_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      deny(d, 'payments');
      // Any owner-chosen ceiling is checked by the handler against the actual invoice amount before it charges.
      return write(d, args, { command: 'payments.retry', group: 'payments', summary: [`Retry payment for membership ${id}`], method: 'POST', path: `/api/owner/memberships/${id}/retry-payment`, body: () => ({}), targetKey: `membership:${id}`, interpret: paymentRetryOutcome });
    },
  },
  {
    name: 'payment_waive', title: 'Waive a failed payment', kind: 'write', group: 'payments', allowed: ownerOrSuperAdmin,
    description: 'Mark a failed payment (payment_event id from get_failed_payments) as waived. No money moves.',
    inputSchema: { type: 'object', properties: { payment_event_id: { type: 'string' }, ...WRITE_PROPS }, required: ['payment_event_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'payment_event_id');
      return write(d, args, { command: 'payments.waive', group: 'payments', summary: [`Waive failed payment ${id}`], method: 'POST', path: '/api/owner/payments/waive', body: () => ({ paymentEventId: id }), targetKey: `payment-event:${id}` });
    },
  },
  {
    name: 'payment_change_billing_date', title: 'Change a membership billing date', kind: 'write', group: 'payments', allowed: ownerOrSuperAdmin,
    description: 'Move a recurring membership’s billing day (1-28), permanently or for one cycle. Stripe proration follows the existing rules and is reported back.',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, new_anchor_day: { type: 'number' }, change_type: { type: 'string', enum: ['permanent', 'one_time'] }, ...WRITE_PROPS }, required: ['membership_id', 'new_anchor_day', 'change_type'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      return write(d, args, { command: 'payments.billing_date', group: 'payments', summary: [`Billing day → ${String(args.new_anchor_day)} (${String(args.change_type)}) for ${id}`], method: 'POST', path: `/api/owner/memberships/${id}/billing-date`, body: () => ({ new_anchor_day: Number(args.new_anchor_day), change_type: args.change_type }), targetKey: `membership:${id}` });
    },
  },
  {
    name: 'payment_reset_failures', title: 'Reset a membership’s payment-failure count', kind: 'write', group: 'payments', allowed: adminOrAbove,
    description: 'Clear the failed-payment counter (e.g. after the family paid another way), with a note.',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, note: { type: 'string' }, ...WRITE_PROPS }, required: ['membership_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      return write(d, args, { command: 'payments.reset_failures', group: 'payments', summary: [`Reset failure count for ${id}`], method: 'POST', path: `/api/owner/memberships/${id}/reset-failure-count`, body: () => ({ note: optStr(args, 'note', 300) }), targetKey: `membership:${id}` });
    },
  },
  {
    name: 'membership_activate', title: 'Activate a pending membership', kind: 'write', group: 'payments', allowed: adminOrAbove,
    description: 'Activate a pending membership using the family’s saved payment method (and optional promo code). Returns paid, requires customer authentication, or declined; a card setup alone is not treated as payment.',
    inputSchema: { type: 'object', properties: { membership_id: { type: 'string' }, promo_code: { type: 'string' }, ...WRITE_PROPS }, required: ['membership_id'] },
    run: async (d, args) => {
      const id = reqId(args, 'membership_id');
      // Any owner-chosen ceiling is enforced by the handler before billing starts (fails closed).
      return write(d, args, { command: 'memberships.activate', group: 'payments', summary: [`Activate membership ${id}`], method: 'POST', path: '/api/memberships/activate', body: () => ({ membership_id: id, ...(optStr(args, 'promo_code', 60) ? { promo_code: optStr(args, 'promo_code', 60) } : {}) }), targetKey: `membership:${id}`, interpret: activationOutcome });
    },
  },
  {
    name: 'pack_assign', title: 'Record a session-pack sale', kind: 'write', group: 'memberships', allowed: ownerOrSuperAdmin,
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
    name: 'report_meta_ads', title: 'Meta (Facebook/Instagram) ads report', kind: 'read', group: 'read', allowed: ownerOrSuperAdmin,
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
    name: 'report_revenue_transactions', title: 'Revenue transactions', kind: 'read', group: 'read', allowed: ownerOrSuperAdmin,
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
    name: 'report_billing', title: 'Billing and collections', kind: 'read', group: 'read', allowed: ownerOrSuperAdmin,
    description: 'Billing overview as on the Billing page: upcoming, failed and collected payments.',
    inputSchema: { type: 'object', properties: {} },
    run: d => ownerRead(d, async (client, tenant) => ({ ...(compact(await getBillingData(client, tenant)) as object), source: 'Billing page data' })),
  },
  {
    name: 'report_retention', title: 'Retention, lifetime value and pauses', kind: 'read', group: 'read', allowed: ownerOrSuperAdmin,
    description: 'Lifetime value and pause analytics (last 90 days) as on the Retention page, plus cancellations since a date.',
    inputSchema: { type: 'object', properties: { cancellations_since: { type: 'string', description: 'YYYY-MM-DD, default 90 days ago' } } },
    run: (d, args) => ownerRead(d, async (client, tenant) => {
      const since = isoDay(args.cancellations_since, daysAgo(90));
      // Cancellations use the same verified-owner service client as the Cancellations page.
      // Reading them through the delegated session ran the nested RLS joins under the
      // signed-in role's statement timeout, which intermittently failed the whole report.
      const [ltv, pauses, cancelled] = await Promise.all([getLTVData(client, tenant), getPauseAnalytics(client, tenant).catch(() => null), getCancelledMemberships(client, tenant, new Date(`${since}T00:00:00Z`))]);
      return compact({ ltv, pauses, cancellations: { since, count: cancelled.length, rows: cancelled.slice(0, 100) }, source: 'Retention and Cancellations pages' });
    }),
  },
  {
    name: 'report_packs', title: 'Expiring and low-balance packs', kind: 'read', group: 'read', allowed: ownerOrSuperAdmin,
    description: 'Session packs expiring soon and packs with few sessions left.',
    inputSchema: { type: 'object', properties: {} },
    run: d => ownerRead(d, async (client, tenant) => compact({ expiring: await getExpiringPacks(client, tenant), low_balance: await getLowBalancePacks(client, tenant), source: 'Expiring packs and Low-balance packs pages' })),
  },
  {
    name: 'report_coach_hours', title: 'Coach hours', kind: 'read', group: 'read', allowed: ownerOrSuperAdmin,
    description: 'Coaching hours and sessions per coach between two dates (default last 30 days).',
    inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } } },
    run: async (d, args) => {
      deny(d, 'read');
      const from = isoDay(args.from, daysAgo(30)), to = isoDay(args.to, today());
      const rows = await getCoachHours(createServiceClient(), d.ctx.tenantId ?? '', from, to);
      if (rows === null) throw new ToolInputError('Coach hours are not available right now.');
      return { window: { from, to }, rows, source: 'Coach hours page' };
    },
  },
  {
    name: 'report_crm_cohorts', title: 'CRM lead and conversion report', kind: 'read', group: 'read', allowed: ownerOrSuperAdmin,
    description: 'The CRM’s lead, response and conversion reports with definitions and exclusions, for a facility date range.',
    inputSchema: { type: 'object', properties: { ...LOCATION_PROP, date_from: { type: 'string' }, date_to: { type: 'string' }, source: { type: 'string' } } },
    run: async (d, args) => {
      const q = new URLSearchParams();
      const location = locationParam(args);
      if (location) q.set('location_id', location);
      for (const key of ['date_from', 'date_to', 'source']) { const v = optStr(args, key, 40); if (v) q.set(key, v); }
      // The suite report does not name its location; read it so figures are never attributed to the wrong site.
      const [body, crm] = await Promise.all([
        read(d, `/api/crm/suite?${q.toString()}`) as Promise<{ suite?: { reports?: unknown; timezone?: string; generated_at?: string } }>,
        read(d, `/api/crm${location ? `?location_id=${location}` : ''}`).catch(() => null) as Promise<{ location_id?: string; state?: { location?: { id?: string; name?: string } } } | null>,
      ]);
      const site = crm?.state?.location;
      return {
        location: { id: site?.id ?? crm?.location_id ?? location ?? null, name: site?.name ?? null },
        window: { from: optStr(args, 'date_from', 40) ?? null, to: optStr(args, 'date_to', 40) ?? null },
        generated_at: body.suite?.generated_at, timezone: body.suite?.timezone, reports: body.suite?.reports,
        source: 'CRM reports (CRM inquiries, not Meta ad leads)',
      };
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
const EXECUTES = 'Executes immediately under your delegated authority. The server applies its usual rules and returns the real result with an operation_id. ';

function wrapPortalAction(name: string, title: string, description: string, inputSchema: JsonSchema): AgentTool {
  return {
    name: name.replace(/^propose_/, ''), title, kind: 'write', group: actionGroup(name.replace(/^propose_/,'')),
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
  const all=[...base,...AGENT_TOOLS,...EXTENDED_TOOLS];
  const names=new Set<string>();
  return all.filter(t=>{if(names.has(t.name))throw new Error('Duplicate tool: '+t.name); names.add(t.name);return allowedTool(ctx,t)});
}

const CONFIRMS = 'Critical action: when it needs approval, the first call changes nothing and returns status confirmation_required with a summary. ';
const CONFIRM_PROPS = {
  confirmation_id: { type: 'string', description: 'Only after confirmation_required and the person’s approval: the returned id, with otherwise identical arguments.' },
  decision: { type: 'string', enum: ['confirm', 'decline'], description: 'With confirmation_id. "decline" changes nothing.' },
};
/**
 * The tool list both surfaces publish: MCP `tools/list` and Ask or jump's
 * model tools are built from this one function, so a tool added to the
 * registry appears in both with the same name, schema and description.
 */
export function describeAgentTools(ctx: AssistantContext, groups?: DelegatedContext['grant']['capabilityGroups']) {
  return agentToolsFor(ctx).filter(tool => !groups || !tool.group || groups.includes(tool.group)).map(tool => ({
    name: tool.name, title: tool.title, description: (canNeedConfirmation(tool.name) ? CONFIRMS : '') + tool.description, inputSchema: tool.kind==='control'||networkTool(tool.name)?tool.inputSchema:{...tool.inputSchema,properties:{location_id:{type:'string'},...tool.inputSchema.properties,...(canNeedConfirmation(tool.name)?CONFIRM_PROPS:{})},required:tool.inputSchema.required?.filter(k=>k!=='location_id'&&k!=='locationId')},
    annotations: { title: tool.title, readOnlyHint: tool.kind === 'read', destructiveHint: tool.kind !== 'read', idempotentHint: tool.kind !== 'write', openWorldHint: false },
  }));
}

const UNSUCCESSFUL = new Set(['failed', 'blocked', 'needs_reconciliation', 'cancelled']);

/** How a tool call is reported back to the caller (MCP client or Ask or jump's model). Same text, same error flag. */
export function agentCallReply(result: AgentToolResult, origin?: string): { text: string; data: unknown; isError: boolean } {
  const message = result.message && { ...result.message, links: origin ? absoluteLinks(origin, result.message.links) : result.message.links };
  if (!result.ok) return { text: result.error, data: { ...(result.code?{status:403,code:result.code,message:result.error,transient:false}:{status:'refused',error:result.error}), ...(message ? { user_message: message } : {}) }, isError: true };
  const data = message ? { ...(result.data as object), user_message: message } as Record<string, unknown> : result.data as Record<string, unknown> | null;
  const failed = !!data && typeof data === 'object' && UNSUCCESSFUL.has(String(data.status ?? '')) && 'operation_id' in data;
  return { text: JSON.stringify(data, null, 1), data, isError: failed };
}

/** `message` is the plain explanation for the person whenever the call did not simply succeed. */
export type AgentToolResult = ({ ok: true; data: unknown } | { ok: false; error: string; code?:string; transient?: boolean }) & { message?: UserMessage | null };

export async function callAgentTool(d: DelegatedContext, name: string, args: unknown): Promise<AgentToolResult> {
  const bounded=d.grant.locationIds;
  const sites=d.ctx.allowedLocations.filter(l=>(!bounded||bounded.includes(l.id))&&(!d.grant.tenantId||d.grant.tenantId===l.tenantId));
  const ctx={...d.ctx,grant:d.grant,allowedLocations:sites,effectiveLocationIds:sites.map(l=>l.id).sort(),network:d.ctx.network&&!bounded&&!d.grant.tenantId,tenantWide:d.ctx.tenantWide&&sites.length===d.ctx.allowedLocations.length};
  const tool = agentToolsFor(ctx).find(t => t.name === name);
  let input = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {};
  if (canNeedConfirmation(name)) {
    const { confirmation_id, decision, ...rest } = input;
    input = rest;
    // Ask or jump's model can never confirm: only the button (approval) does. External agents confirm with a second call.
    if (confirmation_id != null && d.source !== 'ask_or_jump' && !approval.getStore()) return confirmByCall({ ...d, ctx }, name, input, confirmation_id, decision);
  }
  const trace: { dispatched?: boolean } = {};
  const title = tool?.title ?? agentToolsFor({ ...ctx, grant: undefined }).find(t => t.name === name)?.title;
  const facts = { tool: name, title, args: input, write: tool?.kind === 'write' };
  const tell = async (more: Omit<CallFacts, keyof typeof facts>) => {
    const message = await explain(ctx, { ...facts, ...more }).catch(() => userMessage(more.uncertain ? 'unknown_outcome' : 'unexpected'));
    if (message) logEvent(message.code, { ...who(ctx), tool: name, source: d.source ?? 'mcp', thread_id: d.thread, request_id: d.request, operation_id: more.operationId, changed: message.changed, reference: message.reference });
    return message;
  };
  try {
    // A single turn owns this map. The live/grant/record guards and audit still
    // run on every hit. Nothing survives clearing the chat or another request.
    if (tool?.kind !== 'read') d.recentReads?.clear();
    const data = await scopedExecution(ctx,d.grant,d.source??'mcp',name,tool?.kind,input,async (scoped,a)=>{
      const cache = d.source === 'ask_or_jump' && d.thread && tool?.kind==='read' &&
        ['get_today','get_schedule','find_members','list_families','get_location_overview'].includes(name) ? d.recentReads : undefined;
      const key = cache ? JSON.stringify([d.thread,d.grant.id,scoped.userId,scoped.effectiveRole,scoped.coachId,scoped.tenantId,scoped.effectiveLocationIds,name,a]) : '';
      const hit = cache?.get(key);
      if (hit && hit.until>performance.now()) return hit.value;
      const value = await tool!.run({...d,ctx:scoped,tool:name,args:a,trace},a);
      if (value && typeof value==='object' && !('error' in value) && !('ok' in value && !value.ok))
        cache?.set(key,{value,until:performance.now()+4000});
      return value;
    });
    const op = data as { operation_id?: string; status?: string; error?: string | null; result?: unknown } | null;
    if (tool?.kind !== 'write' || !op || typeof op !== 'object' || !op.operation_id) return { ok: true, data };
    return { ok: true, data, message: await tell({ status: op.status, operationId: op.operation_id, error: op.error, result: op.result }) };
  } catch (error) {
    if(error instanceof AssistantAccessError){
      const paused = error.connection === 'stopped' || (!tool && d.grant.stopped) ? 'emergency_stopped' : error.connection === 'revoked' ? 'revoked' : null;
      return {ok:false,code:error.code,error:error.message,message:await tell({refusal:{code:error.code,text:error.message,...(paused?{user:{code:paused}}:error.connection==='limited'?{user:{code:'role_denied' as const,params:{limited:true}}}:{})}})};
    }
    if (error instanceof ToolInputError) return { ok: false, error: error.message, message: await tell({ refusal: { text: error.message, user: error.user } }) };
    // External agents get a retryable 503 from /api/mcp; Ask or jump keeps its plain message below.
    if (error instanceof AgentUnavailableError && d.source !== 'ask_or_jump') throw error;
    console.error(`[agent] tool ${name} failed:`, error instanceof Error ? error.message : error);
    if (trace.dispatched) return { ok: false, transient: true, error: 'The change was started but its result was not confirmed. Check the record before trying again.', message: await tell({ uncertain: true }) };
    return { ok: false, transient: true, error: error instanceof Error && /idempotencyKey/.test(error.message) ? error.message : 'The request could not be completed right now.', message: await tell({ refusal: { text: '' } }) };
  }
}

export interface Decision {
  state: 'ran' | 'declined' | 'expired' | 'replaced' | 'refused' | 'waiting';
  result: AgentToolResult;
  replacement?: ConfirmationRequired;
}

/**
 * The only way a confirmed action runs. The caller has proved who is asking;
 * this re-checks ownership, expiry and single use, then sends the same call
 * through every normal check again with the approval attached.
 */
export async function decideConfirmation(d: DelegatedContext, row: ConfirmationRow, decision: 'confirm' | 'decline', args?: Record<string, unknown>): Promise<Decision> {
  if (row.user_id !== d.ctx.userId || row.grant_id !== d.grant.id) throw mismatch();
  const log = (code: string, outcome: string, changed = 'nothing') => logEvent(code, { ...who(d.ctx), confirmation_id: row.id, tool: row.tool, thread_id: row.thread_id, request_id: row.request_id, source: d.source ?? 'mcp', outcome, changed });
  const words = toolWords(row.tool, row.args ?? {});
  const said = (state: Decision['state'], message: UserMessage): Decision => ({ state, result: { ok: true, data: { status: state, confirmation_id: row.id }, message } });
  if (row.status === 'pending' && isExpiredRow(row)) {
    await settle(row, 'expired');
    row = await loadConfirmation(row.id) ?? row;
  }
  if (row.status === 'pending' && decision === 'decline') {
    if (await settle(row, 'declined')) { log('confirm_declined', 'declined'); return said('declined', userMessage('declined', { action: row.card.verb })); }
    row = await loadConfirmation(row.id) ?? row;
  }
  if (row.status === 'confirmed') {
    const saved = await usedResult(row);
    log('confirm_repeated', saved?.status ?? 'nothing_ran', saved ? 'done' : 'nothing');
    if (!saved) return said('expired', userMessage('confirm_expired'));
    return { state: 'ran', result: { ok: true, data: saved, message: await explain(d.ctx, { tool: row.tool, args: {}, write: true, status: saved.status, operationId: saved.operation_id, error: saved.error, result: saved.result }).catch(() => userMessage('unknown_outcome', { noun: words.noun })) } };
  }
  if (row.status !== 'pending') {
    log('confirm_rejected', row.status);
    return said(row.status === 'declined' ? 'declined' : row.status === 'replaced' ? 'replaced' : 'expired', userMessage(row.status === 'declined' ? 'declined' : row.status === 'replaced' ? 'confirm_changed' : 'confirm_expired', { action: row.card.verb }));
  }
  const going: Approval = { row, claimed: false, replacedBy: null, settled: null };
  const result = await approval.run(going, () => callAgentTool(d, row.tool, args ?? row.args ?? {}));
  if (going.replacedBy) return { state: 'replaced', replacement: going.replacedBy, result: { ok: true, data: going.replacedBy, message: userMessage('confirm_changed') } };
  if (going.claimed || going.settled) {
    const status = result.ok ? String((result.data as { status?: unknown } | null)?.status ?? 'unknown') : 'unknown';
    if (going.claimed) await saveOutcome(row, { status, message: result.message ?? null });
    log('confirm_confirmed', status, result.message?.changed ?? 'done');
    return { state: 'ran', result };
  }
  // Not run. A temporary fault or different arguments leave the card open; a real refusal closes it.
  if (!result.ok && !result.transient && !['confirm_changed', 'confirm_unavailable'].includes(result.message?.code ?? '')) {
    if (!await settle(row, 'rejected')) return decideConfirmation(d, await loadConfirmation(row.id) ?? { ...row, status: 'rejected' }, decision, args);
    log('confirm_rejected', result.message?.code ?? 'refused');
    return { state: 'refused', result };
  }
  log('confirm_rejected', result.message?.code ?? 'temporary');
  return { state: 'waiting', result };
}

/** An external agent's second call: same tool, same arguments, plus confirmation_id. */
async function confirmByCall(d: DelegatedContext, name: string, args: Record<string, unknown>, id: unknown, decision: unknown): Promise<AgentToolResult> {
  try {
    if (decision != null && decision !== 'confirm' && decision !== 'decline') throw new ToolInputError('decision must be "confirm" or "decline". Nothing was changed.');
    const row = typeof id === 'string' && UUID.test(id) ? await loadConfirmation(id, name) : null;
    if (!row || row.tool !== name || row.user_id !== d.ctx.userId || row.grant_id !== d.grant.id) throw mismatch();
    return (await decideConfirmation(d, row, decision === 'decline' ? 'decline' : 'confirm', args)).result;
  } catch (error) {
    if (!(error instanceof ToolInputError)) throw error;
    return { ok: false, error: error.message, message: userMessage(error.user?.code ?? 'unexpected', error.user?.params) };
  }
}
