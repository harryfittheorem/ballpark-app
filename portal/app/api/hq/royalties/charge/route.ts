/**
 * POST /api/hq/royalties/charge
 *
 * Initiates single or batch ACH Direct Debit royalty charges for one or more
 * monthly royalty statements, routing funds directly to the franchisor's
 * receiving Stripe account via `transfer_data[destination]`.
 *
 * Protections against double-charging:
 *  1. Rejects any statement whose status is `paid` or `processing`
 *  2. Atomically claims the statement (`UPDATE ... WHERE status IN ('draft','ready','failed')`)
 *     before calling Stripe so concurrent requests cannot double-fire
 *  3. Uses a deterministic Stripe `Idempotency-Key` (`royalty-ach:{locationId}:{month}:attempt-{n}`)
 *     persisted on `royalty_collection_attempts` (UNIQUE constraint)
 *
 * Security: HQ super-admin only.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { assertHQSuperAdmin } from '@/lib/royalties/auth';
import {
  STRIPE_ROYALTY_API_VERSION,
  buildRoyaltyAchPaymentIntentParams,
  buildRoyaltyIdempotencyKey,
  checkChargeEligibility,
  type AchMandateStatus,
  type RoyaltyStatementStatus,
} from '@/lib/royalties/calculations';
import { getFranchisorRoyaltyConfig } from '@/lib/royalties/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ChargeResultItem = {
  statementId: string;
  locationId: string;
  locationName: string;
  ok: boolean;
  status: RoyaltyStatementStatus | 'error';
  stripePaymentIntentId?: string | null;
  error?: string;
  code?: string;
};

export async function POST(req: NextRequest) {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as {
    statementId?: string;
    statementIds?: string[];
  };

  const rawIds = [
    ...(body.statementId ? [body.statementId] : []),
    ...(Array.isArray(body.statementIds) ? body.statementIds : []),
  ];
  const statementIds = [...new Set(rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))];

  if (statementIds.length === 0) {
    return NextResponse.json(
      { error: 'Provide statementId or statementIds (at least one)' },
      { status: 400 },
    );
  }
  if (statementIds.length > 100) {
    return NextResponse.json(
      { error: 'Batch charge is limited to 100 statements per request' },
      { status: 400 },
    );
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.json({ error: 'STRIPE_SECRET_KEY is not configured on this server' }, { status: 500 });
  }

  const service = createServiceClient();
  const { config: franchisorConfig, schemaReady } = await getFranchisorRoyaltyConfig(service);
  if (!schemaReady) {
    return NextResponse.json({ error: 'Royalty billing schema is not initialized yet' }, { status: 503 });
  }

  const hasFranchisorAccount =
    Boolean(franchisorConfig.franchisorStripeAccountId) &&
    franchisorConfig.franchisorAccountStatus === 'connected';

  if (!hasFranchisorAccount || !franchisorConfig.franchisorStripeAccountId) {
    return NextResponse.json(
      {
        error:
          'Connect and verify the franchisor receiving Stripe account before charging monthly royalties.',
        code: 'missing_franchisor_account',
      },
      { status: 400 },
    );
  }

  const basicAuth = Buffer.from(`${secretKey}:`).toString('base64');
  const destinationAccountId = franchisorConfig.franchisorStripeAccountId;
  const results: ChargeResultItem[] = [];

  for (const statementId of statementIds) {
    const { data: stmt, error: stmtErr } = await service
      .from('royalty_statements')
      .select('*, locations!inner(name)')
      .eq('id', statementId)
      .maybeSingle();

    if (stmtErr || !stmt) {
      results.push({
        statementId,
        locationId: '',
        locationName: 'Unknown',
        ok: false,
        status: 'error',
        error: stmtErr?.message ?? 'Statement not found',
        code: 'not_found',
      });
      continue;
    }

    const locName = ((stmt.locations as unknown as { name?: string } | null)?.name ?? 'Location');
    const locationId = stmt.location_id as string;
    const tenantId = stmt.tenant_id as string;
    const billingMonth = stmt.billing_month as string;
    const totalDueCents = Number(stmt.total_due_cents ?? 0);
    const currentStatus = stmt.status as RoyaltyStatementStatus;

    const { data: mandate } = await service
      .from('location_royalty_payment_methods')
      .select('stripe_customer_id, stripe_payment_method_id, stripe_mandate_id, mandate_status')
      .eq('location_id', locationId)
      .maybeSingle();

    const eligibility = checkChargeEligibility({
      status: currentStatus,
      totalDueCents,
      hasFranchisorAccount,
      mandateStatus: ((mandate?.mandate_status as string | null) ?? 'not_connected') as AchMandateStatus,
      hasStripeCustomer: Boolean(mandate?.stripe_customer_id),
      hasStripePaymentMethod: Boolean(mandate?.stripe_payment_method_id),
    });

    if (!eligibility.eligible) {
      results.push({
        statementId,
        locationId,
        locationName: locName,
        ok: false,
        status: currentStatus,
        error: eligibility.reason,
        code: eligibility.code,
      });
      continue;
    }

    // Determine next attempt number
    const { data: priorAttempts } = await service
      .from('royalty_collection_attempts')
      .select('attempt_number, status')
      .eq('statement_id', statementId)
      .order('attempt_number', { ascending: false })
      .limit(5);

    const hasOpenAttempt = (priorAttempts ?? []).some(
      (a) => a.status === 'processing' || a.status === 'paid',
    );
    if (hasOpenAttempt) {
      results.push({
        statementId,
        locationId,
        locationName: locName,
        ok: false,
        status: currentStatus,
        error: 'An active or settled collection attempt already exists for this statement.',
        code: 'duplicate_attempt_blocked',
      });
      continue;
    }

    const attemptNumber = ((priorAttempts?.[0]?.attempt_number as number | undefined) ?? 0) + 1;
    const idempotencyKey = buildRoyaltyIdempotencyKey({
      locationId,
      billingMonth,
      attemptNumber,
    });
    const nowIso = new Date().toISOString();

    // Atomic optimistic lock: claim statement for processing ONLY if still editable
    const { data: claimed, error: claimErr } = await service
      .from('royalty_statements')
      .update({
        status: 'processing',
        idempotency_key: idempotencyKey,
        stripe_transfer_destination: destinationAccountId,
        charge_initiated_at: nowIso,
        charge_initiated_by: admin.userId,
        failure_reason: null,
        updated_at: nowIso,
      })
      .eq('id', statementId)
      .in('status', ['draft', 'ready', 'failed'])
      .select('id')
      .maybeSingle();

    if (claimErr || !claimed) {
      results.push({
        statementId,
        locationId,
        locationName: locName,
        ok: false,
        status: currentStatus,
        error: 'Statement was already claimed by another charge request.',
        code: 'concurrent_claim',
      });
      continue;
    }

    // Record collection attempt before hitting Stripe
    const { data: attemptRow, error: attErr } = await service
      .from('royalty_collection_attempts')
      .insert({
        statement_id: statementId,
        tenant_id: tenantId,
        location_id: locationId,
        billing_month: billingMonth,
        attempt_number: attemptNumber,
        amount_cents: totalDueCents,
        idempotency_key: idempotencyKey,
        stripe_customer_id: mandate!.stripe_customer_id,
        stripe_payment_method_id: mandate!.stripe_payment_method_id,
        stripe_destination_account_id: destinationAccountId,
        status: 'processing',
        initiated_by: admin.userId,
        initiated_at: nowIso,
      })
      .select('id')
      .single();

    if (attErr || !attemptRow) {
      // Roll back statement lock
      await service
        .from('royalty_statements')
        .update({ status: currentStatus, updated_at: new Date().toISOString() })
        .eq('id', statementId);
      results.push({
        statementId,
        locationId,
        locationName: locName,
        ok: false,
        status: currentStatus,
        error: attErr?.message ?? 'Failed to record collection attempt',
        code: 'attempt_insert_failed',
      });
      continue;
    }

    // Call Stripe to initiate off-session ACH Direct Debit routed to franchisor account
    const piParams = buildRoyaltyAchPaymentIntentParams({
      amountCents: totalDueCents,
      stripeCustomerId: mandate!.stripe_customer_id as string,
      stripePaymentMethodId: mandate!.stripe_payment_method_id as string,
      stripeMandateId: (mandate!.stripe_mandate_id as string | null) ?? null,
      franchisorStripeAccountId: destinationAccountId,
      statementId,
      attemptId: attemptRow.id as string,
      locationId,
      tenantId,
      billingMonth,
      locationName: locName,
    });

    const piRes = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Stripe-Version': STRIPE_ROYALTY_API_VERSION,
        'Idempotency-Key': idempotencyKey,
      },
      body: piParams.toString(),
      cache: 'no-store',
    });

    const piData = (await piRes.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      latest_charge?: string | { receipt_url?: string };
      charges?: { data?: Array<{ receipt_url?: string }> };
      error?: { message?: string; code?: string };
    };

    const doneIso = new Date().toISOString();

    if (!piRes.ok || !piData.id) {
      const failCode = piData.error?.code ?? `http_${piRes.status}`;
      const failReason = piData.error?.message ?? `Stripe ACH charge failed (${piRes.status})`;

      await Promise.all([
        service
          .from('royalty_collection_attempts')
          .update({
            status: 'failed',
            failure_code: failCode,
            failure_reason: failReason,
            updated_at: doneIso,
          })
          .eq('id', attemptRow.id),
        service
          .from('royalty_statements')
          .update({
            status: 'failed',
            failed_at: doneIso,
            failure_reason: failReason,
            updated_at: doneIso,
          })
          .eq('id', statementId),
      ]);

      results.push({
        statementId,
        locationId,
        locationName: locName,
        ok: false,
        status: 'failed',
        error: failReason,
        code: failCode,
      });
      continue;
    }

    const piStatus = piData.status ?? 'processing';
    const nextStatementStatus: RoyaltyStatementStatus =
      piStatus === 'succeeded' ? 'paid' : 'processing';
    const receiptUrl =
      (typeof piData.latest_charge === 'object' ? piData.latest_charge?.receipt_url : null) ??
      piData.charges?.data?.[0]?.receipt_url ??
      null;

    await Promise.all([
      service
        .from('royalty_collection_attempts')
        .update({
          stripe_payment_intent_id: piData.id,
          status: nextStatementStatus === 'paid' ? 'paid' : 'processing',
          settled_at: nextStatementStatus === 'paid' ? doneIso : null,
          updated_at: doneIso,
        })
        .eq('id', attemptRow.id),
      service
        .from('royalty_statements')
        .update({
          stripe_payment_intent_id: piData.id,
          status: nextStatementStatus,
          paid_at: nextStatementStatus === 'paid' ? doneIso : null,
          receipt_url: receiptUrl,
          failure_reason: null,
          updated_at: doneIso,
        })
        .eq('id', statementId),
    ]);

    results.push({
      statementId,
      locationId,
      locationName: locName,
      ok: true,
      status: nextStatementStatus,
      stripePaymentIntentId: piData.id,
    });
  }

  const chargedCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - chargedCount;

  return NextResponse.json({
    ok: chargedCount > 0 || failedCount === 0,
    chargedCount,
    failedCount,
    results,
  });
}
