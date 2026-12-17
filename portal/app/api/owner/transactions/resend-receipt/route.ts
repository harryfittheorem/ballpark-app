/**
 * POST /api/owner/transactions/resend-receipt
 *
 * Resends a branded email receipt for a recorded payment_events row.
 * Protected with actionGuard (rate limit + per-transaction cooldown + Idempotency-Key).
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { buildEmailSender, sendResendEmail } from '@/lib/email';
import {
  claimIdempotencyKey,
  completeIdempotencyKey,
  consumeActionLimit,
  rateLimitResponse,
  readIdempotencyKey,
  releaseIdempotencyKey,
  withIdempotencyHold,
  type IdempotencyHold,
} from '@/lib/actionGuard';
import { formatCurrency, formatShortTxId, formatTransactionDateTime, toTitleCase } from '@/lib/transactionsTableUtils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handlePost(req: NextRequest, hold: IdempotencyHold) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const tenantId = readTenantId(session);
  if (!tenantId) return NextResponse.json({ error: 'No tenant in session' }, { status: 401 });

  let body: { transactionId?: string; idempotencyKey?: string };
  try {
    body = await req.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const transactionId = body.transactionId?.trim();
  if (!transactionId) {
    return NextResponse.json({ error: 'transactionId is required' }, { status: 422 });
  }

  const rawIdemKey = readIdempotencyKey(req, body);
  const idemKey = rawIdemKey ? `tx-resend-receipt:${tenantId}:${rawIdemKey}` : null;
  if (idemKey) {
    const claim = claimIdempotencyKey(idemKey);
    if (claim.state === 'in_flight') {
      return NextResponse.json({ error: 'Receipt is already being sent. Please wait.' }, { status: 409 });
    }
    if (claim.state === 'replay') {
      return NextResponse.json(claim.responseBody, { status: claim.responseStatus });
    }
    hold.key = idemKey;
  }

  const tenantLimit = consumeActionLimit(`tx-resend-receipt:${tenantId}`, 20, 10 * 60_000);
  if (!tenantLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(tenantLimit, 'Resend receipt');
  }

  const perTxLimit = consumeActionLimit(`tx-resend-receipt:${tenantId}:${transactionId}`, 1, 2 * 60_000);
  if (!perTxLimit.allowed) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return rateLimitResponse(perTxLimit, 'Resend receipt for this transaction');
  }

  const serviceClient = createServiceClient();
  const { data: txRow, error: txErr } = await serviceClient
    .from('payment_events')
    .select(`
      id, family_id, pos_order_id, amount_cents, payment_method, status, created_at, stripe_payment_intent_id, description, customer_name,
      memberships(id, plan_name, kids(first_name, last_name, families(parent_first_name, parent_email, card_brand, card_last4, primary_location_id)))
    `)
    .eq('id', transactionId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (txErr || !txRow) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
  }

  const row = txRow as unknown as {
    id: string; family_id?: string; pos_order_id?: string;
    amount_cents: number;
    payment_method: string | null;
    status: string;
    created_at: string;
    stripe_payment_intent_id?: string | null;
    description?: string | null;
    customer_name?: string | null;
    memberships?: {
      plan_name?: string;
      kids?: {
        first_name?: string;
        last_name?: string | null;
        families?: {
          parent_first_name?: string | null;
          parent_email?: string | null;
          card_brand?: string | null;
          card_last4?: string | null;
          primary_location_id?: string | null;
        } | Array<{
          parent_first_name?: string | null;
          parent_email?: string | null;
          card_brand?: string | null;
          card_last4?: string | null;
          primary_location_id?: string | null;
        }> | null;
      } | Array<{
        first_name?: string;
        last_name?: string | null;
        families?: {
          parent_first_name?: string | null;
          parent_email?: string | null;
          card_brand?: string | null;
          card_last4?: string | null;
          primary_location_id?: string | null;
        } | null;
      }> | null;
    } | null;
  };

  const kidObj = Array.isArray(row.memberships?.kids) ? row.memberships?.kids[0] : row.memberships?.kids;
  const memberFamily = Array.isArray(kidObj?.families) ? kidObj?.families[0] : kidObj?.families;
  const { data: order } = row.pos_order_id ? await serviceClient.from('pos_orders')
    .select('receipt_email, customer_email, family_id, location_id, card_brand, card_last4')
    .eq('id', row.pos_order_id).eq('tenant_id', tenantId).maybeSingle() : { data: null };
  const familyId = order?.family_id ?? row.family_id;
  const { data: family } = familyId && !memberFamily ? await serviceClient.from('families')
    .select('parent_email, primary_location_id').eq('id', familyId).eq('tenant_id', tenantId).maybeSingle() : { data: null };
  const famObj = memberFamily ?? { primary_location_id: order?.location_id ?? family?.primary_location_id,
    card_brand: order?.card_brand, card_last4: order?.card_last4 };
  const recipientEmail = memberFamily?.parent_email?.trim() || order?.customer_email?.trim() || family?.parent_email?.trim() || order?.receipt_email?.trim();

  if (!recipientEmail) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json({ error: 'No parent email address is on file for this transaction.' }, { status: 422 });
  }

  const [{ data: tenantRow }, { data: locationRow }] = await Promise.all([
    serviceClient.from('tenants').select('name').eq('id', tenantId).maybeSingle(),
    famObj?.primary_location_id
      ? serviceClient.from('locations').select('name, email').eq('tenant_id', tenantId).eq('id', famObj.primary_location_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const businessName = (locationRow as { name?: string } | null)?.name
    || (tenantRow as { name?: string } | null)?.name
    || 'Infinite Hitting';
  const replyToEmail = (locationRow as { email?: string | null } | null)?.email ?? null;

  const memberName = toTitleCase(
    kidObj ? [kidObj.first_name, kidObj.last_name].filter(Boolean).join(' ') : row.customer_name || 'Member',
  );
  const pkg = row.memberships?.plan_name || row.description || 'Membership Payment';
  const shortId = formatShortTxId(row.id, row.stripe_payment_intent_id);
  const { datePart, timePart } = formatTransactionDateTime(row.created_at);
  const effectiveAmount = row.status === 'waived' ? 0 : row.amount_cents / 100;
  const cardLine = famObj?.card_brand && famObj?.card_last4
    ? `${toTitleCase(famObj.card_brand)} ···· ${famObj.card_last4}`
    : (row.payment_method ?? 'CARD').toUpperCase();

  if (!process.env.RESEND_API_KEY) {
    const responseBody = { ok: false, emailSent: false, notPerformed: true, error: 'Receipt email is not configured.' };
    if (idemKey) completeIdempotencyKey(idemKey, 503, responseBody);
    return NextResponse.json(responseBody, {status:503});
  }

  const sender = buildEmailSender({ businessName, replyToEmail });
  const html = `
    <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;background:#1C1B1A;color:#FAF6E8;border-radius:10px;padding:32px;">
      <div style="text-align:center;margin-bottom:20px;">
        <span style="font-size:24px;font-weight:900;letter-spacing:2px;color:#F1E5AD;font-family:Oswald,Impact,sans-serif;">${businessName.toUpperCase()}</span>
      </div>
      <h1 style="font-size:20px;font-weight:700;color:#F1E5AD;margin:0 0 8px;">Payment Receipt</h1>
      <p style="color:#B0ABA8;font-size:13px;margin:0 0 20px;">Receipt ${shortId} · ${datePart}${timePart ? ` at ${timePart}` : ''}</p>
      <div style="background:#2D2B2A;border-radius:8px;padding:16px;font-size:13px;line-height:1.8;">
        <div><span style="color:#A8A3A0;">Member:</span> <strong>${memberName}</strong></div>
        <div><span style="color:#A8A3A0;">Package:</span> <strong>${pkg}</strong></div>
        <div><span style="color:#A8A3A0;">Method:</span> <strong>${cardLine}</strong></div>
        <div><span style="color:#A8A3A0;">Status:</span> <strong style="text-transform:capitalize;">${row.status}</strong></div>
        <div style="margin-top:8px;padding-top:8px;border-top:1px solid #3A3836;font-size:16px;">
          <span style="color:#A8A3A0;">Amount:</span> <strong style="color:#F1E5AD;">${formatCurrency(effectiveAmount)}</strong>
        </div>
      </div>
    </div>
  `;

  const sendResult = await sendResendEmail({
    to: recipientEmail,
    subject: `Receipt ${shortId} — ${formatCurrency(effectiveAmount)} (${businessName})`,
    text: `Receipt ${shortId} from ${businessName} for ${memberName} (${pkg}): ${formatCurrency(effectiveAmount)} — Status: ${row.status}.`,
    html,
    ...sender,
  }).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));

  if (!sendResult.ok) {
    if (idemKey) releaseIdempotencyKey(idemKey);
    return NextResponse.json(
      { error: `Failed to send receipt: ${'error' in sendResult ? sendResult.error : 'email delivery failed'}` },
      { status: 502 },
    );
  }

  const receipt_sent_at = new Date().toISOString();
  const { error: stampError } = order ? await serviceClient.from('pos_orders').update({ receipt_sent_at, receipt_email: recipientEmail })
    .eq('id', row.pos_order_id).eq('tenant_id', tenantId) : { error: null };
  const responseBody = { ok: true, emailSent: true, recipientEmail, receipt_sent_at,
    receipt_error: stampError ? 'Receipt sent but timestamp could not be saved.' : null };
  if (idemKey) completeIdempotencyKey(idemKey, 200, responseBody);
  return NextResponse.json(responseBody);
}

export async function POST(req: NextRequest) {
  return withIdempotencyHold((hold) => handlePost(req, hold));
}
