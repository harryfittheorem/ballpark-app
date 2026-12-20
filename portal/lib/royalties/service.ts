/**
 * Server-side service for HQ Monthly Franchisor Royalty Billing (Task #924).
 *
 * Responsibilities:
 *  - Load/manage franchisor receiving Stripe account config (`hq_royalty_config`)
 *  - Aggregate settled payments (`payment_events`) and refunds (`billing_adjustments`
 *    + refunded `payment_events`) per active location for any calendar month
 *  - Generate / refresh idempotent monthly draft statements without mutating
 *    already `processing` or `paid` statements
 *  - Load hydrated HQ monthly statements and Owner read-only statement history
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_ROYALTY_RATE,
  HQ_PRIMARY_TENANT_ID,
  computeLocationRoyaltyNumbers,
  deriveStatementStatus,
  getDefaultBillingMonth,
  parseBillingMonth,
  resolveRoyaltyRate,
  type AchMandateStatus,
  type FranchisorAccountStatus,
  type RoyaltyStatementStatus,
} from './calculations';

export type FranchisorRoyaltyConfig = {
  hqTenantId: string;
  defaultRoyaltyRate: number;
  franchisorStripeAccountId: string | null;
  franchisorAccountName: string | null;
  franchisorAccountStatus: FranchisorAccountStatus;
  notificationEmail: string | null;
  updatedAt: string | null;
};

export type LocationAchMandate = {
  locationId: string;
  tenantId: string;
  stripeCustomerId: string | null;
  stripePaymentMethodId: string | null;
  stripeSetupIntentId: string | null;
  stripeMandateId: string | null;
  bankName: string | null;
  bankLast4: string | null;
  accountType: string | null;
  mandateStatus: AchMandateStatus;
  authorizedAt: string | null;
  authorizedEmail: string | null;
};

export type RoyaltyAdjustmentItem = {
  id: string;
  statementId: string;
  amountCents: number;
  reason: string;
  createdByEmail: string | null;
  createdAt: string;
};

export type RoyaltyCollectionAttemptItem = {
  id: string;
  statementId: string;
  attemptNumber: number;
  amountCents: number;
  idempotencyKey: string;
  stripePaymentIntentId: string | null;
  status: 'processing' | 'paid' | 'failed' | 'canceled';
  failureCode: string | null;
  failureReason: string | null;
  initiatedAt: string;
  settledAt: string | null;
};

export type HQRoyaltyStatementRow = {
  id: string;
  tenantId: string;
  tenantName: string;
  locationId: string;
  locationName: string;
  locationEmail: string | null;
  billingMonth: string;
  periodStart: string;
  periodEnd: string;
  grossRevenueCents: number;
  refundsCents: number;
  netEligibleRevenueCents: number;
  royaltyRate: number;
  calculatedRoyaltyCents: number;
  adjustmentCents: number;
  totalDueCents: number;
  status: RoyaltyStatementStatus;
  stripePaymentIntentId: string | null;
  stripeTransferDestination: string | null;
  chargeInitiatedAt: string | null;
  paidAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  receiptUrl: string | null;
  calculatedAt: string;
  mandate: LocationAchMandate;
  adjustments: RoyaltyAdjustmentItem[];
  attempts: RoyaltyCollectionAttemptItem[];
};

export type HQMonthlyRoyaltiesSummary = {
  locationCount: number;
  totalGrossRevenueCents: number;
  totalRefundsCents: number;
  totalNetEligibleRevenueCents: number;
  totalCalculatedRoyaltyCents: number;
  totalAdjustmentCents: number;
  totalDueCents: number;
  paidCount: number;
  paidCents: number;
  processingCount: number;
  processingCents: number;
  readyCount: number;
  readyCents: number;
  draftCount: number;
  draftCents: number;
  failedCount: number;
  failedCents: number;
};

export type HQMonthlyRoyaltiesPayload = {
  billingMonth: string;
  monthLabel: string;
  periodStart: string;
  periodEnd: string;
  isClosed: boolean;
  schemaReady: boolean;
  franchisorConfig: FranchisorRoyaltyConfig;
  summary: HQMonthlyRoyaltiesSummary;
  statements: HQRoyaltyStatementRow[];
};

export type OwnerRoyaltyStatementRow = {
  id: string;
  locationId: string;
  locationName: string;
  billingMonth: string;
  periodStart: string;
  periodEnd: string;
  grossRevenueCents: number;
  refundsCents: number;
  netEligibleRevenueCents: number;
  royaltyRate: number;
  calculatedRoyaltyCents: number;
  adjustmentCents: number;
  totalDueCents: number;
  status: RoyaltyStatementStatus;
  stripePaymentIntentId: string | null;
  chargeInitiatedAt: string | null;
  paidAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  receiptUrl: string | null;
  adjustments: RoyaltyAdjustmentItem[];
};

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  return /relation .* does not exist|Could not find the table/i.test(error.message ?? '');
}

export async function getFranchisorRoyaltyConfig(
  supabase: SupabaseClient,
): Promise<{ config: FranchisorRoyaltyConfig; schemaReady: boolean }> {
  const res = await supabase
    .from('hq_royalty_config')
    .select(
      'hq_tenant_id, default_royalty_rate, franchisor_stripe_account_id, franchisor_account_name, franchisor_account_status, notification_email, updated_at',
    )
    .eq('hq_tenant_id', HQ_PRIMARY_TENANT_ID)
    .maybeSingle();

  if (res.error && isMissingTableError(res.error)) {
    return {
      schemaReady: false,
      config: {
        hqTenantId: HQ_PRIMARY_TENANT_ID,
        defaultRoyaltyRate: DEFAULT_ROYALTY_RATE,
        franchisorStripeAccountId: null,
        franchisorAccountName: null,
        franchisorAccountStatus: 'not_connected',
        notificationEmail: null,
        updatedAt: null,
      },
    };
  }

  const row = res.data as Record<string, unknown> | null;
  return {
    schemaReady: true,
    config: {
      hqTenantId: (row?.hq_tenant_id as string) ?? HQ_PRIMARY_TENANT_ID,
      defaultRoyaltyRate:
        row?.default_royalty_rate !== undefined && row?.default_royalty_rate !== null
          ? Number(row.default_royalty_rate)
          : DEFAULT_ROYALTY_RATE,
      franchisorStripeAccountId: (row?.franchisor_stripe_account_id as string | null) ?? null,
      franchisorAccountName: (row?.franchisor_account_name as string | null) ?? null,
      franchisorAccountStatus: ((row?.franchisor_account_status as string | null) ??
        'not_connected') as FranchisorAccountStatus,
      notificationEmail: (row?.notification_email as string | null) ?? null,
      updatedAt: (row?.updated_at as string | null) ?? null,
    },
  };
}

/**
 * Aggregate settled payments and refunds per active location for a calendar month
 * and idempotently create or refresh draft/ready/failed statements.
 *
 * Statements already in `processing` or `paid` are never mutated.
 */
export async function generateMonthlyRoyaltyStatements(
  supabase: SupabaseClient,
  rawBillingMonth?: string | null,
): Promise<HQMonthlyRoyaltiesPayload> {
  const monthStr = rawBillingMonth && parseBillingMonth(rawBillingMonth)
    ? rawBillingMonth
    : getDefaultBillingMonth();
  const parsed = parseBillingMonth(monthStr)!;

  const { config: franchisorConfig, schemaReady } = await getFranchisorRoyaltyConfig(supabase);
  if (!schemaReady) {
    return {
      billingMonth: parsed.billingMonth,
      monthLabel: parsed.label,
      periodStart: parsed.periodStartIso,
      periodEnd: parsed.periodEndIso,
      isClosed: parsed.isClosed,
      schemaReady: false,
      franchisorConfig,
      summary: emptySummary(),
      statements: [],
    };
  }

  const [
    locationsRes,
    tenantsRes,
    tenantConfigsRes,
    mandatesRes,
    existingStmtsRes,
    familiesRes,
    paymentsRes,
    refundAdjustmentsRes,
  ] = await Promise.all([
    supabase
      .from('locations')
      .select('id, tenant_id, name, email, is_active, stripe_account_id')
      .eq('is_active', true)
      .order('name'),
    supabase.from('tenants').select('id, name, royalty_config'),
    supabase.from('tenant_config').select('tenant_id, royalty_rate_override'),
    supabase
      .from('location_royalty_payment_methods')
      .select(
        'location_id, tenant_id, stripe_customer_id, stripe_payment_method_id, stripe_setup_intent_id, stripe_mandate_id, bank_name, bank_last4, account_type, mandate_status, authorized_at, authorized_email',
      ),
    supabase
      .from('royalty_statements')
      .select('*')
      .eq('billing_month', parsed.billingMonth),
    supabase.from('families').select('id, tenant_id, primary_location_id'),
    supabase
      .from('payment_events')
      .select('id, tenant_id, family_id, amount_cents, status, stripe_account_id, created_at')
      .in('status', ['paid', 'refunded'])
      .gte('created_at', parsed.periodStartIso)
      .lt('created_at', parsed.periodEndIso),
    supabase
      .from('billing_adjustments')
      .select('id, tenant_id, payment_event_id, stripe_account_id, kind, amount_cents, state, created_at')
      .eq('kind', 'refund')
      .eq('state', 'succeeded')
      .gte('created_at', parsed.periodStartIso)
      .lt('created_at', parsed.periodEndIso),
  ]);

  const activeLocations = (locationsRes.data ?? []) as Array<{
    id: string;
    tenant_id: string;
    name: string;
    email: string | null;
    is_active: boolean;
    stripe_account_id: string | null;
  }>;

  const tenantMap = new Map<string, { name: string; royaltyConfig: unknown }>();
  for (const t of (tenantsRes.data ?? []) as Array<{ id: string; name: string; royalty_config: unknown }>) {
    tenantMap.set(t.id, { name: t.name, royaltyConfig: t.royalty_config });
  }

  const overrideMap = new Map<string, number | null>();
  for (const c of (tenantConfigsRes.data ?? []) as Array<{
    tenant_id: string;
    royalty_rate_override: number | null;
  }>) {
    overrideMap.set(c.tenant_id, c.royalty_rate_override ?? null);
  }

  const mandateByLocation = new Map<string, LocationAchMandate>();
  for (const m of (mandatesRes.data ?? []) as Array<Record<string, unknown>>) {
    mandateByLocation.set(m.location_id as string, {
      locationId: m.location_id as string,
      tenantId: m.tenant_id as string,
      stripeCustomerId: (m.stripe_customer_id as string | null) ?? null,
      stripePaymentMethodId: (m.stripe_payment_method_id as string | null) ?? null,
      stripeSetupIntentId: (m.stripe_setup_intent_id as string | null) ?? null,
      stripeMandateId: (m.stripe_mandate_id as string | null) ?? null,
      bankName: (m.bank_name as string | null) ?? null,
      bankLast4: (m.bank_last4 as string | null) ?? null,
      accountType: (m.account_type as string | null) ?? null,
      mandateStatus: ((m.mandate_status as string | null) ?? 'not_connected') as AchMandateStatus,
      authorizedAt: (m.authorized_at as string | null) ?? null,
      authorizedEmail: (m.authorized_email as string | null) ?? null,
    });
  }

  // Location attribution helpers
  const locationByStripeAccount = new Map<string, string>();
  const locationsByTenant = new Map<string, string[]>();
  for (const loc of activeLocations) {
    if (loc.stripe_account_id) {
      locationByStripeAccount.set(loc.stripe_account_id, loc.id);
    }
    const list = locationsByTenant.get(loc.tenant_id) ?? [];
    list.push(loc.id);
    locationsByTenant.set(loc.tenant_id, list);
  }

  const familyLocationMap = new Map<string, string | null>();
  const familyTenantMap = new Map<string, string>();
  for (const f of (familiesRes.data ?? []) as Array<{
    id: string;
    tenant_id: string;
    primary_location_id: string | null;
  }>) {
    familyLocationMap.set(f.id, f.primary_location_id ?? null);
    familyTenantMap.set(f.id, f.tenant_id);
  }

  const resolveLocationId = (opts: {
    stripeAccountId?: string | null;
    familyId?: string | null;
    tenantId?: string | null;
  }): string | null => {
    if (opts.stripeAccountId) {
      const byAcct = locationByStripeAccount.get(opts.stripeAccountId);
      if (byAcct) return byAcct;
    }
    if (opts.familyId) {
      const byFam = familyLocationMap.get(opts.familyId);
      if (byFam) return byFam;
    }
    const tid = opts.tenantId ?? (opts.familyId ? familyTenantMap.get(opts.familyId) : null);
    if (tid) {
      const locs = locationsByTenant.get(tid) ?? [];
      if (locs.length === 1) return locs[0];
    }
    return null;
  };

  // Aggregate gross revenue & refunds per location
  const grossByLocation = new Map<string, number>();
  const refundsByLocation = new Map<string, number>();
  const paymentEventLocationMap = new Map<string, string>();
  const refundedPaymentEventIdsFromLedger = new Set<string>();

  const refundAdjRows = refundAdjustmentsRes.error
    ? []
    : ((refundAdjustmentsRes.data ?? []) as Array<{
        id: string;
        tenant_id: string;
        payment_event_id: string | null;
        stripe_account_id: string | null;
        amount_cents: number;
      }>);

  // First process payment_events so we also know payment_event_id -> locationId
  const paymentRows = paymentsRes.error
    ? []
    : ((paymentsRes.data ?? []) as Array<{
        id: string;
        tenant_id: string;
        family_id: string | null;
        amount_cents: number | null;
        status: string;
        stripe_account_id?: string | null;
      }>);

  for (const pe of paymentRows) {
    const locId = resolveLocationId({
      stripeAccountId: pe.stripe_account_id ?? null,
      familyId: pe.family_id,
      tenantId: pe.tenant_id,
    });
    if (!locId) continue;
    paymentEventLocationMap.set(pe.id, locId);
    const amt = Math.max(0, Math.round(pe.amount_cents ?? 0));
    if (pe.status === 'paid') {
      grossByLocation.set(locId, (grossByLocation.get(locId) ?? 0) + amt);
    }
  }

  // Add succeeded refund adjustments from billing_adjustments
  for (const adj of refundAdjRows) {
    if (adj.payment_event_id) {
      refundedPaymentEventIdsFromLedger.add(adj.payment_event_id);
    }
    const locId =
      (adj.payment_event_id ? paymentEventLocationMap.get(adj.payment_event_id) : null) ??
      resolveLocationId({
        stripeAccountId: adj.stripe_account_id,
        tenantId: adj.tenant_id,
      });
    if (!locId) continue;
    const amt = Math.max(0, Math.round(adj.amount_cents ?? 0));
    refundsByLocation.set(locId, (refundsByLocation.get(locId) ?? 0) + amt);
  }

  // Also include any legacy payment_events marked status='refunded' not already in billing_adjustments
  for (const pe of paymentRows) {
    if (pe.status !== 'refunded') continue;
    if (refundedPaymentEventIdsFromLedger.has(pe.id)) continue;
    const locId = paymentEventLocationMap.get(pe.id);
    if (!locId) continue;
    const amt = Math.max(0, Math.round(pe.amount_cents ?? 0));
    refundsByLocation.set(locId, (refundsByLocation.get(locId) ?? 0) + amt);
  }

  // Map existing statements for this month
  const existingByLocation = new Map<string, Record<string, unknown>>();
  const existingStatementIds: string[] = [];
  for (const st of (existingStmtsRes.data ?? []) as Array<Record<string, unknown>>) {
    existingByLocation.set(st.location_id as string, st);
    existingStatementIds.push(st.id as string);
  }

  // Load existing adjustments for existing statements so recalculation preserves them
  const adjustmentSumByStmt = new Map<string, number>();
  if (existingStatementIds.length > 0) {
    const adjRes = await supabase
      .from('royalty_statement_adjustments')
      .select('statement_id, amount_cents')
      .in('statement_id', existingStatementIds);
    for (const row of (adjRes.data ?? []) as Array<{ statement_id: string; amount_cents: number }>) {
      adjustmentSumByStmt.set(
        row.statement_id,
        (adjustmentSumByStmt.get(row.statement_id) ?? 0) + (row.amount_cents ?? 0),
      );
    }
  }

  const hasFranchisorAccount =
    Boolean(franchisorConfig.franchisorStripeAccountId) &&
    franchisorConfig.franchisorAccountStatus === 'connected';
  const nowIso = new Date().toISOString();

  // Upsert / refresh statements for every active location
  const upserts: Array<Record<string, unknown>> = [];
  for (const loc of activeLocations) {
    const existing = existingByLocation.get(loc.id);
    const existingStatus = (existing?.status as RoyaltyStatementStatus | undefined) ?? null;

    // Never overwrite processing or paid statements
    if (existingStatus === 'processing' || existingStatus === 'paid') {
      continue;
    }

    const tenant = tenantMap.get(loc.tenant_id);
    const rate = resolveRoyaltyRate({
      overrideRate: overrideMap.get(loc.tenant_id) ?? null,
      tenantRoyaltyConfig: tenant?.royaltyConfig ?? null,
      defaultRate: franchisorConfig.defaultRoyaltyRate,
    });

    const existingAdjCents = existing?.id
      ? (adjustmentSumByStmt.get(existing.id as string) ?? 0)
      : 0;

    const calc = computeLocationRoyaltyNumbers({
      grossRevenueCents: grossByLocation.get(loc.id) ?? 0,
      refundsCents: refundsByLocation.get(loc.id) ?? 0,
      royaltyRate: rate,
      adjustmentCents: existingAdjCents,
    });

    const mandate = mandateByLocation.get(loc.id);
    const hasActiveMandate =
      mandate?.mandateStatus === 'active' &&
      Boolean(mandate.stripeCustomerId) &&
      Boolean(mandate.stripePaymentMethodId);

    const nextStatus = deriveStatementStatus({
      currentStatus: existingStatus,
      totalDueCents: calc.totalDueCents,
      hasActiveMandate,
      hasFranchisorAccount,
    });

    upserts.push({
      tenant_id: loc.tenant_id,
      location_id: loc.id,
      billing_month: parsed.billingMonth,
      period_start: parsed.periodStartIso,
      period_end: parsed.periodEndIso,
      gross_revenue_cents: calc.grossRevenueCents,
      refunds_cents: calc.refundsCents,
      net_eligible_revenue_cents: calc.netEligibleRevenueCents,
      royalty_rate: calc.royaltyRate,
      calculated_royalty_cents: calc.calculatedRoyaltyCents,
      adjustment_cents: calc.adjustmentCents,
      total_due_cents: calc.totalDueCents,
      status: nextStatus,
      calculated_at: nowIso,
      updated_at: nowIso,
    });
  }

  if (upserts.length > 0) {
    const { error: upsertErr } = await supabase
      .from('royalty_statements')
      .upsert(upserts, { onConflict: 'location_id,billing_month' });
    if (upsertErr) {
      throw new Error(`Failed to save royalty statements: ${upsertErr.message}`);
    }
  }

  return loadHQMonthlyRoyalties(supabase, parsed.billingMonth);
}

/**
 * Load the full hydrated HQ Monthly Royalties payload for a given billing month.
 * If no statements exist yet for that month, generates draft statements idempotently.
 */
export async function loadHQMonthlyRoyalties(
  supabase: SupabaseClient,
  rawBillingMonth?: string | null,
  opts?: { autoGenerateIfEmpty?: boolean },
): Promise<HQMonthlyRoyaltiesPayload> {
  const monthStr = rawBillingMonth && parseBillingMonth(rawBillingMonth)
    ? rawBillingMonth
    : getDefaultBillingMonth();
  const parsed = parseBillingMonth(monthStr)!;

  const { config: franchisorConfig, schemaReady } = await getFranchisorRoyaltyConfig(supabase);
  if (!schemaReady) {
    return {
      billingMonth: parsed.billingMonth,
      monthLabel: parsed.label,
      periodStart: parsed.periodStartIso,
      periodEnd: parsed.periodEndIso,
      isClosed: parsed.isClosed,
      schemaReady: false,
      franchisorConfig,
      summary: emptySummary(),
      statements: [],
    };
  }

  const [statementsRes, locationsRes, tenantsRes, mandatesRes] = await Promise.all([
    supabase
      .from('royalty_statements')
      .select('*')
      .eq('billing_month', parsed.billingMonth)
      .order('created_at', { ascending: true }),
    supabase
      .from('locations')
      .select('id, tenant_id, name, email, is_active')
      .order('name'),
    supabase.from('tenants').select('id, name'),
    supabase
      .from('location_royalty_payment_methods')
      .select(
        'location_id, tenant_id, stripe_customer_id, stripe_payment_method_id, stripe_setup_intent_id, stripe_mandate_id, bank_name, bank_last4, account_type, mandate_status, authorized_at, authorized_email',
      ),
  ]);

  const rawStatements = (statementsRes.data ?? []) as Array<Record<string, unknown>>;
  if (rawStatements.length === 0 && opts?.autoGenerateIfEmpty) {
    return generateMonthlyRoyaltyStatements(supabase, parsed.billingMonth);
  }

  const statementIds = rawStatements.map((s) => s.id as string);
  const [adjustmentsRes, attemptsRes] =
    statementIds.length > 0
      ? await Promise.all([
          supabase
            .from('royalty_statement_adjustments')
            .select('id, statement_id, amount_cents, reason, created_by_email, created_at')
            .in('statement_id', statementIds)
            .order('created_at', { ascending: true }),
          supabase
            .from('royalty_collection_attempts')
            .select(
              'id, statement_id, attempt_number, amount_cents, idempotency_key, stripe_payment_intent_id, status, failure_code, failure_reason, initiated_at, settled_at',
            )
            .in('statement_id', statementIds)
            .order('attempt_number', { ascending: false }),
        ])
      : [{ data: [] }, { data: [] }];

  const locMap = new Map<string, { name: string; email: string | null }>();
  for (const l of (locationsRes.data ?? []) as Array<{
    id: string;
    name: string;
    email: string | null;
  }>) {
    locMap.set(l.id, { name: l.name, email: l.email ?? null });
  }

  const tenantMap = new Map<string, string>();
  for (const t of (tenantsRes.data ?? []) as Array<{ id: string; name: string }>) {
    tenantMap.set(t.id, t.name);
  }

  const mandateMap = new Map<string, LocationAchMandate>();
  for (const m of (mandatesRes.data ?? []) as Array<Record<string, unknown>>) {
    mandateMap.set(m.location_id as string, {
      locationId: m.location_id as string,
      tenantId: m.tenant_id as string,
      stripeCustomerId: (m.stripe_customer_id as string | null) ?? null,
      stripePaymentMethodId: (m.stripe_payment_method_id as string | null) ?? null,
      stripeSetupIntentId: (m.stripe_setup_intent_id as string | null) ?? null,
      stripeMandateId: (m.stripe_mandate_id as string | null) ?? null,
      bankName: (m.bank_name as string | null) ?? null,
      bankLast4: (m.bank_last4 as string | null) ?? null,
      accountType: (m.account_type as string | null) ?? null,
      mandateStatus: ((m.mandate_status as string | null) ?? 'not_connected') as AchMandateStatus,
      authorizedAt: (m.authorized_at as string | null) ?? null,
      authorizedEmail: (m.authorized_email as string | null) ?? null,
    });
  }

  const adjustmentsByStmt = new Map<string, RoyaltyAdjustmentItem[]>();
  for (const a of (adjustmentsRes.data ?? []) as Array<Record<string, unknown>>) {
    const sid = a.statement_id as string;
    const list = adjustmentsByStmt.get(sid) ?? [];
    list.push({
      id: a.id as string,
      statementId: sid,
      amountCents: Number(a.amount_cents ?? 0),
      reason: String(a.reason ?? ''),
      createdByEmail: (a.created_by_email as string | null) ?? null,
      createdAt: String(a.created_at ?? ''),
    });
    adjustmentsByStmt.set(sid, list);
  }

  const attemptsByStmt = new Map<string, RoyaltyCollectionAttemptItem[]>();
  for (const att of (attemptsRes.data ?? []) as Array<Record<string, unknown>>) {
    const sid = att.statement_id as string;
    const list = attemptsByStmt.get(sid) ?? [];
    list.push({
      id: att.id as string,
      statementId: sid,
      attemptNumber: Number(att.attempt_number ?? 1),
      amountCents: Number(att.amount_cents ?? 0),
      idempotencyKey: String(att.idempotency_key ?? ''),
      stripePaymentIntentId: (att.stripe_payment_intent_id as string | null) ?? null,
      status: String(att.status ?? 'processing') as RoyaltyCollectionAttemptItem['status'],
      failureCode: (att.failure_code as string | null) ?? null,
      failureReason: (att.failure_reason as string | null) ?? null,
      initiatedAt: String(att.initiated_at ?? ''),
      settledAt: (att.settled_at as string | null) ?? null,
    });
    attemptsByStmt.set(sid, list);
  }

  const statements: HQRoyaltyStatementRow[] = rawStatements
    .map((s) => {
      const locId = s.location_id as string;
      const tid = s.tenant_id as string;
      const loc = locMap.get(locId);
      const mandate = mandateMap.get(locId) ?? {
        locationId: locId,
        tenantId: tid,
        stripeCustomerId: null,
        stripePaymentMethodId: null,
        stripeSetupIntentId: null,
        stripeMandateId: null,
        bankName: null,
        bankLast4: null,
        accountType: null,
        mandateStatus: 'not_connected' as AchMandateStatus,
        authorizedAt: null,
        authorizedEmail: null,
      };
      return {
        id: s.id as string,
        tenantId: tid,
        tenantName: tenantMap.get(tid) ?? '—',
        locationId: locId,
        locationName: loc?.name ?? 'Unknown Location',
        locationEmail: loc?.email ?? null,
        billingMonth: s.billing_month as string,
        periodStart: String(s.period_start ?? parsed.periodStartIso),
        periodEnd: String(s.period_end ?? parsed.periodEndIso),
        grossRevenueCents: Number(s.gross_revenue_cents ?? 0),
        refundsCents: Number(s.refunds_cents ?? 0),
        netEligibleRevenueCents: Number(s.net_eligible_revenue_cents ?? 0),
        royaltyRate: Number(s.royalty_rate ?? DEFAULT_ROYALTY_RATE),
        calculatedRoyaltyCents: Number(s.calculated_royalty_cents ?? 0),
        adjustmentCents: Number(s.adjustment_cents ?? 0),
        totalDueCents: Number(s.total_due_cents ?? 0),
        status: String(s.status ?? 'draft') as RoyaltyStatementStatus,
        stripePaymentIntentId: (s.stripe_payment_intent_id as string | null) ?? null,
        stripeTransferDestination: (s.stripe_transfer_destination as string | null) ?? null,
        chargeInitiatedAt: (s.charge_initiated_at as string | null) ?? null,
        paidAt: (s.paid_at as string | null) ?? null,
        failedAt: (s.failed_at as string | null) ?? null,
        failureReason: (s.failure_reason as string | null) ?? null,
        receiptUrl: (s.receipt_url as string | null) ?? null,
        calculatedAt: String(s.calculated_at ?? s.updated_at ?? ''),
        mandate,
        adjustments: adjustmentsByStmt.get(s.id as string) ?? [],
        attempts: attemptsByStmt.get(s.id as string) ?? [],
      };
    })
    .sort((a, b) => a.locationName.localeCompare(b.locationName));

  const summary = computeSummary(statements);

  return {
    billingMonth: parsed.billingMonth,
    monthLabel: parsed.label,
    periodStart: parsed.periodStartIso,
    periodEnd: parsed.periodEndIso,
    isClosed: parsed.isClosed,
    schemaReady: true,
    franchisorConfig,
    summary,
    statements,
  };
}

/**
 * Recompute a single statement's adjustment_cents, total_due_cents, and status
 * after adding or removing a manual line-item adjustment.
 */
export async function recomputeStatementAfterAdjustment(
  supabase: SupabaseClient,
  statementId: string,
): Promise<{ totalDueCents: number; adjustmentCents: number; status: RoyaltyStatementStatus }> {
  const [{ data: stmt, error: stmtErr }, { data: adjs }, { config: franchisorConfig }] =
    await Promise.all([
      supabase.from('royalty_statements').select('*').eq('id', statementId).single(),
      supabase
        .from('royalty_statement_adjustments')
        .select('amount_cents')
        .eq('statement_id', statementId),
      getFranchisorRoyaltyConfig(supabase),
    ]);

  if (stmtErr || !stmt) {
    throw new Error('Royalty statement not found');
  }

  const { data: mandate } = await supabase
    .from('location_royalty_payment_methods')
    .select('mandate_status, stripe_customer_id, stripe_payment_method_id')
    .eq('location_id', stmt.location_id)
    .maybeSingle();

  const adjustmentCents = (adjs ?? []).reduce(
    (sum, r) => sum + Number((r as { amount_cents?: number }).amount_cents ?? 0),
    0,
  );
  const calculatedRoyaltyCents = Number(stmt.calculated_royalty_cents ?? 0);
  const totalDueCents = Math.max(0, calculatedRoyaltyCents + adjustmentCents);

  const hasFranchisorAccount =
    Boolean(franchisorConfig.franchisorStripeAccountId) &&
    franchisorConfig.franchisorAccountStatus === 'connected';
  const hasActiveMandate =
    mandate?.mandate_status === 'active' &&
    Boolean(mandate.stripe_customer_id) &&
    Boolean(mandate.stripe_payment_method_id);

  const nextStatus = deriveStatementStatus({
    currentStatus: stmt.status as RoyaltyStatementStatus,
    totalDueCents,
    hasActiveMandate,
    hasFranchisorAccount,
  });

  const { error: updErr } = await supabase
    .from('royalty_statements')
    .update({
      adjustment_cents: adjustmentCents,
      total_due_cents: totalDueCents,
      status: nextStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', statementId);

  if (updErr) {
    throw new Error(`Failed to update statement totals: ${updErr.message}`);
  }

  return { totalDueCents, adjustmentCents, status: nextStatus };
}

/**
 * Load read-only royalty statements and ACH mandates for a location owner's tenant.
 * Gracefully degrades to empty arrays if the migration has not yet been applied.
 */
export async function getOwnerRoyaltyOverview(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<{
  schemaReady: boolean;
  mandates: LocationAchMandate[];
  statements: OwnerRoyaltyStatementRow[];
}> {
  if (!tenantId) {
    return { schemaReady: true, mandates: [], statements: [] };
  }

  const [mandatesRes, statementsRes, locationsRes] = await Promise.all([
    supabase
      .from('location_royalty_payment_methods')
      .select(
        'location_id, tenant_id, stripe_customer_id, stripe_payment_method_id, stripe_setup_intent_id, stripe_mandate_id, bank_name, bank_last4, account_type, mandate_status, authorized_at, authorized_email',
      )
      .eq('tenant_id', tenantId),
    supabase
      .from('royalty_statements')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('billing_month', { ascending: false })
      .limit(100),
    supabase.from('locations').select('id, name').eq('tenant_id', tenantId),
  ]);

  if (
    (mandatesRes.error && isMissingTableError(mandatesRes.error)) ||
    (statementsRes.error && isMissingTableError(statementsRes.error))
  ) {
    return { schemaReady: false, mandates: [], statements: [] };
  }

  const locNameMap = new Map<string, string>();
  for (const l of (locationsRes.data ?? []) as Array<{ id: string; name: string }>) {
    locNameMap.set(l.id, l.name);
  }

  const rawStatements = (statementsRes.data ?? []) as Array<Record<string, unknown>>;
  const stmtIds = rawStatements.map((s) => s.id as string);
  const adjustmentsByStmt = new Map<string, RoyaltyAdjustmentItem[]>();

  if (stmtIds.length > 0) {
    const adjRes = await supabase
      .from('royalty_statement_adjustments')
      .select('id, statement_id, amount_cents, reason, created_by_email, created_at')
      .in('statement_id', stmtIds)
      .order('created_at', { ascending: true });
    for (const a of (adjRes.data ?? []) as Array<Record<string, unknown>>) {
      const sid = a.statement_id as string;
      const list = adjustmentsByStmt.get(sid) ?? [];
      list.push({
        id: a.id as string,
        statementId: sid,
        amountCents: Number(a.amount_cents ?? 0),
        reason: String(a.reason ?? ''),
        createdByEmail: (a.created_by_email as string | null) ?? null,
        createdAt: String(a.created_at ?? ''),
      });
      adjustmentsByStmt.set(sid, list);
    }
  }

  const mandates: LocationAchMandate[] = ((mandatesRes.data ?? []) as Array<Record<string, unknown>>).map(
    (m) => ({
      locationId: m.location_id as string,
      tenantId: m.tenant_id as string,
      stripeCustomerId: (m.stripe_customer_id as string | null) ?? null,
      stripePaymentMethodId: (m.stripe_payment_method_id as string | null) ?? null,
      stripeSetupIntentId: (m.stripe_setup_intent_id as string | null) ?? null,
      stripeMandateId: (m.stripe_mandate_id as string | null) ?? null,
      bankName: (m.bank_name as string | null) ?? null,
      bankLast4: (m.bank_last4 as string | null) ?? null,
      accountType: (m.account_type as string | null) ?? null,
      mandateStatus: ((m.mandate_status as string | null) ?? 'not_connected') as AchMandateStatus,
      authorizedAt: (m.authorized_at as string | null) ?? null,
      authorizedEmail: (m.authorized_email as string | null) ?? null,
    }),
  );

  const statements: OwnerRoyaltyStatementRow[] = rawStatements.map((s) => ({
    id: s.id as string,
    locationId: s.location_id as string,
    locationName: locNameMap.get(s.location_id as string) ?? 'Location',
    billingMonth: s.billing_month as string,
    periodStart: String(s.period_start ?? ''),
    periodEnd: String(s.period_end ?? ''),
    grossRevenueCents: Number(s.gross_revenue_cents ?? 0),
    refundsCents: Number(s.refunds_cents ?? 0),
    netEligibleRevenueCents: Number(s.net_eligible_revenue_cents ?? 0),
    royaltyRate: Number(s.royalty_rate ?? DEFAULT_ROYALTY_RATE),
    calculatedRoyaltyCents: Number(s.calculated_royalty_cents ?? 0),
    adjustmentCents: Number(s.adjustment_cents ?? 0),
    totalDueCents: Number(s.total_due_cents ?? 0),
    status: String(s.status ?? 'draft') as RoyaltyStatementStatus,
    stripePaymentIntentId: (s.stripe_payment_intent_id as string | null) ?? null,
    chargeInitiatedAt: (s.charge_initiated_at as string | null) ?? null,
    paidAt: (s.paid_at as string | null) ?? null,
    failedAt: (s.failed_at as string | null) ?? null,
    failureReason: (s.failure_reason as string | null) ?? null,
    receiptUrl: (s.receipt_url as string | null) ?? null,
    adjustments: adjustmentsByStmt.get(s.id as string) ?? [],
  }));

  return { schemaReady: true, mandates, statements };
}

function emptySummary(): HQMonthlyRoyaltiesSummary {
  return {
    locationCount: 0,
    totalGrossRevenueCents: 0,
    totalRefundsCents: 0,
    totalNetEligibleRevenueCents: 0,
    totalCalculatedRoyaltyCents: 0,
    totalAdjustmentCents: 0,
    totalDueCents: 0,
    paidCount: 0,
    paidCents: 0,
    processingCount: 0,
    processingCents: 0,
    readyCount: 0,
    readyCents: 0,
    draftCount: 0,
    draftCents: 0,
    failedCount: 0,
    failedCents: 0,
  };
}

function computeSummary(statements: HQRoyaltyStatementRow[]): HQMonthlyRoyaltiesSummary {
  const s = emptySummary();
  s.locationCount = statements.length;
  for (const row of statements) {
    s.totalGrossRevenueCents += row.grossRevenueCents;
    s.totalRefundsCents += row.refundsCents;
    s.totalNetEligibleRevenueCents += row.netEligibleRevenueCents;
    s.totalCalculatedRoyaltyCents += row.calculatedRoyaltyCents;
    s.totalAdjustmentCents += row.adjustmentCents;
    s.totalDueCents += row.totalDueCents;

    if (row.status === 'paid') {
      s.paidCount += 1;
      s.paidCents += row.totalDueCents;
    } else if (row.status === 'processing') {
      s.processingCount += 1;
      s.processingCents += row.totalDueCents;
    } else if (row.status === 'ready') {
      s.readyCount += 1;
      s.readyCents += row.totalDueCents;
    } else if (row.status === 'failed') {
      s.failedCount += 1;
      s.failedCents += row.totalDueCents;
    } else {
      s.draftCount += 1;
      s.draftCents += row.totalDueCents;
    }
  }
  return s;
}
