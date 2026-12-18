/**
 * PATCH /api/owner/memberships/[id]/update
 *
 * Staff action: edit a member's editable fields from the member detail
 * page — parent contact info (families table) and the membership's plan
 * name (memberships.plan_name). Tenant-pinned via service client + JWT
 * tenant claim, mirroring the billing-date route's auth pattern.
 *
 * Body: {
 *   parent_first_name?: string
 *   parent_last_name?: string | null
 *   parent_email?: string
 *   parent_phone?: string | null
 *   plan_name?: string
 * }
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { checkMemberEmailAvailability } from '@/lib/memberEmailValidation';
import {
  deriveAgeGroupFromBirthday,
  validateAthleteBirthday,
  validateAthleteSport,
} from '@/lib/athleteProfile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clientErr(status: number, message: string, field?: string) {
  return NextResponse.json(field ? { error: message, field } : { error: message }, { status });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: membershipId } = await params;
  if (!membershipId) return clientErr(400, 'Missing membership id');

  const userClient = await createClient();
  const { data: { session } } = await userClient.auth.getSession();
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return clientErr(403, 'Forbidden');
  }

  const tenantId = readTenantId(session) ?? process.env.PORTAL_TENANT_ID ?? '';
  if (!tenantId) return clientErr(403, 'No tenant in token — re-authenticate');

  const body = await req.json().catch(() => ({})) as {
    parent_first_name?: unknown;
    parent_last_name?: unknown;
    parent_email?: unknown;
    parent_phone?: unknown;
    plan_name?: unknown;
    birthday?: unknown;
    sport_type?: unknown;
    age_group?: unknown;
  };

  const supabase = createServiceClient();

  const { data: mem, error: memErr } = await supabase
    .from('memberships')
    .select('id, family_id, kid_id, plan_name, families!inner(id, parent_email, parent_user_id)')
    .eq('id', membershipId)
    .eq('tenant_id', tenantId)
    .single();

  if (memErr || !mem) return clientErr(404, 'Membership not found or access denied');

  const rawFam = (mem as unknown as {
    families: { id: string; parent_email: string | null; parent_user_id: string | null }
      | Array<{ id: string; parent_email: string | null; parent_user_id: string | null }>;
  }).families;
  const currentFamily = Array.isArray(rawFam) ? rawFam[0] : rawFam;

  const familyUpdate: Record<string, string | null> = {};
  if (typeof body.parent_first_name === 'string' && body.parent_first_name.trim()) {
    familyUpdate.parent_first_name = body.parent_first_name.trim();
  }
  if (typeof body.parent_last_name === 'string' || body.parent_last_name === null) {
    familyUpdate.parent_last_name = typeof body.parent_last_name === 'string'
      ? body.parent_last_name.trim() || null
      : null;
  }
  if (body.parent_email !== undefined) {
    const emailCheck = await checkMemberEmailAvailability({
      email: body.parent_email,
      tenantId,
      context: 'edit',
      excludeFamilyId: mem.family_id,
      excludeAuthUserId: currentFamily?.parent_user_id ?? null,
      serviceClient: supabase,
    });
    if (!emailCheck.available) {
      return clientErr(emailCheck.status, emailCheck.error, 'parent_email');
    }
    familyUpdate.parent_email = emailCheck.normalized;
  }
  if (typeof body.parent_phone === 'string' || body.parent_phone === null) {
    familyUpdate.parent_phone = typeof body.parent_phone === 'string'
      ? body.parent_phone.trim() || null
      : null;
  }

  if (Object.keys(familyUpdate).length > 0) {
    const { error: famErr } = await supabase
      .from('families')
      .update(familyUpdate)
      .eq('id', mem.family_id)
      .eq('tenant_id', tenantId);
    if (famErr) return clientErr(500, `Failed to update contact info: ${famErr.message}`);
  }

  const kidUpdate: Record<string, string | null> = {};
  let parsedBirthdayValue: string | null | undefined = undefined;
  if (body.birthday !== undefined) {
    const bdayCheck = validateAthleteBirthday(body.birthday);
    if (!bdayCheck.ok) return clientErr(422, bdayCheck.error, 'birthday');
    kidUpdate.birthday = bdayCheck.value;
    parsedBirthdayValue = bdayCheck.value;
  }
  if (body.sport_type !== undefined) {
    const sportCheck = validateAthleteSport(body.sport_type);
    if (!sportCheck.ok) return clientErr(422, sportCheck.error, 'sport_type');
    kidUpdate.sport_type = sportCheck.value;
  }
  if (body.age_group !== undefined) {
    if (body.age_group === null) {
      kidUpdate.age_group = null;
    } else if (typeof body.age_group === 'string') {
      kidUpdate.age_group = body.age_group.trim() || null;
    }
  } else if (parsedBirthdayValue) {
    const derived = deriveAgeGroupFromBirthday(parsedBirthdayValue);
    if (derived) kidUpdate.age_group = derived;
  }

  if (Object.keys(kidUpdate).length > 0 && mem.kid_id) {
    const { error: kidErr } = await supabase
      .from('kids')
      .update(kidUpdate)
      .eq('id', mem.kid_id)
      .eq('family_id', mem.family_id);
    if (kidErr) return clientErr(500, `Failed to update athlete info: ${kidErr.message}`);
  }

  if (typeof body.plan_name === 'string' && body.plan_name.trim() && body.plan_name.trim() !== mem.plan_name) {
    const { error: planErr } = await supabase
      .from('memberships')
      .update({ plan_name: body.plan_name.trim(), updated_at: new Date().toISOString() })
      .eq('id', membershipId)
      .eq('tenant_id', tenantId);
    if (planErr) return clientErr(500, `Failed to update program: ${planErr.message}`);
  }

  return NextResponse.json({
    ok: true,
    ...(kidUpdate.age_group !== undefined ? { age_group: kidUpdate.age_group } : {}),
  });
}
