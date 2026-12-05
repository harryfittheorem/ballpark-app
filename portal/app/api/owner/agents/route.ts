import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createHeaderTokenConnection, grantOwnedBy, listGrantsForUser, publicOrigin, revokeGrant, setStopped } from '@/lib/agent/grants';
import { ALL_GROUPS, isCapabilityGroup, type CapabilityGroup } from '@/lib/agent/scopes';
import { listOperations } from '@/lib/agent/operations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The signed-in person's own agent connections. Optional portal management;
 * the same stop/revoke controls are available to the agent itself.
 */
async function currentUser() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  return user;
}

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const [grants, operations] = await Promise.all([listGrantsForUser(user.id), listOperations(user.id, { limit: 30 })]);
  return NextResponse.json({
    connections: grants.map(g => ({
      id: g.id, label: g.label, client: g.agent_clients?.client_name ?? 'Agent', access: g.capability_groups ?? 'full', limits: g.limits,
      stopped: Boolean(g.stopped_at), revoked: Boolean(g.revoked_at), revoke_reason: g.revoke_reason, expires_at: g.expires_at, last_used_at: g.last_used_at, created_at: g.created_at,
    })),
    operations: operations.operations.map(o => ({ id: o.id, command: o.command, status: o.status, summary: o.summary, error: o.error, connection: o.client_label, created_at: o.created_at, approval: o.reported_approval })),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await request.json().catch(() => null) as { action?: string; grant_id?: string; label?: string; client_name?: string; groups?: unknown; max_amount?: unknown; expires_days?: unknown } | null;
  if (body?.action === 'create_header_token') return createHeaderToken(request, body);
  const grantId = typeof body?.grant_id === 'string' ? body.grant_id : '';
  if (!(await grantOwnedBy(grantId, user.id))) return NextResponse.json({ error: 'Connection not found.' }, { status: 404 });
  switch (body?.action) {
    case 'revoke': await revokeGrant(grantId, user.id, 'revoked in Clubhouse'); break;
    case 'stop': await setStopped(grantId, user.id, true); break;
    case 'resume': await setStopped(grantId, user.id, false); break;
    default: return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}

const STAFF = new Set(['owner', 'admin', 'coach', 'super_admin']);

/** A connection for clients that only accept a fixed bearer header. Shown once. */
async function createHeaderToken(request: Request, body: { label?: string; client_name?: string; groups?: unknown; max_amount?: unknown; expires_days?: unknown }) {
  const origin = publicOrigin(request);
  const sentOrigin = request.headers.get('origin');
  if (sentOrigin && sentOrigin !== origin) return NextResponse.json({ error: 'Cross-site request refused.' }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: { session } } = await supabase.auth.getSession();
  if (!user || !session) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  let role: string = readAppRole(session);
  if (role === 'parent' && typeof user.app_metadata?.app_role === 'string') role = user.app_metadata.app_role;
  if (!STAFF.has(role)) return NextResponse.json({ error: 'Only staff accounts can connect agents.' }, { status: 403 });
  let groups: CapabilityGroup[] | null = null;
  if (Array.isArray(body.groups)) {
    groups = body.groups.filter(isCapabilityGroup);
    if (!groups.length) groups = ['read'];
    if (groups.length === ALL_GROUPS.length) groups = null;
  }
  const maxDollars = Number(body.max_amount ?? '');
  const limits = Number.isFinite(maxDollars) && maxDollars > 0 ? { max_amount_cents: Math.round(maxDollars * 100) } : {};
  const days = [7, 30, 90].includes(Number(body.expires_days)) ? Number(body.expires_days) : 30;
  const clientName = (typeof body.client_name === 'string' && body.client_name.trim() ? body.client_name : 'Header-token client').trim().slice(0, 80);
  const label = (typeof body.label === 'string' && body.label.trim() ? body.label : clientName).trim().slice(0, 120);
  const created = await createHeaderTokenConnection({ userId: user.id, tenantId: role === 'super_admin' ? null : readTenantId(session), label, clientName, capabilityGroups: groups, limits, expiresInDays: days, origin });
  return NextResponse.json({ ...created, note: 'Copy this token now; it is not shown again. Anyone holding it acts as you until it expires or you disconnect it.' }, { headers: { 'Cache-Control': 'no-store' } });
}
