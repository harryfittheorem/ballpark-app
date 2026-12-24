'use server';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { ownerAction } from '@/lib/owner/scope';
import { execution, teamScope } from '@/lib/agent/requestScope';
import { createServiceClient } from '@/lib/supabase/serviceClient';

import { schedulingActor } from '@/lib/scheduling';
import type { CheckInBooking } from './CheckInBoard';

export type CheckInRpcResult =
  | { ok: true; data: { id: string; status: string; attended_at: string | null; cage_number: string | null; actual_coach_id: string | null } }
  | { ok: false; message: string };

const ATTENDANCE_MESSAGES: Record<string, string> = {
  PERMISSION_DENIED: 'You are not allowed to record attendance for this booking.',
  INVALID_STATUS: 'This booking can no longer be checked in or marked as a no-show.',
  actual_instructor_required: 'Choose the instructor who taught this lesson.',
  instructor_not_eligible_at_location: 'That instructor is not set up at this location. Choose another instructor.',
  use_instructor_correction: 'This booking is already checked in.',
  NOT_CHECKED_IN: 'This booking is not checked in.',
  UNDO_WINDOW_EXPIRED: 'A check-in can only be undone within 5 minutes. Use an instructor correction instead.',
  NOT_NO_SHOW: 'This booking is no longer marked as a no-show.',
  NO_SHOW_UNDO_EXPIRED: 'A no-show can only be undone on the day of the session.',
  athlete_already_booked: 'This athlete has already been booked again for this time.',
  slot_not_available: 'That spot is no longer free, so the no-show stays.',
  resource_not_available: 'That spot is no longer free, so the no-show stays.',
  capacity_policy_required: 'That spot is no longer free, so the no-show stays.',
};

async function callAttendance(bookingId: string, action: string, actualCoachId?: string, reason?: string): Promise<CheckInRpcResult> {
  try {
    const { client, tenantId, role } = await schedulingActor();
    // The database decides this from the login; for a team token the login is the issuer's.
    if (action === 'correct' && role === 'coach') return { ok: false, message: ATTENDANCE_MESSAGES.PERMISSION_DENIED };
    if (action === 'checkin') {
      // Superadmins have no bookings read rule, so a team token reads with the server key, limited to its locations.
      const { data: booking, error } = await (teamScope() ? createServiceClient() : client).from('bookings').select('scheduled_start')
        .eq('tenant_id', tenantId).eq('id', bookingId).maybeSingle();
      const start = Date.parse(booking?.scheduled_start ?? '');
      if (error || !Number.isFinite(start)) return { ok: false, message: 'Cannot verify the session start time.' };
      if (start > Date.now() + 86_400_000) return { ok: false, message: 'Check-in opens 24 hours before the session starts.' };
    }
    const { data, error } = await client.rpc('record_booking_attendance', {
      p_booking_id: bookingId, p_action: action, p_actual_coach_id: actualCoachId || null, p_reason: reason || null,
    });
    if (error) throw error;
    return { ok: true, data };
  } catch (error) {
    // Supabase RPC errors are plain objects, not Error instances; keep their reason.
    const code = (error as { message?: unknown } | null)?.message;
    const message = error instanceof Error ? error.message : typeof code === 'string' ? (ATTENDANCE_MESSAGES[code] ?? code) : 'Check-in failed.';
    return { ok: false, message };
  }
}

export const fetchCheckInRoster = ownerAction({}, async function fetchCheckInRoster(start: string, end: string): Promise<CheckInBooking[]> {
  const { client } = await schedulingActor();
  const { data, error } = await client.rpc('get_staff_checkin_roster', { p_start: start, p_end: end });
  if (error) throw error;
  const scope=execution.getStore();
  if(scope){
    const rows=(data??[]).filter((row:{location_id:string})=>scope.ctx.effectiveLocationIds.includes(row.location_id));
    return teamScope()?.isStaff?rows.map((row:object)=>({...row,can_correct_instructor:false})):rows;
  }
  // The roster function answers for the whole business.
  const owner=activeOwnerScope();
  if(owner)return (data??[]).filter((row:{location_id:string})=>owner.ids.includes(row.location_id));
  return data ?? [];
});

export const fetchCheckInWaitlistCounts = ownerAction({}, async function fetchCheckInWaitlistCounts(start: string, end: string) {
  const { client, tenantId } = await schedulingActor();
  const { data, error } = await client.from('booking_waitlist').select('scheduled_start')
    .eq('tenant_id', tenantId).in('status', ['waiting', 'notified'])
    .gte('scheduled_start', start).lt('scheduled_start', end);
  if (error) throw error;
  const counts = new Map<string, number>();
  for (const row of data ?? []) {
    const date = new Date(row.scheduled_start);
    const hour = date.getHours();
    const label = `${hour % 12 || 12}:00 ${hour >= 12 ? 'PM' : 'AM'}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([hour_label, count]) => ({ hour_label, count }));
});

export const fetchCheckInInstructors = ownerAction({ args: ['location_id'] }, async function fetchCheckInInstructors(locationId: string): Promise<{id: string; first_name: string; last_name: string | null}[]> {
  const { client } = await schedulingActor();
  const { data, error } = await client.rpc('get_checkin_instructors', { p_location_id: locationId });
  if (error) throw error;
  return data ?? [];
});

export const checkInBookingAction = ownerAction({ args: ['booking_id', 'coach_id'], soft: true }, async function checkInBookingAction(bookingId: string, actualCoachId?: string) {
  return callAttendance(bookingId, 'checkin', actualCoachId);
});
export const correctInstructorAction = ownerAction({ args: ['booking_id', 'coach_id'], soft: true }, async function correctInstructorAction(bookingId: string, actualCoachId: string, reason: string) {
  return callAttendance(bookingId, 'correct', actualCoachId, reason);
});
export const markNoShowAction = ownerAction({ args: ['booking_id'], soft: true }, async function markNoShowAction(bookingId: string) { return callAttendance(bookingId, 'noshow'); });
export const undoCheckInAction = ownerAction({ args: ['booking_id'], soft: true }, async function undoCheckInAction(bookingId: string) { return callAttendance(bookingId, 'undo'); });
export const undoNoShowAction = ownerAction({ args: ['booking_id'], soft: true }, async function undoNoShowAction(bookingId: string) { return callAttendance(bookingId, 'undo_noshow'); });
