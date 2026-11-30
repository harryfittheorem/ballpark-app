import { NextRequest, NextResponse } from 'next/server';
import { createClient as _createClient } from '@supabase/supabase-js';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export async function POST(req: NextRequest) {
  try {
    const { tenantId } = await requireOwnerContext();
    const { email, role } = await req.json() as { email: string; role?: string };
    if (!email?.trim()) return NextResponse.json({ error: 'email required' }, { status: 400 });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

    // Fetch tenant_slug — required by handle_new_user trigger
    const supabase = createServiceClient();
    const { data: tenant } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
      .from('tenants')
      .select('slug')
      .eq('id', tenantId)
      .maybeSingle();

    if (!tenant?.slug) return NextResponse.json({ error: 'Tenant not found' }, { status: 400 });

    const adminClient = _createClient(url, key, { auth: { persistSession: false } });

    const appRole = role === 'instructor' ? 'instructor' : 'staff';

    const portalUrl = process.env.NEXT_PUBLIC_PORTAL_URL ?? 'https://ih.fittcoaching.ai';
    const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), {
      redirectTo: `${portalUrl}/owner/settings`,
      data: {
        tenant_id: tenantId,
        tenant_slug: tenant.slug,
        app_role: appRole,
      },
    });

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ ok: true, userId: data.user?.id });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}
