import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { normalizeProductCategory } from '@/lib/pos/calculations';
import { resolvePackSettings } from '@/lib/pos/packSettings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export type CatalogProductRow = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  sku: string | null;
  category: string;
  image_url: string | null;
  points_cost: number | null;
  dollar_price_cents: number | null;
  is_redeemable: boolean;
  is_purchasable: boolean;
  inventory_count: number | null;
  is_active: boolean;
  sort_order: number;
  pack_session_type_id: string | null;
  pack_sessions: number | null;
};

/**
 * GET /api/owner/products
 * Lists all products (retail, points rewards, or dual) for the caller's tenant.
 * Accessible to owner and admin roles.
 */
async function onGET(req: NextRequest) {
  const auth = await requireStaffPosAuth();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const purchasableOnly = searchParams.get('purchasable') === '1';
  const activeOnly = searchParams.get('active') === '1';

  const supabase = createServiceClient();
  let query = supabase
    .from('products')
    .select(
      'id, tenant_id, name, description, sku, category, image_url, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, sort_order, pack_session_type_id, pack_sessions',
    )
    .eq('tenant_id', auth.tenantId)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (purchasableOnly) query = query.eq('is_purchasable', true);
  if (activeOnly) query = query.eq('is_active', true);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ products: (data ?? []) as CatalogProductRow[] });
}

/**
 * POST /api/owner/products
 * Creates a sellable retail item, points reward, or dual product.
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth();
  if (!auth.ok) return auth.response;

  let body: {
    name?: string;
    description?: string | null;
    sku?: string | null;
    category?: string;
    image_url?: string | null;
    points_cost?: number | null;
    dollar_price_cents?: number | null;
    is_redeemable?: boolean;
    is_purchasable?: boolean;
    inventory_count?: number | null;
    is_active?: boolean;
    pack_session_type_id?: string | null;
    pack_sessions?: number | null;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = (body.name ?? '').trim();
  if (!name) {
    return NextResponse.json({ error: 'Product name is required' }, { status: 422 });
  }

  const isRedeemable = Boolean(body.is_redeemable);
  const isPurchasable = Boolean(body.is_purchasable);
  if (!isRedeemable && !isPurchasable) {
    return NextResponse.json(
      { error: 'Product must be either sellable for cash/card or redeemable for points' },
      { status: 422 },
    );
  }

  const pointsCost =
    isRedeemable && body.points_cost != null ? Math.round(Number(body.points_cost)) : null;
  if (isRedeemable && (!pointsCost || pointsCost <= 0)) {
    return NextResponse.json(
      { error: 'Points cost must be greater than 0 when redeemable' },
      { status: 422 },
    );
  }

  const dollarPriceCents =
    isPurchasable && body.dollar_price_cents != null
      ? Math.round(Number(body.dollar_price_cents))
      : null;
  if (isPurchasable && (!dollarPriceCents || dollarPriceCents <= 0)) {
    return NextResponse.json(
      { error: 'Price must be greater than $0.00 when sellable' },
      { status: 422 },
    );
  }

  let inventoryCount: number | null = null;
  if (body.inventory_count !== null && body.inventory_count !== undefined && String(body.inventory_count) !== '') {
    const parsed = Math.round(Number(body.inventory_count));
    if (!Number.isFinite(parsed) || parsed < 0) {
      return NextResponse.json({ error: 'Inventory count must be 0 or greater' }, { status: 422 });
    }
    inventoryCount = parsed;
  }

  const category = normalizeProductCategory(body.category);
  const sku = body.sku ? body.sku.trim() || null : null;
  const description = body.description ? body.description.trim() || null : null;
  const imageUrl = body.image_url ? body.image_url.trim() || null : null;
  const isActive = body.is_active !== false;

  const supabase = createServiceClient();
  const pack = await resolvePackSettings(supabase, auth.tenantId, category, body);
  if ('error' in pack) return NextResponse.json({ error: pack.error }, { status: 422 });
  const { data, error } = await supabase
    .from('products')
    .insert({
      ...pack,
      tenant_id: auth.tenantId,
      name,
      description,
      sku,
      category,
      image_url: imageUrl,
      points_cost: pointsCost,
      dollar_price_cents: dollarPriceCents,
      is_redeemable: isRedeemable,
      is_purchasable: isPurchasable,
      inventory_count: inventoryCount,
      is_active: isActive,
    })
    .select(
      'id, tenant_id, name, description, sku, category, image_url, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, sort_order, pack_session_type_id, pack_sessions',
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ product: data }, { status: 201 });
}

export const GET = ownerRoute(onGET, { tenantWide: 'write' });
export const POST = ownerRoute(onPOST, { tenantWide: 'write' });
