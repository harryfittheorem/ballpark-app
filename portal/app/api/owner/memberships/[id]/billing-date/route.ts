import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/owner/memberships/[id]/billing-date
 *
 * Staff action: change a member's recurring billing date, either permanently
 * or for the next payment only.
 *
 * Body: {
 *   new_anchor_day: number   (1–28)
 *   change_type: 'permanent' | 'one_time'
 * }
 *
 * Permanent: updates Stripe subscription's billing_cycle_anchor to next
 * occurrence of the chosen day (proration_behavior=none), updates
 * memberships.billing_anchor_day, inserts audit row, sends parent email.
 *
 * One-time: sets trial_end on the subscription to the next occurrence of the
 * chosen day (defers the next invoice to that date), preserves original
 * billing_anchor_day in DB, inserts audit row. The stripe-webhook
 * invoice.payment_succeeded handler automatically reverts billing_cycle_anchor
 * back to the original anchor after that invoice clears.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail, type EmailTheme } from '@/lib/email';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STRIPE_API_VERSION = '2024-06-20';

function clientErr(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function encodeForm(obj: Record<string, string | number>): string {
  return Object.entries(obj)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

async function stripePatch(
  path: string,
  secretKey: string,
  params: Record<string, string | number>,
  connectedAccountId: string | null,
): Promise<Record<string, unknown>> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': STRIPE_API_VERSION,
      ...(connectedAccountId ? { 'Stripe-Account': connectedAccountId } : {}),
    },
    body: encodeForm(params),
  });
  const data = await res.json() as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { message?: string } | undefined;
    throw new Error(err?.message ?? `Stripe error ${res.status}`);
  }
  return data;
}

function nextOccurrenceTimestamp(day: number): { ts: number; date: Date } {
  const now = new Date();
  const candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, 0, 0, 0));
  if (candidate.getTime() <= now.getTime()) {
    candidate.setUTCMonth(candidate.getUTCMonth() + 1);
  }
  return { ts: Math.floor(candidate.getTime() / 1000), date: candidate };
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}

function formatDate(d: Date): string {
  const months = ['January','February','March','April','May','June',
                  'July','August','September','October','November','December'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

async function sendBillingDateEmail(opts: {
  toEmail: string;
  parentName: string;
  planName: string;
  changeType: 'permanent' | 'one_time';
  newDay: number;
  oldDay: number;
  effectiveDate: Date;
  businessName: string;
  replyToEmail: string | null;
  theme?: EmailTheme | null;
  logoUrl?: string | null;
  locationName?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const { toEmail, parentName, planName, changeType, newDay, oldDay, effectiveDate, businessName, replyToEmail } = opts;
  const newDayOrdinal = ordinal(newDay);
  const oldDayOrdinal = ordinal(oldDay);
  const effectiveDateStr = formatDate(effectiveDate);

  const subject = changeType === 'permanent'
    ? `Your billing date has been updated — ${planName}`
    : `Your next payment date has been moved — ${planName}`;

  const bodyText = changeType === 'permanent'
    ? [
        `Hi ${parentName},`,
        '',
        `Your billing date for ${planName} has been updated to the ${newDayOrdinal} of each month.`,
        `This change takes effect with your next billing on ${effectiveDateStr}.`,
        '',
        'Questions? Contact your facility directly.',
      ].join('\n')
    : [
        `Hi ${parentName},`,
        '',
        `Your next payment for ${planName} has been moved to ${effectiveDateStr}.`,
        `Future payments will continue on the ${oldDayOrdinal} of each month as normal.`,
        '',
        'Questions? Contact your facility directly.',
      ].join('\n');

  const bodyHtml = changeType === 'permanent'
    ? renderEmailLayout({
        theme: opts.theme,
        businessName,
        logoUrl: opts.logoUrl,
        locationName: opts.locationName,
        eyebrow: 'Billing Update',
        heading: 'Billing date updated',
        paragraphs: [
          `Hi ${parentName},`,
          `Your billing date for ${planName} has been updated to the ${newDayOrdinal} of each month.`,
          `This change takes effect with your next billing on ${effectiveDateStr}.`,
        ],
        details: [
          { label: 'Plan', value: planName },
          { label: 'New Monthly Billing Day', value: `${newDayOrdinal} of each month`, tone: 'accent' },
          { label: 'Next Billing Date', value: effectiveDateStr, emphasize: true },
        ],
        footerNote: `Questions? Reply to this email or contact ${businessName} directly.`,
      })
    : renderEmailLayout({
        theme: opts.theme,
        businessName,
        logoUrl: opts.logoUrl,
        locationName: opts.locationName,
        eyebrow: 'Billing Update',
        heading: 'Next payment date moved',
        paragraphs: [
          `Hi ${parentName},`,
          `Your next payment for ${planName} has been moved to ${effectiveDateStr}.`,
          `Future payments will continue on the ${oldDayOrdinal} of each month as normal.`,
        ],
        details: [
          { label: 'Plan', value: planName },
          { label: 'Moved Next Payment', value: effectiveDateStr, emphasize: true, tone: 'accent' },
          { label: 'Regular Billing Day', value: `${oldDayOrdinal} of each month` },
        ],
        footerNote: `Questions? Reply to this email or contact ${businessName} directly.`,
      });

  const sender = buildEmailSender({ businessName, replyToEmail });
  return sendResendEmail({
    to: toEmail,
    subject,
    text: bodyText,
    html: bodyHtml,
    ...sender,
  });
}

async function onPOST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: membershipId } = await params;
  if (!membershipId) return clientErr(400, 'Missing membership id');

  const phone = req.headers.get('authorization') != null
    ? await (await import('@/lib/phoneStaff')).phoneStaff(req)
    : null;
  const userClient = phone?.client ?? await createClient();
  const session = phone ? phone.session : (await userClient.auth.getSession()).data.session;
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return clientErr(403, 'Forbidden');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session) ?? process.env.PORTAL_TENANT_ID ?? '';
  if (!tenantId) return clientErr(403, 'No tenant in token — re-authenticate');

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return clientErr(500, 'Stripe not configured');

  const body = await req.json().catch(() => ({})) as {
    new_anchor_day?: unknown;
    change_type?: unknown;
  };

  const newAnchorDay = typeof body.new_anchor_day === 'number' ? Math.round(body.new_anchor_day) : NaN;
  const changeType = body.change_type as string | undefined;

  if (isNaN(newAnchorDay) || newAnchorDay < 1 || newAnchorDay > 28) {
    return clientErr(422, 'new_anchor_day must be an integer between 1 and 28');
  }
  if (changeType !== 'permanent' && changeType !== 'one_time') {
    return clientErr(422, 'change_type must be "permanent" or "one_time"');
  }

  const supabase = createServiceClient();

  const { data: mem, error: memErr } = await supabase
    .from('memberships')
    .select(`
      id, plan_name, plan_type, status, billing_anchor_day,
      stripe_subscription_id, tenant_id, family_id,
      families!inner(
        id, stripe_connected_customer_id, primary_location_id,
        parent_first_name, parent_last_name, parent_email
      ),
      tenants!inner(id, name)
    `)
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .single();

  if (memErr || !mem) {
    return clientErr(404, 'Membership not found or access denied');
  }

  if (mem.plan_type !== 'eft') {
    return clientErr(422, 'Billing date changes only apply to EFT (recurring) memberships');
  }
  if (!mem.stripe_subscription_id) {
    return clientErr(422, 'No active Stripe subscription linked to this membership');
  }

  const fam = mem.families as unknown as {
    id: string;
    stripe_connected_customer_id: string | null;
    primary_location_id: string;
    parent_first_name: string;
    parent_last_name: string | null;
    parent_email: string;
  };

  const { data: location, error: locErr } = await supabase
    .from('locations')
    .select('stripe_account_id, name, email')
    .eq('id', fam.primary_location_id)
    .single();

  if (locErr || !location?.stripe_account_id) {
    return clientErr(422, 'Location Stripe account not configured');
  }

  const tenant = mem.tenants as unknown as { id: string; name: string };

  const connectedAccountId = location.stripe_account_id as string;
  const oldAnchorDay = (mem.billing_anchor_day as number | null) ?? 1;
  const patchSubscription = async (params: Record<string, string | number>) => {
    try {
      await stripePatch(`subscriptions/${mem.stripe_subscription_id}`, stripeKey, params, null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/no such subscription/i.test(message)) throw error;
      await stripePatch(`subscriptions/${mem.stripe_subscription_id}`, stripeKey, params, connectedAccountId);
    }
  };

  const { ts: anchorTs, date: effectiveDate } = nextOccurrenceTimestamp(newAnchorDay);

  try {
    if (changeType === 'permanent') {
      // Stripe's subscription-update endpoint only accepts billing_cycle_anchor
      // values of 'now' or 'unchanged' — an arbitrary future timestamp is
      // rejected. To move the anchor to a future date, defer the next invoice
      // via trial_end (same mechanism as the one-time path); once that invoice
      // is billed, Stripe recalculates subsequent cycles from that date, so
      // the shift is effectively permanent since we never revert it.
      await patchSubscription({ trial_end: anchorTs });

      await supabase
        .from('memberships')
        .update({
          billing_anchor_day: newAnchorDay,
          next_billing_at: effectiveDate.toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', membershipId)
        .eq('tenant_id', tenantId);

    } else {
      await patchSubscription({ trial_end: anchorTs });

      await supabase
        .from('memberships')
        .update({
          next_billing_at: effectiveDate.toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', membershipId)
        .eq('tenant_id', tenantId);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[billing-date] Stripe error:', msg);
    return clientErr(502, msg);
  }

  const { error: auditErr } = await supabase
    .from('membership_billing_date_changes')
    .insert({
      membership_id: membershipId,
      changed_by_user_id: session.user.id,
      old_anchor_day: oldAnchorDay,
      new_anchor_day: newAnchorDay,
      change_type: changeType,
      effective_date: effectiveDate.toISOString().slice(0, 10),
    });

  if (auditErr) {
    console.error('[billing-date] audit insert failed:', auditErr.message);
    return clientErr(500, `Billing date was updated on Stripe but audit log failed to save: ${auditErr.message}`);
  }

  if (fam.parent_email) {
    const branding = await resolveEmailBranding(supabase, {
      tenantId,
      locationId: fam.primary_location_id,
      businessNameOverride: tenant?.name ?? 'Your facility',
      replyToEmailOverride: (location.email as string | null) ?? null,
    });
    const emailResult = await sendBillingDateEmail({
      toEmail: fam.parent_email,
      parentName: [fam.parent_first_name, fam.parent_last_name].filter(Boolean).join(' ') || 'there',
      planName: mem.plan_name,
      changeType,
      newDay: newAnchorDay,
      oldDay: oldAnchorDay,
      effectiveDate,
      businessName: branding.businessName,
      replyToEmail: (location.email as string | null) ?? null,
      theme: branding.theme,
      logoUrl: branding.logoUrl,
      locationName: (location.name as string | null) ?? branding.locationName,
    }).catch(err => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));

    if (!emailResult.ok) {
      console.error(`[billing-date] email failed to send to ${fam.parent_email}: ${emailResult.error}`);
    }
  }

  console.log(`[billing-date] membership=${membershipId} change_type=${changeType} new_day=${newAnchorDay} old_day=${oldAnchorDay} effective=${effectiveDate.toISOString()}`);

  return NextResponse.json({
    ok: true,
    change_type: changeType,
    new_anchor_day: newAnchorDay,
    old_anchor_day: oldAnchorDay,
    effective_date: effectiveDate.toISOString().slice(0, 10),
    next_billing_at: effectiveDate.toISOString(),
  });
}

export const POST = ownerRoute(onPOST, { ids: { id: 'membership' } });
