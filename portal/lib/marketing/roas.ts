import { summarizeAdjustments, type BillingAdjustmentRow } from "../billing/adjustments";
import {
  buildHierarchyIndex,
  resolveAttributionAgainstHierarchy,
  sanitizeLeadAttribution,
  type HierarchyAdRow,
  type HierarchyMatchStatus,
} from "../crm/attribution";
import type { LeadAttribution } from "../crm/forms-types";
import type { AdDailyPoint } from "./types";

export interface RoasSubmissionInput {
  id: string;
  location_id: string;
  source_kind: string;
  contact_id: string | null;
  thread_id: string | null;
  /** Only populated from verified relational links (crm_threads.family_id or verified families.id). */
  family_id: string | null;
  form_name?: string | null;
  attribution: LeadAttribution | Record<string, unknown> | null;
  created_at: string;
}

export interface RoasMembershipInput {
  id: string;
  family_id: string;
  kid_id: string | null;
  plan_name: string;
  plan_type: string;
  status: string;
  started_at: string;
}

export interface RoasPaymentInput {
  id: string;
  family_id: string;
  membership_id: string | null;
  amount_cents: number;
  status: string;
  revenue_category?: string | null;
  stripe_payment_intent_id?: string | null;
  created_at: string;
  currency?: string | null;
}

export type CohortMaturity = "mature" | "partial" | "immature";

export interface RoasWindowMetrics {
  days: 30 | 60 | 90 | null;
  label: string;
  net_minor: number;
  paying_families: number;
  roas: number | null;
  maturity: CohortMaturity;
  maturity_note: string | null;
}

export interface RoasMetricsBlock {
  spend_minor: number | null;
  meta_leads: number | null;
  crm_leads: number;
  new_paying_families: number;
  new_paid_athletes: number;
  conversion_rate: number | null;
  cac_minor: number | null;
  upfront_net_minor: number;
  cumulative_net_minor: number;
  realized_value_per_family_minor: number | null;
  upfront_roas: number | null;
  cumulative_roas: number | null;
  windows: {
    d30: RoasWindowMetrics;
    d60: RoasWindowMetrics;
    d90: RoasWindowMetrics;
    lifetime: RoasWindowMetrics;
  };
}

export interface RoasAdRow extends RoasMetricsBlock {
  id: string;
  name: string;
  adset_id: string;
  campaign_id: string;
}

export interface RoasAdSetRow extends RoasMetricsBlock {
  id: string;
  name: string;
  campaign_id: string;
  ads: RoasAdRow[];
}

export interface RoasCampaignRow extends RoasMetricsBlock {
  id: string;
  name: string;
  adsets: RoasAdSetRow[];
}

export type UnmatchedReasonCode =
  | "test_submission"
  | "organic_lead"
  | "pre_existing_payer"
  | "no_family_link"
  | "missing_meta_ids"
  | "name_only_no_meta_ids"
  | "unscoped_meta_id"
  | "conflicting_meta_ids"
  | "non_meta_source"
  | "no_crm_lead_before_payment";

export interface RoasAuditPayment {
  payment_id: string;
  membership_id: string;
  kid_id: string | null;
  plan_name: string | null;
  payment_kind: "upfront" | "balance_or_renewal";
  created_at: string;
  days_from_lead: number;
  gross_minor: number;
  refunded_minor: number;
  disputed_minor: number;
  net_minor: number;
}

export interface RoasAuditRecord {
  kind: "credited_family" | "credited_lead_unconverted" | "excluded_lead" | "unassigned_sale";
  family_id: string | null;
  contact_id: string | null;
  submission_id: string | null;
  acquisition_at: string | null;
  acquisition_date: string | null;
  source_kind: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  adset_id: string | null;
  adset_name: string | null;
  ad_id: string | null;
  ad_name: string | null;
  reason: UnmatchedReasonCode | null;
  reason_label: string | null;
  upfront_net_minor: number;
  cumulative_net_minor: number;
  payments: RoasAuditPayment[];
}

export interface RoasUnattributedSummary {
  test_submissions_excluded: number;
  organic_leads: number;
  non_meta_leads: number;
  missing_or_unscoped_meta_leads: number;
  pre_existing_payers_excluded: number;
  leads_without_family_link: number;
  unassigned_new_paying_families: number;
  unassigned_net_minor: number;
  reason_counts: Record<string, number>;
}

export interface MarketingReturnsReport {
  window: { from: string; to: string };
  timezone: string;
  as_of: string;
  currency: string | null;
  payment_currency: string | null;
  currency_mismatch: boolean;
  incomplete_spend: boolean;
  spend_coverage: { from: string; to: string } | null;
  totals: RoasMetricsBlock;
  campaigns: RoasCampaignRow[];
  unattributed: RoasUnattributedSummary;
  audit: RoasAuditRecord[];
  notes: string[];
}

export interface EstimatedMarketingRoi {
  contribution_margin_pct: number;
  break_even_roas: number;
  estimated_roi: number | null;
  agency_fee_minor: number;
  total_marketing_cost_minor: number | null;
}

export interface BlendedMarketingSummary {
  agency_fee_minor: number;
  total_marketing_cost_minor: number | null;
  blended_roas: number | null;
  fully_loaded_cac_minor: number | null;
}

/** Prorates a monthly agency/management retainer across a date window using a 30-day billing month. */
export function prorateMonthlyFeeMinor(
  monthlyFeeMinor: number | null | undefined,
  windowDays: number
): number {
  if (monthlyFeeMinor === null || monthlyFeeMinor === undefined || !Number.isFinite(monthlyFeeMinor) || monthlyFeeMinor <= 0) {
    return 0;
  }
  if (!Number.isFinite(windowDays) || windowDays <= 0) return 0;
  return Math.round((monthlyFeeMinor * windowDays) / 30);
}

/** Computes total marketing cost, blended ROAS, and fully-loaded CAC when an agency fee is included. */
export function computeBlendedMarketingSummary(params: {
  netMinor: number | null;
  spendMinor: number | null;
  newCustomers: number;
  agencyFeeMinor?: number | null;
}): BlendedMarketingSummary {
  const feeMinor =
    params.agencyFeeMinor !== null &&
    params.agencyFeeMinor !== undefined &&
    Number.isFinite(params.agencyFeeMinor) &&
    params.agencyFeeMinor > 0
      ? params.agencyFeeMinor
      : 0;
  const totalCost = params.spendMinor !== null ? params.spendMinor + feeMinor : null;
  const blendedRoas =
    params.netMinor !== null && totalCost !== null && totalCost > 0
      ? params.netMinor / totalCost
      : null;
  const fullyLoadedCac =
    totalCost !== null && params.newCustomers > 0
      ? totalCost / params.newCustomers
      : null;
  return {
    agency_fee_minor: feeMinor,
    total_marketing_cost_minor: totalCost,
    blended_roas: blendedRoas,
    fully_loaded_cac_minor: fullyLoadedCac,
  };
}

/**
 * Pure optional estimated marketing ROI formula:
 *   total_cost = spend + agency_fee
 *   estimated_roi = (net_revenue * contribution_margin - total_cost) / total_cost
 *   break_even_roas = total_cost / (spend * contribution_margin)  [or 1 / contribution_margin when agency_fee = 0]
 * Returns null when no valid contribution margin is entered (never shows a profit estimate without a margin).
 */
export function computeEstimatedMarketingRoi(
  netMinor: number | null,
  spendMinor: number | null,
  contributionMarginPct: number | null | undefined,
  agencyFeeMinor?: number | null
): EstimatedMarketingRoi | null {
  if (contributionMarginPct === null || contributionMarginPct === undefined || !Number.isFinite(contributionMarginPct)) {
    return null;
  }
  if (contributionMarginPct <= 0 || contributionMarginPct > 100) return null;
  const margin = contributionMarginPct / 100;
  const feeMinor =
    agencyFeeMinor !== null && agencyFeeMinor !== undefined && Number.isFinite(agencyFeeMinor) && agencyFeeMinor > 0
      ? agencyFeeMinor
      : 0;
  const totalCost = spendMinor !== null ? spendMinor + feeMinor : null;
  const breakEvenRoas =
    feeMinor > 0 && spendMinor !== null && spendMinor > 0 && totalCost !== null
      ? totalCost / (spendMinor * margin)
      : 1 / margin;
  const estimatedRoi =
    netMinor !== null && totalCost !== null && totalCost > 0
      ? (netMinor * margin - totalCost) / totalCost
      : null;
  return {
    contribution_margin_pct: contributionMarginPct,
    break_even_roas: breakEvenRoas,
    estimated_roi: estimatedRoi,
    agency_fee_minor: feeMinor,
    total_marketing_cost_minor: totalCost,
  };
}

export function isoDateInTimeZone(isoOrDate: string | Date, timeZone: string): string {
  const date = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return "1970-01-01";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function evaluateMaturity(
  windowFrom: string,
  windowTo: string,
  asOfDate: string,
  days: 30 | 60 | 90 | null
): { maturity: CohortMaturity; note: string | null } {
  if (days === null) {
    return { maturity: "mature", note: "All net collections recorded through as-of date." };
  }
  const oldestMatures = addCalendarDays(windowFrom, days);
  const newestMatures = addCalendarDays(windowTo, days);
  if (newestMatures <= asOfDate) {
    return { maturity: "mature", note: null };
  }
  if (oldestMatures > asOfDate) {
    return {
      maturity: "immature",
      note: `Immature cohort: no leads in this range have reached ${days} days since capture yet.`,
    };
  }
  return {
    maturity: "partial",
    note: `Partially immature: leads captured after ${addCalendarDays(asOfDate, -days)} have fewer than ${days} days elapsed.`,
  };
}

function safeDivide(num: number | null, den: number | null): number | null {
  if (num === null || den === null || !Number.isFinite(num) || !Number.isFinite(den) || den <= 0) {
    return null;
  }
  return num / den;
}

const REASON_LABELS: Record<UnmatchedReasonCode, string> = {
  test_submission: "Test submission (excluded from ROAS)",
  organic_lead: "Organic Meta lead (no paid ad spend)",
  pre_existing_payer: "Family already had a paid membership before this lead",
  no_family_link: "CRM lead has no verified family link yet",
  missing_meta_ids: "Missing Meta ad, ad set, and campaign IDs",
  name_only_no_meta_ids: "Only campaign/ad names were captured (names alone are never matched)",
  unscoped_meta_id: "Meta ID does not belong to this location's scoped ad account",
  conflicting_meta_ids: "Conflicting Meta campaign/ad set/ad IDs on submission",
  non_meta_source: "First acquisition came from a non-Meta source",
  no_crm_lead_before_payment: "New paying family had no CRM lead recorded before first payment",
};

interface Accumulator {
  spend_minor: number | null;
  meta_leads: number | null;
  crm_leads: number;
  families: Set<string>;
  athletes: Set<string>;
  upfront_net_minor: number;
  cumulative_net_minor: number;
  d30_net: number;
  d30_families: Set<string>;
  d60_net: number;
  d60_families: Set<string>;
  d90_net: number;
  d90_families: Set<string>;
}

function createAccumulator(): Accumulator {
  return {
    spend_minor: null,
    meta_leads: null,
    crm_leads: 0,
    families: new Set(),
    athletes: new Set(),
    upfront_net_minor: 0,
    cumulative_net_minor: 0,
    d30_net: 0,
    d30_families: new Set(),
    d60_net: 0,
    d60_families: new Set(),
    d90_net: 0,
    d90_families: new Set(),
  };
}

function addSpend(acc: Accumulator, spend: number | null, metaLeads: number | null) {
  if (spend !== null && Number.isFinite(spend)) {
    acc.spend_minor = (acc.spend_minor ?? 0) + spend;
  }
  if (metaLeads !== null && Number.isFinite(metaLeads)) {
    acc.meta_leads = (acc.meta_leads ?? 0) + metaLeads;
  }
}

function addCreditedFamily(
  acc: Accumulator,
  familyId: string | null,
  athleteIds: Set<string>,
  payments: RoasAuditPayment[]
) {
  acc.crm_leads += 1;
  if (!familyId || payments.length === 0) return;

  let hasPositivePayment = false;
  let d30Paid = false;
  let d60Paid = false;
  let d90Paid = false;

  for (const p of payments) {
    if (p.gross_minor > 0 || p.net_minor > 0) hasPositivePayment = true;
    acc.cumulative_net_minor += p.net_minor;
    if (p.payment_kind === "upfront") {
      acc.upfront_net_minor += p.net_minor;
    }
    if (p.days_from_lead <= 30) {
      acc.d30_net += p.net_minor;
      d30Paid = true;
    }
    if (p.days_from_lead <= 60) {
      acc.d60_net += p.net_minor;
      d60Paid = true;
    }
    if (p.days_from_lead <= 90) {
      acc.d90_net += p.net_minor;
      d90Paid = true;
    }
  }

  if (hasPositivePayment) {
    acc.families.add(familyId);
    for (const kid of athleteIds) acc.athletes.add(kid);
    if (d30Paid) acc.d30_families.add(familyId);
    if (d60Paid) acc.d60_families.add(familyId);
    if (d90Paid) acc.d90_families.add(familyId);
  }
}

function finalizeBlock(
  acc: Accumulator,
  opts: {
    windowFrom: string;
    windowTo: string;
    asOfDate: string;
    currencyMismatch: boolean;
  }
): RoasMetricsBlock {
  const payingFamilies = acc.families.size;
  const spend = acc.spend_minor;
  const canComputeMoneyRatios = !opts.currencyMismatch;

  const m30 = evaluateMaturity(opts.windowFrom, opts.windowTo, opts.asOfDate, 30);
  const m60 = evaluateMaturity(opts.windowFrom, opts.windowTo, opts.asOfDate, 60);
  const m90 = evaluateMaturity(opts.windowFrom, opts.windowTo, opts.asOfDate, 90);
  const mLife = evaluateMaturity(opts.windowFrom, opts.windowTo, opts.asOfDate, null);

  return {
    spend_minor: spend,
    meta_leads: acc.meta_leads,
    crm_leads: acc.crm_leads,
    new_paying_families: payingFamilies,
    new_paid_athletes: acc.athletes.size,
    conversion_rate: safeDivide(payingFamilies, acc.crm_leads),
    cac_minor: canComputeMoneyRatios && spend !== null && payingFamilies > 0 ? Math.round(spend / payingFamilies) : null,
    upfront_net_minor: acc.upfront_net_minor,
    cumulative_net_minor: acc.cumulative_net_minor,
    realized_value_per_family_minor: payingFamilies > 0 ? Math.round(acc.cumulative_net_minor / payingFamilies) : null,
    upfront_roas: canComputeMoneyRatios ? safeDivide(acc.upfront_net_minor, spend) : null,
    cumulative_roas: canComputeMoneyRatios ? safeDivide(acc.cumulative_net_minor, spend) : null,
    windows: {
      d30: {
        days: 30,
        label: "30-day",
        net_minor: acc.d30_net,
        paying_families: acc.d30_families.size,
        roas: canComputeMoneyRatios ? safeDivide(acc.d30_net, spend) : null,
        maturity: m30.maturity,
        maturity_note: m30.note,
      },
      d60: {
        days: 60,
        label: "60-day",
        net_minor: acc.d60_net,
        paying_families: acc.d60_families.size,
        roas: canComputeMoneyRatios ? safeDivide(acc.d60_net, spend) : null,
        maturity: m60.maturity,
        maturity_note: m60.note,
      },
      d90: {
        days: 90,
        label: "90-day",
        net_minor: acc.d90_net,
        paying_families: acc.d90_families.size,
        roas: canComputeMoneyRatios ? safeDivide(acc.d90_net, spend) : null,
        maturity: m90.maturity,
        maturity_note: m90.note,
      },
      lifetime: {
        days: null,
        label: "Lifetime to date",
        net_minor: acc.cumulative_net_minor,
        paying_families: payingFamilies,
        roas: canComputeMoneyRatios ? safeDivide(acc.cumulative_net_minor, spend) : null,
        maturity: mLife.maturity,
        maturity_note: mLife.note,
      },
    },
  };
}

function statusToReason(status: HierarchyMatchStatus): UnmatchedReasonCode {
  switch (status) {
    case "organic":
      return "organic_lead";
    case "unscoped_id":
      return "unscoped_meta_id";
    case "conflicting_ids":
      return "conflicting_meta_ids";
    case "name_only":
      return "name_only_no_meta_ids";
    case "missing_ids":
      return "missing_meta_ids";
    default:
      return "non_meta_source";
  }
}

export interface CalculateRoasInput {
  window: { from: string; to: string };
  timezone: string;
  asOf?: Date;
  spendCurrency: string | null;
  paymentCurrency?: string | null;
  incompleteSpend?: boolean;
  spendCoverage?: { from: string; to: string } | null;
  /** Daily ad rows covering the location's saved ad account. */
  spendRows: AdDailyPoint[];
  /** Optional broader hierarchy rows for ID validation/label resolution beyond the selected date window. */
  hierarchyRows?: HierarchyAdRow[];
  /** ALL submissions for this location across all sources and dates (not pre-filtered). */
  submissions: RoasSubmissionInput[];
  memberships: RoasMembershipInput[];
  payments: RoasPaymentInput[];
  adjustments?: BillingAdjustmentRow[];
}

/**
 * Core Membership ROAS by Ad cohort engine.
 * - Evaluates first-touch acquisition across all sources & dates before report filtering.
 * - Aligns saved spend and unique CRM leads by acquisition date in the reporting timezone.
 * - Reconciles refunds & disputes via billing/adjustments rules; excludes failed, waived & future payments.
 * - Recomputes every total and ratio from underlying sums; guards zero denominators, mixed currencies & incomplete spend.
 */
export function calculateMembershipRoas(input: CalculateRoasInput): MarketingReturnsReport {
  const asOf = input.asOf ?? new Date();
  const asOfMs = asOf.getTime();
  const tz = input.timezone || "UTC";
  const asOfDate = isoDateInTimeZone(asOf, tz);
  const { from, to } = input.window;

  const notes: string[] = [];

  // 1. Reconcile membership payments & adjustments
  const membershipById = new Map<string, RoasMembershipInput>(input.memberships.map((m) => [m.id, m]));
  const adjustmentSummary = summarizeAdjustments(input.adjustments ?? []);

  // Deduplicate paid membership payments (exclude failed, waived, refunded, non-membership, future)
  const seenPaymentIds = new Set<string>();
  const seenIntentIds = new Set<string>();
  const observedPaymentCurrencies = new Set<string>();

  const validPayments = [...input.payments]
    .sort((a, b) => {
      const tA = Date.parse(a.created_at) || 0;
      const tB = Date.parse(b.created_at) || 0;
      if (tA !== tB) return tA - tB;
      return a.id.localeCompare(b.id);
    })
    .filter((p) => {
      if (!p.membership_id) return false;
      if (p.revenue_category && p.revenue_category !== "membership") return false;
      if (p.status !== "paid") return false;
      const ts = Date.parse(p.created_at);
      if (!Number.isFinite(ts) || ts > asOfMs) return false;
      if (seenPaymentIds.has(p.id)) return false;
      if (p.stripe_payment_intent_id && seenIntentIds.has(p.stripe_payment_intent_id)) return false;
      seenPaymentIds.add(p.id);
      if (p.stripe_payment_intent_id) seenIntentIds.add(p.stripe_payment_intent_id);
      if (p.currency) observedPaymentCurrencies.add(p.currency.toUpperCase());
      return true;
    });

  const paymentCurrency =
    input.paymentCurrency?.toUpperCase() ||
    (observedPaymentCurrencies.size === 1 ? [...observedPaymentCurrencies][0] : observedPaymentCurrencies.size > 1 ? "MIXED" : "USD");
  const spendCurrency = input.spendCurrency ? input.spendCurrency.toUpperCase() : null;
  const currencyMismatch =
    paymentCurrency === "MIXED" ||
    Boolean(spendCurrency && paymentCurrency && spendCurrency !== paymentCurrency);

  if (currencyMismatch) {
    notes.push(
      paymentCurrency === "MIXED"
        ? "Membership payments contain multiple currencies; ROAS and CAC are withheld."
        : `Ad account currency (${spendCurrency}) differs from payment currency (${paymentCurrency}); ROAS and CAC are withheld.`
    );
  }

  const spendCoverage = input.spendCoverage ?? null;
  const coverageShort = Boolean(spendCoverage && (from < spendCoverage.from || to > spendCoverage.to));
  const incompleteSpend = Boolean(input.incompleteSpend || coverageShort);
  if (coverageShort && spendCoverage) {
    notes.push(
      `Saved spend covers ${spendCoverage.from} to ${spendCoverage.to}; selected dates extend outside saved spend history.`
    );
  } else if (input.incompleteSpend) {
    notes.push("Saved Meta spend snapshot is marked incomplete; totals may be partial.");
  }

  // Group valid payments by family_id & identify upfront vs follow-on/renewal
  const paymentsByFamily = new Map<
    string,
    Array<{
      payment: RoasPaymentInput;
      membership: RoasMembershipInput | undefined;
      ts: number;
      gross_minor: number;
      refunded_minor: number;
      disputed_minor: number;
      net_minor: number;
      payment_kind: "upfront" | "balance_or_renewal";
    }>
  >();

  const firstPaymentByMembership = new Map<string, string>();
  const firstPaymentTsByFamily = new Map<string, number>();

  for (const p of validPayments) {
    const ts = Date.parse(p.created_at);
    if (!firstPaymentByMembership.has(p.membership_id!)) {
      firstPaymentByMembership.set(p.membership_id!, p.id);
    }
    const existingFamTs = firstPaymentTsByFamily.get(p.family_id);
    if (existingFamTs === undefined || ts < existingFamTs) {
      firstPaymentTsByFamily.set(p.family_id, ts);
    }
  }

  const UPFRONT_WINDOW_MS = 24 * 60 * 60 * 1000;
  for (const p of validPayments) {
    const ts = Date.parse(p.created_at);
    const adj = adjustmentSummary.byPaymentId.get(p.id);
    const gross = Math.max(0, Math.round(Number(p.amount_cents) || 0));
    const refunded = adj?.refundedCents ?? 0;
    const disputed = adj?.disputedCents ?? 0;
    const net = Math.max(0, gross - refunded - disputed);

    const famFirstTs = firstPaymentTsByFamily.get(p.family_id) ?? ts;
    const isFirstForMembership = firstPaymentByMembership.get(p.membership_id!) === p.id;
    const isUpfront = isFirstForMembership && ts - famFirstTs <= UPFRONT_WINDOW_MS;

    const list = paymentsByFamily.get(p.family_id) ?? [];
    list.push({
      payment: p,
      membership: p.membership_id ? membershipById.get(p.membership_id) : undefined,
      ts,
      gross_minor: gross,
      refunded_minor: refunded,
      disputed_minor: disputed,
      net_minor: net,
      payment_kind: isUpfront ? "upfront" : "balance_or_renewal",
    });
    paymentsByFamily.set(p.family_id, list);
  }

  // 2. Build hierarchy index from saved ad rows & accumulate ALL spend in [from, to]
  const allHierarchyRows: HierarchyAdRow[] = [...(input.hierarchyRows ?? []), ...input.spendRows];
  const hierarchyIndex = buildHierarchyIndex(allHierarchyRows);

  const totalAcc = createAccumulator();
  const campaignMap = new Map<
    string,
    {
      id: string;
      name: string;
      acc: Accumulator;
      adsets: Map<
        string,
        {
          id: string;
          name: string;
          acc: Accumulator;
          ads: Map<string, { id: string; name: string; acc: Accumulator }>;
        }
      >;
    }
  >();

  const ensureCampaign = (campaignId: string, name?: string | null) => {
    let camp = campaignMap.get(campaignId);
    if (!camp) {
      const savedName = hierarchyIndex.campaigns.get(campaignId)?.name;
      camp = {
        id: campaignId,
        name: name?.trim() || savedName || `Campaign ${campaignId}`,
        acc: createAccumulator(),
        adsets: new Map(),
      };
      campaignMap.set(campaignId, camp);
    } else if (name?.trim() && camp.name.startsWith("Campaign ")) {
      camp.name = name.trim();
    }
    return camp;
  };

  const ensureAdSet = (campaignId: string, adsetId: string, campName?: string | null, adsetName?: string | null) => {
    const camp = ensureCampaign(campaignId, campName);
    let adset = camp.adsets.get(adsetId);
    if (!adset) {
      const savedName = hierarchyIndex.adsets.get(adsetId)?.name;
      adset = {
        id: adsetId,
        name: adsetName?.trim() || savedName || `Ad Set ${adsetId}`,
        acc: createAccumulator(),
        ads: new Map(),
      };
      camp.adsets.set(adsetId, adset);
    } else if (adsetName?.trim() && adset.name.startsWith("Ad Set ")) {
      adset.name = adsetName.trim();
    }
    return { camp, adset };
  };

  const ensureAd = (
    campaignId: string,
    adsetId: string,
    adId: string,
    campName?: string | null,
    adsetName?: string | null,
    adName?: string | null
  ) => {
    const { camp, adset } = ensureAdSet(campaignId, adsetId, campName, adsetName);
    let ad = adset.ads.get(adId);
    if (!ad) {
      const savedName = hierarchyIndex.ads.get(adId)?.name;
      ad = {
        id: adId,
        name: adName?.trim() || savedName || `Ad ${adId}`,
        acc: createAccumulator(),
      };
      adset.ads.set(adId, ad);
    } else if (adName?.trim() && ad.name.startsWith("Ad ")) {
      ad.name = adName.trim();
    }
    return { camp, adset, ad };
  };

  for (const row of input.spendRows) {
    if (row.date < from || row.date > to) continue;
    const campId = row.campaign_id || "unknown_campaign";
    const adsetId = row.adset_id || "unknown_adset";
    const adId = row.id;
    const { camp, adset, ad } = ensureAd(campId, adsetId, adId, row.campaign_name, row.adset_name, row.name);
    addSpend(totalAcc, row.spend_minor, row.leads);
    addSpend(camp.acc, row.spend_minor, row.leads);
    addSpend(adset.acc, row.spend_minor, row.leads);
    addSpend(ad.acc, row.spend_minor, row.leads);
  }

  // 3. First-touch acquisition credit across ALL sources & ALL dates before report filtering
  const unattributed: RoasUnattributedSummary = {
    test_submissions_excluded: 0,
    organic_leads: 0,
    non_meta_leads: 0,
    missing_or_unscoped_meta_leads: 0,
    pre_existing_payers_excluded: 0,
    leads_without_family_link: 0,
    unassigned_new_paying_families: 0,
    unassigned_net_minor: 0,
    reason_counts: {},
  };
  const bumpReason = (code: UnmatchedReasonCode) => {
    unattributed.reason_counts[code] = (unattributed.reason_counts[code] ?? 0) + 1;
  };

  const audit: RoasAuditRecord[] = [];

  // Group non-test submissions by canonical contact key (family_id if verified, else thread_id/contact_id)
  const nonTestByKey = new Map<
    string,
    Array<{
      sub: RoasSubmissionInput;
      attr: LeadAttribution;
      submittedAt: string;
      submittedMs: number;
      acqDate: string;
    }>
  >();

  for (const sub of input.submissions) {
    const attr = sanitizeLeadAttribution(sub.attribution || {});
    const submittedAt =
      attr.submitted_at && Number.isFinite(Date.parse(attr.submitted_at))
        ? new Date(attr.submitted_at).toISOString()
        : sub.created_at;
    const submittedMs = Date.parse(submittedAt) || Date.parse(sub.created_at) || 0;
    const acqDate = isoDateInTimeZone(submittedAt, tz);

    if (attr.is_test) {
      if (acqDate >= from && acqDate <= to) {
        unattributed.test_submissions_excluded += 1;
        bumpReason("test_submission");
        audit.push({
          kind: "excluded_lead",
          family_id: sub.family_id,
          contact_id: sub.contact_id,
          submission_id: sub.id,
          acquisition_at: submittedAt,
          acquisition_date: acqDate,
          source_kind: sub.source_kind,
          campaign_id: attr.fb_campaign_id ?? null,
          campaign_name: attr.fb_campaign ?? attr.utm_campaign ?? null,
          adset_id: attr.fb_adset_id ?? null,
          adset_name: attr.fb_adset ?? attr.utm_term ?? null,
          ad_id: attr.fb_ad_id ?? null,
          ad_name: attr.fb_ad ?? attr.utm_content ?? null,
          reason: "test_submission",
          reason_label: REASON_LABELS.test_submission,
          upfront_net_minor: 0,
          cumulative_net_minor: 0,
          payments: [],
        });
      }
      continue;
    }

    const key = sub.family_id
      ? `family:${sub.family_id}`
      : sub.thread_id
        ? `thread:${sub.thread_id}`
        : sub.contact_id
          ? `contact:${sub.contact_id}`
          : `sub:${sub.id}`;

    const list = nonTestByKey.get(key) ?? [];
    list.push({ sub, attr, submittedAt, submittedMs, acqDate });
    nonTestByKey.set(key, list);
  }

  const familiesWithLeadBeforeFirstPayment = new Set<string>();

  for (const [, touches] of nonTestByKey) {
    touches.sort((a, b) => {
      if (a.submittedMs !== b.submittedMs) return a.submittedMs - b.submittedMs;
      const rA = Date.parse(a.sub.created_at) || 0;
      const rB = Date.parse(b.sub.created_at) || 0;
      if (rA !== rB) return rA - rB;
      return a.sub.id.localeCompare(b.sub.id);
    });

    const first = touches[0];
    const familyId = first.sub.family_id;

    // Check pre-existing payer across ALL dates
    const famFirstPayTs = familyId ? firstPaymentTsByFamily.get(familyId) : undefined;
    const isPreExistingPayer = famFirstPayTs !== undefined && famFirstPayTs < first.submittedMs;
    if (familyId && famFirstPayTs !== undefined && !isPreExistingPayer) {
      familiesWithLeadBeforeFirstPayment.add(familyId);
    }

    // Apply report cohort date filter ONLY AFTER first-touch resolution across all sources/dates!
    if (first.acqDate < from || first.acqDate > to) continue;

    const resolved = resolveAttributionAgainstHierarchy(first.attr, hierarchyIndex, first.sub.source_kind);

    if (isPreExistingPayer) {
      unattributed.pre_existing_payers_excluded += 1;
      bumpReason("pre_existing_payer");
      audit.push({
        kind: "excluded_lead",
        family_id: familyId,
        contact_id: first.sub.contact_id,
        submission_id: first.sub.id,
        acquisition_at: first.submittedAt,
        acquisition_date: first.acqDate,
        source_kind: first.sub.source_kind,
        campaign_id: resolved.matched_campaign_id ?? first.attr.fb_campaign_id ?? null,
        campaign_name: resolved.attribution.fb_campaign ?? first.attr.utm_campaign ?? null,
        adset_id: resolved.matched_adset_id ?? first.attr.fb_adset_id ?? null,
        adset_name: resolved.attribution.fb_adset ?? first.attr.utm_term ?? null,
        ad_id: resolved.matched_ad_id ?? first.attr.fb_ad_id ?? null,
        ad_name: resolved.attribution.fb_ad ?? first.attr.utm_content ?? null,
        reason: "pre_existing_payer",
        reason_label: REASON_LABELS.pre_existing_payer,
        upfront_net_minor: 0,
        cumulative_net_minor: 0,
        payments: [],
      });
      continue;
    }

    if (resolved.status !== "matched" || !resolved.matched_campaign_id) {
      const code = statusToReason(resolved.status);
      bumpReason(code);
      if (code === "organic_lead") unattributed.organic_leads += 1;
      else if (code === "non_meta_source") unattributed.non_meta_leads += 1;
      else unattributed.missing_or_unscoped_meta_leads += 1;

      const famPays = familyId ? paymentsByFamily.get(familyId) ?? [] : [];
      const auditPays: RoasAuditPayment[] = famPays
        .filter((p) => p.ts >= first.submittedMs)
        .map((p) => ({
          payment_id: p.payment.id,
          membership_id: p.payment.membership_id!,
          kid_id: p.membership?.kid_id ?? null,
          plan_name: p.membership?.plan_name ?? null,
          payment_kind: p.payment_kind,
          created_at: p.payment.created_at,
          days_from_lead: Math.max(0, (p.ts - first.submittedMs) / 86_400_000),
          gross_minor: p.gross_minor,
          refunded_minor: p.refunded_minor,
          disputed_minor: p.disputed_minor,
          net_minor: p.net_minor,
        }));

      audit.push({
        kind: "excluded_lead",
        family_id: familyId,
        contact_id: first.sub.contact_id,
        submission_id: first.sub.id,
        acquisition_at: first.submittedAt,
        acquisition_date: first.acqDate,
        source_kind: first.sub.source_kind,
        campaign_id: first.attr.fb_campaign_id ?? null,
        campaign_name: first.attr.fb_campaign ?? first.attr.utm_campaign ?? null,
        adset_id: first.attr.fb_adset_id ?? null,
        adset_name: first.attr.fb_adset ?? first.attr.utm_term ?? null,
        ad_id: first.attr.fb_ad_id ?? null,
        ad_name: first.attr.fb_ad ?? first.attr.utm_content ?? null,
        reason: code,
        reason_label: resolved.missing_reason || REASON_LABELS[code],
        upfront_net_minor: auditPays.filter((p) => p.payment_kind === "upfront").reduce((s, p) => s + p.net_minor, 0),
        cumulative_net_minor: auditPays.reduce((s, p) => s + p.net_minor, 0),
        payments: auditPays,
      });
      continue;
    }

    // Matched paid Meta lead!
    const famPays = familyId ? paymentsByFamily.get(familyId) ?? [] : [];
    const eligiblePays = famPays.filter((p) => p.ts >= first.submittedMs);
    const athleteIds = new Set<string>();
    const auditPays: RoasAuditPayment[] = eligiblePays.map((p) => {
      if (p.membership?.kid_id) athleteIds.add(p.membership.kid_id);
      return {
        payment_id: p.payment.id,
        membership_id: p.payment.membership_id!,
        kid_id: p.membership?.kid_id ?? null,
        plan_name: p.membership?.plan_name ?? null,
        payment_kind: p.payment_kind,
        created_at: p.payment.created_at,
        days_from_lead: Math.max(0, (p.ts - first.submittedMs) / 86_400_000),
        gross_minor: p.gross_minor,
        refunded_minor: p.refunded_minor,
        disputed_minor: p.disputed_minor,
        net_minor: p.net_minor,
      };
    });

    if (!familyId) {
      unattributed.leads_without_family_link += 1;
      bumpReason("no_family_link");
    }

    // Credit totals + campaign + adset (if known) + ad (if known)
    addCreditedFamily(totalAcc, familyId, athleteIds, auditPays);
    const camp = ensureCampaign(resolved.matched_campaign_id, resolved.attribution.fb_campaign);
    addCreditedFamily(camp.acc, familyId, athleteIds, auditPays);

    if (resolved.matched_adset_id) {
      const { adset } = ensureAdSet(
        resolved.matched_campaign_id,
        resolved.matched_adset_id,
        resolved.attribution.fb_campaign,
        resolved.attribution.fb_adset
      );
      addCreditedFamily(adset.acc, familyId, athleteIds, auditPays);

      if (resolved.matched_ad_id) {
        const { ad } = ensureAd(
          resolved.matched_campaign_id,
          resolved.matched_adset_id,
          resolved.matched_ad_id,
          resolved.attribution.fb_campaign,
          resolved.attribution.fb_adset,
          resolved.attribution.fb_ad
        );
        addCreditedFamily(ad.acc, familyId, athleteIds, auditPays);
      }
    }

    audit.push({
      kind: auditPays.length > 0 ? "credited_family" : "credited_lead_unconverted",
      family_id: familyId,
      contact_id: first.sub.contact_id,
      submission_id: first.sub.id,
      acquisition_at: first.submittedAt,
      acquisition_date: first.acqDate,
      source_kind: first.sub.source_kind,
      campaign_id: resolved.matched_campaign_id,
      campaign_name: camp.name,
      adset_id: resolved.matched_adset_id,
      adset_name: resolved.attribution.fb_adset ?? null,
      ad_id: resolved.matched_ad_id,
      ad_name: resolved.attribution.fb_ad ?? null,
      reason: !familyId ? "no_family_link" : null,
      reason_label: !familyId ? REASON_LABELS.no_family_link : null,
      upfront_net_minor: auditPays.filter((p) => p.payment_kind === "upfront").reduce((s, p) => s + p.net_minor, 0),
      cumulative_net_minor: auditPays.reduce((s, p) => s + p.net_minor, 0),
      payments: auditPays,
    });
  }

  // 4. Identify unassigned new paying families whose first payment occurred inside [from, to] with no CRM lead before payment
  for (const [familyId, famPays] of paymentsByFamily) {
    if (familiesWithLeadBeforeFirstPayment.has(familyId)) continue;
    const firstTs = firstPaymentTsByFamily.get(familyId);
    if (firstTs === undefined) continue;
    const firstPayDate = isoDateInTimeZone(new Date(firstTs), tz);
    if (firstPayDate < from || firstPayDate > to) continue;

    unattributed.unassigned_new_paying_families += 1;
    bumpReason("no_crm_lead_before_payment");
    const auditPays: RoasAuditPayment[] = famPays.map((p) => ({
      payment_id: p.payment.id,
      membership_id: p.payment.membership_id!,
      kid_id: p.membership?.kid_id ?? null,
      plan_name: p.membership?.plan_name ?? null,
      payment_kind: p.payment_kind,
      created_at: p.payment.created_at,
      days_from_lead: 0,
      gross_minor: p.gross_minor,
      refunded_minor: p.refunded_minor,
      disputed_minor: p.disputed_minor,
      net_minor: p.net_minor,
    }));
    const cumNet = auditPays.reduce((s, p) => s + p.net_minor, 0);
    unattributed.unassigned_net_minor += cumNet;

    audit.push({
      kind: "unassigned_sale",
      family_id: familyId,
      contact_id: `family:${familyId}`,
      submission_id: null,
      acquisition_at: null,
      acquisition_date: firstPayDate,
      source_kind: null,
      campaign_id: null,
      campaign_name: null,
      adset_id: null,
      adset_name: null,
      ad_id: null,
      ad_name: null,
      reason: "no_crm_lead_before_payment",
      reason_label: REASON_LABELS.no_crm_lead_before_payment,
      upfront_net_minor: auditPays.filter((p) => p.payment_kind === "upfront").reduce((s, p) => s + p.net_minor, 0),
      cumulative_net_minor: cumNet,
      payments: auditPays,
    });
  }

  // 5. Finalize nested campaign -> adset -> ad rows (sorted by spend desc, then cumulative_net desc)
  const finalizeOpts = { windowFrom: from, windowTo: to, asOfDate, currencyMismatch };

  const campaigns: RoasCampaignRow[] = [...campaignMap.values()]
    .map((camp) => {
      const adsets: RoasAdSetRow[] = [...camp.adsets.values()]
        .map((adset) => {
          const ads: RoasAdRow[] = [...adset.ads.values()]
            .map((ad) => ({
              id: ad.id,
              name: ad.name,
              adset_id: adset.id,
              campaign_id: camp.id,
              ...finalizeBlock(ad.acc, finalizeOpts),
            }))
            .sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1) || b.cumulative_net_minor - a.cumulative_net_minor);

          return {
            id: adset.id,
            name: adset.name,
            campaign_id: camp.id,
            ...finalizeBlock(adset.acc, finalizeOpts),
            ads,
          };
        })
        .sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1) || b.cumulative_net_minor - a.cumulative_net_minor);

      return {
        id: camp.id,
        name: camp.name,
        ...finalizeBlock(camp.acc, finalizeOpts),
        adsets,
      };
    })
    .sort((a, b) => (b.spend_minor ?? -1) - (a.spend_minor ?? -1) || b.cumulative_net_minor - a.cumulative_net_minor);

  return {
    window: { from, to },
    timezone: tz,
    as_of: asOf.toISOString(),
    currency: spendCurrency,
    payment_currency: paymentCurrency,
    currency_mismatch: currencyMismatch,
    incomplete_spend: incompleteSpend,
    spend_coverage: spendCoverage,
    totals: finalizeBlock(totalAcc, finalizeOpts),
    campaigns,
    unattributed,
    audit: audit.sort((a, b) => {
      const tA = Date.parse(a.acquisition_at || a.acquisition_date || "") || 0;
      const tB = Date.parse(b.acquisition_at || b.acquisition_date || "") || 0;
      return tB - tA;
    }),
    notes,
  };
}
