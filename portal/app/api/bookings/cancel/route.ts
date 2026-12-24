import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/bookings/cancel
 *
 * Staff cancel. `cancelled_by: 'gym'` returns the session credit whatever the
 * notice; `'member'` (the default) returns it only before the cancellation cut-off.
 *
 * Auth: owner or admin role required.
 *
 * Request body:
 *   { booking_id: string, reason?: string, cancelled_by?: 'gym' | 'member' }
 *
 * Returns:
 *   { ok: true }
 *   { error: string }
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { readAppRole } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

async function onPOST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return clientErr(403, 'Forbidden');

  const body = await req.json().catch(() => ({})) as {
    booking_id?: string;
    reason?: string;
    cancelled_by?: string;
  };
  if (!body.booking_id) return clientErr(400, 'booking_id is required');
  if (body.cancelled_by !== undefined && body.cancelled_by !== 'gym' && body.cancelled_by !== 'member') {
    return clientErr(400, "cancelled_by must be 'gym' or 'member'");
  }
  const byGym = body.cancelled_by === 'gym';

  const { data, error } = await (
    supabase as unknown as import('@supabase/supabase-js').SupabaseClient
  ).rpc(byGym ? 'cancel_booking_by_gym' : 'cancel_booking', {
    p_booking_id: body.booking_id,
    p_reason: body.reason ?? null,
    ...(byGym ? {} : { p_override: true }),
  });

  if (error) {
    console.error('[bookings/cancel] RPC error:', error.message);
    return clientErr(500, error.message);
  }

  const result = data as { ok?: boolean; credit_restored?: boolean; sessions_remaining?: number; code?: string; message?: string };
  if (result.code && result.code !== undefined) {
    return clientErr(400, result.message ?? result.code);
  }

  if (!result.ok) return clientErr(500, 'Cancellation was not confirmed.');
  return NextResponse.json({ ok: true, credit_restored: result.credit_restored === true,
    sessionsRemaining: result.credit_restored ? result.sessions_remaining ?? null : null,
    ...(result.credit_restored === undefined ? { warning: 'Credit outcome unavailable; check the original pack.' } : {}) });
}

export const POST = ownerRoute(onPOST);
