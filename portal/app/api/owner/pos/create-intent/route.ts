import { ownerRoute } from '@/lib/owner/scope';
import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';
import { formatPosOrderSummary } from '@/lib/pos/calculations';
import { findSavedCard, platformCustomerId, type SavedCard, type StripeGet } from '@/lib/pos/savedCard';
import { posError, saleFailure } from '@/lib/pos/route';
import {
  asUuid, cardOf, claimPart, failPart, loadOrder, loadPosLocation, openSale, recordPayment, saleResponse,
  saleSummary, savePartStripe, stripeClient, syncPart,
  type OrderRow, type PartRow, type SaleBody, type SaleContext,
} from '@/lib/pos/sale';
import {
  buildStatementDescriptorSuffix,
  calculateOneOffApplicationFeeCents,
  loadTenantProcessingFeeConfig,
} from '@/lib/stripe/processingFees';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CreatePosIntentBody = SaleBody & {
  /** Published apps send the card leg of a split this way. */
  split_card_amount_cents?: number | null;
};

const UNREACHABLE = 'Could not reach Stripe to confirm the card payment. Try again. You will not be charged twice.';
/** The client can still collect this PaymentIntent with the card sheet. */
const COLLECTABLE = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

/**
 * POST /api/owner/pos/create-intent
 * Card payment for a front-desk sale: a family's saved card (charged now) or a
 * new card (returns a client secret). Safe to repeat with the same key.
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return posError(500, 'Stripe is not configured on this server.');

  let body: CreatePosIntentBody;
  try {
    body = (await req.json()) as CreatePosIntentBody;
  } catch {
    return posError(400, 'Invalid JSON body');
  }

  const method = body.customer_type === 'family' && body.payment_mode === 'saved_card' ? 'saved_card' : 'new_card';
  const saleKey = (body.idempotency_key ?? '').trim() || `pos-${randomUUID()}`;
  const supabase = createServiceClient();
  const ctx: SaleContext = { db: supabase, stripe: stripeClient(stripeKey), tenantId: auth.tenantId };

  try {
    if (!Array.isArray(body.items) || !body.items.length) {
      return posError(422, 'Cart is empty. Add at least one item before checking out.');
    }
    const location = await loadPosLocation(supabase, auth.tenantId, body.location_id, 'ringing up card sales');
    const connectedAccountId = location.stripe_account_id!;

    // Find the customer in Stripe before writing anything.
    let savedCard: SavedCard | null = null;
    let attachCustomerId: string | null = null;
    const familyUuid = body.customer_type === 'family' ? asUuid(body.family_id) : null;
    const prior = await loadOrder(supabase, auth.tenantId, { key: saleKey });
    if (familyUuid && prior?.status !== 'paid') {
      const { data } = await supabase.from('families')
        .select('stripe_customer_id, stripe_connected_customer_id')
        .eq('id', familyUuid).eq('tenant_id', auth.tenantId).maybeSingle();
      const family = data as { stripe_customer_id: string | null; stripe_connected_customer_id: string | null } | null;
      if (family) {
        const candidates = [family.stripe_customer_id, family.stripe_connected_customer_id];
        if (method === 'saved_card' && !candidates.some(Boolean)) {
          return posError(422, 'This family does not have a saved card on file. Use "New Card" instead.');
        }
        const stripeGet: StripeGet = (path, stripeAccount) => ctx.stripe(path, { stripeAccount });
        try {
          if (method === 'saved_card') savedCard = await findSavedCard(stripeGet, candidates, connectedAccountId);
          else attachCustomerId = await platformCustomerId(stripeGet, candidates);
        } catch (e) {
          return posError(502, e instanceof Error ? e.message : 'Could not check the saved card. Nothing was charged.');
        }
        if (method === 'saved_card' && !savedCard) {
          return posError(422, 'The saved card could not be found for this location. Use Enter Card instead. Nothing was charged.');
        }
      }
    }

    const legacyAmount = body.part_no == null && body.split_card_amount_cents != null
      ? Math.round(Number(body.split_card_amount_cents))
      : null;
    const order = await openSale(ctx, {
      body, method, userId: auth.userId, location, saleKey, legacyAmountCents: legacyAmount,
      refuse: (amount) => ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), legacyAmount ?? amount),
    });

    const claim = () => claimPart(ctx, order, { partNo: body.part_no ?? 1, method, amountCents: body.amount_cents ?? null });
    let { part, alreadyPaid } = await claim();
    if (alreadyPaid) return succeeded(ctx, order, part, { already_recorded: true });

    // An earlier try may already have a PaymentIntent.
    if (part.stripe_payment_intent_id) {
      const state = await syncPart(ctx, order, part);
      if (state.state === 'paid') return succeeded(ctx, order, part, { already_recorded: true });
      if (state.state === 'unknown') return posError(502, UNREACHABLE);
      if (state.state === 'open' && method === 'new_card' && state.clientSecret && COLLECTABLE.has(state.status)) {
        return pending(order, part, part.stripe_payment_intent_id, state.status, state.clientSecret);
      }
      if (state.state === 'open' && state.status === 'processing') {
        return pending(order, part, part.stripe_payment_intent_id, 'processing', null);
      }
      if (state.state === 'open' && state.status !== 'requires_confirmation') {
        await ctx.stripe(`payment_intents/${part.stripe_payment_intent_id}/cancel`, {
          method: 'POST', params: new URLSearchParams(), stripeAccount: part.stripe_account_id ?? undefined,
        });
        await failPart(ctx, order, part, 'Replaced by a new attempt.');
        ({ part } = await claim());
      } else if (state.state === 'dead') {
        ({ part } = await claim());
      }
    }

    const directCharge = savedCard?.scope === 'connected';
    const stripeAccount = directCharge ? connectedAccountId : undefined;
    let intentId = part.stripe_payment_intent_id;

    if (!intentId) {
      const { data: itemRows } = await supabase.from('pos_order_items')
        .select('name, quantity').eq('pos_order_id', order.id).eq('tenant_id', auth.tenantId);
      const summary = formatPosOrderSummary((itemRows ?? []) as Array<{ name: string; quantity: number }>);
      const feeConfig = await loadTenantProcessingFeeConfig(supabase, auth.tenantId);
      const applicationFeeCents = calculateOneOffApplicationFeeCents(part.amount_cents, feeConfig);
      const statementSuffix = buildStatementDescriptorSuffix(location.name);

      const params = new URLSearchParams({
        amount: String(part.amount_cents),
        currency: 'usd',
        'payment_method_types[]': 'card',
        description: part.amount_cents < order.total_cents ? `Card portion — ${summary}` : summary,
        application_fee_amount: String(applicationFeeCents),
        on_behalf_of: connectedAccountId,
        'transfer_data[destination]': connectedAccountId,
        'metadata[pos_order_id]': order.id,
        'metadata[pos_payment_id]': part.id,
        'metadata[tenant_id]': auth.tenantId,
        'metadata[location_id]': location.id,
        'metadata[revenue_category]': 'retail',
        'metadata[customer_type]': order.customer_type,
      });
      if (statementSuffix) params.set('statement_descriptor_suffix', statementSuffix);
      if (order.family_id) params.set('metadata[family_id]', order.family_id);
      if (order.customer_name) params.set('metadata[customer_name]', order.customer_name);
      // Only the branded POS sender delivers receipts.
      if (savedCard) params.set('customer', savedCard.customerId);
      // Platform customers work across every location under Destination Charges
      else if (attachCustomerId) params.set('customer', attachCustomerId);
      if (directCharge) {
        // The card only exists on the location's account, so charge it there.
        params.delete('on_behalf_of');
        params.delete('transfer_data[destination]');
        if (applicationFeeCents <= 0) params.delete('application_fee_amount');
      }

      const created = await ctx.stripe('payment_intents', {
        method: 'POST', params, idempotencyKey: `pos-pi-${part.id}-${part.attempt}`, stripeAccount,
      });
      if (created.status === 0) return posError(502, UNREACHABLE);
      if (!created.ok || !created.data.id) return declined(ctx, order, part, created);
      intentId = created.data.id as string;
      // Stored before any charge, so a lost response can always be checked.
      await savePartStripe(ctx, part, {
        stripe_payment_intent_id: intentId,
        stripe_account_id: directCharge ? connectedAccountId : null,
      });
      if (!savedCard) {
        return pending(order, part, intentId, String(created.data.status), (created.data.client_secret as string | undefined) ?? null);
      }
    }

    if (!savedCard) return posError(502, UNREACHABLE);

    const confirmParams = new URLSearchParams({ payment_method: savedCard.paymentMethodId, off_session: 'true' });
    confirmParams.append('expand[]', 'latest_charge');
    confirmParams.append('expand[]', 'payment_method');
    const confirmed = await ctx.stripe(`payment_intents/${intentId}/confirm`, {
      method: 'POST', params: confirmParams, idempotencyKey: `pos-pi-confirm-${part.id}-${part.attempt}`, stripeAccount,
    });
    if (confirmed.status === 0 || confirmed.status >= 500) return posError(502, UNREACHABLE);
    const cancel = () => ctx.stripe(`payment_intents/${intentId}/cancel`, { method: 'POST', params: new URLSearchParams(), stripeAccount });
    if (!confirmed.ok) {
      await cancel();
      return declined(ctx, order, part, confirmed);
    }
    if (confirmed.data.status === 'processing') return pending(order, part, intentId, 'processing', null);
    if (confirmed.data.status !== 'succeeded') {
      // A saved card is charged without the cardholder present. Anything short of
      // success (for example a bank verification step) is not a sale.
      await cancel();
      const message = 'The saved card needs the cardholder to verify it. Use Enter Card instead. Nothing was charged.';
      await failPart(ctx, order, part, message);
      return posError(402, message, { order_id: order.id });
    }

    await recordPayment(ctx, part, intentId, cardOf(confirmed.data));
    return succeeded(ctx, order, { ...part, stripe_payment_intent_id: intentId }, {});
  } catch (error) {
    return saleFailure(error);
  }
}

async function declined(ctx: SaleContext, order: OrderRow, part: PartRow, result: { status: number; data: Record<string, unknown> }) {
  const stripeError = result.data.error as { message?: string; code?: string } | undefined;
  const message = stripeError?.message ?? `Stripe charge failed (${result.status})`;
  await failPart(ctx, order, part, message);
  return posError(result.status >= 400 && result.status < 500 ? 402 : 502, message, {
    order_id: order.id,
    stripe_code: stripeError?.code ?? null,
  });
}

function amounts(order: OrderRow, part: PartRow) {
  return {
    subtotal_cents: order.subtotal_cents,
    discount_cents: order.discount_cents,
    tax_cents: order.tax_cents,
    total_cents: part.amount_cents,
    ...(part.amount_cents < order.total_cents ? { cart_total_cents: order.total_cents } : {}),
  };
}

function pending(order: OrderRow, part: PartRow, intentId: string, status: string, clientSecret: string | null) {
  return NextResponse.json({
    ok: true,
    status,
    order_id: order.id,
    payment_intent_id: intentId,
    client_secret: clientSecret,
    connected_account_id: null,
    destination_account_id: order.stripe_account_id,
    ...amounts(order, part),
  });
}

async function succeeded(ctx: SaleContext, order: OrderRow, part: PartRow, extra: Record<string, unknown>) {
  return NextResponse.json({
    ok: true,
    status: 'succeeded',
    payment_intent_id: part.stripe_payment_intent_id,
    connected_account_id: null,
    destination_account_id: order.stripe_account_id,
    ...amounts(order, part),
    ...extra,
    ...saleResponse(await saleSummary(ctx, order.id)),
  });
}

export const POST = ownerRoute(onPOST);
