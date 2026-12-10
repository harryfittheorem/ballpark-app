import { NextRequest, NextResponse } from 'next/server';
import { createClient as _createClient } from '@supabase/supabase-js';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';

type InviteBody = { email: string; role?: string; locationId?: string; name?: string };

export async function POST(req: NextRequest) {
  try {
    const { tenantId } = await requireOwnerContext();
    const { email, role, locationId, name } = (await req.json()) as InviteBody;
    if (!email?.trim()) return NextResponse.json({ error: 'email required' }, { status: 400 });

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return NextResponse.json({ error: 'Server config error' }, { status: 500 });

    const serviceClient = createServiceClient();

    // Fetch tenant_slug — required by handle_new_user trigger
    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('slug')
      .eq('id', tenantId)
      .maybeSingle();
    if (!tenant?.slug) return NextResponse.json({ error: 'Tenant not found' }, { status: 400 });

    // Validate locationId belongs to this tenant if provided
    if (locationId) {
      const { data: loc } = await serviceClient
        .from('locations')
        .select('id')
        .eq('id', locationId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!loc) return NextResponse.json({ error: 'Location not found for this tenant' }, { status: 400 });
    }

    const adminClient = _createClient(url, key, { auth: { persistSession: false } });
    const normalizedRole = role === 'instructor' ? 'instructor' : 'staff';
    const appRole = normalizedRole;

    const portalUrl = process.env.NEXT_PUBLIC_PORTAL_URL ?? 'https://ih.fittcoaching.ai';
    const { data, error } = await adminClient.auth.admin.inviteUserByEmail(
      email.trim().toLowerCase(),
      {
        redirectTo: `${portalUrl}/auth/accept-invite`,
        data: {
          tenant_id: tenantId,
          tenant_slug: tenant.slug,
          app_role: appRole,
        },
      },
    );

    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    const userId = data.user?.id;

    // Record invite in app table so owners can track status
    const inviteRole = role === 'instructor' ? 'instructor' : 'gm';
    await serviceClient
      .from('staff_invites')
      .insert({
        tenant_id: tenantId,
        email: email.trim().toLowerCase(),
        name: name?.trim() || null,
        role: inviteRole,
        location_id: locationId ?? null,
        status: 'pending',
      })
      .then(({ error: inviteErr }) => {
        if (inviteErr) console.error('[invite-staff] staff_invites insert failed:', inviteErr.message);
      });

    // Write staff_locations row if a location was specified
    if (userId && locationId) {
      const { error: staffLocErr } = await serviceClient.from('staff_locations').insert({
        user_id: userId,
        tenant_id: tenantId,
        location_id: locationId,
      });
      if (staffLocErr && !staffLocErr.message.includes('unique')) {
        console.error('[invite-staff] staff_locations insert failed:', staffLocErr.message);
      }
    }

    return NextResponse.json({ ok: true, userId });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
