import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function digits(value: string): string {
  return value.replace(/\D/g, '');
}

export function buildInitialLeadThreadData(input: {
  name: string;
  email: string;
  source?: string | null;
}) {
  return {
    parent: input.name,
    athlete: '',
    age: null,
    email: input.email,
    source: input.source?.trim() || 'GM phone',
    stage: 'New Lead',
    revision: 0,
    hold: null,
    consent: false,
    voice_consent: false,
    verified: false,
    contact_reviewed: false,
    contact_kind: 'lead',
    owner: null,
    sms_draft: '',
    note_draft: '',
    offered: [],
    events: [],
  };
}

/**
 * POST /api/owner/leads
 * Saves a walk-in lead onto crm_threads for this location so staff can follow up.
 * Does not create a family or charge a card.
 */
export async function POST(req: Request, _ctx?: unknown, lookup?: UserLookup) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null) as {
    location_id?: string;
    name?: string;
    phone?: string;
    email?: string;
    source?: string;
  } | null;
  const locationId = body?.location_id?.trim() ?? '';
  const name = body?.name?.trim() ?? '';
  const phone = body?.phone?.trim() ?? '';
  const email = body?.email?.trim() ?? '';
  if (!UUID_RE.test(locationId)) return NextResponse.json({ error: 'location_id is required.' }, { status: 400 });
  if (!name) return NextResponse.json({ error: 'Enter the lead’s name.' }, { status: 400 });
  if (!phone || digits(phone).length < 7) return NextResponse.json({ error: 'Enter a phone number so the lead can be saved in the CRM.' }, { status: 400 });

  const service = createServiceClient();
  const location = await service.from('locations').select('id').eq('id', locationId).eq('tenant_id', auth.tenantId).maybeSingle();
  if (location.error) return NextResponse.json({ error: location.error.message }, { status: 500 });
  if (!location.data) return NextResponse.json({ error: 'Location not found.' }, { status: 404 });

  const crmLocation = await service.from('crm_locations').select('location_id').eq('location_id', locationId).eq('tenant_id', auth.tenantId).maybeSingle();
  if (crmLocation.error) return NextResponse.json({ error: crmLocation.error.message }, { status: 500 });
  if (!crmLocation.data) {
    return NextResponse.json({ error: 'CRM is not set up for this location, so the lead was not saved.' }, { status: 409 });
  }

  const existing = await service
    .from('crm_threads')
    .select('id, family_id, phone, data')
    .eq('tenant_id', auth.tenantId)
    .eq('location_id', locationId)
    .eq('phone', phone)
    .maybeSingle();
  if (existing.error) return NextResponse.json({ error: existing.error.message }, { status: 500 });
  if (existing.data) {
    const existingData = (existing.data.data && typeof existing.data.data === 'object')
      ? existing.data.data as Record<string, unknown>
      : {};
    const revision = typeof existingData.revision === 'number' && Number.isFinite(existingData.revision)
      ? existingData.revision
      : 0;
    const hasEvents = Array.isArray(existingData.events);
    if (typeof existingData.revision !== 'number' || !hasEvents) {
      await service
        .from('crm_threads')
        .update({
          data: {
            ...existingData,
            revision,
            events: hasEvents ? existingData.events : [],
          },
        })
        .eq('id', existing.data.id)
        .eq('tenant_id', auth.tenantId);
    }
    return NextResponse.json({
      ok: true,
      thread_id: existing.data.id,
      revision,
      reused: true,
      lead: { id: existing.data.id, name, phone, email },
    });
  }

  const inserted = await service.from('crm_threads').insert({
    tenant_id: auth.tenantId,
    location_id: locationId,
    phone,
    family_id: null,
    kid_id: null,
    data: buildInitialLeadThreadData({ name, email, source: body?.source }),
  }).select('id').single();
  if (inserted.error || !inserted.data) {
    return NextResponse.json({ error: inserted.error?.message || 'The lead was not saved.' }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    thread_id: inserted.data.id,
    revision: 0,
    reused: false,
    lead: { id: inserted.data.id, name, phone, email },
  });
}
