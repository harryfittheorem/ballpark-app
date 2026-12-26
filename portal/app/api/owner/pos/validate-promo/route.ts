import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';
import { calculatePromoDiscountCents } from '@/lib/pos/calculations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/owner/pos/validate-promo
 * Read-only promo code validation for Front-Desk POS checkout.
 * Body: { code: string, subtotal_cents: number }
 */
async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth(req);
  if (!auth.ok) return auth.response;

  let body: { code?: string; subtotal_cents?: number };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const rawCode = (body.code ?? '').trim();
  if (!rawCode) {
    return NextResponse.json({ ok: false, error: 'Enter a promo code' }, { status: 422 });
  }

  const subtotalCents = Math.max(0, Math.round(Number(body.subtotal_cents ?? 0)));
  const supabase = createServiceClient();

  const { data: rows, error } = await supabase
    .from('promo_codes')
    .select('id, code, discount_type, discount_value, max_redemptions, redemptions_used, expires_at, is_active')
    .eq('tenant_id', auth.tenantId)
    .ilike('code', rawCode)
    .limit(1);

  if (error) {
    return NextResponse.json({ ok: false, error: 'Could not validate promo code' }, { status: 500 });
  }

  const promo = rows?.[0] as {
    id: string;
    code: string;
    discount_type: 'percent' | 'fixed';
    discount_value: number;
    max_redemptions: number | null;
    redemptions_used: number;
    expires_at: string | null;
    is_active: boolean;
  } | undefined;

  if (!promo || !promo.is_active) {
    return NextResponse.json({ ok: false, error: 'Promo code is invalid or inactive' }, { status: 404 });
  }

  if (promo.expires_at && new Date(promo.expires_at).getTime() <= Date.now()) {
    return NextResponse.json({ ok: false, error: 'Promo code has expired' }, { status: 422 });
  }

  if (promo.max_redemptions !== null && promo.redemptions_used >= promo.max_redemptions) {
    return NextResponse.json({ ok: false, error: 'Promo code has reached its redemption limit' }, { status: 422 });
  }

  const discountCents = calculatePromoDiscountCents(subtotalCents, {
    discountType: promo.discount_type,
    discountValue: promo.discount_value,
  });

  return NextResponse.json({
    ok: true,
    id: promo.id,
    code: promo.code,
    discount_type: promo.discount_type,
    discount_value: promo.discount_value,
    discount_cents: discountCents,
  });
}

export const POST = ownerRoute(onPOST);
