import { PlainError } from '@/lib/assistant/plainError';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { forgetDelegatedSession } from './delegatedSession';
import { isCapabilityGroup, parseLimits, type CapabilityGroup, type GrantLimits, type TeamRole } from './scopes';
import {
  ACCESS_TTL_SECONDS, CODE_TTL_SECONDS, REFRESH_TTL_SECONDS, hashToken, isExpired, mcpResource, newToken, teamAudience, verifyPkce,
} from './tokens';
import { AgentUnavailableError } from './unavailable';

/** Public origin of this portal as the agent sees it (behind the Replit proxy). */
export function publicOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host')?.split(',')[0].trim() || request.headers.get('host') || url.host;
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
  return `${proto}://${host}`;
}

export interface GrantRow {
  read_only:boolean;
  id: string;
  client_id: string;
  user_id: string;
  tenant_id: string | null;
  label: string;
  capability_groups: string[] | null;
  location_ids: string[] | null;
  limits: unknown;
  stopped_at: string | null;
  revoked_at: string | null;
  /** null = never expires. */
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
  /** Set only on shared team tokens. Missing until the team token migration is applied. */
  team_role?: string | null;
}

export interface ActiveGrant {
  readOnly?:boolean; tokenPrefix?:string;
  id: string;
  clientId: string;
  clientName: string;
  userId: string;
  tenantId: string | null;
  label: string;
  capabilityGroups: CapabilityGroup[] | null;
  locationIds: string[] | null;
  limits: GrantLimits;
  stopped: boolean;
  /** null = never expires. */
  expiresAt: string | null;
  /** Role limit of a shared team token, exactly as stored. Unknown values are refused, never ignored. */
  teamRole?: string | null;
}

export class AgentAuthError extends Error {
  constructor(public status: 400 | 401 | 403, public code: string, message: string) { super(message); }
}

const db = (): SupabaseClient => createServiceClient() as unknown as SupabaseClient;

/** null is the person's explicit "Never"; anything else must be a real number of days. */
function expiryFrom(days: number | null): string | null {
  if (days === null) return null;
  if (!Number.isFinite(days) || days <= 0) throw new Error('A connection needs a valid lifetime');
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function toActive(row: GrantRow, clientName: string): ActiveGrant {
  return {
    id: row.id, clientId: row.client_id, clientName, userId: row.user_id, tenantId: row.tenant_id, label: row.label,
    capabilityGroups: row.capability_groups ? row.capability_groups.filter(isCapabilityGroup) : null,
    readOnly: row.read_only, locationIds: row.location_ids, limits: parseLimits(row.limits), stopped: Boolean(row.stopped_at), expiresAt: row.expires_at, teamRole: row.team_role ?? null,
  };
}

export async function registerClient(input: { clientName: string; redirectUris: string[]; softwareId?: string | null }) {
  const { data, error } = await db().from('agent_clients')
    .insert({ client_name: input.clientName, redirect_uris: input.redirectUris, software_id: input.softwareId==='clubhouse-ask-or-jump'?null:input.softwareId ?? null })
    .select('id, client_name, redirect_uris, created_at').single();
  if (error || !data) throw new Error('Client registration failed');
  return data as { id: string; client_name: string; redirect_uris: string[]; created_at: string };
}

export async function loadClient(clientId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) return null;
  const { data } = await db().from('agent_clients').select('id, client_name, redirect_uris').eq('id', clientId).maybeSingle();
  return data as { id: string; client_name: string; redirect_uris: string[] } | null;
}

/** Create the delegation and a single-use authorization code. Caller has verified the person. */
export async function createGrantWithCode(input: {
  clientId: string; userId: string; tenantId: string | null; label: string;
  locationIds:string[]|null; effectiveRole:string; readOnly:boolean; capabilityGroups: CapabilityGroup[] | null; limits: GrantLimits; expiresInDays: number | null;
  redirectUri: string; codeChallenge: string; resource: string;
}): Promise<{ code: string; grantId: string }> {
  const client = db();
  const { data: grant, error } = await client.from('agent_grants').insert({
    client_id: input.clientId, user_id: input.userId, tenant_id: input.tenantId, label: input.label,
    location_ids:input.locationIds, role_at_creation:input.effectiveRole, read_only:input.readOnly, capability_groups: input.capabilityGroups, limits: input.limits,
    expires_at: expiryFrom(input.expiresInDays),
  }).select('id').single();
  if (error || !grant) throw new PlainError('Could not save the connection');
  const code = newToken('chc');
  const { error: codeError } = await client.from('agent_auth_codes').insert({
    code_hash: hashToken(code), grant_id: grant.id, client_id: input.clientId, redirect_uri: input.redirectUri,
    code_challenge: input.codeChallenge, resource: input.resource,
    expires_at: new Date(Date.now() + CODE_TTL_SECONDS * 1000).toISOString(),
  });
  if (codeError) throw new PlainError('Could not save the connection');
  return { code, grantId: grant.id as string };
}

/** Access tokens always rotate hourly. A never-expiring connection's refresh token must not lapse from inactivity. */
async function issueTokens(grantId: string, audience: string, neverExpires: boolean) {
  const access = newToken('cha');
  const refresh = newToken('chr');
  const now = Date.now();
  const { error } = await db().from('agent_tokens').insert([
    { token_hash: hashToken(access), token_prefix:access.slice(0,12), grant_id: grantId, kind: 'access', audience, expires_at: new Date(now + ACCESS_TTL_SECONDS * 1000).toISOString() },
    { token_hash: hashToken(refresh), grant_id: grantId, kind: 'refresh', audience, expires_at: neverExpires ? null : new Date(now + REFRESH_TTL_SECONDS * 1000).toISOString() },
  ]);
  if (error) throw new AgentUnavailableError('token_issue', error.code);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_SECONDS, refresh_token: refresh, scope: 'clubhouse' };
}

/**
 * For MCP clients that only accept a fixed Authorization header (e.g. a
 * server-side API call that names an MCP server URL). The signed-in person
 * creates it in Clubhouse; the token is shown once, is bound to this MCP
 * resource, and lives as long as the delegation (up to 90 days, or until revoked).
 */
export async function createHeaderTokenConnection(input: {
  userId: string; tenantId: string | null; label: string; clientName: string;
  locationIds:string[]|null; effectiveRole:string; readOnly:boolean; capabilityGroups: CapabilityGroup[] | null; limits: GrantLimits; expiresInDays: number | null; origin: string;
  /** Makes this a shared team token. The caller has verified an active superadmin. */
  teamRole?: TeamRole;
}) {
  const client = db();
  const { data: registered, error: clientError } = await client.from('agent_clients')
    .insert({ client_name: input.clientName, redirect_uris: [], software_id: 'header-token' }).select('id').single();
  if (clientError || !registered) throw new PlainError('Could not save the connection');
  const expiresAt = expiryFrom(input.expiresInDays);
  const { data: grant, error } = await client.from('agent_grants').insert({
    client_id: registered.id, user_id: input.userId, tenant_id: input.tenantId, label: input.label,
    location_ids:input.locationIds, role_at_creation:input.effectiveRole, read_only:input.readOnly, capability_groups: input.capabilityGroups, limits: input.limits, expires_at: expiresAt,
    ...(input.teamRole ? { team_role: input.teamRole } : {}),
  }).select('id').single();
  if (input.teamRole && ['PGRST204', '42703'].includes(error?.code ?? '')) throw new PlainError('Team tokens are not turned on for this database yet. No token was created.');
  if (error || !grant) throw new PlainError('Could not save the connection');
  const access = newToken('cha');
  const { error: tokenError } = await client.from('agent_tokens').insert({ token_hash: hashToken(access), token_prefix:access.slice(0,12), grant_id: grant.id, kind: 'access', audience: input.teamRole ? teamAudience(input.origin) : mcpResource(input.origin), expires_at: expiresAt });
  if (tokenError) throw new PlainError('Could not issue the token');
  return { grantId: grant.id as string, accessToken: access, expiresAt, mcpUrl: mcpResource(input.origin) };
}

async function grantUsable(grantId: string): Promise<GrantRow> {
  const { data, error } = await db().from('agent_grants').select('*').eq('id', grantId).maybeSingle();
  if (error) throw new AgentUnavailableError('connection_lookup', error.code);
  const grant = data as GrantRow | null;
  if (!grant || grant.revoked_at) throw new AgentAuthError(400, 'invalid_grant', 'This connection was revoked.');
  if (isExpired(grant.expires_at)) throw new AgentAuthError(400, 'invalid_grant', 'This connection has expired.');
  return grant;
}

/**
 * A backend failure must not burn a single-use code or refresh token: the
 * client's retry would look like reuse and revoke the connection. Undoes only
 * this request's own claim (matched by its timestamp).
 */
async function releaseClaim(table: 'agent_auth_codes' | 'agent_tokens', claimedAt: string, hash: string) {
  const [key, column] = table === 'agent_tokens' ? ['token_hash', 'replaced_at'] : ['code_hash', 'used_at'];
  const { error } = await db().from(table).update({ [column]: null }).eq(key, hash).eq(column, claimedAt);
  if (error) console.error('[oauth] could not release a claimed credential:', table, error.code || 'unknown');
}

export async function exchangeCode(input: { code: string; verifier: unknown; clientId: string; redirectUri: string; origin: string; resource?: string | null }) {
  const client = db();
  const expectedResource = mcpResource(input.origin);
  if (input.resource && input.resource.replace(/\/$/, '') !== expectedResource) throw new AgentAuthError(400, 'invalid_target', 'Tokens are only issued for this Clubhouse MCP server.');
  // Single use: claim the code atomically before anything else.
  const hash = hashToken(input.code);
  const claimedAt = new Date().toISOString();
  const { data, error } = await client.from('agent_auth_codes').update({ used_at: claimedAt })
    .eq('code_hash', hash).is('used_at', null).select('*').maybeSingle();
  if (error) {
    await releaseClaim('agent_auth_codes', claimedAt, hash);
    throw new AgentUnavailableError('code_claim', error.code);
  }
  const row = data as { grant_id: string; client_id: string; redirect_uri: string; code_challenge: string; resource: string; expires_at: string } | null;
  if (!row) {
    // A replayed code revokes the delegation it created (RFC 6749 §4.1.2).
    const { data: used } = await client.from('agent_auth_codes').select('grant_id').eq('code_hash', hash).maybeSingle();
    if (used?.grant_id) await revokeGrant(used.grant_id as string, null, 'authorization code replay');
    throw new AgentAuthError(400, 'invalid_grant', 'The authorization code is invalid or already used.');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) throw new AgentAuthError(400, 'invalid_grant', 'The authorization code expired.');
  if (row.client_id !== input.clientId || row.redirect_uri !== input.redirectUri) throw new AgentAuthError(400, 'invalid_grant', 'The code was issued to a different client or redirect URI.');
  if (!verifyPkce(input.verifier, row.code_challenge)) throw new AgentAuthError(400, 'invalid_grant', 'PKCE verification failed.');
  if (row.resource !== expectedResource) throw new AgentAuthError(400, 'invalid_target', 'The code was issued for a different resource.');
  try {
    const grant = await grantUsable(row.grant_id);
    return await issueTokens(row.grant_id, expectedResource, grant.expires_at === null);
  } catch (e) {
    if (e instanceof AgentUnavailableError) await releaseClaim('agent_auth_codes', claimedAt, hash);
    throw e;
  }
}

export async function rotateRefresh(input: { refreshToken: string; clientId: string; origin: string }) {
  const client = db();
  const hash = hashToken(input.refreshToken);
  const { data, error } = await client.from('agent_tokens').select('grant_id, kind, audience, expires_at, revoked_at, replaced_at').eq('token_hash', hash).maybeSingle();
  if (error) throw new AgentUnavailableError('token_lookup', error.code);
  const token = data as { grant_id: string; kind: string; audience: string; expires_at: string | null; revoked_at: string | null; replaced_at: string | null } | null;
  if (!token || token.kind !== 'refresh' || token.revoked_at) throw new AgentAuthError(400, 'invalid_grant', 'The refresh token is invalid.');
  if (token.replaced_at) {
    // Reuse of a rotated refresh token means it leaked: end the delegation.
    await revokeGrant(token.grant_id, null, 'refresh token reuse');
    throw new AgentAuthError(400, 'invalid_grant', 'The refresh token was already used; the connection has been revoked for safety.');
  }
  if (isExpired(token.expires_at)) throw new AgentAuthError(400, 'invalid_grant', 'The refresh token expired.');
  if (token.audience !== mcpResource(input.origin)) throw new AgentAuthError(400, 'invalid_grant', 'The refresh token belongs to a different resource.');
  const grant = await grantUsable(token.grant_id);
  if (grant.client_id !== input.clientId) throw new AgentAuthError(400, 'invalid_grant', 'The refresh token was issued to a different client.');
  const claimedAt = new Date().toISOString();
  const { data: claimed, error: claimError } = await client.from('agent_tokens').update({ replaced_at: claimedAt })
    .eq('token_hash', hash).is('replaced_at', null).select('token_hash').maybeSingle();
  if (claimError) {
    await releaseClaim('agent_tokens', claimedAt, hash);
    throw new AgentUnavailableError('token_claim', claimError.code);
  }
  if (!claimed) throw new AgentAuthError(400, 'invalid_grant', 'The refresh token was already used.');
  try {
    return await issueTokens(token.grant_id, token.audience, grant.expires_at === null);
  } catch (e) {
    await releaseClaim('agent_tokens', claimedAt, hash);
    throw e;
  }
}

/** RFC 7009: revoking either token ends the whole delegation. */
export async function revokeByToken(rawToken: string) {
  const { data } = await db().from('agent_tokens').select('grant_id').eq('token_hash', hashToken(rawToken)).maybeSingle();
  if (data?.grant_id) await revokeGrant(data.grant_id as string, null, 'token revoked by client');
}

/** Resolve an MCP bearer token to an active delegation, or throw. */
// Only resolveAccessToken can issue this one-use snapshot. Batch items,
// writes, and subsequent model steps must still read current restrictions.
function currentTrace() {
  return (globalThis as typeof globalThis & {clubhouseTrace?:import('node:async_hooks').AsyncLocalStorage<object>}).clubhouseTrace?.getStore();
}
const verifiedReads = new WeakMap<ActiveGrant, { request:object; row: GrantRow; tokenExpiry: string | null }>();
export function takeVerifiedRead(grant: ActiveGrant, userId: string) {
  const snapshot = verifiedReads.get(grant);
  verifiedReads.delete(grant);
  if (!snapshot || snapshot.request !== currentTrace() || snapshot.row.user_id !== userId || snapshot.row.id !== grant.id) return null;
  if (isExpired(snapshot.tokenExpiry)) throw new AgentAuthError(401,'invalid_token','The access token expired. Refresh it.');
  return snapshot.row;
}

export async function resolveAccessToken(rawToken: string, origin: string): Promise<ActiveGrant> {
  const client = db();
  const { data, error } = await client.from('agent_tokens').select('grant_id, kind, audience, expires_at, revoked_at, agent_grants(*,agent_clients(client_name))').eq('token_hash', hashToken(rawToken)).maybeSingle();
  if (error) throw new AgentUnavailableError('token_lookup', error.code);
  const token = data as { grant_id: string; kind: string; audience: string; expires_at: string | null; revoked_at: string | null } | null;
  if (!token || token.kind !== 'access' || token.revoked_at) throw new AgentAuthError(401, 'invalid_token', 'The access token is not recognised.');
  if (isExpired(token.expires_at)) throw new AgentAuthError(401, 'invalid_token', 'The access token expired. Refresh it.');
  const team = token.audience === teamAudience(origin);
  if (!team && token.audience !== mcpResource(origin)) throw new AgentAuthError(401, 'invalid_token', 'The access token was issued for a different server.');
  let grantData = (data as unknown as {agent_grants:unknown}).agent_grants;
  if (grantData === undefined) {
    // Older adapters can omit an embedded relation. A returned null stays denied.
    const fallback = await client.from('agent_grants').select('*,agent_clients(client_name)').eq('id',token.grant_id).maybeSingle();
    if (fallback.error) throw new AgentUnavailableError('connection_lookup',fallback.error.code);
    grantData = fallback.data;
  }
  const grant = grantData as (GrantRow & { agent_clients: { client_name: string } | null }) | null;
  if (!grant || grant.revoked_at) throw new AgentAuthError(401, 'invalid_token', 'This connection was revoked by its owner.');
  // A team token without its role limit, or a role limit on another kind of token, is never trusted.
  if (team !== (grant.team_role != null)) throw new AgentAuthError(401, 'invalid_token', 'The access token is not recognised.');
  if (isExpired(grant.expires_at)) throw new AgentAuthError(401, 'invalid_token', 'This connection has expired. Reconnect the agent.');
  void client.from('agent_grants').update({ last_used_at: new Date().toISOString() }).eq('id', grant.id).then(() => undefined);
  const active = {...toActive(grant, grant.agent_clients?.client_name ?? 'Agent'),tokenPrefix:rawToken.slice(0,12)};
  const request=currentTrace();
  if (request) verifiedReads.set(active,{request,row:grant, tokenExpiry:token.expires_at});
  return active;
}

export async function revokeGrant(grantId: string, byUserId: string | null, reason: string) {
  const client = db();
  const now = new Date().toISOString();
  const {error}=await client.from('agent_grants').update({ revoked_at: now, revoked_by: byUserId, revoke_reason: reason.slice(0, 200) }).eq('id', grantId).is('revoked_at', null);
  if(error)throw new PlainError('Could not revoke this connection.');
  await client.from('agent_tokens').update({ revoked_at: now }).eq('grant_id', grantId).is('revoked_at', null);
  // Queued work for this connection will not start after revocation.
  await client.from('agent_operations').update({ status: 'cancelled', error: 'Connection revoked', updated_at: now, completed_at: now })
    .eq('grant_id', grantId).eq('status', 'queued');
  await forgetDelegatedSession(grantId);
}

export async function setStopped(grantId: string, byUserId: string, stopped: boolean) {
  const {error}=await db().from('agent_grants').update(stopped ? { stopped_at: new Date().toISOString(), stopped_by: byUserId } : { stopped_at: null, stopped_by: null }).eq('id', grantId);
  if(error)throw new PlainError('Could not update this connection.');
  if (stopped) await forgetDelegatedSession(grantId);
}

export async function listGrantsForUser(userId: string) {
  const { data } = await db().from('agent_grants')
    .select('id, label, capability_groups, limits, stopped_at, revoked_at, revoke_reason, expires_at, last_used_at, created_at, agent_clients(client_name)')
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
  return (data ?? []) as unknown as (Omit<GrantRow, 'client_id' | 'user_id' | 'tenant_id' | 'location_ids'> & { revoke_reason: string | null; agent_clients: { client_name: string } | null })[];
}

export async function grantOwnedBy(grantId: string, userId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(grantId)) return false;
  const { data } = await db().from('agent_grants').select('id').eq('id', grantId).eq('user_id', userId).maybeSingle();
  return Boolean(data);
}
