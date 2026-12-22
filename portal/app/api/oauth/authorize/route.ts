import { AssistantAccessError, assistantContextFromCookies } from '@/lib/assistant/context';
import { issuance } from '@/lib/agent/connectors';
import { NextResponse } from 'next/server';
import { createGrantWithCode, publicOrigin } from '@/lib/agent/grants';
import { checkConsentRequest } from '@/lib/agent/consent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The signed-in person's decision on the consent page. */
export async function POST(request: Request) {
  const origin = publicOrigin(request);
  // Same-origin form posts only (session cookies are also SameSite=Lax).
  const sentOrigin = request.headers.get('origin');
  if (sentOrigin && sentOrigin !== origin)
    return new NextResponse('Cross-site request refused.', { status: 403 });

  const form = await request.formData();
  const field = (name: string) => {
    const v = form.get(name);
    return typeof v === 'string' ? v : undefined;
  };
  const check = await checkConsentRequest(
    {
      client_id: field('client_id'),
      redirect_uri: field('redirect_uri'),
      response_type: 'code',
      code_challenge: field('code_challenge'),
      code_challenge_method: 'S256',
      state: field('state'),
      resource: field('resource'),
    },
    origin,
  );
  if (!check.ok)
    return check.redirect
      ? NextResponse.redirect(check.redirect, 303)
      : new NextResponse(check.message, { status: 400 });
  const req = check.request;

  const ctx = await assistantContextFromCookies().catch(() => null);
  if (!ctx) return new NextResponse('Active staff access required.', { status: 403 });
  const back = new URL(req.redirectUri);
  if (req.state) back.searchParams.set('state', req.state);
  if (field('decision') !== 'approve') {
    back.searchParams.set('error', 'access_denied');
    return NextResponse.redirect(back.toString(), 303);
  }

  if (!['read', 'full', 'limited'].includes(field('access') ?? ''))
    return new NextResponse('Select access.', { status: 400 });
  let settings: ReturnType<typeof issuance>;
  try {
    settings = issuance(ctx, {
      location_ids: field('all') === 'yes' ? null : form.getAll('location_ids'),
      capability_groups: field('access') === 'limited' ? form.getAll('groups') : null,
      read_only: field('access') === 'read',
      max_amount: field('max_amount'),
      expires_days: field('expires_days') === 'never' ? 'never' : Number(field('expires_days')),
    });
  } catch (e) {
    if (e instanceof AssistantAccessError) return new NextResponse(e.message, { status: e.status });
    throw e;
  }
  if (!settings)
    return new NextResponse('Choose valid locations, permissions, limit and lifetime.', { status: 400 });
  const label = (field('label') || req.clientName).trim().slice(0, 120) || req.clientName;

  const { code } = await createGrantWithCode({
    ...settings,
    clientId: req.clientId,
    userId: ctx.userId,
    tenantId: ctx.tenantId,
    label,
    redirectUri: req.redirectUri,
    codeChallenge: req.codeChallenge,
    resource: req.resource,
  });
  back.searchParams.set('code', code);
  back.searchParams.set('iss', origin);
  return NextResponse.redirect(back.toString(), 303);
}
