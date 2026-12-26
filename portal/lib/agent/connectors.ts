import { PlainError } from '@/lib/assistant/plainError';
import type { AssistantContext } from '@/lib/assistant/context';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { AssistantAccessError, liveAccess, outside, teamContext, type Live } from './accessContext';
import { ranks } from './policy';
import { agentToolsFor } from './tools';
import { ALL_GROUPS, TEAM_ROLES, isTeamRole, type CapabilityGroup, type TeamRole } from './scopes';
import type { ActiveGrant, GrantRow } from './grants';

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
/** Only an active superadmin with every location in view creates, sees and manages team tokens. */
export const managesTeamTokens = (ctx: AssistantContext) => ctx.effectiveRole === 'super_admin' && ctx.network;
/** What a team token of this role could do at these locations, before anything is stored. */
function asTeam(ctx: AssistantContext, teamRole: TeamRole, locationIds: string[]) {
  const grant: ActiveGrant = {
    id: '', clientId: '', clientName: '', userId: ctx.userId, tenantId: null, label: '', capabilityGroups: null,
    locationIds, limits: {}, stopped: false, expiresAt: null, teamRole,
  };
  return teamContext(ctx.userId, ctx.userClient, teamRole, ctx.allowedLocations.filter((l) => locationIds.includes(l.id)), grant);
}
/** issuance() for a shared team token: judged against the chosen role, never the issuer's. */
export function teamIssuance(ctx: AssistantContext, body: Record<string, unknown>) {
  if (!managesTeamTokens(ctx)) throw new AssistantAccessError(403, 'Only a super admin can create team tokens.');
  const { team_role: teamRole, location_ids: ids } = body;
  if (!isTeamRole(teamRole) || !Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string' || !id)) return null;
  if (ids.some((id) => !ctx.effectiveLocationIds.includes(id))) outside();
  const settings = issuance(asTeam(ctx, teamRole, ids), body);
  return settings && { ...settings, effectiveRole: ctx.effectiveRole, teamRole };
}
export function authority(ctx: AssistantContext, g: GrantRow, creator: Live | null) {
  const own = g.user_id === ctx.userId;
  if (g.team_role != null) {
    const mine = managesTeamTokens(ctx);
    return { show: mine, canManage: mine, overlap: (g.location_ids ?? []).filter((id) => ctx.effectiveLocationIds.includes(id)) };
  }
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
/** Which of these connections are team tokens, including ones this person may not list. */
async function teamGrantNames(rows: GrantRow[], used: (string | null)[]) {
  const known = new Map(rows.map((g) => [g.id, g.team_role ?? null]));
  const missing = Array.from(new Set(used.filter((id): id is string => !!id && !known.has(id))));
  if (missing.length) {
    const { data, error } = await createServiceClient().from('agent_grants').select('*').in('id', missing);
    if (error) throw new PlainError('Could not load activity.');
    for (const g of data as GrantRow[]) known.set(g.id, g.team_role ?? null);
  }
  return new Set([...known].filter(([, role]) => role !== null).map(([id]) => id));
}
export async function dashboard(ctx: AssistantContext, grantId?: string, cursor?: string | null) {
  const db = createServiceClient();
  const manager = ranks[ctx.effectiveRole] >= 2;
  let query = db
    .from('agent_grants')
    .select('*,agent_clients(client_name),agent_tokens(token_prefix,created_at,kind)')
    .order('created_at', { ascending: false }).order('id');
  if (grantId) query = query.eq('id', grantId);
  if (!manager) query = query.eq('user_id', ctx.userId);
  else if (!ctx.network) query = query.or(`user_id.eq.${ctx.userId},tenant_id.eq.${ctx.tenantId}`);
  type Grant = GrantRow & {
    role_at_creation: string | null;
    agent_clients: { client_name: string };
    agent_tokens: { kind: string; token_prefix: string | null; created_at: string }[];
  };
  let audit = db
    .from('agent_operations')
    .select(
      'id,grant_id,actor_user_id,token_prefix,effective_role,location_id,covered_location_ids,source,command,status,created_at,client_label,error',
    )
    .order('created_at', { ascending: false })
    .order('id',{ascending:false}).limit(51);
  if (cursor) {
    const [date,id,...extra] = cursor.split('|');
    if (extra.length || !/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)$/.test(date) || !/^[a-f0-9-]{36}$/i.test(id))
      throw new PlainError('Invalid activity page.');
    audit = audit.or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${id})`);
  }
  if (!ctx.network) {
    audit = audit
      .eq('tenant_id', ctx.tenantId)
      .containedBy('covered_location_ids', ctx.effectiveLocationIds)
      .neq('effective_role', 'super_admin');
    if (!manager) audit = audit.eq('actor_user_id', ctx.userId);
  }
  const activityRead = grantId ? null : Promise.resolve(audit);
  activityRead?.catch(() => {}); // grant errors take precedence
  const rows: Grant[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query.range(offset, offset + 499);
    if (error) throw new PlainError('Could not load connections.');
    rows.push(...(data as Grant[]));
    if (data.length < 500) break;
  }
  const people = new Map<string, Live | null>();
  const ids = Array.from(new Set(rows.map((g) => g.user_id)));
  if (ids.length) {
    const batch = await db.rpc('agent_live_access_batch', {p_users: ids});
    if (!batch.error && batch.data && ids.every(id=>Object.hasOwn(batch.data,id))) {
      for (const id of ids) people.set(id, batch.data[id] ?? null);
    } else if (!batch.error || batch.error?.code === 'PGRST202' || batch.error?.code === '42883') {
      // Compatibility until the restricted RPC has been approved and installed.
      for (let start = 0; start < ids.length; start += 8)
        await Promise.all(ids.slice(start,start+8).map(async id => people.set(id,await liveAccess(id).catch(()=>null))));
    } else throw new PlainError('Could not load connection owners.');
  }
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
        /** On a team token `email` is the issuer and `effectiveRole` is the token's own role. */
        teamRole: g.team_role ?? null,
        issuerActive: creator?.effectiveRole === 'super_admin',
        effectiveRole: g.team_role ?? creator?.effectiveRole,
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
  const { data: activity, error } = activityRead ? await activityRead : { data: [], error: null };
  if (error) throw new PlainError('Could not load activity.');
  const data = activity!.slice(0,50);
  const teamGrants = await teamGrantNames(rows, (data ?? []).map((o) => o.grant_id));
  // Superadmins see who issued a team token; everyone else sees only that it came from HQ.
  const actorOf = (o: { actor_user_id: string; grant_id: string | null }) =>
    o.grant_id && teamGrants.has(o.grant_id) && !managesTeamTokens(ctx)
      ? 'HQ'
      : (people.get(o.actor_user_id)?.email ?? o.actor_user_id);
  const personal = connections.filter((c) => c.teamRole === null);
  const myConnections = personal.filter((c) => c.userId === ctx.userId);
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
    managedConnections: personal.filter((c) => c.userId !== ctx.userId),
    teamConnections: connections.filter((c) => c.teamRole !== null),
    /** Permissions each role can be given. Null for anyone who cannot create team tokens. */
    teamRoles: managesTeamTokens(ctx)
      ? (Object.fromEntries(
          TEAM_ROLES.map((role) => [role, permittedGroups(asTeam(ctx, role, ctx.effectiveLocationIds))]),
        ) as Record<TeamRole, CapabilityGroup[]>)
      : null,
    next: activity!.length > 50 ? `${data[49].created_at}|${data[49].id}` : null,
    operations: data.map((o) => ({
      ...o,
      error:
        o.status === 'blocked' && ['forbidden', 'location_scope_denied'].includes(o.error) ? o.error : null,
      actor: actorOf(o),
      team: !!o.grant_id && teamGrants.has(o.grant_id),
      connection: o.client_label,
    })),
  };
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>;
