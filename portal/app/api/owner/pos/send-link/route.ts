import { ownerRoute } from '@/lib/owner/scope';
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import { formatPosOrderSummary } from '@/lib/pos/calculations';
import { posError as err, saleFailure } from '@/lib/pos/route';
import {
  claimPart, loadOrder, loadPosLocation, openSale, saleResponse, saleSummary, savePartStripe, stripeClient, syncPart,
  STRIPE_VERSION, type SaleBody, type SaleContext,
} from '@/lib/pos/sale';
import {
  buildStatementDescriptorSuffix,
  calculateOneOffApplicationFeeCents,
  loadTenantProcessingFeeConfig,
} from '@/lib/stripe/processingFees';
import { platformCustomerId, type StripeGet } from '@/lib/pos/savedCard';
import { buildEmailSender, renderEmailLayout, resolveEmailBranding, sendResendEmail } from '@/lib/email';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SendPosLinkBody = SaleBody;

function formatDollars(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function resolveBaseUrl(req: NextRequest): string {
  const configured = (process.env.NEXT_PUBLIC_PORTAL_URL ?? process.env.NEXT_PUBLIC_SITE_URL)?.replace(/\/$/, '');
  if (configured) return configured;
  const proto = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '') ?? 'https';
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  return `${proto}://${host}`;
}

/**
 * POST /api/owner/pos/send-link
 * Creates a Stripe Checkout payment link scoped to the current POS cart total
 * (or a partial split-pay card leg) for ANY active member or walk-in customer.
 * Emails the link when a recipient email is available and always returns the
 * shareable `payment_url`.
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    return err(500, 'Stripe is not configured on this server.');
  }

  let body: SendPosLinkBody;
  try {
    body = (await req.json()) as SendPosLinkBody;
  } catch {
    return err(400, 'Invalid JSON body');
  }

  if (!Array.isArray(body.items) || !body.items.length) {
    return err(422, 'Cart is empty. Add at least one item before sending a payment link.');
  }
  const idempotencyKey = (body.idempotency_key ?? '').trim() || `pos-link-${randomUUID()}`;
  const supabase = createServiceClient();
  const ctx: SaleContext = { db: supabase, stripe: stripeClient(stripeKey), tenantId: auth.tenantId };

  try {
    const locationRow = await loadPosLocation(supabase, auth.tenantId, body.location_id, 'sending payment links');
    const connectedAccountId = locationRow.stripe_account_id!;

    let recipientEmail = (body.customer_email ?? '').trim() || null;
    let customerCandidates: Array<string | null> = [];
    if (body.customer_type === 'family' && body.family_id) {
      const { data } = await supabase
        .from('families')
        .select('parent_email, stripe_customer_id, stripe_connected_customer_id')
        .eq('id', body.family_id)
        .eq('tenant_id', auth.tenantId)
        .maybeSingle();
      const family = data as { parent_email: string | null; stripe_customer_id: string | null; stripe_connected_customer_id: string | null } | null;
      if (family) {
        recipientEmail = recipientEmail || family.parent_email?.trim() || null;
        customerCandidates = [family.stripe_customer_id, family.stripe_connected_customer_id];
      }
    }
    if (recipientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return err(422, 'Enter a valid email address for the payment link.');
    }

    const legacyAmount = body.part_no == null && body.amount_cents != null ? Math.round(Number(body.amount_cents)) : null;
    const order = await openSale(ctx, {
      body, method: 'link', userId: auth.userId, location: locationRow, saleKey: idempotencyKey,
      legacyAmountCents: legacyAmount,
      refuse: (amount) => ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), legacyAmount ?? amount),
    });

    const claim = () => claimPart(ctx, order, {
      partNo: body.part_no ?? 1, method: 'link', amountCents: legacyAmount == null ? body.amount_cents ?? null : null,
    });
    const paidReply = async (amount: number) => NextResponse.json({
      ok: true,
      status: 'paid',
      amount_cents: amount,
      message: `${formatDollars(amount)} was already paid.`,
      ...saleResponse(await saleSummary(ctx, order.id)),
    });
    let { part, alreadyPaid } = await claim();
    if (alreadyPaid) return paidReply(part.amount_cents);
    if (part.stripe_checkout_session_id) {
      const state = await syncPart(ctx, order, part);
      if (state.state === 'paid') return paidReply(part.amount_cents);
      if (state.state === 'unknown') return err(502, 'Could not reach Stripe to check the payment link. Try again.');
      if (state.state === 'open' && part.checkout_url) {
        return NextResponse.json({
          ok: true,
          status: 'pending',
          payment_url: part.checkout_url,
          checkout_session_id: part.stripe_checkout_session_id,
          amount_cents: part.amount_cents,
          email_sent: false,
          recipient_email: recipientEmail,
          message: `The link for ${formatDollars(part.amount_cents)} is still waiting to be paid.`,
          ...saleResponse(await saleSummary(ctx, order.id)),
        });
      }
      ({ part } = await claim());
    }

    const chargeCents = part.amount_cents;
    const customerType = order.customer_type;
    const { data: itemRows } = await supabase.from('pos_order_items')
      .select('name, quantity').eq('pos_order_id', order.id).eq('tenant_id', auth.tenantId);
    const itemSummary = formatPosOrderSummary((itemRows ?? []) as Array<{ name: string; quantity: number }>);
    const lineTitle = chargeCents < order.total_cents ? `Card portion — ${itemSummary}` : itemSummary;
    const feeConfig = await loadTenantProcessingFeeConfig(supabase, auth.tenantId);
    const applicationFeeCents = calculateOneOffApplicationFeeCents(chargeCents, feeConfig);
    const statementSuffix = buildStatementDescriptorSuffix(locationRow.name);
    const baseUrl = resolveBaseUrl(req);

    const sessionParams = new URLSearchParams({
      mode: 'payment',
      'payment_method_types[]': 'card',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(chargeCents),
      'line_items[0][price_data][product_data][name]': lineTitle.slice(0, 180),
      'line_items[0][quantity]': '1',
      'metadata[pos_order_id]': order.id,
      'metadata[pos_payment_id]': part.id,
      'payment_intent_data[application_fee_amount]': String(applicationFeeCents),
      'payment_intent_data[on_behalf_of]': connectedAccountId,
      'payment_intent_data[transfer_data][destination]': connectedAccountId,
      'payment_intent_data[description]': lineTitle.slice(0, 180),
      'payment_intent_data[metadata][pos_order_id]': order.id,
      'payment_intent_data[metadata][pos_payment_id]': part.id,
      'payment_intent_data[metadata][tenant_id]': auth.tenantId,
      'payment_intent_data[metadata][location_id]': locationRow.id,
      'payment_intent_data[metadata][revenue_category]': 'retail',
      'payment_intent_data[metadata][customer_type]': customerType,
      'payment_intent_data[metadata][pos_source]': 'pos_payment_link',
      success_url: `${baseUrl}/?pos_payment=success`,
      cancel_url: `${baseUrl}/?pos_payment=cancelled`,
    });
    if (statementSuffix) sessionParams.set('payment_intent_data[statement_descriptor_suffix]', statementSuffix);
    if (order.family_id) sessionParams.set('payment_intent_data[metadata][family_id]', order.family_id);
    if (order.customer_name) sessionParams.set('payment_intent_data[metadata][customer_name]', order.customer_name);
    let stripePlatformCustomerId: string | null = null;
    try {
      // Checkout runs on the platform account, so a location-account customer cannot be attached.
      const stripeGet: StripeGet = (path) => ctx.stripe(path);
      stripePlatformCustomerId = await platformCustomerId(stripeGet, customerCandidates);
    } catch {
      return err(502, 'Could not reach Stripe. No payment link was created.');
    }
    if (stripePlatformCustomerId) {
      sessionParams.set('customer', stripePlatformCustomerId);
    } else if (recipientEmail) {
      sessionParams.set('customer_email', recipientEmail);
    }

    const created = await ctx.stripe('checkout/sessions', {
      method: 'POST', params: sessionParams, idempotencyKey: `pos-link-${part.id}-${part.attempt}`,
    });
    const stripeData = created.data as { id?: string; url?: string; error?: { message?: string } };
    if (!created.ok || !stripeData.id || !stripeData.url) {
      return err(
        created.status >= 400 && created.status < 500 ? 402 : 502,
        stripeData.error?.message ?? 'Could not create Stripe payment link. Try again.',
      );
    }
    await savePartStripe(ctx, part, { stripe_checkout_session_id: stripeData.id, checkout_url: stripeData.url });

  let emailSent = false;
  if (recipientEmail && process.env.RESEND_API_KEY) {
    const { data: tenantRow } = await supabase.from('tenants').select('name').eq('id', auth.tenantId).maybeSingle();
    const businessName = locationRow.name || (tenantRow as { name?: string } | null)?.name || 'Infinite Hitting';
    const branding = await resolveEmailBranding(supabase, {
      tenantId: auth.tenantId,
      locationId: locationRow.id,
      businessNameOverride: businessName,
      replyToEmailOverride: locationRow.email,
    });
    const sender = buildEmailSender({ businessName, replyToEmail: locationRow.email });
    const html = renderEmailLayout({
      theme: branding.theme,
      businessName: branding.businessName,
      logoUrl: branding.logoUrl,
      locationName: branding.locationName,
      eyebrow: 'Payment Link',
      heading: `Complete Your Payment`,
      subtitle: `${branding.businessName} sent you a secure payment link for ${lineTitle}.`,
      details: [
        { label: 'Item', value: lineTitle },
        { label: 'Amount Due', value: formatDollars(chargeCents), emphasize: true, tone: 'accent' },
      ],
      cta: { label: `Pay ${formatDollars(chargeCents)} Now`, url: stripeData.url },
      paragraphs: [
        `Click the button above to complete your payment securely with Stripe. Nothing is charged until you submit your card.`,
      ],
    });
    const sendResult = await sendResendEmail({
      to: recipientEmail,
      subject: `Payment link for ${lineTitle} — ${formatDollars(chargeCents)}`,
      text: `Complete your payment of ${formatDollars(chargeCents)} for ${lineTitle} at ${businessName}: ${stripeData.url}`,
      html,
      ...sender,
    }).catch(() => ({ ok: false as const }));
    emailSent = sendResult.ok;
  }

    const amountLabel = formatDollars(chargeCents);
    const message = emailSent && recipientEmail
      ? `Payment link emailed to ${recipientEmail} for ${amountLabel}. Nothing was charged yet.`
      : `Payment link ready for ${amountLabel}. Share the link to collect payment.`;

    return NextResponse.json({
      ok: true,
      status: 'pending',
      payment_url: stripeData.url,
      checkout_session_id: stripeData.id,
      amount_cents: chargeCents,
      email_sent: emailSent,
      recipient_email: recipientEmail,
      message,
      ...saleResponse(await saleSummary(ctx, order.id)),
    });
  } catch (error) {
    return saleFailure(error);
  }
}

export const POST = ownerRoute(onPOST);
