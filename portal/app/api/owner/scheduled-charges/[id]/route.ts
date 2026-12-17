/**
 * PATCH /api/owner/scheduled-charges/[id]
 *
 * Owner/admin endpoint to reschedule or cancel a pending deferred or split OTC
 * scheduled charge before its collection date.
 *
 * Body:
 *   { action: 'reschedule', charge_date: 'YYYY-MM-DD' }
 *   or
 *   { action: 'cancel' }
 *
 * Enforces owner/admin role, tenant isolation, pending-only guard, and valid
 * future dates (1–90 days out). Writes a membership_admin_events audit row and
 * sends a confirmation email to the parent.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import { buildEmailSender, sendResendEmail } from '@/lib/email';
import { validateFutureChargeDate } from '@/lib/futureChargeDate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function formatDisplayDate(isoDate: string): string {
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return `${months[m - 1]} ${d}, ${y}`;
}

async function sendScheduledChargeUpdateEmail(opts: {
  toEmail: string;
  parentName: string;
  planName: string;
  amountCents: number;
  action: 'reschedule' | 'cancel';
  oldDate: string;
  newDate?: string;
  businessName: string;
  replyToEmail: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  if (!process.env.RESEND_API_KEY) return { ok: true };

  const amountLabel = `$${(opts.amountCents / 100).toFixed(2)}`;
  const oldDateStr = formatDisplayDate(opts.oldDate);
  const newDateStr = opts.newDate ? formatDisplayDate(opts.newDate) : '';

  const subject = opts.action === 'reschedule'
    ? `Your scheduled payment of ${amountLabel} has been moved to ${newDateStr} — ${opts.planName}`
    : `Your scheduled payment of ${amountLabel} has been cancelled — ${opts.planName}`;

  const text = opts.action === 'reschedule'
    ? [
        `Hi ${opts.parentName},`,
        '',
        `Your scheduled payment of ${amountLabel} for ${opts.planName} has been rescheduled from ${oldDateStr} to ${newDateStr}.`,
        'Your saved card will be charged automatically on the new date.',
        '',
        'Questions? Reply to this email or contact your facility directly.',
      ].join('\n')
    : [
        `Hi ${opts.parentName},`,
        '',
        `Your pending scheduled payment of ${amountLabel} for ${opts.planName} (previously due ${oldDateStr}) has been cancelled. Your card will not be charged for this item.`,
        '',
        'Questions? Reply to this email or contact your facility directly.',
      ].join('\n');

  const html = opts.action === 'reschedule'
    ? `
      <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:32px;">
        <div style="text-align:center;margin-bottom:24px;">
          <span style="font-size:28px;font-weight:900;letter-spacing:3px;color:#F1E5AD;font-family:Oswald,Impact,sans-serif;">BALLPARK</span>
        </div>
        <h1 style="font-size:20px;font-weight:700;color:#F1E5AD;margin:0 0 8px;">Scheduled Payment Moved</h1>
        <p style="color:#B0ABA8;margin:0 0 20px;">Hi ${opts.parentName}, your upcoming payment for <strong style="color:#FAF6E8;">${opts.planName}</strong> has been moved to a new date.</p>
        <div style="background:#2D2B2A;border-radius:8px;padding:16px;margin-bottom:16px;">
          <div style="margin-bottom:10px;">
            <span style="color:#A8A3A0;font-size:12px;">AMOUNT</span><br/>
            <strong style="font-size:18px;color:#F1E5AD;">${amountLabel}</strong>
          </div>
          <div style="margin-bottom:10px;">
            <span style="color:#A8A3A0;font-size:12px;">PREVIOUS DATE</span><br/>
            <span style="font-size:14px;color:#A8A3A0;text-decoration:line-through;">${oldDateStr}</span>
          </div>
          <div>
            <span style="color:#A8A3A0;font-size:12px;">NEW CHARGE DATE</span><br/>
            <strong style="font-size:15px;color:#FAF6E8;">${newDateStr}</strong>
          </div>
        </div>
        <p style="color:#B0ABA8;font-size:13px;margin:0 0 16px;">Your saved payment card will be charged automatically on ${newDateStr}. Questions? Reply to this email or contact your facility directly.</p>
        <p style="color:#A8A3A0;font-size:11px;margin:24px 0 0;text-align:center;">${opts.businessName}</p>
      </div>`
    : `
      <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:32px;">
        <div style="text-align:center;margin-bottom:24px;">
          <span style="font-size:28px;font-weight:900;letter-spacing:3px;color:#F1E5AD;font-family:Oswald,Impact,sans-serif;">BALLPARK</span>
        </div>
        <h1 style="font-size:20px;font-weight:700;color:#F1E5AD;margin:0 0 8px;">Scheduled Payment Cancelled</h1>
        <p style="color:#B0ABA8;margin:0 0 20px;">Hi ${opts.parentName}, your pending scheduled payment of <strong style="color:#FAF6E8;">${amountLabel}</strong> for <strong style="color:#FAF6E8;">${opts.planName}</strong> (previously scheduled for ${oldDateStr}) has been cancelled.</p>
        <p style="color:#B0ABA8;font-size:13px;margin:0 0 16px;">Your card will not be charged for this item. Questions? Reply to this email or contact your facility directly.</p>
        <p style="color:#A8A3A0;font-size:11px;margin:24px 0 0;text-align:center;">${opts.businessName}</p>
      </div>`;

  const sender = buildEmailSender({ businessName: opts.businessName, replyToEmail: opts.replyToEmail });
  return sendResendEmail({
    to: opts.toEmail,
    subject,
    text,
    html,
    ...sender,
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: chargeId } = await params;
  if (!chargeId || !/^[0-9a-f-]{36}$/i.test(chargeId)) {
    return err(400, 'Invalid scheduled charge ID');
  }

  const userClient = await createClient();
  const { data: { session } } = await userClient.auth.getSession();
  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');

  const tenantId = readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  let body: { action?: unknown; charge_date?: unknown };
  try {
    body = await req.json() as typeof body;
  } catch {
    return err(400, 'Invalid JSON body');
  }

  const rawAction = typeof body.action === 'string'
    ? body.action
    : body.charge_date !== undefined
    ? 'reschedule'
    : '';

  if (rawAction !== 'reschedule' && rawAction !== 'cancel') {
    return err(422, 'action must be "reschedule" or "cancel"');
  }

  let validatedNewDate: string | null = null;
  if (rawAction === 'reschedule') {
    const dateCheck = validateFutureChargeDate(body.charge_date, { label: 'Charge date' });
    if (!dateCheck.ok) return err(422, dateCheck.error);
    validatedNewDate = dateCheck.dateStr;
  }

  const supabase = createServiceClient();

  const { data: charge, error: fetchErr } = await supabase
    .from('scheduled_charges')
    .select(`
      id, tenant_id, family_id, membership_id, amount_cents, charge_date, status,
      memberships!inner(id, plan_name),
      families!inner(id, parent_first_name, parent_last_name, parent_email, primary_location_id),
      tenants!inner(id, name)
    `)
    .eq('id', chargeId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (fetchErr) {
    console.error('[scheduled-charges/PATCH] lookup error:', fetchErr.message);
    return err(500, 'Could not load scheduled charge');
  }
  if (!charge) {
    return err(404, 'Scheduled charge not found');
  }
  if (charge.status !== 'pending') {
    return err(409, `Cannot modify a scheduled charge with status "${charge.status}". Only pending charges can be changed.`);
  }

  if (rawAction === 'reschedule') {
    // Moving a charge commits that amount to a new date; an agent connection's limit applies.
    const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), charge.amount_cents);
    if (ceilingRefusal) return err(403, ceilingRefusal.replace('Nothing was charged.', 'The charge was not moved.'));
  }

  const oldDate = charge.charge_date as string;
  if (rawAction === 'reschedule' && validatedNewDate === oldDate) {
    return err(422, 'New charge date must be different from the current scheduled date');
  }

  const nowIso = new Date().toISOString();
  const updatePayload = rawAction === 'reschedule'
    ? { charge_date: validatedNewDate!, updated_at: nowIso }
    : { status: 'cancelled', updated_at: nowIso };

  const { data: updated, error: updateErr } = await supabase
    .from('scheduled_charges')
    .update(updatePayload)
    .eq('id', chargeId)
    .eq('tenant_id', tenantId)
    .eq('status', 'pending')
    .select('id, amount_cents, charge_date, status, failure_reason')
    .maybeSingle();

  if (updateErr) {
    console.error('[scheduled-charges/PATCH] update error:', updateErr.message);
    return err(500, `Could not update scheduled charge: ${updateErr.message}`);
  }
  if (!updated) {
    return err(409, 'Scheduled charge is no longer pending');
  }

  const amountDollars = `$${((charge.amount_cents as number) / 100).toFixed(2)}`;
  const auditEventType = rawAction === 'reschedule'
    ? 'scheduled_charge_rescheduled'
    : 'scheduled_charge_cancelled';
  const auditNote = rawAction === 'reschedule'
    ? `Rescheduled ${amountDollars} scheduled charge from ${oldDate} to ${validatedNewDate}.`
    : `Cancelled pending ${amountDollars} scheduled charge (was due ${oldDate}).`;

  const { error: auditErr } = await supabase
    .from('membership_admin_events')
    .insert({
      tenant_id: tenantId,
      membership_id: charge.membership_id as string,
      event_type: auditEventType,
      note: auditNote,
      created_by: session.user.email ?? session.user.id,
    });

  if (auditErr) {
    console.error('[scheduled-charges/PATCH] audit insert failed:', auditErr.message);
  }

  const fam = charge.families as unknown as {
    id: string;
    parent_first_name: string;
    parent_last_name: string | null;
    parent_email: string;
    primary_location_id: string | null;
  };
  const mem = charge.memberships as unknown as { id: string; plan_name: string };
  const tenant = charge.tenants as unknown as { id: string; name: string };

  let locationReplyToEmail: string | null = null;
  if (fam.primary_location_id) {
    const { data: loc } = await supabase
      .from('locations')
      .select('email')
      .eq('id', fam.primary_location_id)
      .maybeSingle();
    locationReplyToEmail = (loc as { email?: string | null } | null)?.email ?? null;
  }

  if (fam.parent_email) {
    const emailResult = await sendScheduledChargeUpdateEmail({
      toEmail: fam.parent_email,
      parentName: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' ') || 'there',
      planName: mem.plan_name,
      amountCents: charge.amount_cents as number,
      action: rawAction,
      oldDate,
      newDate: validatedNewDate ?? undefined,
      businessName: tenant?.name ?? 'Your facility',
      replyToEmail: locationReplyToEmail,
    }).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));

    if (!emailResult.ok) {
      console.warn(`[scheduled-charges/PATCH] confirmation email failed for ${fam.parent_email}: ${emailResult.error}`);
    }
  }

  console.log(`[scheduled-charges/PATCH] id=${chargeId} action=${rawAction} old_date=${oldDate} new_date=${validatedNewDate ?? 'n/a'} tenant=${tenantId}`);

  return NextResponse.json({
    ok: true,
    action: rawAction,
    charge: {
      id: updated.id as string,
      amount_cents: updated.amount_cents as number,
      charge_date: updated.charge_date as string,
      status: updated.status as 'pending' | 'paid' | 'failed' | 'cancelled',
      failure_reason: (updated.failure_reason as string | null) ?? null,
    },
  });
}
