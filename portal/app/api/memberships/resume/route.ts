import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/memberships/resume
 *
 * Portal proxy to the resume-membership Edge Function.
 * Auth + tenant isolation enforced inside the Edge Function via JWT.
 *
 * A membership that is still active with a scheduled pause has that pause
 * cancelled here (dates cleared, stays active) — no Stripe change is needed
 * because collection is only paused when the pause actually starts.
 *
 * Body: { membership_id: string }
 * Returns: { ok: true, status: 'active', cancelled_scheduled_pause?: true }
 */

import { type NextRequest, NextResponse } from 'next/server';
import { authenticateStaffRequest, hasAuthorizationHeader } from '@/lib/mobileStaffAuth';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { CANCEL_SCHEDULED_PAUSE, hasPendingPause } from '@/lib/owner/membershipPause';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

async function onPOST(req: NextRequest) {
  // Both paths verify the access token with Supabase Auth, so the role and
  // tenant claims read from that same token below are trustworthy.
  let user;
  let session;
  if (hasAuthorizationHeader(req)) {
    session = await authenticateStaffRequest(req);
    user = session?.user ?? null;
  } else {
    ({ user, session } = await getRequestAuth());
  }
  if (!user || !session || session.user?.id !== user.id) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return clientErr(403, 'Forbidden');

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return clientErr(500, 'NEXT_PUBLIC_SUPABASE_URL not configured');

  const body = await req.json().catch(() => ({})) as { membership_id?: string };
  if (!body.membership_id) return clientErr(400, 'membership_id is required');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) return clientErr(403, 'Forbidden');
  const db = createServiceClient();
  const { data: mem, error: memErr } = await db.from('memberships')
    .select('id, status, pause_start, pause_end')
    .eq('id', body.membership_id).eq('tenant_id', tenantId).maybeSingle();
  if (memErr) return clientErr(500, memErr.message);
  if (!mem) return clientErr(404, 'Membership not found');

  if (hasPendingPause(mem)) {
    const { data: cleared, error: clearErr } = await db.from('memberships')
      .update(CANCEL_SCHEDULED_PAUSE)
      .eq('id', mem.id).eq('tenant_id', tenantId).eq('status', 'active')
      .select('id');
    if (clearErr) return clientErr(500, clearErr.message);
    if (!cleared?.length) return clientErr(409, 'The membership changed while resuming; reload and try again.');
    await db.from('membership_admin_events').insert({
      membership_id: mem.id,
      tenant_id: tenantId,
      event_type: 'resume',
      note: `Scheduled pause cancelled (was ${mem.pause_start}${mem.pause_end ? ` to ${mem.pause_end}` : ''})`,
      created_by: user.email ?? user.id,
    }).then(null, () => {});
    return NextResponse.json({ ok: true, status: 'active', cancelled_scheduled_pause: true });
  }

  try {
    const fnRes = await fetch(`${supabaseUrl}/functions/v1/resume-membership`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ membership_id: body.membership_id }),
    });

    const data = await fnRes.json() as {
      ok?: boolean;
      error?: { message?: string; code?: string };
    };

    if (!fnRes.ok || !data.ok) {
      const msg = typeof data.error === 'object'
        ? data.error?.message ?? `Error ${fnRes.status}`
        : String(data.error ?? `Error ${fnRes.status}`);
      return clientErr(fnRes.status >= 400 && fnRes.status < 500 ? fnRes.status : 500, msg);
    }

    await db.from('membership_admin_events').insert({
      membership_id: mem.id,
      tenant_id: tenantId,
      event_type: 'resume',
      note: mem.pause_end
        ? `Membership resumed early (was paused until ${mem.pause_end}) · By ${user.email ?? user.id}`
        : `Membership resumed · By ${user.email ?? user.id}`,
      created_by: user.email ?? user.id,
    }).then(null, () => {});

    return NextResponse.json({ ...data, status: 'active' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[memberships/resume] proxy error:', msg);
    return clientErr(500, msg);
  }
}

export const POST = ownerRoute(onPOST);
