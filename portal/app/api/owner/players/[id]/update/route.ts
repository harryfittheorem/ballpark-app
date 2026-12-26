import { ownerRoute } from '@/lib/owner/scope';
/**
 * PATCH /api/owner/players/[id]/update
 *
 * Staff action: edit a player's parent contact info (families table) and
 * athlete profile fields (kids table) directly by kid ID, including for
 * players who have zero linked memberships.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { checkMemberEmailAvailability } from '@/lib/memberEmailValidation';
import {
  AGE_GROUP_OPTIONS,
  INVALID_AGE_GROUP_ERROR,
  deriveAgeGroupFromBirthday,
  validateAthleteBirthday,
  validateAthleteSport,
} from '@/lib/athleteProfile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clientErr(status: number, message: string, field?: string) {
  return NextResponse.json(field ? { error: message, field } : { error: message }, { status });
}

/** Database text stays in the server log; staff get a plain sentence. */
function saveFailed(part: string, error: { message: string }, message: string) {
  console.error(`[owner/players/update] ${part}:`, error.message);
  return clientErr(500, message);
}

async function onPATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: kidId } = await params;
  if (!kidId || !/^[0-9a-f-]{36}$/i.test(kidId)) return clientErr(400, 'Invalid player id');

  const phone = req.headers.get('authorization') != null
    ? await (await import('@/lib/phoneStaff')).phoneStaff(req)
    : null;
  const userClient = phone?.client ?? await createClient();
  const session = phone ? phone.session : (await userClient.auth.getSession()).data.session;
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return clientErr(403, 'Forbidden');
  }

  const tenantId = readTenantId(session) ?? process.env.PORTAL_TENANT_ID ?? '';
  if (!tenantId) return clientErr(403, 'No tenant in token — re-authenticate');

  const body = await req.json().catch(() => ({})) as {
    kid_first_name?: unknown;
    kid_last_name?: unknown;
    parent_first_name?: unknown;
    parent_last_name?: unknown;
    parent_email?: unknown;
    parent_phone?: unknown;
    birthday?: unknown;
    sport_type?: unknown;
    age_group?: unknown;
  };

  const supabase = createServiceClient();

  const { data: kid, error: kidErr } = await supabase
    .from('kids')
    .select('id, family_id, families!inner(id, tenant_id, parent_email, parent_user_id)')
    .eq('id', kidId)
    .eq('families.tenant_id', tenantId)
    .maybeSingle();

  if (kidErr || !kid) return clientErr(404, 'Player not found or access denied');

  const rawFam = (kid as unknown as {
    families:
      | { id: string; parent_email: string | null; parent_user_id: string | null }
      | Array<{ id: string; parent_email: string | null; parent_user_id: string | null }>;
  }).families;
  const currentFamily = Array.isArray(rawFam) ? rawFam[0] : rawFam;

  // ── Validate all fields BEFORE performing any database writes ───────────────
  const familyUpdate: Record<string, string | null> = {};
  if (body.parent_first_name !== undefined) {
    if (typeof body.parent_first_name !== 'string' || !body.parent_first_name.trim()) {
      return clientErr(422, 'Parent first name is required.', 'parent_first_name');
    }
    const trimmed = body.parent_first_name.trim();
    if (trimmed.length > 100) {
      return clientErr(422, 'Parent first name must be 100 characters or fewer.', 'parent_first_name');
    }
    familyUpdate.parent_first_name = trimmed;
  }
  if (body.parent_last_name !== undefined) {
    if (body.parent_last_name === null) {
      // families.parent_last_name is NOT NULL, so a cleared name is stored empty.
      familyUpdate.parent_last_name = '';
    } else if (typeof body.parent_last_name === 'string') {
      const trimmed = body.parent_last_name.trim();
      if (trimmed.length > 100) {
        return clientErr(422, 'Parent last name must be 100 characters or fewer.', 'parent_last_name');
      }
      familyUpdate.parent_last_name = trimmed;
    } else {
      return clientErr(422, 'Invalid parent last name.', 'parent_last_name');
    }
  }
  if (body.parent_email !== undefined) {
    const emailCheck = await checkMemberEmailAvailability({
      email: body.parent_email,
      tenantId,
      context: 'edit',
      excludeFamilyId: kid.family_id,
      excludeAuthUserId: currentFamily?.parent_user_id ?? null,
      serviceClient: supabase,
    });
    if (!emailCheck.available) {
      return clientErr(emailCheck.status, emailCheck.error, 'parent_email');
    }
    familyUpdate.parent_email = emailCheck.normalized;
  }
  if (body.parent_phone !== undefined) {
    if (body.parent_phone === null) {
      familyUpdate.parent_phone = null;
    } else if (typeof body.parent_phone === 'string') {
      familyUpdate.parent_phone = body.parent_phone.trim() || null;
    } else {
      return clientErr(422, 'Invalid phone number.', 'parent_phone');
    }
  }

  const kidUpdate: Record<string, string | null> = {};
  if (body.kid_first_name !== undefined) {
    if (typeof body.kid_first_name !== 'string' || !body.kid_first_name.trim()) {
      return clientErr(422, 'Athlete first name is required.', 'kid_first_name');
    }
    const trimmed = body.kid_first_name.trim();
    if (trimmed.length > 100) {
      return clientErr(422, 'Athlete first name must be 100 characters or fewer.', 'kid_first_name');
    }
    kidUpdate.first_name = trimmed;
  }
  if (body.kid_last_name !== undefined) {
    if (body.kid_last_name === null) {
      kidUpdate.last_name = null;
    } else if (typeof body.kid_last_name === 'string') {
      const trimmed = body.kid_last_name.trim();
      if (trimmed.length > 100) {
        return clientErr(422, 'Athlete last name must be 100 characters or fewer.', 'kid_last_name');
      }
      kidUpdate.last_name = trimmed || null;
    } else {
      return clientErr(422, 'Invalid athlete last name.', 'kid_last_name');
    }
  }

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
      const group = body.age_group.trim();
      if (group && !(AGE_GROUP_OPTIONS as readonly string[]).includes(group)) {
        return clientErr(422, INVALID_AGE_GROUP_ERROR, 'age_group');
      }
      kidUpdate.age_group = group || null;
    } else {
      return clientErr(422, INVALID_AGE_GROUP_ERROR, 'age_group');
    }
  } else if (parsedBirthdayValue) {
    const derived = deriveAgeGroupFromBirthday(parsedBirthdayValue);
    if (derived) kidUpdate.age_group = derived;
  }

  // ── Apply validated writes ──────────────────────────────────────────────────
  if (Object.keys(familyUpdate).length > 0) {
    const { error: famErr } = await supabase
      .from('families')
      .update(familyUpdate)
      .eq('id', kid.family_id)
      .eq('tenant_id', tenantId);
    if (famErr) return saveFailed('contact', famErr, 'The contact details could not be saved. Nothing was changed. Please try again.');
  }

  if (Object.keys(kidUpdate).length > 0) {
    const { error: updateKidErr } = await supabase
      .from('kids')
      .update(kidUpdate)
      .eq('id', kid.id)
      .eq('family_id', kid.family_id);
    if (updateKidErr) {
      return saveFailed('athlete', updateKidErr, Object.keys(familyUpdate).length > 0
        ? 'The contact details were saved, but the athlete details could not be saved. Please try again.'
        : 'The athlete details could not be saved. Please try again.');
    }
  }

  return NextResponse.json({
    ok: true,
    ...(kidUpdate.first_name !== undefined ? { kid_first_name: kidUpdate.first_name } : {}),
    ...(kidUpdate.last_name !== undefined ? { kid_last_name: kidUpdate.last_name } : {}),
    ...(kidUpdate.age_group !== undefined ? { age_group: kidUpdate.age_group } : {}),
  });
}

export const PATCH = ownerRoute(onPATCH, { ids: { id: 'kid' } });
