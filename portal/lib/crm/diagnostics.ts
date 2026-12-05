import { randomUUID } from 'node:crypto';
import type { CRMContext } from './http';
import { assertUUID, literal, localSQL } from './local';

const channels = ['twilio','gmail'] as const;
const actions = ['authorize','configure','health','disconnect','connect','sync','reply','reconcile','revoke','oauth','refresh','worker','dispatch','callback'] as const;
const stages = ['request','verification','inventory','routing','persistence','consent','token','profile','identity','storage','refresh','revocation','prepare','begin','finish','signature','evidence','cleanup'] as const;
const outcomes = ['started','succeeded','failed','blocked','unknown','accepted','rejected'] as const;
const categories = ['none','access','authorization','configuration','conflict','policy','provider','persistence','uncertain','platform'] as const;
export type DiagnosticScope = {
  preview: boolean; tenantId: string; locationId: string;
} & ({ actorId: string; system?: never } | { actorId?: never; system: 'worker'|'provider' });
export type DiagnosticEvent = {
  channel: typeof channels[number]; action: typeof actions[number]; stage: typeof stages[number];
  outcome: typeof outcomes[number]; category?: typeof categories[number];
  correlationId: string; evidenceId?: string;
};
export const diagnosticReference = () => randomUUID();
export function diagnosticScope(ctx: CRMContext, location: string): DiagnosticScope {
  if (!ctx.locations.some(l => l.id === location)) throw new Error('Location not authorized');
  return { preview:ctx.preview, tenantId:ctx.tenantId, locationId:location, actorId:ctx.userId };
}
// Classification reads exceptions in memory; no exception text ever reaches telemetry.
export function diagnosticCategory(error: unknown): typeof categories[number] {
  const text = error instanceof Error ? error.message : '';
  if (/permission|not authorized|sign-in|origin/i.test(text)) return 'access';
  if (/uncertain|unknown|reconcile/i.test(text)) return 'uncertain';
  if (/changed|revision|another|busy|controlled|trunk|conflict|assigned/i.test(text)) return 'conflict';
  if (/expired|revoked|authorization|Auth Token|reconnect|scope/i.test(text)) return 'authorization';
  if (/policy|consent|approve|handset|recipient|contact hours/i.test(text)) return 'policy';
  if (/storage|saved|persist|SQL|postgres|psql|Command failed/i.test(text)) return 'persistence';
  if (/provision|configuration|platform|setup|credential protection/i.test(text)) return 'configuration';
  if (/Twilio|Google|provider|routing/i.test(text)) return 'provider';
  return 'platform';
}
// Reconstruct an allowlist; neither extra keys nor arbitrary strings are serialized.
export function diagnosticRow(scope: DiagnosticScope, event: DiagnosticEvent) {
  if (!channels.includes(event.channel) || !actions.includes(event.action) || !stages.includes(event.stage) ||
      !outcomes.includes(event.outcome) || !categories.includes(event.category || 'none')) throw new Error('Invalid diagnostic metadata');
  if (scope.system && !['worker','provider'].includes(scope.system)) throw new Error('Invalid diagnostic identity');
  if (!!scope.actorId === !!scope.system) throw new Error('Invalid diagnostic identity');
  return { id:randomUUID(),tenant_id:assertUUID(scope.tenantId),location_id:assertUUID(scope.locationId),
    channel:event.channel,action:event.action,stage:event.stage,outcome:event.outcome,category:event.category || 'none',
    actor_id:scope.actorId ? assertUUID(scope.actorId) : null,system_identity:scope.system || null,
    correlation_id:assertUUID(event.correlationId),evidence_id:event.evidenceId ? assertUUID(event.evidenceId) : null };
}
/** Best effort ONLY. Required send-attempt and security/audit persistence stays in callers. */
export async function recordDiagnostic(scope: DiagnosticScope, event: DiagnosticEvent) {
  let row: ReturnType<typeof diagnosticRow> | undefined;
  try {
    row = diagnosticRow(scope,event);
    if (scope.preview) {
      await localSQL(`INSERT INTO crm_channel_diagnostics SELECT r.* FROM jsonb_populate_record(NULL::crm_channel_diagnostics,
        ${literal({...row,created_at:new Date().toISOString()})}) r; SELECT crm_channel_diagnostics_cleanup(); SELECT true;`);
    } else {
      const { createServiceClient } = await import('../supabase/serviceClient');
      const client=createServiceClient();
      const {error}=await client.from('crm_channel_diagnostics').insert(row);
      if (error) throw new Error('Diagnostic storage unavailable');
      const cleanup=await client.rpc('crm_channel_diagnostics_cleanup');
      if (cleanup.error) throw new Error('Diagnostic cleanup unavailable');
    }
  } catch {
    // Fixed marker + validated metadata only; never stringify an error, request, or input.
    console.warn(JSON.stringify({ event:'crm_diagnostic_persistence_failed',...(row || {}) }));
  }
}
export async function recordSystemDiagnostic(preview: boolean, location: string, system: 'worker'|'provider', event: DiagnosticEvent) {
  try {
    assertUUID(location);
    let tenant: string | undefined;
    if (preview) tenant=await localSQL(`SELECT to_jsonb(tenant_id) FROM crm_locations WHERE location_id='${location}';`);
    else {
      const {createServiceClient}=await import('../supabase/serviceClient');
      const {data,error}=await createServiceClient().from('crm_locations').select('tenant_id').eq('location_id',location).maybeSingle();
      if (error) throw new Error('Scope unavailable');
      tenant=data?.tenant_id;
    }
    if (!tenant) throw new Error('Scope unavailable');
    await recordDiagnostic({preview,locationId:location,tenantId:tenant,system},event);
  } catch { console.warn('{"event":"crm_diagnostic_scope_unavailable"}'); }
}
