import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { saveManualLocationCapacity } from '@/app/owner/schedule/actions';
import { saveSchedulingResource } from '@/app/owner/schedule/resourceActions';
import { removeCapacityOverride, saveCapacityOverride } from '@/app/owner/schedule/capacityOverrideActions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/owner/scheduling — scheduling setup changes, routed to the same
 * server actions the Schedule page uses (each re-checks role and location).
 *   { kind: 'capacity', locationId, lessonCapacity, rentalCapacity }
 *   { kind: 'resource', locationId, cage, purpose, active, reason }
 *   { kind: 'override', locationId, category, start, end, capacity, reason }
 *   { kind: 'remove_override', overrideId, reason }
 */
async function onPOST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const text = (key: string) => typeof body[key] === 'string' ? body[key] as string : '';
  try {
    let result: { ok: true } | { ok: false; error: string };
    switch (body.kind) {
      case 'capacity':
        await saveManualLocationCapacity(text('locationId'), Number(body.lessonCapacity), Number(body.rentalCapacity));
        result = { ok: true };
        break;
      case 'resource':
        result = await saveSchedulingResource({ locationId: text('locationId'), cage: text('cage'), purpose: text('purpose'), active: body.active === true, reason: text('reason') });
        break;
      case 'override':
        result = await saveCapacityOverride({ locationId: text('locationId'), category: text('category') as 'lesson' | 'rental', start: text('start'), end: text('end'), capacity: Number(body.capacity), reason: text('reason') });
        break;
      case 'remove_override':
        result = await removeCapacityOverride(text('overrideId'), text('reason'));
        break;
      default:
        return NextResponse.json({ error: 'Unknown scheduling change.' }, { status: 400 });
    }
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'The change was not saved.' }, { status: 403 });
  }
}

export const POST = ownerRoute(onPOST);
