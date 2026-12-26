import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/owner/pos/context
 * Loads everything needed to run the Front-Desk POS:
 *  - Catalog products (all products so staff can both sell and manage catalog)
 *  - Locations with Stripe Connect status, payout interval, and optional flat POS tax rate
 *  - Families with kids and saved card-on-file metadata
 *  - Recent POS orders (last 20)
 *  - Stripe publishable key for Stripe Elements
 *  - Billing summary so the phone can show tax and charge timing
 */
async function onGET(req: Request) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  const supabase = createServiceClient();

  const [productsRes, locationsRes, familiesRes, recentOrdersRes, sessionTypesRes] = await Promise.all([
    supabase
      .from('products')
      .select(
        'id, name, description, sku, category, image_url, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, sort_order, pack_session_type_id, pack_sessions',
      )
      .eq('tenant_id', auth.tenantId)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true }),

    supabase
      .from('locations')
      .select('id, name, email, stripe_account_id, stripe_onboarding_status, stripe_payout_interval, pos_tax_rate_bps')
      .eq('tenant_id', auth.tenantId)
      .order('name', { ascending: true }),

    supabase
      .from('families')
      .select(
        'id, parent_first_name, parent_last_name, parent_email, parent_phone, primary_location_id, stripe_customer_id, stripe_connected_customer_id, card_brand, card_last4, kids(id, first_name, last_name)',
      )
      .eq('tenant_id', auth.tenantId)
      .order('parent_last_name', { ascending: true })
      .limit(500),

    supabase
      .from('pos_orders')
      .select(
        'id, location_id, family_id, customer_type, customer_name, customer_email, payment_mode, subtotal_cents, discount_cents, tax_cents, total_cents, promo_code, card_brand, card_last4, status, receipt_email, receipt_sent_at, receipt_error, fulfillment_error, paid_at, created_at, pos_order_payments(method, amount_cents, status, checkout_url), pos_order_items(id, name, quantity, unit_price_cents, line_total_cents, item_type, category)',
      )
      .eq('tenant_id', auth.tenantId)
      .order('created_at', { ascending: false })
      .limit(20),

    supabase.from('session_types').select('id, name').eq('tenant_id', auth.tenantId).order('name', { ascending: true }),
  ]);

  // Fallback if pos_tax_rate_bps column hasn't been pushed yet in an unmigrated env
  let locations = locationsRes.data ?? [];
  if (locationsRes.error && locationsRes.error.message.includes('pos_tax_rate_bps')) {
    const fallback = await supabase
      .from('locations')
      .select('id, name, email, stripe_account_id, stripe_onboarding_status, stripe_payout_interval')
      .eq('tenant_id', auth.tenantId)
      .order('name', { ascending: true });
    locations = (fallback.data ?? []).map((l) => ({ ...l, pos_tax_rate_bps: 0 }));
  }

  let products = productsRes.data ?? [];
  if (productsRes.error && productsRes.error.message.includes('sku')) {
    const fallback = await supabase
      .from('products')
      .select(
        'id, name, description, category, image_url, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, sort_order',
      )
      .eq('tenant_id', auth.tenantId)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });
    products = (fallback.data ?? []).map((p) => ({ ...p, sku: null, pack_session_type_id: null, pack_sessions: null }));
  }

  const families = (familiesRes.data ?? []).map((f) => {
    const row = f as {
      id: string;
      parent_first_name: string | null;
      parent_last_name: string | null;
      parent_email: string | null;
      parent_phone: string | null;
      primary_location_id: string | null;
      stripe_customer_id: string | null;
      stripe_connected_customer_id: string | null;
      card_brand: string | null;
      card_last4: string | null;
      kids?: Array<{ id: string; first_name: string | null; last_name: string | null }> | null;
    };
    const parentName = [row.parent_first_name, row.parent_last_name].filter(Boolean).join(' ').trim() || 'Family';
    const kidNames = (row.kids ?? [])
      .map((k) => [k.first_name, k.last_name].filter(Boolean).join(' ').trim())
      .filter(Boolean);
    return {
      id: row.id,
      parentName,
      email: row.parent_email ?? null,
      phone: row.parent_phone ?? null,
      primaryLocationId: row.primary_location_id ?? null,
      hasSavedCard: Boolean(row.stripe_customer_id && row.card_last4),
      cardBrand: row.card_brand ?? null,
      cardLast4: row.card_last4 ?? null,
      kidNames,
      kids: (row.kids ?? []).map((k) => ({
        id: k.id,
        name: [k.first_name, k.last_name].filter(Boolean).join(' ').trim() || 'Athlete',
      })),
    };
  });

  const stripePublishableKey =
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    process.env.STRIPE_PUBLISHABLE_KEY ??
    process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ??
    null;

  const billingLocations = locations.map((location) => {
    const row = location as {
      id: string;
      name: string;
      pos_tax_rate_bps?: number | null;
      stripe_account_id?: string | null;
      stripe_onboarding_status?: string | null;
      stripe_payout_interval?: string | null;
    };
    return {
      id: row.id,
      name: row.name,
      posTaxRateBps: row.pos_tax_rate_bps ?? 0,
      stripeConnected: row.stripe_onboarding_status === 'connected' && Boolean(row.stripe_account_id),
      stripeOnboardingStatus: row.stripe_onboarding_status ?? 'not_connected',
      stripePayoutInterval: row.stripe_payout_interval ?? null,
    };
  });

  return NextResponse.json({
    products,
    locations,
    families,
    recentOrders: recentOrdersRes.error ? [] : (recentOrdersRes.data ?? []),
    stripePublishableKey,
    sessionTypes: sessionTypesRes.data ?? [],
    billing: {
      taxColumn: 'locations.pos_tax_rate_bps',
      locations: billingLocations,
    },
  });
}

export const GET = ownerRoute(onGET);
