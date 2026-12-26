import { ownerRoute } from '@/lib/owner/scope';
/**
 * Staff replacement of the family's saved card, from the member page.
 *
 * POST /api/owner/memberships/[id]/card — start: returns a SetupIntent secret
 *   for Stripe's own card form.
 * PUT  /api/owner/memberships/[id]/card — confirm: { setup_intent_id }.
 *
 * Auth: owner or admin. Deliberately not exposed to agents (not in
 * lib/agent/dispatch.ts): card entry is a person at a screen.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { execution } from '@/lib/agent/requestScope';
import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { CardError, confirmCardUpdate, loadCardContext, startCardUpdate } from '@/lib/owner/memberCard';
import { billingSafetyEnabled } from '@/lib/stripe/billingSafety';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };
type Staff = { tenantId: string; userId: string; label: string };

const reply = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (status: number, error: string) => reply(status, { ok: false, error });

async function asStaff(req: NextRequest, lookup: UserLookup | undefined, work: (staff: Staff, stripeKey: string) => Promise<Response>) {
  if (execution.getStore()) return fail(403, 'Cards can only be entered by a signed-in person.');
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return fail(auth.status, auth.error);
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return fail(500, 'Stripe not configured');
  try {
    return await work({ tenantId: auth.tenantId, userId: auth.userId, label: auth.session.user.email ?? auth.userId }, stripeKey);
  } catch (error) {
    if (error instanceof CardError) return fail(error.status, error.message);
    console.error('[member-card] unexpected error:', error instanceof Error ? error.message : 'unknown');
    return fail(500, 'Something went wrong while saving the card. Please try again.');
  }
}

async function onPOST(req: NextRequest, { params }: RouteContext, lookup?: UserLookup) {
  const { id } = await params;
  return asStaff(req, lookup, async (staff, stripeKey) => {
    const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY;
    if (!publishableKey) return fail(500, 'Stripe not configured');
    const ctx = await loadCardContext(createServiceClient(), stripeKey, staff.tenantId, id);
    const started = await startCardUpdate(ctx, billingSafetyEnabled(), staff.userId);
    return reply(200, {
      ok: true,
      client_secret: started.clientSecret,
      stripe_account: started.stripeAccount,
      publishable_key: publishableKey,
    });
  });
}

async function onPUT(req: NextRequest, { params }: RouteContext, lookup?: UserLookup) {
  const { id } = await params;
  return asStaff(req, lookup, async (staff, stripeKey) => {
    const body = (await req.json().catch(() => null)) as { setup_intent_id?: unknown } | null;
    if (typeof body?.setup_intent_id !== 'string') return fail(422, 'setup_intent_id required');
    const ctx = await loadCardContext(createServiceClient(), stripeKey, staff.tenantId, id);
    const card = await confirmCardUpdate(ctx, billingSafetyEnabled(), body.setup_intent_id, staff.label);
    console.log(`[member-card] family=${ctx.family.id} by=${staff.userId}`);
    return reply(200, { ok: true, card });
  });
}

export const POST = ownerRoute(onPOST, { ids: { id: 'membership' } });
export const PUT = ownerRoute(onPUT, { ids: { id: 'membership' } });
