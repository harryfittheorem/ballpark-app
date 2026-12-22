import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { hasAuthorizationHeader, requireOwnerAdmin } from '@/lib/mobileStaffAuth';
import { calculatePauseSchedule, parseIsoDate } from '@/lib/owner/membershipLifecycle';
import { checkPauseRequest, pauseStripeCollection, pauseToday, pauseUpdate, PauseRuleError } from '@/lib/owner/membershipPause';

type PauseBody = {
  membershipId?: string;
  pauseStartDate?: string;
  pauseMonths?: number;
  expectedResumeDate?: string;
  reason?: string;
};

async function onPOST(req: NextRequest) {
  try {
    let tenantId: string;
    let user: { id: string; email?: string };
    if (hasAuthorizationHeader(req)) {
      const auth = await requireOwnerAdmin(req);
      if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
      tenantId = auth.tenantId;
      user = auth.session.user;
    } else {
      ({ tenantId, user } = await requireOwnerContext());
    }
    const userId = user.id;
    const body = await req.json() as PauseBody;
    const { membershipId, pauseStartDate, pauseMonths, expectedResumeDate, reason } = body;

    if (!membershipId || !pauseStartDate) {
      return NextResponse.json({ error: 'membershipId and pauseStartDate required' }, { status: 400 });
    }

    if (!parseIsoDate(pauseStartDate)) {
      return NextResponse.json({ error: 'pauseStartDate must be a valid YYYY-MM-DD date' }, { status: 422 });
    }

    let resolvedResumeDate: string | null = expectedResumeDate ?? null;
    let durationDays: number | null = null;
    let resolvedMonths: number | null = null;

    if (pauseMonths !== undefined) {
      const calc = calculatePauseSchedule(pauseStartDate, pauseMonths);
      if (!calc) {
        return NextResponse.json({ error: 'pauseMonths must be an integer between 1 and 12' }, { status: 422 });
      }
      resolvedMonths = calc.pauseMonths;
      resolvedResumeDate = calc.expectedResumeDate;
      durationDays = calc.durationDays;
    } else if (resolvedResumeDate && !parseIsoDate(resolvedResumeDate)) {
      return NextResponse.json({ error: 'expectedResumeDate must be a valid YYYY-MM-DD date' }, { status: 422 });
    }

    const supabase = createServiceClient();

    const { data: mem, error: memErr } = await supabase
      .from('memberships')
      .select('id, tenant_id, family_id, status, pause_start, pause_end, stripe_subscription_id')
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .single();

    if (memErr || !mem) return NextResponse.json({ error: 'Membership not found' }, { status: 404 });

    // A future start date schedules the pause: access continues until then and
    // the daily job switches the membership to paused on the start date.
    const today = pauseToday();
    let kind: 'immediate' | 'scheduled';
    try {
      kind = checkPauseRequest(mem, pauseStartDate, resolvedResumeDate, today);
    } catch (err) {
      if (err instanceof PauseRuleError) return NextResponse.json({ error: err.message }, { status: err.status });
      throw err;
    }

    const { data: updated, error } = await supabase
      .from('memberships')
      .update(pauseUpdate(kind, pauseStartDate, resolvedResumeDate))
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .select('id');

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!updated?.length) return NextResponse.json({ error: 'The membership changed while pausing; reload and try again.' }, { status: 409 });

    // An immediate pause must stop billing too: void Stripe collection until the
    // resume date. The row is claimed first (so a concurrent change cannot leave
    // Stripe paused on an active membership); if Stripe fails, roll it back.
    // One-time (OTC) memberships have no subscription and skip Stripe.
    if (kind === 'immediate' && mem.stripe_subscription_id) {
      try {
        const stripeKey = process.env.STRIPE_SECRET_KEY;
        if (!stripeKey) throw new Error('Stripe is not configured');
        const connectedAccountId = await connectedAccountFor(supabase, mem.family_id as string | null);
        await pauseStripeCollection({
          subscriptionId: mem.stripe_subscription_id as string,
          secretKey: stripeKey,
          resumeDate: resolvedResumeDate,
          connectedAccountId,
        });
      } catch (stripeErr) {
        const { error: rollbackErr } = await supabase
          .from('memberships')
          .update({ status: 'active', pause_start: mem.pause_start ?? null, pause_end: mem.pause_end ?? null, paused_at: null })
          .eq('id', membershipId)
          .eq('tenant_id', tenantId)
          .eq('status', 'paused');
        const msg = stripeErr instanceof Error ? stripeErr.message : String(stripeErr);
        console.error(`[owner/pause] Stripe pause failed membership=${membershipId}: ${msg}${rollbackErr ? ` (rollback failed: ${rollbackErr.message})` : ''}`);
        return NextResponse.json({
          error: `Could not pause billing in Stripe, so the membership was not paused: ${msg}`,
        }, { status: 502 });
      }
    }

    const durationLabel = resolvedMonths
      ? `${resolvedMonths} ${resolvedMonths === 1 ? 'month' : 'months'}${durationDays != null ? ` (${durationDays} days)` : ''}`
      : null;
    const noteParts = [
      kind === 'scheduled'
        ? (durationLabel ? `Pause scheduled for ${durationLabel}` : 'Pause scheduled')
        : (durationLabel ? `Paused for ${durationLabel}` : 'Membership paused'),
      resolvedResumeDate ? `from ${pauseStartDate} to ${resolvedResumeDate}` : `starting ${pauseStartDate}`,
      reason ? `(reason: ${reason})` : '',
    ].filter(Boolean);

    // Soft-fail: record in membership_admin_events if table exists
    await supabase.from('membership_admin_events').insert({
      membership_id: membershipId,
      tenant_id: tenantId,
      event_type: 'pause',
      note: noteParts.join(' '),
      created_by: user.email ?? userId,
    }).then(null, () => {});

    return NextResponse.json({
      ok: true,
      scheduled: kind === 'scheduled',
      status: kind === 'scheduled' ? 'active' : 'paused',
      pause_start: pauseStartDate,
      pause_end: resolvedResumeDate,
      pause_months: resolvedMonths,
      duration_days: durationDays,
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}

/** The Stripe connected account of the family's home location (null = platform account, as in the daily job). */
async function connectedAccountFor(supabase: ReturnType<typeof createServiceClient>, familyId: string | null): Promise<string | null> {
  if (!familyId) return null;
  const { data: fam, error: famErr } = await supabase.from('families').select('primary_location_id').eq('id', familyId).maybeSingle();
  if (famErr) throw new Error(`Could not load the family: ${famErr.message}`);
  const locationId = (fam as { primary_location_id?: string | null } | null)?.primary_location_id;
  if (!locationId) return null;
  const { data: loc, error: locErr } = await supabase.from('locations').select('stripe_account_id').eq('id', locationId).maybeSingle();
  if (locErr) throw new Error(`Could not load the location: ${locErr.message}`);
  return (loc as { stripe_account_id?: string | null } | null)?.stripe_account_id ?? null;
}

export const POST = ownerRoute(onPOST);
