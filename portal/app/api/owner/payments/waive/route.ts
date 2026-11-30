import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';

export async function POST(req: NextRequest) {
  try {
    const { tenantId, user } = await requireOwnerContext();
    const { paymentEventId } = await req.json() as { paymentEventId: string };
    if (!paymentEventId) return NextResponse.json({ error: 'paymentEventId required' }, { status: 400 });

    const supabase = createServiceClient();
    const { error } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
      .from('payment_events')
      .update({ status: 'waived', waived_at: new Date().toISOString(), waived_by: user.email ?? 'staff' })
      .eq('id', paymentEventId)
      .eq('tenant_id', tenantId)
      .eq('status', 'failed');

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}
