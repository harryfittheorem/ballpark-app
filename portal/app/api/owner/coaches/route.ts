import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createAdminAuthClient } from '@supabase/supabase-js';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { setTrustedStaffRole, removeUnfinishedStaffUser } from '@/lib/staffRole';

type AddCoachBody = {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  coachType: string;
  primaryLocationId: string;
};

async function onPOST(req: NextRequest) {
  try {
    const { tenantId } = await requireOwnerContext();

    const body = (await req.json()) as AddCoachBody;
    const { firstName, lastName, email, phone, coachType, primaryLocationId } = body;

    if (!firstName?.trim() || !lastName?.trim() || !email?.trim() || !coachType || !primaryLocationId) {
      return NextResponse.json(
        { error: 'firstName, lastName, email, coachType, and primaryLocationId are required' },
        { status: 400 },
      );
    }

    const allowedTypes = ['hitting_instructor', 'specialty_coach'];
    if (!allowedTypes.includes(coachType)) {
      return NextResponse.json(
        { error: `coachType must be one of: ${allowedTypes.join(', ')}` },
        { status: 400 },
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ error: 'Server config error' }, { status: 500 });
    }

    const serviceClient = createServiceClient();

    const { data: tenant } = await serviceClient
      .from('tenants')
      .select('slug')
      .eq('id', tenantId)
      .maybeSingle();
    if (!tenant?.slug) return NextResponse.json({ error: 'Tenant not found' }, { status: 400 });

    const { data: location } = await serviceClient
      .from('locations')
      .select('id')
      .eq('id', primaryLocationId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (!location) {
      return NextResponse.json({ error: 'Location not found for this tenant' }, { status: 400 });
    }

    // Check for duplicate email in auth.users
    const listRes = await fetch(
      `${supabaseUrl}/auth/v1/admin/users?filter=${encodeURIComponent(email.trim().toLowerCase())}`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
    );
    const listBody = (await listRes.json()) as { users?: Array<{ email: string; id: string }> };
    const existing = (listBody.users ?? []).find(
      (u) => u.email === email.trim().toLowerCase(),
    );
    if (existing) {
      return NextResponse.json(
        { error: `A user with email ${email} already exists.` },
        { status: 409 },
      );
    }

    const adminAuthClient = createAdminAuthClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false },
    });

    const portalUrl = process.env.NEXT_PUBLIC_PORTAL_URL ?? 'https://ih.fittcoaching.ai';
    const { data: authData, error: authError } = await adminAuthClient.auth.admin.inviteUserByEmail(
      email.trim().toLowerCase(),
      {
        redirectTo: `${portalUrl}/coach/inbox`,
        data: {
          tenant_id: tenantId,
          tenant_slug: tenant.slug,
          app_role: 'coach',
          first_name: firstName.trim(),
          last_name: lastName.trim(),
        },
      },
    );

    if (authError) return NextResponse.json({ error: authError.message }, { status: 400 });

    const userId = authData.user?.id;
    if (!userId) {
      return NextResponse.json({ error: 'Failed to create user account' }, { status: 500 });
    }

    const trusted = await setTrustedStaffRole(userId, { app_role: 'coach', tenant_slug: tenant.slug });
    if (trusted.error) {
      await removeUnfinishedStaffUser(userId);
      return NextResponse.json({ error: trusted.error }, { status: 502 });
    }

    // A database trigger creates the coaches row before the calls above return.
    // Update it with the additional fields from this form.
    const updatePayload: Record<string, unknown> = {
      primary_location_id: primaryLocationId,
      coach_type: coachType,
    };
    if (phone?.trim()) updatePayload.phone = phone.trim();

    const { data: coachRow, error: updateError } = await serviceClient
      .from('coaches')
      .update(updatePayload)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle();

    if (updateError) {
      // Best-effort rollback: delete auth user so the email is reusable
      await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        method: 'DELETE',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      }).catch(() => { /* ignore rollback errors */ });
      return NextResponse.json(
        { error: `Coach account created but profile update failed: ${updateError.message}` },
        { status: 500 },
      );
    }

    // Insert staff_locations row so the coach is linked to their primary location
    if (coachRow?.id) {
      const { error: staffLocError } = await serviceClient.from('staff_locations').insert({
        user_id: userId,
        tenant_id: tenantId,
        location_id: primaryLocationId,
      });
      if (staffLocError && !staffLocError.message.includes('unique')) {
        // Non-fatal: coach exists, just log
        console.error('[add-coach] staff_locations insert failed:', staffLocError.message);
      }
    }

    return NextResponse.json({ ok: true, coachId: coachRow?.id ?? null }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}

export const POST = ownerRoute(onPOST);
