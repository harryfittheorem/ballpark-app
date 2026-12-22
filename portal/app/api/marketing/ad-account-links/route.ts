import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import {
  listAdAccountLinks,
  loadVisibleAdAccounts,
  removeAdAccountLink,
  requireMarketingActor,
  setAdAccountLink,
} from '@/lib/marketing/adAccountLinkStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

async function onGET(request: Request) {
  const actor = await requireMarketingActor();
  if (!actor.ok) return json({ error: actor.error }, actor.status);
  const locationId = new URL(request.url).searchParams.get('location_id');
  const listed = await listAdAccountLinks(actor.actor, actor.service, locationId);
  if (!listed.ok) return json({ error: listed.error }, listed.status);
  return json({
    locations: listed.locations,
    can_share: listed.can_share,
    links_ready: listed.links_ready,
  });
}

async function onPUT(request: Request) {
  const actor = await requireMarketingActor();
  if (!actor.ok) return json({ error: actor.error }, actor.status);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Ad account link could not be read' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ error: 'Ad account link could not be read' }, 400);
  const record = body as Record<string, unknown>;
  if (typeof record.location_id !== 'string' || typeof record.ad_account_id !== 'string') {
    return json({ error: 'A location and ad account are required' }, 400);
  }
  const visible = await loadVisibleAdAccounts();
  if (!visible.ok) return json({ error: visible.error }, visible.status);
  const saved = await setAdAccountLink({
    actor: actor.actor,
    service: actor.service,
    locationId: record.location_id,
    adAccountId: record.ad_account_id,
    allowShared: record.allow_shared === true,
    visibleAccounts: visible.accounts,
  });
  if (!saved.ok) return json({ error: saved.error }, saved.status);
  return json({ link: saved.link });
}

async function onDELETE(request: Request) {
  const actor = await requireMarketingActor();
  if (!actor.ok) return json({ error: actor.error }, actor.status);
  const locationId = new URL(request.url).searchParams.get('location_id') ?? '';
  const removed = await removeAdAccountLink({
    actor: actor.actor,
    service: actor.service,
    locationId,
  });
  if (!removed.ok) return json({ error: removed.error }, removed.status);
  return json({ ok: true });
}

export const GET = ownerRoute(onGET);
export const PUT = ownerRoute(onPUT);
export const DELETE = ownerRoute(onDELETE);
