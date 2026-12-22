import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * GET /api/owner/membership-plans
 *
 * Returns active membership plans for the current owner's tenant.
 * Used by the enrollment kiosk to populate the plan-selection step.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { authenticateStaffRequest, hasAuthorizationHeader } from '@/lib/mobileStaffAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export type MembershipPlan = {
  id: string;
  name: string;
  plan_type: 'eft' | 'otc';
  amount_cents: number;
  description: string | null;
  sort_order: number;
};

async function onGET(req: NextRequest) {
  const bearer = hasAuthorizationHeader(req);
  const cookieClient = bearer ? null : await createClient();
  const session = cookieClient
    ? (await cookieClient.auth.getSession()).data.session
    : await authenticateStaffRequest(req);

  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) return NextResponse.json({ error: 'No tenant in session' }, { status: 401 });

  // The phone has no cookie client; the query below is pinned to the verified tenant.
  const supabase = cookieClient ?? createServiceClient();
  const { data, error } = await supabase
    .from('membership_plans')
    .select('id, name, plan_type, amount_cents, description, sort_order')
    .eq('tenant_id', tenantId)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json(data ?? [], { headers: { 'Cache-Control': 'no-store' } });
}

export const GET = ownerRoute(onGET);
