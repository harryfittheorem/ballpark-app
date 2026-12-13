import { NextResponse } from 'next/server';
import { requireChecklistUser, resolveLocation } from '@/lib/checklist/access';
import { checklistError } from '@/lib/checklist/http';
import { readChecklist } from '@/lib/checklist/read';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireChecklistUser('view');
    const locationId = new URL(request.url).searchParams.get('locationId');
    const location = await resolveLocation(actor, locationId);
    const checklist = await readChecklist(actor, location);
    return NextResponse.json(checklist);
  } catch (error) {
    return checklistError(error);
  }
}
