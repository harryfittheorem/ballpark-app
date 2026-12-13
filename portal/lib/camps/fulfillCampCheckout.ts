import type { SupabaseClient } from '@supabase/supabase-js';

export type CampCheckoutIntentRecord = {
  id: string;
  tenant_id: string;
  location_id: string;
  event_id: string;
  family_id: string;
  kid_id: string;
  amount_cents: number;
  stripe_account_id: string;
  stripe_payment_intent_id: string;
  status: string;
  confirmation_id: string | null;
  enrollment_id: string | null;
};

export type FulfillCampCheckoutResult = {
  alreadyFulfilled: boolean;
  confirmationId: string;
  enrollmentId: string;
  bookingIds: string[];
};

/**
 * Idempotently fulfills a Stripe-confirmed camp purchase:
 *  1. Upserts `camp_purchase_confirmations` keyed on (tenant_id, external_reference = paymentIntentId).
 *  2. Calls `fulfill_confirmed_camp_purchase(p_confirmation_id)` (service_role) which
 *     atomically enforces capacity, creates `camp_enrollments`, daily `bookings`,
 *     and `camp_roster_entries`.
 *  3. Marks `camp_checkout_intents` as `succeeded` with confirmation & enrollment IDs.
 *  4. Inserts a paid `payment_events` ledger row with `revenue_category = 'camp'`.
 */
export async function fulfillCampCheckout(opts: {
  supabase: SupabaseClient;
  intent: CampCheckoutIntentRecord;
  eventName: string;
  customerName: string | null;
}): Promise<FulfillCampCheckoutResult> {
  const { supabase, intent, eventName, customerName } = opts;
  const nowIso = new Date().toISOString();

  // 1. Create or reuse the trusted camp_purchase_confirmations record
  let confirmationId = intent.confirmation_id;
  if (!confirmationId) {
    const { data: existing } = await supabase
      .from('camp_purchase_confirmations')
      .select('id')
      .eq('tenant_id', intent.tenant_id)
      .eq('external_reference', intent.stripe_payment_intent_id)
      .maybeSingle();

    if (existing?.id) {
      confirmationId = existing.id as string;
    } else {
      const { data: inserted, error: confErr } = await supabase
        .from('camp_purchase_confirmations')
        .insert({
          tenant_id: intent.tenant_id,
          event_id: intent.event_id,
          kid_id: intent.kid_id,
          external_reference: intent.stripe_payment_intent_id,
          status: 'confirmed',
        })
        .select('id')
        .single();

      if (confErr || !inserted) {
        // Handle race on unique (tenant_id, external_reference)
        const { data: raced } = await supabase
          .from('camp_purchase_confirmations')
          .select('id')
          .eq('tenant_id', intent.tenant_id)
          .eq('external_reference', intent.stripe_payment_intent_id)
          .maybeSingle();
        if (!raced?.id) {
          throw new Error(`Could not record camp purchase confirmation: ${confErr?.message ?? 'unknown error'}`);
        }
        confirmationId = raced.id as string;
      } else {
        confirmationId = inserted.id as string;
      }
    }
  }

  // 2. Fulfill enrollment + daily roster bookings via the canonical service_role RPC
  const alreadyFulfilled = intent.status === 'succeeded' && !!intent.enrollment_id;
  const { data: fulfilled, error: fulfillErr } = await supabase.rpc('fulfill_confirmed_camp_purchase', {
    p_confirmation_id: confirmationId,
  });

  if (fulfillErr || !fulfilled) {
    await supabase
      .from('camp_checkout_intents')
      .update({
        confirmation_id: confirmationId,
        failure_reason: fulfillErr?.message ?? 'fulfillment_failed',
        updated_at: nowIso,
      })
      .eq('id', intent.id);
    throw new Error(fulfillErr?.message ?? 'Camp enrollment fulfillment failed.');
  }

  const parsed = fulfilled as { enrollment_id: string; booking_ids: string[] | null };
  const enrollmentId = parsed.enrollment_id;
  const bookingIds = Array.isArray(parsed.booking_ids) ? parsed.booking_ids : [];

  // 3. Mark checkout intent succeeded
  await supabase
    .from('camp_checkout_intents')
    .update({
      status: 'succeeded',
      confirmation_id: confirmationId,
      enrollment_id: enrollmentId,
      failure_reason: null,
      updated_at: nowIso,
    })
    .eq('id', intent.id);

  // 4. Record in payment_events so revenue dashboards reflect the camp sale
  const { data: existingEvent } = await supabase
    .from('payment_events')
    .select('id')
    .eq('tenant_id', intent.tenant_id)
    .eq('stripe_payment_intent_id', intent.stripe_payment_intent_id)
    .maybeSingle();

  if (!existingEvent) {
    const { error: peErr } = await supabase.from('payment_events').insert({
      tenant_id: intent.tenant_id,
      family_id: intent.family_id,
      membership_id: null,
      amount_cents: intent.amount_cents,
      status: 'paid',
      payment_method: 'card',
      stripe_payment_intent_id: intent.stripe_payment_intent_id,
      revenue_category: 'camp',
      description: `Camp enrollment: ${eventName}`,
      customer_name: customerName,
    });
    if (peErr && (peErr as { code?: string }).code !== '23505') {
      console.error('[fulfillCampCheckout] payment_events insert failed:', peErr.message);
    }
  }

  return {
    alreadyFulfilled,
    confirmationId,
    enrollmentId,
    bookingIds,
  };
}
