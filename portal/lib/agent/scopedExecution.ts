import { after } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AssistantContext } from '@/lib/assistant/context';
import { AssistantAccessError, liveAccess, outside } from './accessContext';
import { guard, forbidden } from './locationGuard';
import { auditFields, execution, type Execution } from './requestScope';
import { networkTool } from './policy';
import { isTeamRole } from './scopes';
import { isExpired } from './tokens';
import { AgentUnavailableError } from './unavailable';
import { takeVerifiedRead, type ActiveGrant } from './grants';

const needsConfirmation = (value: unknown) =>
  !!value && typeof value === 'object' && (value as { status?: unknown }).status === 'confirmation_required';

async function log(s: Execution, status: string, error?: string) {
  const { ctx, grant, name } = s;
  const { error: failed } = await createServiceClient()
    .from('agent_operations')
    .insert({
      ...auditFields(s),
      actor_user_id: ctx.userId,
      tenant_id: ctx.tenantId,
      grant_id: grant?.id ?? null,
      client_label: grant?.label ?? 'Portal MCP',
      command: /^[a-z_]{1,80}$/.test(name) ? name : 'unknown',
      idempotency_key: `audit:${crypto.randomUUID()}`,
      status,
      error,
      completed_at: new Date().toISOString(),
    });
  if (failed) throw new AgentUnavailableError('activity_log', failed.code);
}
export async function scopedExecution(
  ctx: AssistantContext,
  grant: ActiveGrant | undefined,
  source: Execution['source'],
  name: string,
  kind: 'read' | 'write' | 'control' | undefined,
  input: Record<string, unknown>,
  run: (ctx: AssistantContext, args: Record<string, unknown>) => Promise<unknown>,
) {
  const s: Execution = { ctx, grant, source, name };
  try {
    if (!kind) forbidden();
    if (!ctx.effectiveLocationIds.length) outside();
    // A model step or later item in a JSON-RPC batch can be many seconds
    // after verification. Only reuse the initial lookup for a single MCP call.
    const live = await liveAccess(ctx.userId,source === 'ask_or_jump' || ctx.batch === true);
    const team = grant?.teamRole ?? null;
    // A team token needs its issuer to be a superadmin right now, and only ever runs as its own role.
    if (
      team === null
        ? live.effectiveRole !== ctx.effectiveRole ||
          live.tenantId !== ctx.tenantId ||
          live.coachId !== ctx.coachId
        : live.effectiveRole !== 'super_admin' ||
          !isTeamRole(team) ||
          team !== ctx.effectiveRole ||
          ctx.network ||
          ctx.tenantWide
    )
      forbidden();
    if (
      !ctx.effectiveLocationIds.every((id) => live.locations.some((l) => l.id === id)) ||
      (ctx.tenantWide && !live.tenantWide)
    )
      outside();
    if (grant) {
      const verified = source === 'mcp' && !ctx.batch && kind === 'read' ? takeVerifiedRead(grant, ctx.userId) : null;
      const { data, error } = verified ? { data: { ...verified, limits: verified.limits as { max_amount_cents?: number } }, error: null } : await createServiceClient()
        .from('agent_grants')
        .select('*')
        .eq('id', grant.id)
        .eq('user_id', ctx.userId)
        .maybeSingle();
      if (error) throw new AgentUnavailableError('connection_check', error.code);
      if (data && ((data.team_role ?? null) !== team || (team && !data.location_ids?.length))) forbidden();
      if (
        data?.location_ids &&
        (ctx.network || ctx.effectiveLocationIds.some((id) => !data.location_ids.includes(id)))
      )
        outside();
      if (data?.read_only && !grant.readOnly) forbidden('limited');
      if (
        data?.capability_groups &&
        (!grant.capabilityGroups || grant.capabilityGroups.some((g) => !data.capability_groups.includes(g)))
      )
        forbidden();
      if (
        data?.limits?.max_amount_cents != null &&
        !(Number(grant.limits.max_amount_cents) <= data.limits.max_amount_cents)
      )
        forbidden();
      if (!data || data.revoked_at || isExpired(data.expires_at)) forbidden('revoked');
      if (data.stopped_at && kind === 'write') forbidden('stopped');
    }
    const sites = await guard(ctx, name, input, kind === 'write');
    const local = kind !== 'control' && !networkTool(name) && name !== 'list_features';
    const batches = local ? sites.map((l) => [l]) : [sites];
    const results = [];
    for (const batch of batches) {
      const site = batch[0];
      const scoped = {
        ...ctx,
        tenantId: local ? site.tenantId : ctx.tenantId,
        allowedLocations: batch,
        effectiveLocationIds: batch.map((l) => l.id),
      };
      s.ctx = scoped;
      const args = local ? { ...input, locationId: site.id, location_id: site.id } : input;
      if (name === 'camp_change' && input.action === 'save_draft')
        Object.assign(args, { fields: { ...(input.fields as object), locationId: site.id } });
      if (name === 'announcements_list') Object.assign(args, { location_filter: site.id });
      const value = await execution.run({ ...s }, () => run(scoped, args));
      if (!grant && (value as { ok: boolean })?.ok === false) {
        await log(s, 'failed', 'execution_failed');
        return value;
      }
      const waiting = needsConfirmation(value);
      if (waiting) await log(s, 'blocked', 'confirmation_required');
      else if (kind === 'read' && source === 'mcp') {
        const completed = {...s};
        try {
          after(async () => {
            try { await log(completed,'succeeded'); }
            catch { console.error('[mcp] read activity insert failed'); }
          });
        } catch { await log(completed,'succeeded'); } // outside a Next request
      }
      else if (kind !== 'write' || !(value && typeof value === 'object' && 'operation_id' in value))
        await log(s, 'succeeded').catch((e) => {
          // The change already ran, so never invite a retry.
          throw kind === 'write' ? new Error('Could not record activity.') : e;
        });
      const labels = { locations: batch, scope: batch.map((l) => l.name).join(', ') };
      if (!grant && local && kind === 'read') {
        const result = value as { ok: boolean; data?: unknown };
        if (!result.ok) return result;
        results.push({ ...(result.data as object), ...labels });
      } else results.push(local && kind === 'read' ? { ...(value as object), ...labels } : value);
    }
    const data = results.length === 1 ? results[0] : { locations: sites, results };
    return !grant && local && kind === 'read' ? { ok: true, data } : data;
  } catch (e) {
    await log(
      s,
      e instanceof AssistantAccessError ? 'blocked' : 'failed',
      e instanceof AssistantAccessError ? e.code : 'execution_failed',
    ).catch(() => console.error('[agent] could not record a refused or failed call:', name));
    throw e;
  }
}
