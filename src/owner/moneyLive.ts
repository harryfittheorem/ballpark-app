import type { SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/utils/error';

import { isUuid, uuidList, uuidOrNull } from './ids';
import { attendancePercent, blankCheckout, blankSignup, emptyPipeline, ledgerGapNote, percentChange, pipelineFromSnapshot } from './money';
import type {
  CatalogItem,
  FailedCharge,
  LedgerRow,
  LocationBilling,
  LocationBooks,
  MemberProfile,
  MessageThread,
  MoneyDesk,
  OwnerLocation,
  PromoOffer,
} from './types';

const db = supabase as unknown as SupabaseClient;

interface PaymentRow {
  id: string;
  amount_cents: number;
  error_code: string | null;
  family_id: string;
  membership_id: string | null;
  created_at: string;
  status: string;
}

interface FamilyRow {
  id: string;
  parent_first_name: string | null;
  parent_last_name: string | null;
  primary_location_id: string | null;
  card_brand: string | null;
  card_last4: string | null;
  created_at: string;
}

interface AdjustmentRow {
  id: string;
  kind: string;
  amount_cents: number;
  reason: string | null;
  state: string | null;
  created_at: string;
  payment_event_id: string;
}

function weekStart(now: Date): Date {
  const start = new Date(now);
  start.setDate(start.getDate() - 6);
  start.setHours(0, 0, 0, 0);
  return start;
}

function dayStart(now: Date): Date {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start;
}

function priorWeekStart(now: Date): Date {
  const start = weekStart(now);
  start.setDate(start.getDate() - 7);
  return start;
}

function parentName(family: FamilyRow | undefined): string {
  if (!family) return 'Member';
  const name = [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ');
  return name || 'Member';
}

function weekLabel(now: Date): string {
  const start = weekStart(now);
  const fmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  return `${fmt.format(start)}–${fmt.format(now)}`;
}

async function safeRows<T>(notices: string[], label: string, run: () => Promise<T[]>): Promise<T[] | null> {
  try {
    return await run();
  } catch (error) {
    notices.push(`${label}: ${errorMessage(error)}`);
    return null;
  }
}

export async function buildLiveMoney(input: {
  locations: OwnerLocation[];
  activeLocationId?: string;
  members: MemberProfile[];
  threads: MessageThread[];
  notices: string[];
  now?: Date;
}): Promise<MoneyDesk> {
  const now = input.now ?? new Date();
  const todayStart = dayStart(now);
  const thisWeek = weekStart(now);
  const lastWeek = priorWeekStart(now);
  const notices = input.notices;

  const payments = await safeRows(notices, 'Payments', async () => {
    const { data, error } = await supabase
      .from('payment_events')
      .select('id, amount_cents, error_code, family_id, membership_id, created_at, status')
      .gte('created_at', lastWeek.toISOString())
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw error;
    return (data ?? []) as PaymentRow[];
  });

  const familyIds = uuidList((payments ?? []).map((row) => row.family_id));
  const families = familyIds.length
    ? await safeRows(notices, 'Payment families', async () => {
      const { data, error } = await supabase
        .from('families')
        .select('id, parent_first_name, parent_last_name, primary_location_id, card_brand, card_last4, created_at')
        .in('id', familyIds);
      if (error) throw error;
      return (data ?? []) as FamilyRow[];
    })
    : [];
  const familyById = new Map((families ?? []).map((family) => [family.id, family]));

  const adjustments = await safeRows(notices, 'Refunds and disputes', async () => {
    const { data, error } = await db
      .from('billing_adjustments')
      .select('id, kind, amount_cents, reason, state, created_at, payment_event_id')
      .order('created_at', { ascending: false })
      .limit(40);
    if (error) throw error;
    return (data ?? []) as AdjustmentRow[];
  });

  const plans = await safeRows(notices, 'Memberships', async () => {
    const { data, error } = await supabase
      .from('membership_plans')
      .select('id, name, description, amount_cents, is_active')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    return data ?? [];
  });

  const billingRows = await safeRows(notices, 'POS tax and billing', async () => {
    const { data, error } = await db
      .from('locations')
      .select('id, pos_tax_rate_bps, stripe_account_id, stripe_onboarding_status, stripe_payout_interval');
    if (error) throw error;
    return (data ?? []) as Array<{
      id: string;
      pos_tax_rate_bps: number | null;
      stripe_account_id: string | null;
      stripe_onboarding_status: string | null;
      stripe_payout_interval: string | null;
    }>;
  });

  const products = await safeRows(notices, 'Products', readProducts);

  const newFamilies = await safeRows(notices, 'New members', async () => {
    const { data, error } = await supabase
      .from('families')
      .select('id, primary_location_id, created_at')
      .gte('created_at', thisWeek.toISOString());
    if (error) throw error;
    return data ?? [];
  });

  const waiver = await safeRows(notices, 'Waiver', async () => {
    const { data, error } = await supabase
      .from('waivers')
      .select('id, version')
      .eq('is_active', true)
      .order('version', { ascending: false })
      .limit(1);
    if (error) throw error;
    return data ?? [];
  });

  const catalog: CatalogItem[] = [];
  for (const plan of plans ?? []) {
    catalog.push({
      id: plan.id,
      category: 'membership',
      name: plan.name,
      detail: plan.description || 'Monthly membership',
      priceCents: plan.amount_cents,
      planId: plan.id,
    });
  }
  catalog.push(...productItems(products ?? []));

  const paymentRows = payments ?? [];
  const paidRows = paymentRows.filter((row) => row.status === 'paid');
  const adjustmentRows = adjustments ?? [];
  const gapNote = ledgerGapNote({
    paidCount: paidRows.length,
    adjustmentCount: adjustmentRows.length,
    adjustmentsReadable: adjustments !== null,
  });

  const books: LocationBooks[] = input.locations.map((location) => {
    const atLocation = (row: PaymentRow) => familyById.get(row.family_id)?.primary_location_id === location.id;
    const todayPaid = paidRows.filter((row) => atLocation(row) && new Date(row.created_at) >= todayStart);
    const weekPaid = paidRows.filter((row) => atLocation(row) && new Date(row.created_at) >= thisWeek);
    const priorPaid = paidRows.filter((row) => {
      if (!atLocation(row)) return false;
      const at = new Date(row.created_at);
      return at >= lastWeek && at < thisWeek;
    });
    const failed: FailedCharge[] = paymentRows
      .filter((row) => row.status === 'failed' && atLocation(row))
      .slice(0, 8)
      .map((row) => {
        const family = familyById.get(row.family_id);
        const last4 = family?.card_last4;
        return {
          id: row.id,
          memberId: row.family_id,
          membershipId: row.membership_id,
          name: parentName(family),
          detail: row.error_code || (last4 ? `Card •• ${last4}` : 'Card declined'),
          amountCents: row.amount_cents,
          state: 'open',
          error: null,
        };
      });
    const eventIds = new Set(paymentRows.filter(atLocation).map((row) => row.id));
    const disputes: LedgerRow[] = [];
    const refunds: LedgerRow[] = [];
    if (paidRows.length > 0) {
      for (const row of adjustmentRows) {
        if (!eventIds.has(row.payment_event_id)) continue;
        const item: LedgerRow = {
          id: row.id,
          kind: row.kind === 'dispute' ? 'dispute' : 'refund',
          title: row.kind === 'dispute' ? 'Dispute' : 'Refund',
          detail: row.reason || row.state || 'Recorded from Stripe',
          amountCents: row.amount_cents,
          actionLabel: row.kind === 'dispute' && row.state && /needs_response|warning_needs_response/.test(row.state) ? 'Review' : null,
        };
        if (item.kind === 'dispute') disputes.push(item);
        else refunds.push(item);
      }
    }
    const weekCents = weekPaid.reduce((sum, row) => sum + row.amount_cents, 0);
    const priorCents = priorPaid.reduce((sum, row) => sum + row.amount_cents, 0);
    return {
      locationId: location.id,
      todayCents: todayPaid.reduce((sum, row) => sum + row.amount_cents, 0),
      comparePercent: percentChange(weekCents, priorCents),
      compareLabel: 'WoW',
      paidCount: todayPaid.length,
      failed,
      disputes,
      refunds,
      weekCents,
      attendancePercent: null,
      newMembers: (newFamilies ?? []).filter((family) => family.primary_location_id === location.id).length,
    };
  });

  const tasks = [
    ...input.threads.filter((thread) => thread.unreplied).slice(0, 4).map((thread) => ({
      id: `task-${thread.id}`,
      title: `Follow up w/ ${thread.name}`,
      detail: thread.atLabel,
      action: 'text' as const,
      done: false,
      threadId: thread.id,
    })),
    ...input.members.filter((member) => member.lowCredits).slice(0, 4).map((member) => ({
      id: `task-pack-${member.id}`,
      title: `Renew ${member.name}’s pack`,
      detail: member.packName,
      action: 'sell' as const,
      done: false,
      memberId: member.id,
    })),
  ];

  let pipeline = emptyPipeline();
  let pipelineNote: string | null = 'The sales pipeline is not on this phone yet. Open the board on the front desk.';
  const pipelineLocation = uuidOrNull(input.activeLocationId) || uuidOrNull(input.locations[0]?.id);
  if (pipelineLocation) {
    try {
      const { data, error } = await db.rpc('crm_sales_snapshot', { p_location: pipelineLocation });
      if (!error && data && typeof data === 'object') {
        pipeline = pipelineFromSnapshot(data as { stages?: { id?: string; name?: string }[]; opportunities?: { stage_id?: string }[] });
        pipelineNote = null;
      } else if (error) {
        pipelineNote = 'The sales board could not be read from this phone.';
      }
    } catch {
      pipelineNote = 'The sales board could not be read from this phone.';
    }
  }

  const billingLocationId = uuidOrNull(input.activeLocationId) || uuidOrNull(input.locations[0]?.id);
  let billing = billingFromRows(billingRows, billingLocationId);
  const context = await portalSend('GET', '/api/owner/pos/context');
  if (context.ok && context.json) {
    const fromContext = billingFromContext(context.json, billingLocationId);
    if (fromContext) billing = fromContext;
  } else if (!billingRows) {
    notices.push('POS tax and billing: the location tax rate could not be read.');
  }

  return {
    gapNote,
    source: 'live',
    weekLabel: weekLabel(now),
    pointsPerDollar: 100,
    books,
    catalog,
    taxRateBps: billing.taxRateBps,
    billing,
    promos: [],
    pipeline,
    pipelineNote,
    tasks,
    reviews: await readPhoneReviews(uuidOrNull(input.activeLocationId) || uuidOrNull(input.locations[0]?.id) || undefined),
    checkout: {
      // Nothing is in the cart until staff tap it.
      ...blankCheckout('', ''),
      // A customer has to be picked on purpose. Split pay stays off.
      method: 'saved-card',
      splitOn: false,
    },
    drafts: [],
    signup: blankSignup(catalog[0]?.id ?? ''),
    waiverId: waiver?.[0]?.id ?? null,
  };
}

export function applyLiveAttendance(desk: MoneyDesk, here: number, booked: number, locationId: string): MoneyDesk {
  return {
    ...desk,
    books: desk.books.map((book) => (
      book.locationId === locationId
        ? { ...book, attendancePercent: attendancePercent(here, booked) }
        : book
    )),
  };
}

/** The same check, and the same wording, as the web point of sale. */
export async function liveValidatePromo(code: string, subtotalCents: number): Promise<{ ok: true; promo: PromoOffer } | { ok: false; error: string }> {
  const reply = await portalSend('POST', '/api/owner/pos/validate-promo', { code, subtotal_cents: subtotalCents });
  const body = reply.json as { code?: string; discount_type?: string; discount_value?: number } | null;
  if (!reply.ok || !body?.code || (body.discount_type !== 'percent' && body.discount_type !== 'fixed') || typeof body.discount_value !== 'number') {
    return { ok: false, error: reply.ok ? 'Invalid promo code' : reply.message };
  }
  return { ok: true, promo: { code: body.code, discountType: body.discount_type, discountValue: body.discount_value } };
}

type ProductRow = {
  id: string;
  name: string;
  description: string | null;
  category: string;
  dollar_price_cents: number | null;
  inventory_count?: number | null;
  pack_sessions?: number | null;
  pack_session_type_id?: string | null;
};

async function readProducts(): Promise<ProductRow[]> {
  const read = (columns: string) => db
    .from('products')
    .select(columns)
    .eq('is_active', true)
    .eq('is_purchasable', true)
    .order('sort_order', { ascending: true });
  const base = 'id, name, description, category, dollar_price_cents, is_active, is_purchasable, inventory_count';
  let { data, error } = await read(`${base}, pack_sessions, pack_session_type_id`);
  // The pack columns arrive with a database update; sell the rest until then.
  if (error) ({ data, error } = await read(base));
  if (error) throw error;
  return (data ?? []) as unknown as ProductRow[];
}

function productItems(rows: ProductRow[]): CatalogItem[] {
  return rows.flatMap((product) => {
    if (product.dollar_price_cents == null) return [];
    const isPack = product.category === 'sessions' || product.pack_sessions != null;
    return [{
      id: product.id,
      category: isPack ? 'pack' as const : 'retail' as const,
      name: product.name,
      detail: product.description || (isPack ? 'Session pack' : 'Gear and retail'),
      priceCents: product.dollar_price_cents,
      productId: product.id,
      stock: product.inventory_count ?? null,
      isPack,
      packSessions: isPack && product.pack_session_type_id ? product.pack_sessions ?? null : null,
    }];
  });
}

/** Fresh prices and stock after a sale, or after the server refused one. */
export async function liveFetchPosCatalog(): Promise<CatalogItem[]> {
  return productItems(await readProducts());
}

function billingFromRows(
  rows: Array<{
    id: string;
    pos_tax_rate_bps: number | null;
    stripe_account_id: string | null;
    stripe_onboarding_status: string | null;
    stripe_payout_interval: string | null;
  }> | null,
  locationId: string | null,
): LocationBilling {
  const row = rows?.find((item) => item.id === locationId) ?? rows?.[0];
  return {
    taxRateBps: Math.max(0, Math.round(row?.pos_tax_rate_bps ?? 0)),
    stripeConnected: row?.stripe_onboarding_status === 'connected' && Boolean(row?.stripe_account_id),
    stripeOnboardingStatus: row?.stripe_onboarding_status ?? 'not_connected',
    stripePayoutInterval: row?.stripe_payout_interval ?? null,
  };
}

function billingFromContext(json: Record<string, unknown>, locationId: string | null): LocationBilling | null {
  const billing = json.billing;
  if (!billing || typeof billing !== 'object') return null;
  const locations = (billing as { locations?: unknown }).locations;
  if (!Array.isArray(locations)) return null;
  const row = locations.find((item) => item && typeof item === 'object' && (item as { id?: string }).id === locationId)
    ?? locations[0];
  if (!row || typeof row !== 'object') return null;
  const typed = row as {
    posTaxRateBps?: number;
    stripeConnected?: boolean;
    stripeOnboardingStatus?: string;
    stripePayoutInterval?: string | null;
  };
  return {
    taxRateBps: Math.max(0, Math.round(typed.posTaxRateBps ?? 0)),
    stripeConnected: Boolean(typed.stripeConnected),
    stripeOnboardingStatus: typed.stripeOnboardingStatus ?? 'not_connected',
    stripePayoutInterval: typed.stripePayoutInterval ?? null,
  };
}

async function readPhoneReviews(locationId: string | undefined): Promise<MoneyDesk['reviews']> {
  const empty = {
    average: null,
    readyCount: 0,
    unrepliedCount: 0,
    connected: false,
    requestsSent: false,
    replied: false,
  };
  if (!isUuid(locationId)) return empty;
  const status = await portalSend('GET', `/api/owner/reviews?locationId=${locationId}`);
  return {
    average: null,
    readyCount: typeof status.json?.readyCount === 'number' ? status.json.readyCount : 0,
    unrepliedCount: 0,
    connected: false,
    requestsSent: false,
    replied: false,
  };
}

export function portalBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location?.port === '8080') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return `${window.location.protocol}//${host}:5000`;
    }
    return window.location.origin.replace(/:8080$/, '');
  }
  return process.env.EXPO_PUBLIC_PORTAL_URL?.replace(/\/$/, '') ?? '';
}

export const PORTAL_SEND_TIMEOUT_MS = 12_000;
export const PORTAL_ENROLL_TIMEOUT_MS = 45_000;

export async function portalSend(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  timeoutMs: number = PORTAL_SEND_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; message: string; json: Record<string, unknown> | null }> {
  const base = portalBaseUrl();
  if (!base) {
    return { ok: false, status: 0, message: 'The front desk portal link is not set on this phone.', json: null };
  }
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token ?? '';
  let response: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      message: aborted
        ? 'The front desk took too long to answer. Try again.'
        : (errorMessage(error) || 'Could not reach the front desk portal.'),
      json: null,
    };
  } finally {
    clearTimeout(timer);
  }
  const json = await response.json().catch(() => null) as Record<string, unknown> | null;
  const error = typeof json?.error === 'string' && json.error.trim() ? json.error.trim() : null;
  if (response.status === 401) {
    return { ok: false, status: response.status, message: 'The front desk did not accept this phone session.', json };
  }
  if (response.status === 403) {
    return { ok: false, status: response.status, message: error || 'The front desk did not accept this phone session.', json };
  }
  if (!response.ok || json?.ok === false) {
    return { ok: false, status: response.status, message: error || 'The front desk did not complete that.', json };
  }
  return { ok: true, status: response.status, message: 'Saved.', json };
}

export async function portalPost(path: string, body: unknown): Promise<{ ok: boolean; message: string; json?: Record<string, unknown> }> {
  const base = portalBaseUrl();
  if (!base) {
    return { ok: false, message: 'This phone can prepare the sale. The front desk portal link is not set, so nothing was charged.' };
  }
  const { data: { session } } = await supabase.auth.getSession();
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session?.access_token ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: 'Could not reach the front desk portal. Nothing was charged.' };
  }
  const payload = await response.json().catch(() => null) as (Record<string, unknown> & { error?: string; ok?: boolean }) | null;
  if (response.status === 401 || response.status === 403) {
    return { ok: false, message: 'The front desk web session has to approve this. Nothing was charged from this phone.' };
  }
  if (!response.ok || payload?.ok === false) {
    return { ok: false, message: payload?.error || 'The sale did not go through. Nothing was charged.' };
  }
  return { ok: true, message: 'Saved card charged.', json: payload ?? undefined };
}
