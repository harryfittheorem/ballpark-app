import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function digits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

function matches(haystack: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (haystack.toLowerCase().includes(needle)) return true;
  const phone = digits(needle);
  return phone.length >= 3 && digits(haystack).includes(phone);
}

/**
 * GET /api/owner/people?location_id=&q=
 * Searches every family and unconverted lead at the location. No 80-family cap.
 */
async function onGET(req: Request, _ctx?: unknown, lookup?: UserLookup) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const url = new URL(req.url);
  const locationId = url.searchParams.get('location_id') ?? '';
  const query = url.searchParams.get('q') ?? '';
  if (!UUID_RE.test(locationId)) return NextResponse.json({ error: 'location_id is required.' }, { status: 400 });

  const service = createServiceClient();
  const location = await service.from('locations').select('id').eq('id', locationId).eq('tenant_id', auth.tenantId).maybeSingle();
  if (location.error) return NextResponse.json({ error: location.error.message }, { status: 500 });
  if (!location.data) return NextResponse.json({ error: 'Location not found.' }, { status: 404 });

  const families: Array<{
    id: string;
    parent_first_name: string | null;
    parent_last_name: string | null;
    parent_phone: string | null;
    parent_email: string | null;
    kids?: Array<{ id: string; first_name: string | null; last_name: string | null }>;
    memberships?: Array<{ id: string; kid_id: string | null; status: string | null }>;
  }> = [];
  for (let from = 0; from < 5000; from += 500) {
    const page = await service
      .from('families')
      .select('id, parent_first_name, parent_last_name, parent_phone, parent_email, kids(id, first_name, last_name), memberships(id, kid_id, status)')
      .eq('tenant_id', auth.tenantId)
      .eq('primary_location_id', locationId)
      .range(from, from + 499);
    if (page.error) return NextResponse.json({ error: page.error.message }, { status: 500 });
    const rows = page.data ?? [];
    families.push(...rows);
    if (rows.length < 500) break;
  }

  const threads = await service
    .from('crm_threads')
    .select('id, family_id, kid_id, phone, data')
    .eq('tenant_id', auth.tenantId)
    .eq('location_id', locationId)
    .is('family_id', null)
    .limit(1000);
  if (threads.error) return NextResponse.json({ error: threads.error.message }, { status: 500 });

  const members = families.flatMap((family) => {
    const parentName = [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ');
    const familyMemberships = family.memberships ?? [];
    return (family.kids ?? []).map((kid) => {
      const name = [kid.first_name, kid.last_name].filter(Boolean).join(' ');
      const membership =
        familyMemberships.find((m) => m.kid_id === kid.id && m.status !== 'cancelled')
        ?? familyMemberships.find((m) => m.kid_id === kid.id)
        ?? familyMemberships.find((m) => !m.kid_id && m.status !== 'cancelled')
        ?? familyMemberships[0]
        ?? null;
      return {
        id: kid.id,
        kid_id: kid.id,
        family_id: family.id,
        name,
        parent_name: parentName,
        phone: family.parent_phone,
        email: family.parent_email,
        membership_status: membership?.status ?? null,
        contact_kind: 'member' as const,
      };
    }).filter((row) => matches([row.name, row.parent_name, row.phone ?? '', row.email ?? ''].join(' '), query));
  });

  const memberPhones = new Set(families.map((family) => digits(family.parent_phone)).filter(Boolean));
  const memberParents = new Set(families.map((family) => [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ').trim().toLowerCase()).filter(Boolean));

  const leads = (threads.data ?? []).flatMap((thread) => {
    const data = (thread.data ?? {}) as Record<string, unknown>;
    const name = typeof data.parent === 'string' && data.parent.trim() ? data.parent.trim() : 'Lead';
    const email = typeof data.email === 'string' ? data.email : '';
    if (memberPhones.has(digits(thread.phone))) return [];
    if (memberParents.has(name.toLowerCase())) return [];
    if (!matches([name, thread.phone, email].join(' '), query)) return [];
    return [{
      id: `lead:${thread.id}`,
      thread_id: thread.id,
      name,
      parent_name: name,
      phone: thread.phone,
      email,
      contact_kind: 'lead' as const,
    }];
  });

  return NextResponse.json({ ok: true, members, leads, family_count: families.length });
}

export const GET = ownerRoute(onGET);
