import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { checklistDb, requireChecklistUser, resolveLocation } from '@/lib/checklist/access';
import { generateLocation } from '@/lib/checklist/generate';
import { readChecklist } from '@/lib/checklist/read';
import { checklistError } from '@/lib/checklist/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onPOST(request: Request) {
  try {
    const actor = await requireChecklistUser('edit');
    const body = await request.json().catch(() => ({})) as { locationId?: unknown };
    const location = await resolveLocation(actor, typeof body.locationId === 'string' ? body.locationId : null);
    await generateLocation(checklistDb(), location);
    const checklist = await readChecklist(actor, location);
    return NextResponse.json({ ok: true, checklist });
  } catch (error) {
    return checklistError(error);
  }
}

export const POST = ownerRoute(onPOST);
