import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { loadVisibleAdAccounts, requireMarketingActor } from '@/lib/marketing/adAccountLinkStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

async function onGET() {
  const actor = await requireMarketingActor();
  if (!actor.ok) return json({ error: actor.error }, actor.status);
  const accounts = await loadVisibleAdAccounts();
  if (!accounts.ok) return json({ error: accounts.error }, accounts.status);
  return json({ accounts: accounts.accounts });
}

export const GET = ownerRoute(onGET);
