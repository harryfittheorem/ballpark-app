import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { calculatePauseSchedule, parseIsoDate } from '@/lib/owner/membershipLifecycle';

type PauseBody = {
  membershipId?: string;
  pauseStartDate?: string;
  pauseMonths?: number;
  expectedResumeDate?: string;
  reason?: string;
};

export async function POST(req: NextRequest) {
  try {
    const { tenantId, user } = await requireOwnerContext();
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
      .select('id, tenant_id')
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .single();

    if (memErr || !mem) return NextResponse.json({ error: 'Membership not found' }, { status: 404 });

    const { error } = await supabase
      .from('memberships')
      .update({
        status: 'paused',
        pause_start: pauseStartDate,
        pause_end: resolvedResumeDate,
        paused_at: new Date().toISOString(),
      })
      .eq('id', membershipId)
      .eq('tenant_id', tenantId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const durationLabel = resolvedMonths
      ? `${resolvedMonths} ${resolvedMonths === 1 ? 'month' : 'months'}${durationDays != null ? ` (${durationDays} days)` : ''}`
      : null;
    const noteParts = [
      durationLabel ? `Paused for ${durationLabel}` : 'Membership paused',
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
      pause_start: pauseStartDate,
      pause_end: resolvedResumeDate,
      pause_months: resolvedMonths,
      duration_days: durationDays,
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}
