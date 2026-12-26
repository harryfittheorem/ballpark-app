import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { deliverOwnerReviewRequest, disconnectedReviews, happyReviewRecipients, REVIEW_LINK_MISSING, REVIEW_RECIPIENTS_MISSING, REVIEW_REPLY_BLOCKED, REVIEW_REQUEST_NOT_SENT, type HappyVisitRow, type ReviewDelivery } from '@/lib/ownerReviews';
import { deliverReviewRequestThroughCrm } from '@/lib/ownerReviewDelivery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReviewsDb = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => {
          maybeSingle: () => Promise<{ data: { id: string } | null; error: { message: string } | null }>;
        };
      };
    };
  };
};

/**
 * Phone reviews. Bearer owner/admin is accepted. Google is not called.
 * Secrets and CRM_REVIEWS_* flags are not read or changed. A missing Google
 * Business Profile connection stays disconnected, and nothing is posted.
 */
async function onGET(req: Request, _ctx?: unknown, lookup?: UserLookup, db?: ReviewsDb) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error, connected: false, sent: false }, { status: auth.status });
  const locationId = new URL(req.url).searchParams.get('locationId') ?? '';
  if (!UUID_RE.test(locationId)) {
    return NextResponse.json({ error: 'locationId is required.', connected: false }, { status: 400 });
  }
  const known = await locationInTenant(db, locationId, auth.tenantId);
  if (!known) return NextResponse.json({ error: 'Location not found.', connected: false }, { status: 404 });
  const ready = db ? [] : happyReviewRecipients(await loadHappyVisits(locationId));
  return NextResponse.json({ ...disconnectedReviews(), readyCount: ready.length });
}

async function onPOST(
  req: Request,
  _ctx?: unknown,
  lookup?: UserLookup,
  db?: ReviewsDb,
  deliver?: (message: { to: string; text: string; channel: string; threadId: string }) => Promise<ReviewDelivery>,
  visits?: HappyVisitRow[],
  storedUrl?: string,
) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error, connected: false, sent: false, replied: false }, { status: auth.status });
  const body = await req.json().catch(() => null) as {
    locationId?: string;
    action?: string;
    reviewUrl?: string;
    destination?: string;
    confirm?: boolean;
    threadId?: string;
    threadIds?: string[];
    channel?: string;
  } | null;
  const locationId = body?.locationId ?? '';
  if (!UUID_RE.test(locationId)) {
    return NextResponse.json({ error: 'locationId is required.', connected: false, sent: false }, { status: 400 });
  }
  const known = await locationInTenant(db, locationId, auth.tenantId);
  if (!known) return NextResponse.json({ error: 'Location not found.', connected: false, sent: false }, { status: 404 });
  if (body?.action !== 'send' && body?.action !== 'reply') {
    return NextResponse.json({ error: 'Choose send or reply.', connected: false, sent: false }, { status: 400 });
  }
  if (body.action === 'reply') {
    return NextResponse.json({
      ...disconnectedReviews(),
      ok: false,
      replied: false,
      error: REVIEW_REPLY_BLOCKED,
    }, { status: 409 });
  }
  const reviewUrl = body.reviewUrl?.trim().startsWith('https://')
    ? body.reviewUrl.trim()
    : storedUrl?.trim().startsWith('https://')
      ? storedUrl.trim()
      : await readStoredReviewUrl(locationId, auth.tenantId);
  if (!reviewUrl) {
    return NextResponse.json({
      ...disconnectedReviews(),
      ok: false,
      sent: false,
      queued: false,
      error: REVIEW_LINK_MISSING,
    }, { status: 409 });
  }
  const named = (body.threadIds ?? (body.threadId ? [body.threadId] : [])).filter((id) => UUID_RE.test(id));
  const happy = named.length > 0 ? [] : happyReviewRecipients(visits ?? (db ? [] : await loadHappyVisits(locationId)));
  const recipients = named.length > 0
    ? named.map((threadId) => ({ threadId, phone: body.destination ?? '' }))
    : happy;
  if (recipients.length === 0) {
    return NextResponse.json({
      ...disconnectedReviews(),
      ok: false,
      sent: false,
      queued: false,
      error: REVIEW_RECIPIENTS_MISSING,
    }, { status: 409 });
  }
  const sender = deliver ?? ((message: { to: string; text: string; channel: string; threadId: string }) => deliverReviewRequestThroughCrm(req, locationId, message, auth.session.access_token));
  const delivered: string[] = [];
  for (const recipient of recipients) {
    const request = await deliverOwnerReviewRequest(
      { ...body, reviewUrl, threadId: recipient.threadId, destination: recipient.phone || body.destination, confirm: true, channel: body.channel ?? 'sms' },
      sender,
    );
    if (request.sent && request.deliveredTo) delivered.push(request.deliveredTo);
    if (request.sent && !request.deliveredTo) delivered.push(recipient.threadId);
  }
  if (delivered.length === 0) {
    return NextResponse.json({
      ...disconnectedReviews(),
      ok: false,
      sent: false,
      queued: false,
      error: REVIEW_REQUEST_NOT_SENT,
    }, { status: 409 });
  }
  return NextResponse.json({
    ...disconnectedReviews(),
    ok: true,
    connected: false,
    sent: true,
    queued: true,
    replied: false,
    deliveredTo: delivered.join(', '),
    message: `Review request queued for ${delivered.length}. Google reviews are not connected, and nothing was posted to Google.`,
  });
}

async function loadHappyVisits(locationId: string): Promise<HappyVisitRow[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const { createServiceClient } = await import('@/lib/supabase/serviceClient');
  const service = createServiceClient();
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const bookings = await service
    .from('bookings')
    .select('kid_id, attended_at, kids(family_id)')
    .eq('location_id', locationId)
    .eq('status', 'completed')
    .gte('attended_at', since);
  if (bookings.error || !bookings.data?.length) return [];
  const familyIds = [...new Set(bookings.data.flatMap((row) => {
    const kid = row.kids as { family_id?: string } | { family_id?: string }[] | null;
    const familyId = Array.isArray(kid) ? kid[0]?.family_id : kid?.family_id;
    return familyId ? [familyId] : [];
  }))];
  if (!familyIds.length) return [];
  const families = await service.from('families').select('id, parent_phone').in('id', familyIds);
  const threads = await service.from('crm_threads').select('id, phone, family_id, data').eq('location_id', locationId);
  if (families.error || threads.error) return [];
  const phoneByFamily = new Map((families.data ?? []).map((row) => [row.id, String(row.parent_phone ?? '')]));
  const rows: HappyVisitRow[] = [];
  for (const familyId of familyIds) {
    const phone = phoneByFamily.get(familyId) ?? '';
    const thread = (threads.data ?? []).find((row) => row.family_id === familyId || digitsMatch(String(row.phone ?? ''), phone));
    if (!thread) continue;
    const hold = thread.data && typeof thread.data === 'object' && typeof (thread.data as { hold?: unknown }).hold === 'string'
      ? (thread.data as { hold: string }).hold
      : null;
    rows.push({ threadId: String(thread.id), phone, hold, attended: true });
  }
  return rows;
}

function digitsMatch(left: string, right: string): boolean {
  const a = left.replace(/\D/g, '').slice(-10);
  const b = right.replace(/\D/g, '').slice(-10);
  return a.length === 10 && a === b;
}

async function readStoredReviewUrl(locationId: string, tenantId: string): Promise<string | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { createServiceClient } = await import('@/lib/supabase/serviceClient');
  const { data, error } = await createServiceClient().rpc('crm_reviews_store', {
    p_action: 'read',
    p_location: locationId,
    p_tenant: tenantId,
    p_lease: null,
    p_doc: null,
  });
  if (error || !data || typeof data !== 'object') return null;
  const document = (data as { document?: { request_settings?: { review_url?: string } } }).document;
  const url = document?.request_settings?.review_url?.trim() ?? '';
  return url.startsWith('https://') ? url : null;
}

async function locationInTenant(db: ReviewsDb | undefined, locationId: string, tenantId: string): Promise<boolean> {
  if (db) {
    const row = await db.from('locations').select('id').eq('id', locationId).eq('tenant_id', tenantId).maybeSingle();
    return !row.error && !!row.data;
  }
  const { createServiceClient } = await import('@/lib/supabase/serviceClient');
  const service = createServiceClient();
  const { data, error } = await service.from('locations').select('id').eq('id', locationId).eq('tenant_id', tenantId).maybeSingle();
  return !error && !!data;
}

export const GET = ownerRoute(onGET);
export const POST = ownerRoute(onPOST);
