import { ownerRoute } from '@/lib/owner/scope';
import { type NextRequest, NextResponse } from 'next/server';

import { enrollmentError, membershipRequest, mobileStaff } from '@/lib/mobileEnrollment';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Records a desk settlement after staff enrollment.
 * cash activates the membership and writes a cash payment_events row.
 * later leaves the membership pending and writes nothing to the ledger.
 */
async function onPOST(req: NextRequest) {
  const staff = await mobileStaff(req);
  if (staff instanceof NextResponse) return staff;
  const body = await req.json().catch(() => null) as {
    membership_id?: string;
    family_id?: string;
    method?: 'cash' | 'later';
    amount_cents?: number;
  } | null;
  if (!body?.membership_id || !body.family_id || (body.method !== 'cash' && body.method !== 'later')) {
    return enrollmentError(422, 'membership_id, family_id, and method are required.');
  }
  const context = await membershipRequest(staff, body.membership_id);
  if (!context) return enrollmentError(404, 'Enrollment not found');
  if (context.membership.family_id !== body.family_id) {
    return enrollmentError(403, 'Family does not match enrollment');
  }
  if (body.method === 'later') {
    return NextResponse.json({
      ok: true,
      activated: false,
      membership_status: context.membership.status,
      message: 'Charge later. Nothing was taken today.',
    });
  }

  const amount = Number.isInteger(body.amount_cents) ? Number(body.amount_cents) : 0;
  if (amount <= 0) return enrollmentError(422, 'Cash amount must be greater than zero.');

  const { error: payErr } = await staff.service.from('payment_events').insert({
    tenant_id: staff.tenantId,
    family_id: body.family_id,
    membership_id: body.membership_id,
    amount_cents: amount,
    status: 'paid',
    payment_method: 'cash',
    revenue_category: 'membership',
    description: 'Desk cash enrollment',
  });
  if (payErr) return enrollmentError(500, payErr.message);

  const { error: activateErr } = await staff.service.from('memberships')
    .update({ status: 'active', updated_at: new Date().toISOString() })
    .eq('id', body.membership_id)
    .eq('tenant_id', staff.tenantId);
  if (activateErr) return enrollmentError(500, 'Cash was recorded but the membership could not be activated.');

  return NextResponse.json({
    ok: true,
    activated: true,
    membership_status: 'active',
    message: 'Cash recorded. Membership is active.',
  });
}

export const POST = ownerRoute(onPOST);
