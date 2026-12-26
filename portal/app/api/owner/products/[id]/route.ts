import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { normalizeProductCategory } from '@/lib/pos/calculations';
import { resolvePackSettings } from '@/lib/pos/packSettings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * PATCH /api/owner/products/[id]
 * Updates a product's name, SKU, category, cash price, points cost, stock, or active toggle.
 */
async function onPATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireStaffPosAuth();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'Product ID required' }, { status: 400 });
  }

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

  const supabase = createServiceClient();
  const { data: existing, error: fetchErr } = await supabase
    .from('products')
    .select(
      'id, name, description, sku, category, image_url, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, pack_session_type_id, pack_sessions',
    )
    .eq('id', id)
    .eq('tenant_id', auth.tenantId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Product not found' }, { status: 404 });
  }

  const nextName = body.name !== undefined ? body.name.trim() : (existing.name as string);
  if (!nextName) {
    return NextResponse.json({ error: 'Product name cannot be empty' }, { status: 422 });
  }

  const nextRedeemable =
    body.is_redeemable !== undefined ? Boolean(body.is_redeemable) : Boolean(existing.is_redeemable);
  const nextPurchasable =
    body.is_purchasable !== undefined ? Boolean(body.is_purchasable) : Boolean(existing.is_purchasable);

  if (!nextRedeemable && !nextPurchasable) {
    return NextResponse.json(
      { error: 'Product must be either sellable for cash/card or redeemable for points' },
      { status: 422 },
    );
  }

  const nextPointsCost = nextRedeemable
    ? body.points_cost !== undefined
      ? body.points_cost != null
        ? Math.round(Number(body.points_cost))
        : null
      : (existing.points_cost as number | null)
    : null;

  if (nextRedeemable && (!nextPointsCost || nextPointsCost <= 0)) {
    return NextResponse.json(
      { error: 'Points cost must be greater than 0 when redeemable' },
      { status: 422 },
    );
  }

  const nextDollarPriceCents = nextPurchasable
    ? body.dollar_price_cents !== undefined
      ? body.dollar_price_cents != null
        ? Math.round(Number(body.dollar_price_cents))
        : null
      : (existing.dollar_price_cents as number | null)
    : null;

  if (nextPurchasable && (!nextDollarPriceCents || nextDollarPriceCents <= 0)) {
    return NextResponse.json(
      { error: 'Price must be greater than $0.00 when sellable' },
      { status: 422 },
    );
  }

  let nextInventory = existing.inventory_count as number | null;
  if (body.inventory_count !== undefined) {
    if (body.inventory_count === null || String(body.inventory_count) === '') {
      nextInventory = null;
    } else {
      const parsed = Math.round(Number(body.inventory_count));
      if (!Number.isFinite(parsed) || parsed < 0) {
        return NextResponse.json({ error: 'Inventory count must be 0 or greater' }, { status: 422 });
      }
      nextInventory = parsed;
    }
  }

  const updates: Record<string, unknown> = {
    name: nextName,
    description:
      body.description !== undefined ? (body.description?.trim() || null) : existing.description,
    sku: body.sku !== undefined ? (body.sku?.trim() || null) : existing.sku,
    category:
      body.category !== undefined ? normalizeProductCategory(body.category) : existing.category,
    image_url:
      body.image_url !== undefined ? (body.image_url?.trim() || null) : existing.image_url,
    points_cost: nextPointsCost,
    dollar_price_cents: nextDollarPriceCents,
    is_redeemable: nextRedeemable,
    is_purchasable: nextPurchasable,
    inventory_count: nextInventory,
    is_active: body.is_active !== undefined ? Boolean(body.is_active) : Boolean(existing.is_active),
    updated_at: new Date().toISOString(),
  };

  const pack = await resolvePackSettings(supabase, auth.tenantId, String(updates.category), {
    pack_session_type_id: body.pack_session_type_id !== undefined ? body.pack_session_type_id : (existing.pack_session_type_id as string | null),
    pack_sessions: body.pack_sessions !== undefined ? body.pack_sessions : (existing.pack_sessions as number | null),
  });
  if ('error' in pack) return NextResponse.json({ error: pack.error }, { status: 422 });
  Object.assign(updates, pack);

  const { data: updated, error: updateErr } = await supabase
    .from('products')
    .update(updates)
    .eq('id', id)
    .eq('tenant_id', auth.tenantId)
    .select(
      'id, tenant_id, name, description, sku, category, image_url, points_cost, dollar_price_cents, is_redeemable, is_purchasable, inventory_count, is_active, sort_order, pack_session_type_id, pack_sessions',
    )
    .single();

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({ product: updated });
}

export const PATCH = ownerRoute(onPATCH, { tenantWide: 'write' });
