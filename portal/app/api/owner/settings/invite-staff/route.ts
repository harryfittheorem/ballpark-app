import { NextRequest, NextResponse } from 'next/server';
import { createClient as _createClient } from '@supabase/supabase-js';
import { requireOwnerContext } from '@/lib/ownerAccess';

export async function POST(req: NextRequest) {
  try {
    const { tenantId } = await requireOwnerContext();
    const { email, role } = await req.json() as { email: string; role?: string };
    if (!email?.trim()) return NextResponse.json({ error: 'email required' }, { status: 400 });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

    const adminClient = _createClient(url, key, { auth: { persistSession: false } });

    const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), {
      data: {
        tenant_id: tenantId,
        app_role: role === 'instructor' ? 'instructor' : 'staff',
      },
    });

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true, userId: data.user?.id });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}
