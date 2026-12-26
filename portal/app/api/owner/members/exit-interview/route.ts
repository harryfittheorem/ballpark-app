import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    const staffEmail = user.email;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const { membershipId, field, value } = body as Record<string, unknown>;

    if (typeof membershipId !== 'string' || !UUID_RE.test(membershipId)) {
      return NextResponse.json({ error: 'Invalid membershipId' }, { status: 400 });
    }
    if (field !== 'exit_interview_requested' && field !== 'waiver_authorized') {
      return NextResponse.json({ error: 'Invalid field' }, { status: 400 });
    }
    if (typeof value !== 'boolean') {
      return NextResponse.json({ error: 'value must be a boolean' }, { status: 400 });
    }

    const patch: Record<string, unknown> = { [field]: value };
    if (field === 'exit_interview_requested' && value) patch.exit_interview_requested_at = new Date().toISOString();
    if (field === 'waiver_authorized' && value) {
      patch.waiver_authorized_at = new Date().toISOString();
      patch.waiver_authorized_by = staffEmail ?? 'staff';
    }

    const supabase = createServiceClient();
    const { data: updated, error } = await supabase
      .from('memberships')
      .update(patch)
      .eq('id', membershipId)
      .eq('tenant_id', tenantId)
      .select('id')
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!updated) return NextResponse.json({ error: 'Membership not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}

export const POST = ownerRoute(onPOST);
