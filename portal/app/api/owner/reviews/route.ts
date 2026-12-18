import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { deliverOwnerReviewRequest, disconnectedReviews, REVIEW_LINK_MISSING, REVIEW_RECIPIENTS_MISSING, REVIEW_REPLY_BLOCKED, type ReviewDelivery } from '@/lib/ownerReviews';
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
export async function GET(req: Request, _ctx?: unknown, lookup?: UserLookup, db?: ReviewsDb) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error, connected: false, sent: false }, { status: auth.status });
  const locationId = new URL(req.url).searchParams.get('locationId') ?? '';
  if (!UUID_RE.test(locationId)) {
    return NextResponse.json({ error: 'locationId is required.', connected: false }, { status: 400 });
  }
  const known = await locationInTenant(db, locationId, auth.tenantId);
  if (!known) return NextResponse.json({ error: 'Location not found.', connected: false }, { status: 404 });
  return NextResponse.json(disconnectedReviews());
}

export async function POST(
  req: Request,
  _ctx?: unknown,
  lookup?: UserLookup,
  db?: ReviewsDb,
  deliver?: (message: { to: string; text: string; channel: string; threadId: string }) => Promise<ReviewDelivery>,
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
  const threadIds = (body.threadIds ?? (body.threadId ? [body.threadId] : [])).filter((id) => UUID_RE.test(id));
  if (threadIds.length === 0) {
    return NextResponse.json({
      ...disconnectedReviews(),
      ok: false,
      sent: false,
      queued: false,
      error: REVIEW_RECIPIENTS_MISSING,
    }, { status: 409 });
  }
  const sender = deliver ?? ((message: { to: string; text: string; channel: string; threadId: string }) => deliverReviewRequestThroughCrm(req, locationId, message, auth.session.access_token));
  let deliveredTo: string | null = null;
  for (const threadId of threadIds) {
    const request = await deliverOwnerReviewRequest(
      { ...body, reviewUrl, threadId, confirm: true },
      sender,
    );
    if (!request.sent) {
      return NextResponse.json({
        ...disconnectedReviews(),
        ok: false,
        sent: false,
        queued: false,
        error: request.error,
      }, { status: 409 });
    }
    deliveredTo = request.deliveredTo;
  }
  return NextResponse.json({
    ...disconnectedReviews(),
    ok: true,
    connected: false,
    sent: true,
    queued: true,
    replied: false,
    deliveredTo,
    message: 'Review request queued. Google reviews are not connected, and nothing was posted to Google.',
  });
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
