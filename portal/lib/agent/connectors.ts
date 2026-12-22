import { PlainError } from '@/lib/assistant/plainError';
import type { AssistantContext } from '@/lib/assistant/context';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { liveAccess, outside, type Live } from './accessContext';
import { ranks } from './policy';
import { agentToolsFor } from './tools';
import { ALL_GROUPS, type CapabilityGroup } from './scopes';
import type { GrantRow } from './grants';

export function permittedGroups(ctx: AssistantContext) {
  const tools = agentToolsFor(ctx);
  return ALL_GROUPS.filter((g) => tools.some((t) => t.group === g));
}
/** Lifetimes a person can choose. 'never' must be asked for by name; it is stored as an empty expiry. */
const LIFETIMES = new Map<unknown, number | null>([[7, 7], [30, 30], [90, 90], ['never', null]]);

/** null = invalid request (400). A location outside the person's access throws the location-scope 403. */
export function issuance(ctx: AssistantContext, body: Record<string, unknown>) {
  const allowed = permittedGroups(ctx);
  const ids = body.location_ids;
  const groups = body.capability_groups === undefined ? body.groups : body.capability_groups;
  const days = LIFETIMES.get(body.expires_days);
  const max = body.max_amount;
  if (max != null && typeof max !== 'number' && typeof max !== 'string') return null;
  const cents = Math.round(Number(max) * 100);
  if (
    ids !== null &&
    (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string' || !id))
  )
    return null;
  if (
    groups != null &&
    (!Array.isArray(groups) || !groups.length || groups.some((g) => !allowed.includes(g)))
  )
    return null;
  if (
    days === undefined ||
    (body.read_only !== undefined && typeof body.read_only !== 'boolean')
  )
    return null;
  if (
    max != null &&
    max !== '' &&
    (!allowed.includes('payments') ||
      !/^\d+(\.\d{1,2})?$/.test(String(max)) ||
      !Number.isSafeInteger(cents) ||
      cents < 1)
  )
    return null;
  // Same answer for another location, an unknown one and "all locations", so nothing is revealed.
  if (ids === null ? !ctx.network : (ids as string[]).some((id) => !ctx.effectiveLocationIds.includes(id)))
    outside();
  return {
    locationIds: ids === null ? null : Array.from(new Set(ids as string[])),
    capabilityGroups: (groups ?? null) as CapabilityGroup[] | null,
    readOnly: body.read_only === true,
    effectiveRole: ctx.effectiveRole,
    expiresInDays: days,
    limits: cents ? { max_amount_cents: cents } : {},
  };
}
export function authority(ctx: AssistantContext, g: GrantRow, creator: Live | null) {
  const own = g.user_id === ctx.userId;
  const ids =
    creator?.locations
      .filter((l) => g.location_ids === null || g.location_ids.includes(l.id))
      .map((l) => l.id) ?? [];
  const overlap = ids.filter((id) => ctx.effectiveLocationIds.includes(id));
  const team =
    !!creator &&
    ctx.tenantId === g.tenant_id &&
    creator.tenantId === ctx.tenantId &&
    creator.effectiveRole !== 'super_admin' &&
    ranks[ctx.effectiveRole] >= 2 &&
    overlap.length > 0;
  const contained = (g.location_ids ?? ids).every((id) => ctx.effectiveLocationIds.includes(id));
  return {
    show: own || ctx.network || team,
    canManage:
      own ||
      ctx.network ||
      !!(team && contained && creator && ranks[creator.effectiveRole] <= ranks[ctx.effectiveRole]),
    overlap,
  };
}
export async function dashboard(ctx: AssistantContext, grantId?: string) {
  const db = createServiceClient();
  const manager = ranks[ctx.effectiveRole] >= 2;
  let query = db
    .from('agent_grants')
    .select('*,agent_clients(client_name),agent_tokens(token_prefix,created_at,kind)')
    .order('created_at', { ascending: false });
  if (grantId) query = query.eq('id', grantId);
  if (!manager) query = query.eq('user_id', ctx.userId);
  else if (!ctx.network) query = query.or(`user_id.eq.${ctx.userId},tenant_id.eq.${ctx.tenantId}`);
  type Grant = GrantRow & {
    role_at_creation: string | null;
    agent_clients: { client_name: string };
    agent_tokens: { kind: string; token_prefix: string | null; created_at: string }[];
  };
  const rows: Grant[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query.range(offset, offset + 499);
    if (error) throw new PlainError('Could not load connections.');
    rows.push(...(data as Grant[]));
    if (data.length < 500) break;
  }
  const people = new Map<string, Live | null>();
  const ids = Array.from(new Set(rows.map((g) => g.user_id)));
  for (let start = 0; start < ids.length; start += 8)
    await Promise.all(
      ids.slice(start, start + 8).map(async (id) => people.set(id, await liveAccess(id).catch(() => null))),
    );
  const connections = rows.flatMap((g) => {
    const creator = people.get(g.user_id) ?? null;
    const { show, canManage, overlap } = authority(ctx, g, creator);
    if (!show) return [];
    const prefix = g.agent_tokens
      .filter((t) => t.kind === 'access')
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.token_prefix;
    return [
      {
        id: g.id,
        userId: g.user_id,
        email: creator?.email,
        effectiveRole: creator?.effectiveRole,
        canManage,
        client: g.agent_clients.client_name,
        label: g.label,
        roleAtCreation: g.role_at_creation,
        locationIds: overlap,
        locationNames: ctx.allowedLocations.filter((l) => overlap.includes(l.id)).map((l) => l.name),
        readOnly: g.read_only,
        capabilityGroups: g.capability_groups,
        limits: g.limits,
        tokenPrefix: prefix,
        stopped: !!g.stopped_at,
        revoked: !!g.revoked_at,
        createdAt: g.created_at,
        expiresAt: g.expires_at,
        lastUsedAt: g.last_used_at,
        access: g.capability_groups ?? 'full',
        created_at: g.created_at,
        expires_at: g.expires_at,
        last_used_at: g.last_used_at,
      },
    ];
  });
  let audit = db
    .from('agent_operations')
    .select(
      'id,actor_user_id,token_prefix,effective_role,location_id,covered_location_ids,source,command,status,created_at,client_label,error',
    )
    .order('created_at', { ascending: false })
    .limit(150);
  if (!ctx.network) {
    audit = audit
      .eq('tenant_id', ctx.tenantId)
      .containedBy('covered_location_ids', ctx.effectiveLocationIds)
      .neq('effective_role', 'super_admin');
    if (!manager) audit = audit.eq('actor_user_id', ctx.userId);
  }
  const { data, error } = grantId ? { data: [], error: null } : await audit;
  if (error) throw new PlainError('Could not load activity.');
  const myConnections = connections.filter((c) => c.userId === ctx.userId);
  return {
    actor: {
      userId: ctx.userId,
      email: ctx.email,
      effectiveRole: ctx.effectiveRole,
      allowedLocations: ctx.allowedLocations,
      allLocations: ctx.network,
      manager,
    },
    permittedGroups: permittedGroups(ctx),
    myConnections,
    connections: myConnections,
    managedConnections: connections.filter((c) => c.userId !== ctx.userId),
    operations: data.map((o) => ({
      ...o,
      error:
        o.status === 'blocked' && ['forbidden', 'location_scope_denied'].includes(o.error) ? o.error : null,
      actor: people.get(o.actor_user_id)?.email ?? o.actor_user_id,
      connection: o.client_label,
    })),
  };
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>;
