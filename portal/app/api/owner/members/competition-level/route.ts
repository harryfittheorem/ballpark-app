import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';

const LEVELS = ['Rec', 'Travel', 'Both'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function onPOST(req: NextRequest) {
  try {
    let tenantId: string;
    if (req.headers.get('authorization') != null) {
      const { requireOwnerAdmin } = await import('@/lib/mobileStaffAuth');
      const auth = await requireOwnerAdmin(req);
      if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
      tenantId = auth.tenantId;
    } else {
      ({ tenantId } = await requireOwnerContext());
    }
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const { kidId, level } = body as Record<string, unknown>;

    if (typeof kidId !== 'string' || !UUID_RE.test(kidId)) {
      return NextResponse.json({ error: 'Invalid kidId' }, { status: 400 });
    }
    if (level !== null && (typeof level !== 'string' || !LEVELS.includes(level as typeof LEVELS[number]))) {
      return NextResponse.json({ error: 'Invalid level' }, { status: 400 });
    }

    const supabase = createServiceClient();
    // kids has no tenant column; confirm the player's family belongs to this location first.
    const { data: kid, error: kidError } = await supabase
      .from('kids').select('id, families!inner(tenant_id)')
      .eq('id', kidId).eq('families.tenant_id', tenantId).maybeSingle();
    if (kidError) return NextResponse.json({ error: kidError.message }, { status: 500 });
    if (!kid) return NextResponse.json({ error: 'Player not found' }, { status: 404 });

    const { error } = await supabase
      .from('kids')
      .update({ competition_level: level })
      .eq('id', kidId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}

export const POST = ownerRoute(onPOST);
