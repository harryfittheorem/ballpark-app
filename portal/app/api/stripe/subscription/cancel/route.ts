import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/stripe/subscription/cancel
 *
 * Thin portal proxy to the stripe-cancel-subscription Edge Function.
 * Auth + tenant isolation are enforced inside the Edge Function via JWT.
 * All Stripe logic (cancel_at, immediate cancel, resource_missing cleanup, DB update)
 * lives exclusively in the Edge Function — a single cancellation implementation.
 *
 * Request body:
 *   { membership_id: string, cancel_date?: string, immediate?: boolean }
 *
 * Returns:
 *   { ok: true, cancel_at_period_end: boolean, cancel_at?: string, cancel_effective_at?: string, cancelled_immediately?: boolean }
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { parseIsoDate } from '@/lib/owner/membershipLifecycle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

async function onPOST(req: NextRequest) {
  let supabase;
  let session;
  if (req.headers.get('authorization') != null) {
    ({ supabase, session } = await enrollmentAuth(req));
  } else {
    supabase = await createClient();
    ({ data: { session } } = await supabase.auth.getSession());
  }

  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return clientErr(403, 'Forbidden');

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return clientErr(500, 'NEXT_PUBLIC_SUPABASE_URL not configured');

  const body = await req.json().catch(() => ({})) as {
    membership_id?: string;
    cancel_date?: string;
    immediate?: boolean;
  };
  if (!body.membership_id) return clientErr(400, 'membership_id is required');

  if (body.cancel_date !== undefined) {
    if (typeof body.cancel_date !== 'string' || !parseIsoDate(body.cancel_date)) {
      return clientErr(422, 'cancel_date must be a valid YYYY-MM-DD date');
    }
  }

  const tenant = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenant) return clientErr(403, 'No tenant in session');
  if (body.immediate !== true) {
    const { data: membership, error } = await supabase.from('memberships').select('plan_type, stripe_subscription_id')
      .eq('tenant_id', tenant).eq('id', body.membership_id).maybeSingle();
    if (error || !membership) return clientErr(404, 'Membership not found');
    const refuse = (error: string) => NextResponse.json({ ok: false, error, notPerformed: true }, { status: 422 });
    if (membership.plan_type === 'otc') return refuse('OTC packs can only be cancelled immediately; pass immediate: true to cancel now');
    if (!body.cancel_date && !membership.stripe_subscription_id) return refuse('No billing period found. Specify a future cancel_date.');
    if (body.cancel_date && Date.parse(`${body.cancel_date}T23:59:59Z`) <= Date.now()) return refuse('Choose a future cancellation date.');
    body.immediate = false;
  }

  // Proxy to the stripe-cancel-subscription Edge Function.
  // The Edge Function enforces role + tenant isolation from the caller's JWT,
  // handles the no-subscription case, calls Stripe with the correct
  // connected-account header, and cleans up on resource_missing.
  try {
    const payload: Record<string, unknown> = { membership_id: body.membership_id };
    if (body.cancel_date) payload.cancel_date = body.cancel_date;
    if (typeof body.immediate === 'boolean') payload.immediate = body.immediate;

    const fnRes = await fetch(`${supabaseUrl}/functions/v1/stripe-cancel-subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(payload),
    });

    const data = await fnRes.json() as {
      ok?: boolean;
      cancel_at_period_end?: boolean;
      cancel_at?: string;
      cancel_effective_at?: string;
      cancelled_immediately?: boolean;
      error?: { message?: string; code?: string };
    };

    if (!fnRes.ok || !data.ok) {
      const msg = typeof data.error === 'object'
        ? data.error?.message ?? `Error ${fnRes.status}`
        : String(data.error ?? `Error ${fnRes.status}`);
      if (fnRes.status === 422) return NextResponse.json({ok:false,notPerformed:true,error:msg},{status:422});
      return clientErr(fnRes.status >= 400 && fnRes.status < 500 ? fnRes.status : 500, msg);
    }

    return NextResponse.json(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[stripe/subscription/cancel] proxy error:', msg);
    return clientErr(500, msg);
  }
}

export const POST = ownerRoute(onPOST);
