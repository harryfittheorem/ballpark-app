import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { GROUP_PROMOTE_MESSAGE, staffBookingCategoryAllowed } from '@/lib/groupPromote';
import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PromoteBody = {
  kidId?: string;
  locationId?: string;
  sessionTypeId?: string;
  startIso?: string;
  endIso?: string;
  coachId?: string | null;
  waitlistId?: string;
};

type BookResult = { id: string };

export type PromoteDeps = {
  category: (sessionTypeId: string, tenantId: string) => Promise<string | null>;
  book: (body: PromoteBody, token: string) => Promise<BookResult>;
  promoteGroup?: (body: PromoteBody, token: string) => Promise<BookResult>;
};

/**
 * Promote from the phone. A group class calls promote_group_waitlist, which
 * writes a one-transaction permit the camp guard can see. Private lessons and
 * cage rentals still use create_staff_booking. This route does not insert
 * bookings with the service role, and an ordinary group insert stays blocked.
 */
async function onPOST(req: Request, _ctx?: unknown, lookup?: UserLookup, deps?: PromoteDeps) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error, booked: false }, { status: auth.status });

  const body = await req.json().catch(() => null) as PromoteBody | null;
  if (!body || !UUID_RE.test(body.sessionTypeId ?? '') || !UUID_RE.test(body.kidId ?? '') || !UUID_RE.test(body.locationId ?? '')) {
    return NextResponse.json({ ok: false, booked: false, error: 'Athlete, class, and location are required. Nobody was added.' }, { status: 400 });
  }

  const category = deps
    ? await deps.category(body.sessionTypeId!, auth.tenantId)
    : await readCategory(body.sessionTypeId!, auth.tenantId);
  if (category === 'group') {
    try {
      const token = auth.session.access_token;
      const booking = deps?.promoteGroup
        ? await deps.promoteGroup(body, token)
        : await promoteGroupWithCaller(body, token);
      return NextResponse.json({ ok: true, booked: true, booking });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The booking was not created.';
      return NextResponse.json({ ok: false, booked: false, error: message }, { status: 409 });
    }
  }
  if (!staffBookingCategoryAllowed(category)) {
    return NextResponse.json({
      ok: false,
      booked: false,
      code: 'event_or_appointment_workflow_required',
      error: GROUP_PROMOTE_MESSAGE,
    }, { status: 409 });
  }

  try {
    const token = auth.session.access_token;
    const booking = deps ? await deps.book(body, token) : await bookWithCaller(body, token);
    return NextResponse.json({ ok: true, booked: true, booking });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The booking was not created.';
    const blocked = message.includes('event_or_appointment_workflow_required');
    return NextResponse.json({
      ok: false,
      booked: false,
      code: blocked ? 'event_or_appointment_workflow_required' : undefined,
      error: blocked ? GROUP_PROMOTE_MESSAGE : message,
    }, { status: 409 });
  }
}

async function readCategory(sessionTypeId: string, tenantId: string): Promise<string | null> {
  const { createServiceClient } = await import('@/lib/supabase/serviceClient');
  const service = createServiceClient();
  const { data, error } = await service.from('session_types').select('type_category').eq('id', sessionTypeId).eq('tenant_id', tenantId).maybeSingle();
  if (error || !data) return null;
  return data.type_category as string;
}

async function promoteGroupWithCaller(body: PromoteBody, token: string): Promise<BookResult> {
  if (!UUID_RE.test(body.waitlistId ?? '')) throw new Error('The waitlist entry is missing. Nobody was added.');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error('The front desk booking connection is not set. Nobody was added.');
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await client.rpc('promote_group_waitlist', { p_waitlist_id: body.waitlistId });
  if (error) throw new Error(error.message);
  const row = data as { id?: string } | null;
  if (!row?.id) throw new Error('The booking was not created. Nobody was added.');
  return { id: row.id };
}

async function bookWithCaller(body: PromoteBody, token: string): Promise<BookResult> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error('The front desk booking connection is not set. Nobody was added.');
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await client.rpc('create_staff_booking', {
    p_kid_id: body.kidId,
    p_location_id: body.locationId,
    p_session_type_id: body.sessionTypeId,
    p_scheduled_start: body.startIso,
    p_scheduled_end: body.endIso,
    p_coach_id: body.coachId || null,
    p_request_id: crypto.randomUUID(),
  });
  if (error) throw new Error(error.message);
  const row = data as { id?: string } | null;
  if (!row?.id) throw new Error('The booking was not created. Nobody was added.');
  return { id: row.id };
}

export const POST = ownerRoute(onPOST);
