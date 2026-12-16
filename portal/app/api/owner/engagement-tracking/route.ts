import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';

type TrackingBody = {
  kidId: string;
  type: 'review' | 'referral';
  field: 'asked' | 'left' | 'given';
  value: boolean;
};

export async function POST(req: NextRequest) {
  try {
    const { tenantId, user } = await requireOwnerContext();
    const userId = user.id;
    const body = await req.json() as TrackingBody;
    const { kidId, type, field, value } = body;

    if (!kidId || !type || !field) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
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
