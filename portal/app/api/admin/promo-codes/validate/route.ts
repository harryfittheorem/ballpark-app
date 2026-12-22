import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget, teamScope } from '@/lib/agent/requestScope';
/**
 * POST /api/admin/promo-codes/validate
 *
 * Read-only promo code check for the membership activation UI discount preview.
 * Does NOT consume the code (no redemptions_used increment).
 * Actual atomic consumption happens in /api/memberships/activate after Stripe succeeds.
 *
 * Body: { code: string, plan_name?: string }
 *   plan_name — the membership's plan_name (e.g. "Elite Monthly"). When provided,
 *   PLAN_MISMATCH fires if the code has applicable_plan_names set and this plan is
 *   not in the list.
 *
 * Returns:
 *   { ok: true, discount_type, discount_value, stripe_promotion_code_id, code }
 *   { ok: false, error_code: 'INVALID'|'EXPIRED'|'EXHAUSTED'|'PLAN_MISMATCH'|'FORBIDDEN' }
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

/** validate_promo_code for a team token: that function refuses the issuer's superadmin login. Same rules, same answers. */
async function checkPromoCode(tenantId: string, code: string, plan: string | null) {
  const no = (error_code: string) => ({ ok: false, error_code });
  // Compared in code: a stored code is matched without regard to case, and "_" must stay a literal.
  const { data, error } = await createServiceClient().from('promo_codes')
    .select('id, code, discount_type, discount_value, stripe_promotion_code_id, is_active, expires_at, max_redemptions, redemptions_used, applicable_plan_names')
    .eq('tenant_id', tenantId);
  if (error) throw new Error('Promo codes could not be checked.');
  const row = (data ?? []).find((promo) => promo.code.toLowerCase() === code.toLowerCase());
  if (!row?.is_active) return no('INVALID');
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return no('EXPIRED');
  if (row.max_redemptions !== null && row.redemptions_used >= row.max_redemptions) return no('EXHAUSTED');
  if (plan && row.applicable_plan_names?.length && !row.applicable_plan_names.includes(plan)) return no('PLAN_MISMATCH');
  const { id, discount_type, discount_value, stripe_promotion_code_id } = row;
  return { ok: true, id, code: row.code, discount_type, discount_value, stripe_promotion_code_id };
}

async function onPOST(req: NextRequest) {
  const phone = req.headers.get('authorization') != null
    ? await (await import('@/lib/phoneStaff')).phoneStaff(req)
    : null;
  const supabase = phone?.client ?? await createClient();
  const session = phone ? phone.session : (await supabase.auth.getSession()).data.session;
  if (!session) return err(401, 'Unauthorized');
  const role = readAppRole(session);
  if (role !== 'admin' && role !== 'owner' && !agentTarget(session?.user?.id)) return err(403, 'Forbidden');

  let body: { code?: string; plan_name?: string };
  try {
    body = await req.json();
  } catch {
    return err(400, 'Invalid JSON');
  }

  const code = (body.code ?? '').trim();
  if (!code) return err(422, 'code is required');

  const team = teamScope();
  if (team) return NextResponse.json(await checkPromoCode(team.tenantId!, code, body.plan_name?.trim() || null));

  // Pass plan_name as p_plan_name so PLAN_MISMATCH fires when applicable_plan_names
  // is set and this plan is not in the allowed list.
  const { data, error } = await supabase.rpc('validate_promo_code', {
    p_code: code,
    p_plan_name: body.plan_name?.trim() ?? null,
  });

  if (error) {
    console.error('[promo-codes/validate] RPC error:', error.message);
    return err(500, error.message);
  }

  return NextResponse.json(data as Record<string, unknown>);
}

export const POST = ownerRoute(onPOST);
