import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { isCapabilityGroup, parseLimits } from './scopes';
import type { ActiveGrant, GrantRow } from './grants';

/**
 * Internal principal for the in-portal assistant (Ask or jump).
 *
 * Ask or jump runs the SAME MCP registry, dispatch and operation ledger as
 * external agents. Ledger rows need a grant, so each signed-in person gets
 * one internal grant per location, under a shared internal client labelled
 * "Ask or jump". It never has tokens, auth codes or redirect URIs, so it can
 * only be used from inside a signed-in portal request; role, tenant and
 * location always come from that cookie session, never from the grant.
 *
 * It appears in the person's agent connections like any other, so the
 * emergency stop and revocation apply to it in exactly the same way: a
 * stopped or revoked Ask or jump grant refuses writes, and a revoked one is
 * never silently replaced.
 */
export const ASK_OR_JUMP_SOFTWARE_ID = 'clubhouse-ask-or-jump';
export const ASK_OR_JUMP_LABEL = 'Ask or jump';
const RENEW_BEFORE_MS = 30 * 86_400_000;
const LIFETIME_MS = 90 * 86_400_000;

const db = (): SupabaseClient => createServiceClient() as unknown as SupabaseClient;

async function loadInternalClient(): Promise<string> {
  const client = db();
  const { data: found,error:lookupError } = await client.from('agent_clients').select('id').eq('software_id', ASK_OR_JUMP_SOFTWARE_ID).order('created_at', { ascending: true }).limit(1).maybeSingle();
  if(lookupError)throw new Error('Could not verify assistant access');
  if (found?.id) return found.id as string;
  const { data: created, error } = await client.from('agent_clients')
    .insert({ client_name: ASK_OR_JUMP_LABEL, redirect_uris: [], software_id: ASK_OR_JUMP_SOFTWARE_ID }).select('id').single();
  if (error || !created) throw new Error('Could not set up the Ask or jump principal');
  // Two first requests may race; converge on the oldest row.
  const { data: oldest } = await client.from('agent_clients').select('id').eq('software_id', ASK_OR_JUMP_SOFTWARE_ID).order('created_at', { ascending: true }).limit(1).maybeSingle();
  return (oldest?.id as string | undefined) ?? (created.id as string);
}

function toActive(row: GrantRow): ActiveGrant {
  return {
    id: row.id, clientId: row.client_id, clientName: ASK_OR_JUMP_LABEL, userId: row.user_id, tenantId: row.tenant_id, label: row.label,
    capabilityGroups: row.capability_groups ? row.capability_groups.filter(isCapabilityGroup) : null,
    readOnly:row.read_only,locationIds: row.location_ids, limits: parseLimits(row.limits), stopped: Boolean(row.stopped_at), expiresAt: row.expires_at,
  };
}

/** The signed-in person's Ask or jump grant for their current location (created on first use). */
export async function askOrJumpGrant(userId: string, tenantId: string | null): Promise<ActiveGrant> {
  const client = db();
  const cid = await loadInternalClient();
  const find = async () => {
    let query = client.from('agent_grants').select('*').eq('client_id', cid).eq('user_id', userId);
    query = tenantId ? query.eq('tenant_id', tenantId) : query.is('tenant_id', null);
    const { data,error } = await query.order('created_at', { ascending: true }).limit(1).maybeSingle();
    if(error)throw new Error('Could not verify assistant access');
    return data as GrantRow | null;
  };
  let row = await find();
  if (!row) {
    const { error } = await client.from('agent_grants').insert({
      client_id: cid, user_id: userId, tenant_id: tenantId, label: ASK_OR_JUMP_LABEL,
      capability_groups: null, location_ids:null, limits: {}, expires_at: new Date(Date.now() + LIFETIME_MS).toISOString(),
    });
    if (error) throw new Error('Could not set up the Ask or jump principal');
    row = await find();
    if (!row) throw new Error('Could not set up the Ask or jump principal');
  }
  // Revoked stays revoked (writes are refused by the ledger). Otherwise keep it alive while it is used.
  if (!row.revoked_at && row.expires_at !== null && new Date(row.expires_at).getTime() - Date.now() < RENEW_BEFORE_MS) {
    const expires = new Date(Date.now() + LIFETIME_MS).toISOString();
    await client.from('agent_grants').update({ expires_at: expires }).eq('id', row.id).is('revoked_at', null);
    row = { ...row, expires_at: expires };
  }
  void client.from('agent_grants').update({ last_used_at: new Date().toISOString() }).eq('id', row.id).then(() => undefined);
  return toActive(row);
}
