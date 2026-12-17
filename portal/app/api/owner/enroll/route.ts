/**
 * POST /api/owner/enroll
 *
 * Staff-led enrollment endpoint. Creates auth user + families + kids + family_waivers
 * + memberships in a single transaction-like sequence using the Supabase Admin API.
 *
 * Body: {
 *   parent_first_name: string,
 *   parent_last_name: string,
 *   parent_email: string,
 *   parent_phone?: string,
 *   kid_first_name: string,
 *   kid_last_name?: string,
 *   age_group?: string,
 *   plan_id: string,
 *   waiver_id: string,
 *   signature_image_data: string,  -- base64 data URL (data:image/png;base64,...)
 * }
 *
 * Returns: { ok: true, family_id, kid_id, membership_id }
 */
import { type NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth, isMobileEnrollment } from '@/lib/enrollmentAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  deriveAgeGroupFromBirthday,
  validateAthleteBirthday,
  validateAthleteSport,
} from '@/lib/athleteProfile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function dataUrlToBuffer(dataUrl: string): { buffer: Buffer; mimeType: string } | null {
  const match = dataUrl.match(/^data:([a-zA-Z0-9+/]+\/[a-zA-Z0-9+/]+);base64,(.+)$/);
  if (!match) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], 'base64'),
  };
}

export async function POST(req: NextRequest) {
  const { session } = await enrollmentAuth(req);

  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');

  const tenantId = readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  let body: {
    parent_first_name?: string;
    parent_last_name?: string;
    parent_email?: string;
    parent_phone?: string;
    kid_first_name?: string;
    kid_last_name?: string;
    birthday?: string | null;
    sport_type?: string | null;
    age_group?: string;
    plan_id?: string;
    waiver_id?: string;
    signature_image_data?: string;
    location_id?: string;
    request_id?: string;
  };
  try {
    body = await req.json() as typeof body;
  } catch {
    return err(400, 'Invalid JSON body');
  }

  const {
    parent_first_name, parent_last_name, parent_email, parent_phone,
    kid_first_name, kid_last_name, birthday, sport_type, age_group,
    plan_id, waiver_id, signature_image_data, location_id,
  } = body;

  if (!parent_first_name) return err(422, 'parent_first_name required');
  if (!parent_last_name) return err(422, 'parent_last_name required');
  if (!parent_email) return err(422, 'parent_email required');
  if (!kid_first_name) return err(422, 'kid_first_name required');
  if (!plan_id) return err(422, 'plan_id required');
  if (!waiver_id) return err(422, 'waiver_id required');
  if (!signature_image_data) return err(422, 'signature_image_data required');
  if (![parent_first_name, parent_last_name, parent_email, kid_first_name].every(
    value => typeof value === 'string' && value.trim().length > 0 && value.length <= 254,
  )) return err(422, 'Invalid parent or athlete details');
  if (typeof parent_email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parent_email)) {
    return err(422, 'Invalid parent email');
  }
  const birthdayCheck = validateAthleteBirthday(birthday);
  if (!birthdayCheck.ok) return err(422, birthdayCheck.error);
  const sportCheck = validateAthleteSport(sport_type);
  if (!sportCheck.ok) return err(422, sportCheck.error);
  const resolvedAgeGroup = (typeof age_group === 'string' && age_group.trim())
    ? age_group.trim()
    : deriveAgeGroupFromBirthday(birthdayCheck.value);
  if (typeof signature_image_data !== 'string' ||
      signature_image_data.length > 1_500_000 ||
      !signature_image_data.startsWith('data:image/png;base64,')) {
    return err(422, 'A PNG signature is required (maximum 1 MB)');
  }

  const serviceClient = createServiceClient();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  let reservedUserId: string | null = null;
  if (isMobileEnrollment(req)) {
    const { data: journal, error: journalError } = await serviceClient
      .from('staff_enrollment_requests').select('parent_user_id')
      .eq('id', body.request_id).eq('tenant_id', tenantId).eq('staff_user_id', session.user.id).maybeSingle();
    if (journalError || !journal?.parent_user_id) return err(500, 'Could not reserve the parent account. Retry this enrollment.');
    reservedUserId = journal.parent_user_id as string;
  }

  // ── 1. Load tenant slug (required by handle_new_user trigger) + verify plan
  //       + resolve primary_location_id ────────────────────────────────────────
  //
  // If the caller supplies a location_id (staff-selected from the picker),
  // validate it belongs to this tenant and use it directly.
  // Otherwise fall back to the first connected location (legacy auto-pick).

  const [{ data: tenant }, { data: plan, error: planErr }, { data: connectedLocations }] = await Promise.all([
    serviceClient
      .from('tenants')
      .select('slug')
      .eq('id', tenantId)
      .single(),
    serviceClient
      .from('membership_plans')
      .select('id, name, plan_type, amount_cents, sessions_per_week')
      .eq('id', plan_id)
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .single(),
    // Only run the auto-pick query when no explicit location_id was supplied
    location_id
      ? Promise.resolve({ data: null })
      : serviceClient
          .from('locations')
          .select('id')
          .eq('tenant_id', tenantId)
          .eq('stripe_onboarding_status', 'connected')
          .limit(1),
  ]);

  // If location_id was provided, validate it belongs to this tenant
  let primaryLocationId: string | null = null;
  if (location_id) {
    const { data: specifiedLocation } = await serviceClient
      .from('locations')
      .select('id, stripe_account_id, stripe_onboarding_status')
      .eq('id', location_id)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (!specifiedLocation) return err(422, 'Invalid location_id for this tenant');
    if (isMobileEnrollment(req) && (
      specifiedLocation.stripe_onboarding_status !== 'connected' || !specifiedLocation.stripe_account_id
    )) return err(422, 'Stripe is not connected for this location');
    primaryLocationId = specifiedLocation.id as string;
  } else {
    // Auto-pick: use the first connected location (may be null — enrollment proceeds;
    // only the payment step hard-gates on Stripe being present)
    primaryLocationId = (connectedLocations as Array<{ id: string }> | null)?.[0]?.id ?? null;
  }

  const tenantSlug = (tenant as { slug: string } | null)?.slug;
  if (!tenantSlug) return err(500, 'Could not load tenant configuration');
  if (planErr || !plan) return err(404, 'Plan not found or inactive');

  // ── 2. Verify waiver belongs to this tenant ────────────────────────────────
  const { data: waiver, error: waiverErr } = await serviceClient
    .from('waivers')
    .select('id, tenant_id')
    .eq('id', waiver_id)
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .single();

  if (waiverErr || !waiver) return err(404, 'Waiver not found');

  // ── 3. Check for duplicate email ───────────────────────────────────────────
  // The reserved Auth ID plus service-only metadata is proof that a partial
  // account belongs to this exact request. Never adopt an unrelated duplicate.
  let resumedUserId: string | null = null;
  if (reservedUserId) {
    const { data, error } = await serviceClient.auth.admin.getUserById(reservedUserId);
    if (error && error.status !== 404) return err(502, 'Could not check the reserved parent account. Retry this enrollment.');
    if (data?.user) {
      if (data.user.email?.toLowerCase() !== parent_email.toLowerCase() ||
          data.user.app_metadata?.staff_enrollment_request_id !== body.request_id ||
          data.user.app_metadata?.staff_enrollment_tenant_id !== tenantId) {
        return err(409, 'Reserved parent identity belongs to another account. Contact an administrator.');
      }
      resumedUserId = data.user.id;
    }
  }
  const listRes = resumedUserId ? null : await fetch(
    `${supabaseUrl}/auth/v1/admin/users?filter=${encodeURIComponent(parent_email)}`,
    { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
  );
  if (listRes && !listRes.ok) return err(502, 'Could not check existing accounts. Please retry.');
  const listBody = listRes ? await listRes.json() as { users?: Array<{ email: string; id: string }> } : { users: [] };
  const existing = (listBody.users ?? []).find((u) => u.email?.toLowerCase() === parent_email.toLowerCase());
  if (existing) {
    return err(409, `An account with email ${parent_email} already exists. Use the invite flow to add them.`);
  }

  // ── 4. Create auth user (email_confirm: true so they can sign in immediately) ─
  const tempPassword = crypto.getRandomValues(new Uint8Array(16))
    .reduce((acc, b) => acc + b.toString(16).padStart(2, '0'), '');

  const createUserRes = resumedUserId ? null : await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify({
      ...(reservedUserId ? {
        id: reservedUserId,
        app_metadata: { staff_enrollment_request_id: body.request_id, staff_enrollment_tenant_id: tenantId },
      } : {}),
      email: parent_email,
      password: tempPassword,
      email_confirm: true,
      user_metadata: {
        app_role: 'parent',
        tenant_slug: tenantSlug,
        first_name: parent_first_name,
        last_name: parent_last_name,
      },
    }),
  });

  if (createUserRes && !createUserRes.ok) {
    const createErr = await createUserRes.json().catch(() => ({})) as { msg?: string; message?: string };
    const message = createErr.msg ?? createErr.message ?? 'Failed to create user account';
    const duplicate = /already (?:been )?(?:registered|exists)/i.test(message);
    if (reservedUserId && duplicate) {
      const { data, error } = await serviceClient.auth.admin.getUserById(reservedUserId);
      // If the reserved ID exists, this may be our interrupted create. Never
      // tell the client to discard its request before the normal resume check.
      if (data?.user || (error && error.status !== 404)) {
        return err(502, 'The parent account may have been created. Retry this same enrollment to resume it.');
      }
      return err(409, `An account with email ${parent_email} already exists. Use the invite flow to add them.`);
    }
    return err(duplicate ? 409 : 502, message);
  }
  const createdUser = resumedUserId ? { id: resumedUserId } : await createUserRes!.json() as { id: string };
  const userId = createdUser.id;

  try {
    // ── 5. The handle_new_user trigger creates the families row.
    //       Poll briefly for it to appear, then update with our fields.
    let familyId: string | null = null;
    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 200));
      const { data: fam } = await serviceClient
        .from('families')
        .select('id')
        .eq('parent_user_id', userId)
        .maybeSingle();
      if (fam?.id) { familyId = fam.id; break; }
    }

    if (!familyId) {
      // Trigger may not have fired — insert manually
      const { data: newFam, error: famInsertErr } = await serviceClient
        .from('families')
        .insert({
          parent_user_id: userId,
          tenant_id: tenantId,
          parent_first_name,
          parent_last_name,
          parent_email,
          parent_phone: parent_phone || null,
          ...(primaryLocationId ? { primary_location_id: primaryLocationId } : {}),
        })
        .select('id')
        .single();

      if (famInsertErr || !newFam) {
        throw new Error(`Failed to create family: ${famInsertErr?.message ?? 'unknown'}`);
      }
      familyId = newFam.id;
    } else {
      // Update the trigger-created row with full details
      const { error: familyUpdateError } = await serviceClient
        .from('families')
        .update({
          parent_first_name,
          parent_last_name,
          parent_email,
          parent_phone: parent_phone || null,
          tenant_id: tenantId,
          ...(primaryLocationId ? { primary_location_id: primaryLocationId } : {}),
        })
        .eq('id', familyId);
      if (familyUpdateError) throw new Error(`Failed to update family: ${familyUpdateError.message}`);
    }

    // ── 6. Create kid row ──────────────────────────────────────────────────
    const { data: priorKid, error: priorKidError } = isMobileEnrollment(req)
      ? await serviceClient.from('kids').select('id').eq('family_id', familyId).limit(1).maybeSingle()
      : { data: null, error: null };
    if (priorKidError) throw new Error(`Could not resume athlete creation: ${priorKidError.message}`);
    // Athletes inherit their home location through family_id. The kids table
    // has no primary_location_id column; that assignment belongs on families.
    const { data: newKid, error: kidErr } = priorKid ? { data: priorKid, error: null } : await serviceClient
      .from('kids')
      .insert({
        family_id: familyId,
        first_name: kid_first_name,
        last_name: kid_last_name || null,
        age_group: resolvedAgeGroup || null,
        birthday: birthdayCheck.value,
        sport_type: sportCheck.value,
      })
      .select('id')
      .single();

    if (kidErr || !newKid) {
      throw new Error(`Failed to create kid: ${kidErr?.message ?? 'unknown'}`);
    }
    const kidId = newKid.id;

    // ── 7. Upload signature to Supabase Storage (required) ───────────────
    const parsed = dataUrlToBuffer(signature_image_data);
    if (!parsed) {
      throw new Error('Invalid signature image data');
    }

    const storagePath = `${tenantId}/${familyId}/${waiver_id}.png`;
    const uploadRes = await fetch(
      `${supabaseUrl}/storage/v1/object/waiver-signatures/${storagePath}`,
      {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'image/png',
          'x-upsert': 'true',
        },
        body: new Uint8Array(parsed.buffer),
      },
    );
    if (!uploadRes.ok) {
      const uploadErr = await uploadRes.text();
      throw new Error(`Signature upload failed: ${uploadErr}`);
    }
    const signaturePath = storagePath;

    // ── 8. Insert family_waivers row — required for mobile waiver-skip ────
    const { data: priorWaiver, error: priorWaiverError } = isMobileEnrollment(req)
      ? await serviceClient.from('family_waivers').select('id')
        .eq('family_id', familyId).eq('waiver_id', waiver_id).maybeSingle()
      : { data: null, error: null };
    if (priorWaiverError) throw new Error(`Could not resume waiver signature: ${priorWaiverError.message}`);
    const { error: waiverInsertErr } = priorWaiver ? { error: null } : await serviceClient
      .from('family_waivers')
      .insert({
        family_id: familyId,
        waiver_id,
        signature_image_path: signaturePath,
        app_version: isMobileEnrollment(req) ? 'mobile-staff' : 'portal-kiosk',
      });

    if (waiverInsertErr) {
      throw new Error(`Failed to record waiver signature: ${waiverInsertErr.message}`);
    }

    // ── 9. Create membership row ──────────────────────────────────────────
    const typedPlan = plan as { name: string; plan_type: string; amount_cents: number; sessions_per_week: number | null };
    const isEft = typedPlan.plan_type === 'eft';
    const currentMonday = (() => {
      const d = new Date();
      const day = d.getDay();
      const diff = day === 0 ? -6 : 1 - day;
      d.setDate(d.getDate() + diff);
      return d.toISOString().slice(0, 10);
    })();

    const { data: newMembership, error: memErr } = await serviceClient
      .from('memberships')
      .insert({
        family_id: familyId,
        kid_id: kidId,
        tenant_id: tenantId,
        plan_name: typedPlan.name,
        plan_type: typedPlan.plan_type,
        status: 'pending_enrollment',
        ...(isMobileEnrollment(req) ? { staff_enrollment_request_id: body.request_id } : {}),
        amount_cents: typedPlan.amount_cents,
        ...(isEft && typedPlan.sessions_per_week != null ? {
          sessions_per_week: typedPlan.sessions_per_week,
          weekly_period_start: currentMonday,
          weekly_sessions_used: 0,
        } : {}),
      })
      .select('id')
      .single();

    if (memErr || !newMembership) {
      throw new Error(`Failed to create membership: ${memErr?.message ?? 'unknown'}`);
    }
    const membershipId = newMembership.id;

    // Welcome email is sent from /api/owner/enroll/attach-payment after
    // payment succeeds and the membership is confirmed active.

    return NextResponse.json({
      ok: true,
      family_id: familyId,
      kid_id: kidId,
      membership_id: membershipId,
    });

  } catch (e) {
    // Clean up the created auth user to avoid orphaned accounts
    console.error('[enroll] rollback — deleting orphaned auth user:', userId, e);
    await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
      method: 'DELETE',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    }).catch(() => {});

    const msg = e instanceof Error ? e.message : 'Enrollment failed';
    return err(500, msg);
  }
}
