import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  classifyFamilyContactStatus,
  matchesContactQuery,
  parseCrmContactId,
  splitContactName,
  type EnrollContactAthlete,
  type EnrollContactOption,
  type RawMembershipForStatus,
} from '@/lib/enrollmentContacts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type FamilyRow = {
  id: string;
  tenant_id: string;
  parent_first_name: string | null;
  parent_last_name: string | null;
  parent_email: string | null;
  parent_phone: string | null;
  primary_location_id: string | null;
  kids?: Array<{
    id: string;
    first_name: string | null;
    last_name: string | null;
    age_group: string | null;
    birthday: string | null;
    sport_type: string | null;
  }>;
  memberships?: RawMembershipForStatus[];
};

type ThreadRow = {
  id: string;
  tenant_id: string;
  location_id: string | null;
  family_id: string | null;
  kid_id: string | null;
  phone: string | null;
  data: Record<string, unknown> | null;
};

function mapFamilyToOption(
  family: FamilyRow,
  linkedThread?: ThreadRow | null,
): EnrollContactOption {
  const firstName = (family.parent_first_name ?? '').trim();
  const lastName = (family.parent_last_name ?? '').trim();
  const fullName = [firstName, lastName].filter(Boolean).join(' ') || 'Family Contact';

  const athletes: EnrollContactAthlete[] = (family.kids ?? []).map((k) => {
    const kFirst = (k.first_name ?? '').trim();
    const kLast = (k.last_name ?? '').trim();
    return {
      id: k.id,
      first_name: kFirst,
      last_name: kLast,
      full_name: [kFirst, kLast].filter(Boolean).join(' ') || 'Athlete',
      age_group: k.age_group ?? null,
      birthday: k.birthday ?? null,
      sport_type: k.sport_type ?? null,
    };
  });

  const status = classifyFamilyContactStatus(family.memberships ?? []);
  const threadData = (linkedThread?.data ?? {}) as Record<string, unknown>;

  return {
    contact_id: `family:${family.id}`,
    family_id: family.id,
    thread_id: linkedThread?.id ?? null,
    location_id: family.primary_location_id ?? linkedThread?.location_id ?? null,
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    email: (family.parent_email ?? '').trim(),
    phone: (family.parent_phone ?? linkedThread?.phone ?? '').trim(),
    status_kind: status.status_kind,
    status_label: status.status_label,
    source: typeof threadData.source === 'string' && threadData.source.trim() ? threadData.source.trim() : null,
    owner: typeof threadData.owner === 'string' && threadData.owner.trim() ? threadData.owner.trim() : null,
    athletes,
    has_active_membership: status.has_active_membership,
    active_plans: status.active_plans,
  };
}

function mapThreadLeadToOption(thread: ThreadRow): EnrollContactOption {
  const data = (thread.data ?? {}) as Record<string, unknown>;
  const rawName = typeof data.parent === 'string' ? data.parent.trim() : '';
  const { firstName, lastName } = splitContactName(rawName);
  const fullName = rawName || 'Lead Contact';
  const email = typeof data.email === 'string' ? data.email.trim() : '';
  const phone = (thread.phone ?? '').trim();
  const source = typeof data.source === 'string' && data.source.trim() ? data.source.trim() : null;
  const owner = typeof data.owner === 'string' && data.owner.trim() ? data.owner.trim() : null;

  return {
    contact_id: `thread:${thread.id}`,
    family_id: null,
    thread_id: thread.id,
    location_id: thread.location_id ?? null,
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    email,
    phone,
    status_kind: 'lead',
    status_label: 'Lead',
    source,
    owner,
    athletes: [],
    has_active_membership: false,
    active_plans: [],
  };
}

const FAMILY_SELECT =
  'id, tenant_id, parent_first_name, parent_last_name, parent_email, parent_phone, primary_location_id, kids(id, first_name, last_name, age_group, birthday, sport_type), memberships(id, plan_name, plan_type, status, amount_cents, sessions_remaining, expires_at, created_at, stripe_subscription_id, cancel_at_period_end)';

async function onGET(req: NextRequest) {
  const { session } = await enrollmentAuth(req);
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const tenantId = readTenantId(session);
  if (!tenantId) {
    return NextResponse.json({ error: 'No tenant in session' }, { status: 401 });
  }
  const url = new URL(req.url);
  const contactIdParam = url.searchParams.get('contact_id')?.trim() ?? '';
  const locationIdParam = url.searchParams.get('location_id')?.trim() ?? '';
  const query = url.searchParams.get('q')?.trim() ?? '';
  const limitRaw = Number(url.searchParams.get('limit') ?? '20');
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), 25) : 20;

  const serviceClient = createServiceClient();

  // Verify location_id belongs to caller's tenant if supplied
  if (locationIdParam) {
    const { data: locRow } = await serviceClient
      .from('locations')
      .select('id')
      .eq('id', locationIdParam)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (!locRow) {
      return NextResponse.json({ error: 'Location not authorized for this account.' }, { status: 403 });
    }
  }

  // ── Mode 1: Direct lookup by contact_id (e.g., from Contacts "Enroll Contact") ─
  if (contactIdParam) {
    const parsed = parseCrmContactId(contactIdParam);
    if (!parsed) {
      return NextResponse.json({ error: 'Invalid contact identifier.' }, { status: 400 });
    }

    if (parsed.kind === 'family') {
      const famQuery = serviceClient
        .from('families')
        .select(FAMILY_SELECT)
        .eq('id', parsed.id)
        .eq('tenant_id', tenantId);
      const { data: family } = await famQuery.maybeSingle();
      if (!family) {
        return NextResponse.json({ error: 'Contact not found.' }, { status: 404 });
      }
      const fam = family as unknown as FamilyRow;
      if (locationIdParam && fam.primary_location_id && fam.primary_location_id !== locationIdParam) {
        return NextResponse.json({ error: 'Contact is not available in this location.' }, { status: 403 });
      }
      return NextResponse.json({ contact: mapFamilyToOption(fam) }, { headers: { 'Cache-Control': 'no-store' } });
    }

    // thread:<uuid>
    const { data: thread } = await serviceClient
      .from('crm_threads')
      .select('id, tenant_id, location_id, family_id, kid_id, phone, data')
      .eq('id', parsed.id)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (!thread) {
      return NextResponse.json({ error: 'Contact not found.' }, { status: 404 });
    }
    const threadRow = thread as unknown as ThreadRow;
    if (locationIdParam && threadRow.location_id && threadRow.location_id !== locationIdParam) {
      return NextResponse.json({ error: 'Contact is not available in this location.' }, { status: 403 });
    }

    // If this lead was already converted/linked to a family, return the linked family profile
    if (threadRow.family_id) {
      const { data: linkedFamily } = await serviceClient
        .from('families')
        .select(FAMILY_SELECT)
        .eq('id', threadRow.family_id)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (linkedFamily) {
        return NextResponse.json(
          { contact: mapFamilyToOption(linkedFamily as unknown as FamilyRow, threadRow) },
          { headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    return NextResponse.json(
      { contact: mapThreadLeadToOption(threadRow) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // ── Mode 2: Searchable selector (never dump entire contact database) ──────
  if (query.length < 1) {
    return NextResponse.json({ contacts: [], query: '' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  // Load tenant families (optionally scoped to location_id)
  let familiesQuery = serviceClient
    .from('families')
    .select(FAMILY_SELECT)
    .eq('tenant_id', tenantId)
    .limit(500);
  if (locationIdParam) {
    familiesQuery = familiesQuery.eq('primary_location_id', locationIdParam);
  }

  // Load unconverted CRM lead threads (family_id IS NULL, scoped to tenant & optional location)
  let threadsQuery = serviceClient
    .from('crm_threads')
    .select('id, tenant_id, location_id, family_id, kid_id, phone, data')
    .eq('tenant_id', tenantId)
    .is('family_id', null)
    .limit(500);
  if (locationIdParam) {
    threadsQuery = threadsQuery.eq('location_id', locationIdParam);
  }

  const [familiesRes, threadsRes] = await Promise.all([familiesQuery, threadsQuery]);
  const familyRows = (familiesRes.data ?? []) as unknown as FamilyRow[];
  const threadRows = (threadsRes.data ?? []) as unknown as ThreadRow[];

  const matched: EnrollContactOption[] = [];
  const seenEmails = new Set<string>();

  for (const fam of familyRows) {
    const option = mapFamilyToOption(fam);
    if (
      matchesContactQuery(
        {
          fullName: option.full_name,
          email: option.email,
          phone: option.phone,
          athleteNames: option.athletes.map((a) => a.full_name),
        },
        query,
      )
    ) {
      matched.push(option);
      if (option.email) seenEmails.add(option.email.toLowerCase());
    }
  }

  for (const th of threadRows) {
    const option = mapThreadLeadToOption(th);
    if (option.email && seenEmails.has(option.email.toLowerCase())) {
      continue;
    }
    if (
      matchesContactQuery(
        {
          fullName: option.full_name,
          email: option.email,
          phone: option.phone,
        },
        query,
      )
    ) {
      matched.push(option);
    }
  }

  matched.sort((a, b) => a.full_name.localeCompare(b.full_name));

  return NextResponse.json(
    { contacts: matched.slice(0, limit), query },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export const GET = ownerRoute(onGET);
