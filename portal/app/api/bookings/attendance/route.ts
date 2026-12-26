import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { schedulingActor } from '@/lib/scheduling';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MESSAGES: Record<string, string> = {
  PERMISSION_DENIED: 'You are not allowed to record attendance for this booking.',
  INVALID_STATUS: 'This booking can no longer be checked in or marked as a no-show.',
  actual_instructor_required: 'Choose the instructor who taught this lesson.',
  NOT_CHECKED_IN: 'This booking is not checked in.',
  UNDO_WINDOW_EXPIRED: 'A check-in can only be undone within 5 minutes. Use an instructor correction on the Check-in page instead.',
};

/**
 * POST /api/bookings/attendance — { booking_id, action: 'checkin' | 'noshow' | 'undo', actual_coach_id? }
 * Same RPC as the Check-in board, which enforces role, location and status.
 */
async function onPOST(req: Request) {
  const body = await req.json().catch(() => null) as { booking_id?: unknown; action?: unknown; actual_coach_id?: unknown } | null;
  const bookingId = typeof body?.booking_id === 'string' ? body.booking_id : '';
  const action = typeof body?.action === 'string' && ['checkin', 'noshow', 'undo'].includes(body.action) ? body.action : null;
  if (!bookingId) return NextResponse.json({ error: 'booking_id is required.' }, { status: 400 });
  if (!action) return NextResponse.json({ error: 'Unknown attendance action.' }, { status: 400 });
  try {
    const { client } = await schedulingActor();
    const { data, error } = await client.rpc('record_booking_attendance', {
      p_booking_id: bookingId, p_action: action,
      p_actual_coach_id: action === 'checkin' && typeof body?.actual_coach_id === 'string' ? body.actual_coach_id : null, p_reason: null,
    });
    if (error) return NextResponse.json({ error: MESSAGES[error.message] ?? 'Attendance was not saved.' }, { status: 409 });
    return NextResponse.json({ ok: true, booking: data });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Not authorized.' }, { status: 403 });
  }
}

export const POST = ownerRoute(onPOST);
