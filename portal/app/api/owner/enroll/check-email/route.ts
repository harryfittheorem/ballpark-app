import { ownerRoute } from '@/lib/owner/scope';
/**
 * POST /api/owner/enroll/check-email
 *
 * Verifies a parent/contact email address during enrollment.
 *
 * Legacy mode (default, `allow_existing` omitted or false):
 *   200 { available: true }
 *   409 { available: false, error: string }  — account already exists
 *   422 { available: false, error: string }  — invalid or missing email
 *
 * Multi-offering customer-reuse mode (`allow_existing: true`):
 *   200 { available: true, existing_family: ExistingFamilySummary | null }
 *   409 { available: false, error: string }  — email belongs to another tenant/role
 *   422 { available: false, error: string }  — invalid or missing email
 */
import { NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  checkMemberEmailAvailability,
  emailUsedOutsideOwnerScope,
  validateMemberEmailFormat,
} from '@/lib/memberEmailValidation';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { normalizePhoneDigits, splitContactName } from '@/lib/enrollmentContacts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type KidSummary = {
  id: string;
  first_name: string;
  last_name: string | null;
  age_group: string | null;
  birthday: string | null;
  sport_type: string | null;
};

type FamilyRow = {
  id: string;
  parent_first_name: string | null;
  parent_last_name: string | null;
  parent_email: string | null;
  parent_phone: string | null;
  primary_location_id: string | null;
  created_at?: string | null;
  kids?: KidSummary[] | null;
};

async function onPOST(req: NextRequest) {
  const { session } = await enrollmentAuth(req);
  if (!session) {
    return NextResponse.json({ available: false, error: 'Unauthorized' }, { status: 401 });
  }

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') {
    return NextResponse.json({ available: false, error: 'Forbidden' }, { status: 403 });
  }

  const tenantId = readTenantId(session);
  if (!tenantId) {
    return NextResponse.json({ available: false, error: 'No tenant in session' }, { status: 401 });
  }

  let body: { email?: string; phone?: string; allow_existing?: boolean; offering_type?: string };
  try {
    body = await req.json() as typeof body;
  } catch {
    return NextResponse.json({ available: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  // Legacy callers (including mobile staff enrollment & existing tests):
  // reject duplicate emails with 409 as before.
  if (!body.allow_existing) {
    const result = await checkMemberEmailAvailability({
      email: body.email,
      tenantId,
      context: 'enroll',
    });

    if (!result.available) {
      return NextResponse.json(
        { available: false, error: result.error },
        { status: result.status },
      );
    }

    return NextResponse.json({ available: true });
  }

  // Multi-offering kiosk customer-reuse mode:
  // 1. Validate email format
  const parsed = validateMemberEmailFormat(body.email);
  if (!parsed.ok) {
    return NextResponse.json({ available: false, error: parsed.error }, { status: 422 });
  }

  const { normalized } = parsed;
  const serviceClient = createServiceClient();

  // 2. Look for an existing family in THIS tenant first (strictly tenant-scoped)
  const { data: tenantFamilies, error: famErr } = await serviceClient
    .from('families')
    .select(
      'id, parent_first_name, parent_last_name, parent_email, parent_phone, primary_location_id, created_at, kids(id, first_name, last_name, age_group, birthday, sport_type)',
    )
    .eq('tenant_id', tenantId);

  if (famErr) {
    return NextResponse.json(
      { available: false, error: 'Could not verify email right now. Please retry.' },
      { status: 502 },
    );
  }

  const matches = ((tenantFamilies ?? []) as FamilyRow[]).filter(
    (f) => typeof f.parent_email === 'string' && f.parent_email.trim().toLowerCase() === normalized,
  );
  const existingFamily =
    matches.find((f) => Array.isArray(f.kids) && f.kids.length > 0) ?? matches[0] ?? null;

  if (existingFamily) {
    const kids = Array.isArray(existingFamily.kids) ? existingFamily.kids : [];
    return NextResponse.json({
      available: true,
      existing_family: {
        id: existingFamily.id,
        parent_first_name: existingFamily.parent_first_name ?? '',
        parent_last_name: existingFamily.parent_last_name ?? '',
        parent_email: existingFamily.parent_email ?? parsed.email,
        parent_phone: existingFamily.parent_phone ?? '',
        primary_location_id: existingFamily.primary_location_id ?? null,
        kids,
      },
      existing_contact: {
        contact_id: `family:${existingFamily.id}`,
        family_id: existingFamily.id,
        thread_id: null,
        location_id: existingFamily.primary_location_id ?? null,
        first_name: existingFamily.parent_first_name ?? '',
        last_name: existingFamily.parent_last_name ?? '',
        full_name: [existingFamily.parent_first_name, existingFamily.parent_last_name].filter(Boolean).join(' ') || 'Family Contact',
        email: existingFamily.parent_email ?? parsed.email,
        phone: existingFamily.parent_phone ?? '',
        status_kind: 'paying',
        status_label: 'Existing Customer',
        source: null,
        owner: null,
        athletes: kids.map((k) => ({
          id: k.id,
          first_name: k.first_name ?? '',
          last_name: k.last_name ?? '',
          full_name: [k.first_name, k.last_name].filter(Boolean).join(' ') || 'Athlete',
          age_group: k.age_group ?? null,
          birthday: k.birthday ?? null,
          sport_type: k.sport_type ?? null,
        })),
        has_active_membership: false,
        active_plans: [],
      },
    });
  }

  if (await emailUsedOutsideOwnerScope(tenantId, normalized)) {
    return NextResponse.json(
      { available: false, error: 'An account with this email already exists in another role or facility.' },
      { status: 409 },
    );
  }

  // 2b. Check unconverted CRM leads in THIS tenant by email (or phone if supplied)
  //     so Add New Contact can warn about a matching lead without silently merging.
  let existingLeadContact: Record<string, unknown> | null = null;
  try {
    const phoneDigits = normalizePhoneDigits(body.phone);
    const { data: leadThreads } = await serviceClient
      .from('crm_threads')
      .select('id, location_id, family_id, phone, data')
      .eq('tenant_id', tenantId)
      .is('family_id', null)
      .limit(500);
    type LeadRow = {
      id: string;
      location_id: string | null;
      family_id: string | null;
      phone: string | null;
      data: Record<string, unknown> | null;
    };
    const matchedLead = ((leadThreads ?? []) as LeadRow[]).find((t) => {
      const data = (t.data ?? {}) as Record<string, unknown>;
      const tEmail = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
      if (tEmail && tEmail === normalized) return true;
      if (phoneDigits.length >= 7) {
        const tDigits = normalizePhoneDigits(t.phone);
        if (tDigits && tDigits.endsWith(phoneDigits.slice(-10))) return true;
      }
      return false;
    });
    if (matchedLead) {
      const data = (matchedLead.data ?? {}) as Record<string, unknown>;
      const rawName = typeof data.parent === 'string' ? data.parent.trim() : '';
      const { firstName, lastName } = splitContactName(rawName);
      existingLeadContact = {
        contact_id: `thread:${matchedLead.id}`,
        family_id: null,
        thread_id: matchedLead.id,
        location_id: matchedLead.location_id ?? null,
        first_name: firstName,
        last_name: lastName,
        full_name: rawName || 'Lead Contact',
        email: typeof data.email === 'string' ? data.email.trim() : parsed.email,
        phone: (matchedLead.phone ?? '').trim(),
        status_kind: 'lead',
        status_label: 'Lead',
        source: typeof data.source === 'string' ? data.source : null,
        owner: typeof data.owner === 'string' ? data.owner : null,
        athletes: [],
        has_active_membership: false,
        active_plans: [],
      };
    }
  } catch {
    // Non-fatal if crm_threads is unavailable in a minimal test environment.
  }

  // 3. No family in this tenant — verify no conflicting Auth account exists
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json(
      { available: false, error: 'Server auth configuration missing.' },
      { status: 500 },
    );
  }

  const listRes = await fetch(
    `${supabaseUrl}/auth/v1/admin/users?filter=${encodeURIComponent(normalized)}`,
    { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
  );
  if (!listRes.ok) {
    return NextResponse.json(
      { available: false, error: 'Could not verify email right now. Please retry.' },
      { status: 502 },
    );
  }
  const listBody = await listRes.json() as { users?: Array<{ email?: string; id?: string }> };
  const existingAuthUser = (listBody.users ?? []).find(
    (u) => typeof u.email === 'string' && u.email.trim().toLowerCase() === normalized,
  );
  if (existingAuthUser) {
    return NextResponse.json(
      {
        available: false,
        error: 'An account with this email already exists in another role or facility.',
      },
      { status: 409 },
    );
  }

  return NextResponse.json({
    available: true,
    existing_family: null,
    existing_contact: existingLeadContact,
  });
}

export const POST = ownerRoute(onPOST);
