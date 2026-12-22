import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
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
import { authenticateStaffRequest, hasAuthorizationHeader } from '@/lib/mobileStaffAuth';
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
  console.error(`[owner/memberships/update] ${part}:`, error.message);
  return clientErr(500, message);
}

async function onPATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: membershipId } = await params;
  if (!membershipId) return clientErr(400, 'Missing membership id');

  const session = hasAuthorizationHeader(req)
    ? await authenticateStaffRequest(req)
    : (await (await createClient()).auth.getSession()).data.session;
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return clientErr(403, 'Forbidden');
  }

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session) ?? process.env.PORTAL_TENANT_ID ?? '';
  if (!tenantId) return clientErr(403, 'No tenant in token — re-authenticate');

  const body = await req.json().catch(() => ({})) as {
    kid_first_name?: unknown;
    kid_last_name?: unknown;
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
      excludeFamilyId: mem.family_id,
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

  let nextPlanName: string | null = null;
  if (body.plan_name !== undefined) {
    if (typeof body.plan_name !== 'string' || !body.plan_name.trim()) {
      return clientErr(422, 'Program name is required.', 'plan_name');
    }
    const trimmed = body.plan_name.trim();
    if (trimmed !== mem.plan_name) {
      nextPlanName = trimmed;
    }
  }

  // ── Apply validated writes ──────────────────────────────────────────────────
  if (Object.keys(familyUpdate).length > 0) {
    const { error: famErr } = await supabase
      .from('families')
      .update(familyUpdate)
      .eq('id', mem.family_id)
      .eq('tenant_id', tenantId);
    if (famErr) return saveFailed('contact', famErr, 'The contact details could not be saved. Nothing was changed. Please try again.');
  }

  if (Object.keys(kidUpdate).length > 0 && mem.kid_id) {
    const { error: kidErr } = await supabase
      .from('kids')
      .update(kidUpdate)
      .eq('id', mem.kid_id)
      .eq('family_id', mem.family_id);
    if (kidErr) {
      return saveFailed('athlete', kidErr, Object.keys(familyUpdate).length > 0
        ? 'The contact details were saved, but the athlete details could not be saved. Please try again.'
        : 'The athlete details could not be saved. Please try again.');
    }
  }

  if (nextPlanName) {
    const { error: planErr } = await supabase
      .from('memberships')
      .update({ plan_name: nextPlanName, updated_at: new Date().toISOString() })
      .eq('id', membershipId)
      .eq('tenant_id', tenantId);
    if (planErr) {
      return saveFailed('program', planErr, Object.keys(familyUpdate).length + Object.keys(kidUpdate).length > 0
        ? 'The profile was saved, but the program could not be changed. Please try again.'
        : 'The program could not be changed. Please try again.');
    }
  }

  return NextResponse.json({
    ok: true,
    ...(kidUpdate.first_name !== undefined ? { kid_first_name: kidUpdate.first_name } : {}),
    ...(kidUpdate.last_name !== undefined ? { kid_last_name: kidUpdate.last_name } : {}),
    ...(kidUpdate.age_group !== undefined ? { age_group: kidUpdate.age_group } : {}),
  });
}

export const PATCH = ownerRoute(onPATCH, { ids: { id: 'membership' } });
