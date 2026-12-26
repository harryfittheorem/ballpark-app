import { ownerRoute } from '@/lib/owner/scope';
import { activeOwnerScope, outsideOwnerScope } from '@/lib/owner/scopeStore';
import { emailUsedOutsideOwnerScope } from '@/lib/memberEmailValidation';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/owner/enroll
 *
 * Staff-led enrollment endpoint. Supports both:
 *  - Multi-offering kiosk flow (`offering_id` from authoritative catalog,
 *    with tenant-scoped existing family/athlete reuse and duplicate guards)
 *  - Legacy & mobile staff enrollment flow (`plan_id` from `membership_plans`,
 *    preserving existing idempotency, reservation, and resume guarantees)
 *
 * Returns: { ok: true, family_id, kid_id, membership_id, reused_family?, reused_kid?, reused_pending? }
 */
import {readCatalog} from '@/lib/tenantOfferings';
import { type NextRequest, NextResponse } from 'next/server';
import { type Session } from '@supabase/supabase-js';
import { enrollmentAuth, isMobileEnrollment } from '@/lib/enrollmentAuth';
import { assessEnrollWaiver } from '@/lib/enrollWaiver';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  deriveAgeGroupFromBirthday,
  validateAthleteBirthday,
  validateAthleteSport,
} from '@/lib/athleteProfile';
import {
  INDIVIDUAL_MEMBERSHIP_UNCONFIGURED_MESSAGE,
  isOfferingType,
  type EnrollmentOffering,
  type OfferingBillingType,
  type OfferingType,
} from '@/lib/enrollmentCatalog';
import { matchAthlete } from '@/lib/packs/assignPack';
import { parseCrmContactId } from '@/lib/enrollmentContacts';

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

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === 'PGRST204' || error.code === '42703') return true;
  const msg = error.message ?? '';
  return /Could not find the '.*' column|column .* does not exist/i.test(msg);
}

async function onPOST(req: NextRequest, _ctx?: unknown, deps?: { session?: Session | null }) {
  const { session } = deps && 'session' in deps ? { session: deps.session ?? null } : await enrollmentAuth(req);

  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return err(403, 'Forbidden');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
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
    offering_type?: string;
    offering_id?: string;
    catalog_revision?: string;
    camp_session_id?: string;
    reuse_existing_customer?: boolean;
    existing_family_id?: string;
    existing_kid_id?: string;
    crm_contact_id?: string;
    waiver_id?: string;
    signature_image_data?: string;
    waiver_delivery?: string;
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
    plan_id, offering_type, offering_id, camp_session_id,
    reuse_existing_customer, existing_family_id, existing_kid_id, crm_contact_id,
    waiver_id, signature_image_data, location_id,
  } = body;

  const isMobile = isMobileEnrollment(req);

  if (offering_type === 'individual_membership' && !offering_id) {
    return err(422, INDIVIDUAL_MEMBERSHIP_UNCONFIGURED_MESSAGE);
  }

  const waiverDecision = assessEnrollWaiver({
    signature_image_data,
    waiver_delivery: body.waiver_delivery,
  });
  if (!waiverDecision.ok) {
    return NextResponse.json({
      ok: false,
      enrolled: waiverDecision.enrolled,
      waiver_signed: waiverDecision.waiverSigned,
      error: waiverDecision.error,
    }, { status: waiverDecision.status });
  }
  const signaturePng = signature_image_data;
  if (!signaturePng || !signaturePng.startsWith('data:image/png;base64,')) {
    return NextResponse.json({
      ok: false,
      enrolled: false,
      waiver_signed: false,
      error: 'A PNG signature is required (maximum 1 MB)',
    }, { status: 422 });
  }

  if (!parent_first_name) return err(422, 'parent_first_name required');
  if (!parent_last_name) return err(422, 'parent_last_name required');
  if (!parent_email) return err(422, 'parent_email required');
  if (!kid_first_name) return err(422, 'kid_first_name required');
  if (!plan_id && !offering_id) return err(422, 'plan_id or offering_id required');
  if (!waiver_id) return err(422, 'waiver_id required');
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

  const serviceClient = createServiceClient();
  // Validate authoritative offering when offering_id is provided
  let catalogOffering: EnrollmentOffering | null = null;
  if (offering_id) {
    const result = await readCatalog(serviceClient, tenantId).catch(()=>null);
    if (!result) return err(503, 'Could not verify enrollment pricing. Try again.');
    const {plans, revision}=result.catalog;
    catalogOffering=plans.find(plan=>plan.active && plan.id===offering_id)??null;
    if (!catalogOffering && offering_type==='individual_membership' && !plans.some(p=>p.active&&p.offeringType==='individual_membership')) return err(422,INDIVIDUAL_MEMBERSHIP_UNCONFIGURED_MESSAGE);
    if ((body.catalog_revision ?? 'defaults-v1') !== revision) return err(409,'The offering list changed. Return to Select Offering and review the latest terms before signing.');
    if (!catalogOffering) {
      return err(422, 'Invalid or unconfigured offering_id');
    }
    if (offering_type && (!isOfferingType(offering_type) || offering_type !== catalogOffering.offeringType)) {
      return err(422, 'offering_type does not match offering_id');
    }
  }

  const allowReuse = Boolean(reuse_existing_customer) || (!isMobile && Boolean(offering_id));

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  let reservedUserId: string | null = null;
  if (isMobile) {
    const { data: journal, error: journalError } = await serviceClient
      .from('staff_enrollment_requests').select('parent_user_id')
      .eq('id', body.request_id).eq('tenant_id', tenantId).eq('staff_user_id', session.user.id).maybeSingle();
    if (journalError || !journal?.parent_user_id) return err(500, 'Could not reserve the parent account. Retry this enrollment.');
    reservedUserId = journal.parent_user_id as string;
  }

  // ── 1. Load tenant slug + verify plan/offering + resolve primary_location_id ─
  const [{ data: tenant }, planRes, { data: connectedLocations }] = await Promise.all([
    serviceClient
      .from('tenants')
      .select('slug')
      .eq('id', tenantId)
      .single(),
    catalogOffering
      ? Promise.resolve({ data: null, error: null })
      : serviceClient
          .from('membership_plans')
          .select('id, name, plan_type, amount_cents, sessions_per_week')
          .eq('id', plan_id!)
          .eq('tenant_id', tenantId)
          .eq('is_active', true)
          .single(),
    location_id
      ? Promise.resolve({ data: null })
      : serviceClient
          .from('locations')
          .select('id')
          .eq('tenant_id', tenantId)
          .eq('stripe_onboarding_status', 'connected')
          .limit(1),
  ]);

  let primaryLocationId: string | null = null;
  if (location_id) {
    const { data: specifiedLocation } = await serviceClient
      .from('locations')
      .select('id, stripe_account_id, stripe_onboarding_status')
      .eq('id', location_id)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (!specifiedLocation) return err(422, 'Invalid location_id for this tenant');
    if (isMobile && (
      specifiedLocation.stripe_onboarding_status !== 'connected' || !specifiedLocation.stripe_account_id
    )) return err(422, 'Stripe is not connected for this location');
    primaryLocationId = specifiedLocation.id as string;
  } else {
    primaryLocationId = (connectedLocations as Array<{ id: string }> | null)?.[0]?.id ?? null;
  }

  if (!primaryLocationId && activeOwnerScope()) return err(422, 'Choose one of your locations for this enrollment.');

  const tenantSlug = (tenant as { slug: string } | null)?.slug;
  if (!tenantSlug) return err(500, 'Could not load tenant configuration');

  if (!catalogOffering && (planRes.error || !planRes.data)) {
    return err(404, 'Plan not found or inactive');
  }

  // Optional camp session lookup for Camps & Clinics offerings
  let resolvedPlanName = catalogOffering
    ? catalogOffering.name
    : (planRes.data as { name: string }).name;
  if (catalogOffering?.offeringType === 'camps_clinics' && camp_session_id) {
    const { data: campSession } = await serviceClient
      .from('camp_events')
      .select('id, name')
      .eq('id', camp_session_id)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (!campSession) return err(422, 'Selected camp session was not found for this facility.');
    resolvedPlanName = `${catalogOffering.name} — ${(campSession as { name: string }).name}`;
  }

  const resolvedPlanType: 'eft' | 'otc' = catalogOffering
    ? catalogOffering.planType
    : ((planRes.data as { plan_type: string }).plan_type as 'eft' | 'otc');
  const resolvedAmountCents: number = catalogOffering
    ? catalogOffering.amountCents
    : (planRes.data as { amount_cents: number }).amount_cents;
  const resolvedSessionsPerWeek: number | null = catalogOffering
    ? null
    : ((planRes.data as { sessions_per_week: number | null }).sessions_per_week ?? null);
  const resolvedLessonCount: number | null = catalogOffering?.lessonCount ?? null;
  const resolvedOfferingType: OfferingType | null = catalogOffering?.offeringType ?? null;
  const resolvedOfferingId: string | null = catalogOffering?.id ?? null;
  const resolvedBillingType: OfferingBillingType | null = catalogOffering?.billingType ?? null;

  // ── 2. Verify waiver belongs to this tenant ────────────────────────────────
  const { data: waiver, error: waiverErr } = await serviceClient
    .from('waivers')
    .select('id, tenant_id')
    .eq('id', waiver_id)
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .single();

  if (waiverErr || !waiver) return err(404, 'Waiver not found');

  // ── 3. Resolve existing family (when reuse is enabled) or create Auth user ─
  // Validate optional crm_contact_id (`family:<uuid>` or `thread:<uuid>`)
  let verifiedCrmContactId: string | null = null;
  let contactFamilyId: string | null = existing_family_id ?? null;
  if (crm_contact_id && crm_contact_id.trim()) {
    const parsedContact = parseCrmContactId(crm_contact_id);
    if (!parsedContact) {
      return err(422, 'Invalid crm_contact_id format.');
    }
    if (parsedContact.kind === 'family') {
      const { data: famCheck } = await serviceClient
        .from('families')
        .select('id')
        .eq('id', parsedContact.id)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!famCheck) {
        return err(404, 'Selected contact not found for this account.');
      }
      verifiedCrmContactId = parsedContact.canonical;
      contactFamilyId = parsedContact.id;
    } else {
      const { data: threadCheck } = await serviceClient
        .from('crm_threads')
        .select('id, family_id')
        .eq('id', parsedContact.id)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!threadCheck) {
        return err(404, 'Selected contact not found for this account.');
      }
      verifiedCrmContactId = parsedContact.canonical;
      if ((threadCheck as { family_id?: string | null }).family_id) {
        contactFamilyId = (threadCheck as { family_id?: string | null }).family_id ?? contactFamilyId;
      }
    }
  }

  const normalizedEmail = parent_email.trim().toLowerCase();
  let reusedFamilyId: string | null = null;
  let existingFamilyKids: Array<{ id: string; first_name: string | null; last_name: string | null }> = [];
  let existingFamilyLocationId: string | null = null;
  let existingFamilyPhone: string | null = null;

  if (allowReuse) {
    type TenantFamilyRow = {
      id: string;
      parent_email: string | null;
      parent_phone: string | null;
      primary_location_id: string | null;
      kids?: Array<{ id: string; first_name: string | null; last_name: string | null }> | null;
    };

    if (contactFamilyId) {
      const { data: directFam } = await serviceClient
        .from('families')
        .select('id, parent_email, parent_phone, primary_location_id, kids(id, first_name, last_name)')
        .eq('id', contactFamilyId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (directFam) {
        const f = directFam as TenantFamilyRow;
        reusedFamilyId = f.id;
        existingFamilyKids = Array.isArray(f.kids) ? f.kids : [];
        existingFamilyLocationId = f.primary_location_id ?? null;
        existingFamilyPhone = f.parent_phone ?? null;
      }
    }

    if (!reusedFamilyId) {
      const { data: tenantFamilies } = await serviceClient
        .from('families')
        .select('id, parent_email, parent_phone, primary_location_id, kids(id, first_name, last_name)')
        .eq('tenant_id', tenantId);
      const matches = ((tenantFamilies ?? []) as TenantFamilyRow[]).filter(
        (f) => typeof f.parent_email === 'string' && f.parent_email.trim().toLowerCase() === normalizedEmail,
      );
      const matched = matches.find((f) => Array.isArray(f.kids) && f.kids.length > 0) ?? matches[0] ?? null;
      if (matched) {
        reusedFamilyId = matched.id;
        existingFamilyKids = Array.isArray(matched.kids) ? matched.kids : [];
        existingFamilyLocationId = matched.primary_location_id ?? null;
        existingFamilyPhone = matched.parent_phone ?? null;
      }
    }
  }

  if (!reusedFamilyId && await emailUsedOutsideOwnerScope(tenantId, normalizedEmail)) {
    return err(409, `An account with email ${parent_email} already exists. Use the invite flow to add them.`);
  }

  let createdAuthUserId: string | null = null;
  let userId: string | null = null;

  if (!reusedFamilyId) {
    let resumedUserId: string | null = null;
    if (reservedUserId) {
      const { data, error } = await serviceClient.auth.admin.getUserById(reservedUserId);
      if (error && error.status !== 404) return err(502, 'Could not check the reserved parent account. Retry this enrollment.');
      if (data?.user) {
        if (data.user.email?.toLowerCase() !== normalizedEmail ||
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
    const existing = (listBody.users ?? []).find((u) => u.email?.toLowerCase() === normalizedEmail);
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
        if (data?.user || (error && error.status !== 404)) {
          return err(502, 'The parent account may have been created. Retry this same enrollment to resume it.');
        }
        return err(409, `An account with email ${parent_email} already exists. Use the invite flow to add them.`);
      }
      return err(duplicate ? 409 : 502, message);
    }
    const createdUser = resumedUserId ? { id: resumedUserId } : await createUserRes!.json() as { id: string };
    userId = createdUser.id;
    if (!resumedUserId) createdAuthUserId = userId;
  }

  try {
    // ── 5. Resolve or create families row ──────────────────────────────────
    let familyId: string | null = reusedFamilyId;

    if (familyId) {
      // Backfill missing location/phone on reused family without clobbering existing values
      const patch: Record<string, unknown> = {};
      if (!existingFamilyLocationId && primaryLocationId) patch.primary_location_id = primaryLocationId;
      if (!existingFamilyPhone && parent_phone?.trim()) patch.parent_phone = parent_phone.trim();
      if (Object.keys(patch).length > 0) {
        await serviceClient.from('families').update(patch).eq('id', familyId).eq('tenant_id', tenantId);
      }
    } else {
      for (let i = 0; i < 10; i++) {
        await new Promise(r => setTimeout(r, 200));
        // The sign-up trigger creates this row before it has a location, so a
        // location-scoped owner could not see their own new family yet.
        const { data: fam } = await outsideOwnerScope(async () => serviceClient
          .from('families')
          .select('id')
          .eq('parent_user_id', userId!)
          .maybeSingle());
        if (fam?.id) { familyId = fam.id; break; }
      }

      if (!familyId) {
        const { data: newFam, error: famInsertErr } = await serviceClient
          .from('families')
          .insert({
            parent_user_id: userId!,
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
    }

    // ── 6. Resolve or create kid row ───────────────────────────────────────
    let reusedKidId: string | null = null;
    if (reusedFamilyId) {
      if (existing_kid_id) {
        const directMatch = existingFamilyKids.find((k) => k.id === existing_kid_id);
        if (directMatch) reusedKidId = directMatch.id;
      }
      if (!reusedKidId) {
        const matchedKid = matchAthlete(existingFamilyKids, kid_first_name, kid_last_name || null);
        if (matchedKid) reusedKidId = matchedKid.id;
      }
    }

    const { data: priorKid, error: priorKidError } = (!reusedKidId && isMobile)
      ? await serviceClient.from('kids').select('id').eq('family_id', familyId).limit(1).maybeSingle()
      : { data: reusedKidId ? { id: reusedKidId } : null, error: null };
    if (priorKidError) throw new Error(`Could not resume athlete creation: ${priorKidError.message}`);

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

    // ── 7. Duplicate enrollment guard (multi-offering kiosk) ───────────────
    if (catalogOffering) {
      // Prevent duplicate active recurring memberships for the same athlete & plan
      if (catalogOffering.billingType === 'recurring') {
        const { data: activeDup } = await serviceClient
          .from('memberships')
          .select('id')
          .eq('tenant_id', tenantId)
          .eq('family_id', familyId)
          .eq('kid_id', kidId)
          .eq('plan_name', resolvedPlanName)
          .eq('status', 'active')
          .limit(1)
          .maybeSingle();
        // An edited name must not bypass the active membership guard.
        const { data: sameOffering, error: sameError } = await serviceClient.from('memberships')
          .select('id').eq('tenant_id', tenantId).eq('family_id', familyId).eq('kid_id', kidId)
          .eq('offering_id', catalogOffering.id).eq('status','active').limit(1).maybeSingle();
        if (sameError && !isMissingColumnError(sameError)) return err(503,'Could not verify active memberships.');
        if (activeDup?.id || sameOffering?.id) {
          return err(
            409,
            `This athlete already has an active ${resolvedPlanName} membership.`,
          );
        }
      }

      // Reuse an identical pending_enrollment if the staff member retried / went back
      const pendingQuery = (columns: string) => serviceClient
        .from('memberships')
        .select(columns)
        .eq('tenant_id', tenantId)
        .eq('family_id', familyId)
        .eq('kid_id', kidId)
        .eq('plan_name', resolvedPlanName)
        .eq('amount_cents', resolvedAmountCents)
        .eq('plan_type', resolvedPlanType)
        .eq('status', 'pending_enrollment')
        .limit(1)
        .maybeSingle();
      let pendingResult = await pendingQuery('id,offering_id,sessions_total');
      if (isMissingColumnError(pendingResult.error)) pendingResult = await pendingQuery('id,sessions_total');
      if (pendingResult.error) return err(503, 'Could not check for a pending enrollment.');
      const pendingDup = pendingResult.data as {id: string; offering_id?: string; sessions_total?: number} | null;
      if (pendingDup?.id) {
        if ((pendingDup.offering_id && pendingDup.offering_id !== catalogOffering.id) ||
            (pendingDup.sessions_total ?? null) !== resolvedLessonCount) {
          return err(409, 'A pending enrollment has different terms. Review it before starting a new enrollment.');
        }
        return NextResponse.json({
          ok: true,
          family_id: familyId,
          kid_id: kidId,
          membership_id: pendingDup.id,
          reused_family: Boolean(reusedFamilyId),
          reused_kid: Boolean(reusedKidId),
          reused_pending: true,
        });
      }
    }

    // ── 8. Upload signature to Supabase Storage (required) ─────────────────
    const parsed = dataUrlToBuffer(signaturePng);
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

    // ── 9. Insert family_waivers row — reuse if already signed for this waiver ─
    const { data: priorWaiver, error: priorWaiverError } = (isMobile || Boolean(reusedFamilyId))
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
        app_version: isMobile ? 'mobile-staff' : 'portal-kiosk',
      });

    if (waiverInsertErr) {
      throw new Error(`Failed to record waiver signature: ${waiverInsertErr.message}`);
    }

    // ── 10. Create membership row (always pending_enrollment before payment) ─
    const isEft = resolvedPlanType === 'eft';
    const currentMonday = (() => {
      const d = new Date();
      const day = d.getDay();
      const diff = day === 0 ? -6 : 1 - day;
      d.setDate(d.getDate() + diff);
      return d.toISOString().slice(0, 10);
    })();

    const baseMembershipRow: Record<string, unknown> = {
      family_id: familyId,
      kid_id: kidId,
      tenant_id: tenantId,
      plan_name: resolvedPlanName,
      plan_type: resolvedPlanType,
      status: 'pending_enrollment',
      ...(isMobile ? { staff_enrollment_request_id: body.request_id } : {}),
      amount_cents: resolvedAmountCents,
      ...(isEft && resolvedSessionsPerWeek != null ? {
        sessions_per_week: resolvedSessionsPerWeek,
        weekly_period_start: currentMonday,
        weekly_sessions_used: 0,
      } : {}),
      ...(resolvedLessonCount != null && resolvedLessonCount > 0 ? {
        sessions_total: resolvedLessonCount,
        sessions_remaining: resolvedLessonCount,
        expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
      } : {}),
    };

    const resolvedContactIdToStore = verifiedCrmContactId ?? (reusedFamilyId ? `family:${reusedFamilyId}` : null);
    const extendedMembershipRow: Record<string, unknown> = {
      ...baseMembershipRow,
      ...(resolvedOfferingId ? {
        offering_type: resolvedOfferingType,
        offering_id: resolvedOfferingId,
        billing_type: resolvedBillingType,
      } : {}),
      ...(resolvedContactIdToStore ? { crm_contact_id: resolvedContactIdToStore } : {}),
    };

    let { data: newMembership, error: memErr } = await serviceClient
      .from('memberships')
      .insert(extendedMembershipRow)
      .select('id')
      .single();

    // Graceful fallback if an additive migration hasn't been pushed yet
    if (memErr && isMissingColumnError(memErr)) {
      const offeringOnlyRow: Record<string, unknown> = resolvedOfferingId
        ? {
            ...baseMembershipRow,
            offering_type: resolvedOfferingType,
            offering_id: resolvedOfferingId,
            billing_type: resolvedBillingType,
          }
        : baseMembershipRow;
      const retry1 = await serviceClient
        .from('memberships')
        .insert(offeringOnlyRow)
        .select('id')
        .single();
      if (retry1.error && resolvedOfferingId && isMissingColumnError(retry1.error)) {
        const retry2 = await serviceClient
          .from('memberships')
          .insert(baseMembershipRow)
          .select('id')
          .single();
        newMembership = retry2.data;
        memErr = retry2.error;
      } else {
        newMembership = retry1.data;
        memErr = retry1.error;
      }
    }

    if (memErr || !newMembership) {
      throw new Error(`Failed to create membership: ${memErr?.message ?? 'unknown'}`);
    }
    const membershipId = newMembership.id;

    return NextResponse.json({
      ok: true,
      family_id: familyId,
      kid_id: kidId,
      membership_id: membershipId,
      ...(resolvedContactIdToStore ? { crm_contact_id: resolvedContactIdToStore } : {}),
      ...(reusedFamilyId ? { reused_family: true } : {}),
      ...(reusedKidId ? { reused_kid: true } : {}),
    });

  } catch (e) {
    // Only roll back an Auth user that THIS request created — never delete a reused account!
    if (createdAuthUserId) {
      console.error('[enroll] rollback — deleting orphaned auth user:', createdAuthUserId, e);
      await fetch(`${supabaseUrl}/auth/v1/admin/users/${createdAuthUserId}`, {
        method: 'DELETE',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      }).catch(() => {});
    }

    const msg = e instanceof Error ? e.message : 'Enrollment failed';
    return err(500, msg);
  }
}

export const POST = ownerRoute(onPOST);
