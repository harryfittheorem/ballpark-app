import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { requireChecklistUser, resolveLocation } from '@/lib/checklist/access';
import { checklistError } from '@/lib/checklist/http';
import type { UserLookup } from '@/lib/mobileStaffAuth';
import { readChecklist } from '@/lib/checklist/read';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onGET(request: Request, _ctx?: unknown, lookup?: UserLookup) {
  try {
    const actor = await requireChecklistUser('view', request, lookup);
    const locationId = new URL(request.url).searchParams.get('locationId');
    const location = await resolveLocation(actor, locationId);
    const checklist = await readChecklist(actor, location);
    return NextResponse.json(checklist);
  } catch (error) {
    return checklistError(error);
  }
}

export const GET = ownerRoute(onGET);
