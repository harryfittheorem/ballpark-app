import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createGrantWithCode, publicOrigin } from '@/lib/agent/grants';
import { checkConsentRequest } from '@/lib/agent/consent';
import { ALL_GROUPS, isCapabilityGroup, type CapabilityGroup } from '@/lib/agent/scopes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STAFF = new Set(['owner', 'admin', 'coach', 'super_admin']);

/** The signed-in person's decision on the consent page. */
export async function POST(request: Request) {
  const origin = publicOrigin(request);
  // Same-origin form posts only (session cookies are also SameSite=Lax).
  const sentOrigin = request.headers.get('origin');
  if (sentOrigin && sentOrigin !== origin) return new NextResponse('Cross-site request refused.', { status: 403 });

  const form = await request.formData();
  const field = (name: string) => { const v = form.get(name); return typeof v === 'string' ? v : undefined; };
  const check = await checkConsentRequest({
    client_id: field('client_id'), redirect_uri: field('redirect_uri'), response_type: 'code',
    code_challenge: field('code_challenge'), code_challenge_method: 'S256', state: field('state'), resource: field('resource'),
  }, origin);
  if (!check.ok) return check.redirect ? NextResponse.redirect(check.redirect, 303) : new NextResponse(check.message, { status: 400 });
  const req = check.request;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: { session } } = await supabase.auth.getSession();
  if (!user || !session) return new NextResponse('Please sign in again.', { status: 401 });
  let role: string = readAppRole(session);
  if (role === 'parent' && typeof user.app_metadata?.app_role === 'string') role = user.app_metadata.app_role;
  if (!STAFF.has(role)) return new NextResponse('Only staff accounts can connect agents.', { status: 403 });

  const back = new URL(req.redirectUri);
  if (req.state) back.searchParams.set('state', req.state);
  if (field('decision') !== 'approve') {
    back.searchParams.set('error', 'access_denied');
    return NextResponse.redirect(back.toString(), 303);
  }

  let groups: CapabilityGroup[] | null = null;
  if (field('access') === 'limited') {
    groups = form.getAll('groups').filter(isCapabilityGroup);
    if (!groups.length) groups = ['read'];
    if (groups.length === ALL_GROUPS.length) groups = null;
  }
  const maxDollars = Number(field('max_amount') ?? '');
  const limits = Number.isFinite(maxDollars) && maxDollars > 0 ? { max_amount_cents: Math.round(maxDollars * 100) } : {};
  const days = [7, 30, 90, 180].includes(Number(field('expires_days'))) ? Number(field('expires_days')) : 90;
  const label = (field('label') || req.clientName).trim().slice(0, 120) || req.clientName;

  const { code } = await createGrantWithCode({
    clientId: req.clientId, userId: user.id, tenantId: role === 'super_admin' ? null : readTenantId(session),
    label, capabilityGroups: groups, limits, expiresInDays: days,
    redirectUri: req.redirectUri, codeChallenge: req.codeChallenge, resource: req.resource,
  });
  back.searchParams.set('code', code);
  back.searchParams.set('iss', origin);
  return NextResponse.redirect(back.toString(), 303);
}
