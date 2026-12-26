import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';

type TrackingBody = {
  kidId: string;
  type: 'review' | 'referral';
  field: 'asked' | 'left' | 'given';
  value: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_FIELDS: Record<'review' | 'referral', ReadonlySet<string>> = {
  review: new Set(['asked', 'left']),
  referral: new Set(['asked', 'given']),
};

async function onPOST(req: NextRequest) {
  try {
    let tenantId: string;
    let user: { id: string; email?: string };
    if (req.headers.get('authorization') != null) {
      const { requireOwnerAdmin } = await import('@/lib/mobileStaffAuth');
      const auth = await requireOwnerAdmin(req);
      if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
      tenantId = auth.tenantId;
      user = auth.session.user;
    } else {
      ({ tenantId, user } = await requireOwnerContext());
    }
    const userId = user.id;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const { kidId, type, field, value } = body as Record<string, unknown>;

    if (typeof kidId !== 'string' || !UUID_RE.test(kidId)) {
      return NextResponse.json({ error: 'Invalid kidId' }, { status: 400 });
    }
    if (type !== 'review' && type !== 'referral') {
      return NextResponse.json({ error: 'Invalid tracking type' }, { status: 400 });
    }
    if (typeof field !== 'string' || !VALID_FIELDS[type].has(field)) {
      return NextResponse.json({ error: 'Invalid tracking field for type' }, { status: 400 });
    }
    if (typeof value !== 'boolean') {
      return NextResponse.json({ error: 'value must be a boolean' }, { status: 400 });
    }

    // Service client without the session cookie: with the cookie attached the
    // request ran as the signed-in user, who has no grant on the tracking tables
    // ("permission denied for table kid_review_tracking"). Tenant scope is
    // enforced here instead.
    const supabase = createServiceClient();
    const { data: kid } = await supabase
      .from('kids')
      .select('id, families!inner(tenant_id)')
      .eq('id', kidId)
      .eq('families.tenant_id', tenantId)
      .maybeSingle();
    if (!kid) return NextResponse.json({ error: 'Athlete not found' }, { status: 404 });

    if (type === 'review') {
      const update: Record<string, unknown> = {
        tenant_id: tenantId,
        kid_id: kidId,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      };
      if (field === 'asked') {
        update.review_asked = value;
        update.review_asked_at = value ? new Date().toISOString() : null;
      } else {
        update.review_left = value;
        update.review_left_at = value ? new Date().toISOString() : null;
      }
      const { error } = await supabase
        .from('kid_review_tracking')
        .upsert(update, { onConflict: 'tenant_id,kid_id' });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    } else {
      const update: Record<string, unknown> = {
        tenant_id: tenantId,
        kid_id: kidId,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      };
      if (field === 'asked') {
        update.referral_asked = value;
        update.referral_asked_at = value ? new Date().toISOString() : null;
      } else {
        update.referral_given = value;
        update.referral_given_at = value ? new Date().toISOString() : null;
      }
      const { error } = await supabase
        .from('kid_referral_tracking')
        .upsert(update, { onConflict: 'tenant_id,kid_id' });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}

export const POST = ownerRoute(onPOST);
