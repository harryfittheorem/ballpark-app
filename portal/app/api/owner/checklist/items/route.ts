import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { assertUuid, requireChecklistUser, resolveLocation } from '@/lib/checklist/access';
import { setChecklistItem } from '@/lib/checklist/complete';
import { checklistError } from '@/lib/checklist/http';
import type { UserLookup } from '@/lib/mobileStaffAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onPOST(request: Request, _ctx?: unknown, lookup?: UserLookup) {
  try {
    const actor = await requireChecklistUser('check', request, lookup);
    const body = await request.json().catch(() => null) as { itemId?: unknown; completed?: unknown; locationId?: unknown; via?: unknown } | null;
    if (!body || typeof body.itemId !== 'string' || typeof body.completed !== 'boolean') {
      return NextResponse.json({ error: 'itemId and completed are required.' }, { status: 400 });
    }
    if (body.via !== undefined && body.via !== 'ui' && body.via !== 'agent') {
      return NextResponse.json({ error: 'via must be ui or agent.' }, { status: 400 });
    }
    const location = await resolveLocation(actor, typeof body.locationId === 'string' ? body.locationId : null);
    const item = await setChecklistItem(actor, location, assertUuid(body.itemId, 'itemId'), body.completed);
    return NextResponse.json({ ok: true, item });
  } catch (error) {
    return checklistError(error);
  }
}

export const POST = ownerRoute(onPOST);
