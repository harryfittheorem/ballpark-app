import {invalidateScheduleReferences} from '@/lib/scheduleReferences';
import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';

async function onPOST(req: NextRequest) {
  try {
    const { tenantId } = await requireOwnerContext();
    const body = await req.json() as {
      locationId: string;
      name?: string; address?: string; city?: string; state?: string;
      zip?: string; phone?: string; email?: string; timezone?: string;
    };
    if (!body.locationId) return NextResponse.json({ error: 'locationId required' }, { status: 400 });

    const supabase = createServiceClient();
    const { error } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
      .from('locations')
      .update({
        name: body.name,
        address: body.address || null,
        city: body.city || null,
        state: body.state || null,
        zip: body.zip || null,
        phone: body.phone || null,
        email: body.email || null,
        timezone: body.timezone || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', body.locationId)
      .eq('tenant_id', tenantId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  invalidateScheduleReferences();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}

export const POST = ownerRoute(onPOST);
