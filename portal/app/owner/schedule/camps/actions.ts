'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { ownerAction } from '@/lib/owner/scope';
import { requireSchedulingLocation, schedulingActor } from '@/lib/scheduling';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { campNotice, campRefunds, checkCampCancellation, closeOpenCheckouts, type FamilyRefund } from '@/lib/camps/cancellation';

function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

export const fetchCampEvents = ownerAction({ args: ['location_id'] }, async function fetchCampEvents(locationId: string) {
  const { client, tenantId } = await requireSchedulingLocation(locationId, true);
  const { data, error } = await client
    .from('camp_events')
    .select(
      'id, name, offering_category, description, price_cents, capacity, status, version, session_type_id, sales_enabled, financial_policy_reference, camp_event_days(id, day_number, starts_at, ends_at, cage_number), camp_enrollments(count)',
    )
    .eq('tenant_id', tenantId)
    .eq('location_id', locationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error('Camp events could not be loaded.');
  // The table is absent until the cancellation update is installed; nothing is cancelled then.
  const cancelled = await (client as unknown as SupabaseClient)
    .from('camp_cancellations')
    .select('event_id, cancelled_at')
    .eq('location_id', locationId);
  if (cancelled.error && !['42P01', 'PGRST205'].includes(cancelled.error.code)) throw new Error('Camp events could not be loaded.');
  const cancelledAt = new Map((cancelled.data ?? []).map((row) => [row.event_id as string, row.cancelled_at as string]));
  return (data ?? []).map((event) => ({
    ...event,
    camp_event_days: (event.camp_event_days ?? []).sort((a, b) => a.day_number - b.day_number),
    enrolled: one(event.camp_enrollments)?.count ?? 0,
    cancelledAt: cancelledAt.get(event.id) ?? null,
  }));
});

export const fetchCampRoster = ownerAction({ args: ['event_id'] }, async function fetchCampRoster(eventId: string) {
  const { client, tenantId } = await schedulingActor();
  const { data: event, error: eventError } = await client
    .from('camp_events')
    .select('location_id')
    .eq('tenant_id', tenantId)
    .eq('id', eventId)
    .maybeSingle();
  if (eventError || !event) throw new Error('Camp event unavailable.');
  await requireSchedulingLocation(event.location_id, true);
  const { data, error } = await client
    .from('camp_roster_entries')
    .select(
      'booking_id, camp_enrollments!inner(event_id, kids(first_name, last_name)), camp_event_days(day_number, starts_at, ends_at), bookings(status, attended_at)',
    )
    .eq('tenant_id', tenantId)
    .eq('location_id', event.location_id)
    .eq('camp_enrollments.event_id', eventId);
  if (error) throw new Error('Camp roster could not be loaded.');
  return (data ?? [])
    .map((row) => {
      const enrollment = one(row.camp_enrollments);
      const kid = one(enrollment?.kids);
      const day = one(row.camp_event_days);
      const booking = one(row.bookings);
      return {
        id: row.booking_id,
        name: [kid?.first_name, kid?.last_name].filter(Boolean).join(' ') || 'Unknown athlete',
        day: day?.day_number ?? 0,
        startsAt: day?.starts_at ?? '',
        endsAt: day?.ends_at ?? '',
        status: booking?.status ?? 'unavailable',
        attendedAt: booking?.attended_at ?? null,
      };
    })
    .sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));
});

export type CampDraftInput = {
  eventId: string | null;
  locationId: string;
  name: string;
  category: 'camp' | 'clinic';
  sessionTypeId: string;
  capacity: number;
  priceCents: number | null;
  description: string | null;
  expectedVersion: number | null;
  days: { starts_at: string; ends_at: string; cage_number: string | null }[];
  requestId: string;
};
type Result = { ok: true; id?: string } | { ok: false; error: string };

function campError(message: string) {
  if (message.includes('camp_already_archived')) return 'This camp is already archived. Reload the Camps page.';
  if (message.includes('camp_already_finished')) return 'This camp has already finished.';
  if (message.includes('camp_has_no_registrations')) return 'Nobody is registered for this camp. Pause sales, then archive the draft.';
  if (message.includes('camp_draft_changed_refresh_required'))
    return 'Another staff member changed this draft. Reload it before editing.';
  if (message.includes('camp_schedule_locked'))
    return 'This event is archived, live for sale, or has a confirmed purchase. Pause sales before editing an unpurchased draft.';
  if (message.includes('camp_instruction_resource_required'))
    return 'Each assigned cage must be an active instruction or shared resource at this location.';
  if (message.includes('event_days_must_be_future_ordered_and_nonoverlapping'))
    return 'Event windows must be future dates in order, without overlaps.';
  if (message.includes('idempotency_key_reused'))
    return 'This retry key belongs to another change. Close and reopen the draft.';
  if (message.includes('camp_price_minimum_50_cents'))
    return 'Camp price must be at least $0.50 to enable Stripe checkout.';
  if (message.includes('camp_price_locked_after_enrollment'))
    return 'Price cannot be changed after an athlete is already enrolled.';
  if (message.includes('full_future_camp_schedule_required'))
    return 'All camp day windows must be in the future to enable paid sales.';
  if (message.includes('financial_policy_reference_required'))
    return 'Enter a refund/cancellation policy note before enabling paid sales.';
  return 'The camp could not be updated.';
}

export const saveCampDraft = ownerAction({ soft: true }, async function saveCampDraft(input: CampDraftInput): Promise<Result> {
  try {
    const { client } = await requireSchedulingLocation(input.locationId);
    if (
      !input.name.trim() ||
      input.name.length > 120 ||
      !['camp', 'clinic'].includes(input.category) ||
      !Number.isSafeInteger(input.capacity) ||
      input.capacity < 1 ||
      input.capacity > 2147483647 ||
      !Array.isArray(input.days) ||
      input.days.length < 1 ||
      input.days.length > 60 ||
      input.days.some(
        (day) => !Number.isFinite(Date.parse(day.starts_at)) || !Number.isFinite(Date.parse(day.ends_at)),
      )
    ) {
      return { ok: false, error: 'Enter an event name, category, positive capacity and 1–60 valid day windows.' };
    }
    if (input.priceCents !== null && (!Number.isSafeInteger(input.priceCents) || input.priceCents < 50)) {
      return { ok: false, error: 'Camp price must be at least $0.50 (or leave blank while drafting).' };
    }

    const { data, error } = await client.rpc('save_camp_draft', {
      p_event_id: input.eventId,
      p_location_id: input.locationId,
      p_name: input.name.trim(),
      p_category: input.category,
      p_session_type_id: input.sessionTypeId,
      p_capacity: input.capacity,
      p_days: input.days,
      p_request_id: input.requestId,
      p_expected_version: input.expectedVersion,
    });
    if (error) return { ok: false, error: campError(error.message) };

    const eventId = data as string;
    if (input.priceCents !== null || (input.description && input.description.trim())) {
      const { error: detailsErr } = await client.rpc('update_camp_commercial_details', {
        p_event_id: eventId,
        p_price_cents: input.priceCents,
        p_description: input.description?.trim() || null,
      });
      if (detailsErr) return { ok: false, error: campError(detailsErr.message) };
    }

    return { ok: true, id: eventId };
  } catch {
    return { ok: false, error: 'Not authorized, or the draft could not be saved.' };
  }
});

export const enableCampSales = ownerAction({ soft: true }, async function enableCampSales(input: {
  eventId: string;
  priceCents: number;
  description: string | null;
  policyReference: string;
}): Promise<Result> {
  try {
    const { client } = await schedulingActor();
    if (!Number.isSafeInteger(input.priceCents) || input.priceCents < 50) {
      return { ok: false, error: 'Camp price must be at least $0.50.' };
    }
    const { error } = await client.rpc('enable_camp_sales', {
      p_event_id: input.eventId,
      p_price_cents: input.priceCents,
      p_description: input.description?.trim() || null,
      p_policy_reference: input.policyReference.trim() || 'Standard camp policy — manual staff refunds',
    });
    return error ? { ok: false, error: campError(error.message) } : { ok: true };
  } catch {
    return { ok: false, error: 'Paid sales could not be enabled for this camp.' };
  }
});

export const disableCampSales = ownerAction({ args: ['event_id'], soft: true }, async function disableCampSales(eventId: string): Promise<Result> {
  try {
    const { client } = await schedulingActor();
    const { error } = await client.rpc('disable_camp_sales', { p_event_id: eventId });
    return error ? { ok: false, error: campError(error.message) } : { ok: true };
  } catch {
    return { ok: false, error: 'Paid sales could not be paused for this camp.' };
  }
});

export const archiveCampDraft = ownerAction({ args: ['event_id'], soft: true }, async function archiveCampDraft(eventId: string): Promise<Result> {
  try {
    const { client } = await schedulingActor();
    const { error } = await client.rpc('archive_camp_draft', { p_event_id: eventId });
    return error ? { ok: false, error: campError(error.message) } : { ok: true };
  } catch {
    return { ok: false, error: 'The draft could not be archived.' };
  }
});

const db = () => createServiceClient() as unknown as SupabaseClient;

async function cancelCheck(eventId: string) {
  const { client, tenantId, role } = await schedulingActor();
  const userClient = client as unknown as SupabaseClient;
  return { userClient, tenantId, check: await checkCampCancellation(userClient, db(), { tenantId, role, eventId }) };
}

/** What the one confirmation shows, or why cancelling is not possible. Changes nothing. */
export const fetchCampCancelCheck = ownerAction({ args: ['event_id'], soft: true }, async function fetchCampCancelCheck(
  eventId: string,
): Promise<{ ok: true; name: string; location: string; registered: number } | { ok: false; error: string }> {
  try {
    const { userClient, check } = await cancelCheck(eventId);
    if (!check.ok) return { ok: false, error: `${check.reason} ${check.nextStep}` };
    const { data } = await userClient.from('locations').select('name').eq('id', check.locationId).maybeSingle();
    return { ok: true, name: check.name, location: (data?.name as string | undefined) ?? 'This location', registered: check.registered };
  } catch {
    return { ok: false, error: 'Cancellation could not be checked. Nothing was changed. Try again.' };
  }
});

type CancelResult =
  | { ok: true; campCancelled: true; alreadyCancelled: boolean; registered?: number; cancelledBookings?: number }
  | { ok: false; error: string };

async function runCancel(eventId: string): Promise<CancelResult> {
  try {
    const { userClient, check } = await cancelCheck(eventId);
    if (!check.ok) {
      // A double tap or a second tab: already done, so nothing further happens.
      if (check.alreadyCancelled) return { ok: true, campCancelled: true, alreadyCancelled: true };
      return { ok: false, error: `${check.reason} ${check.nextStep}` };
    }
    const { data, error } = await userClient.rpc('cancel_camp', { p_event_id: eventId });
    if (error) return { ok: false, error: campError(error.message) };
    const done = data as { already_cancelled: boolean; registered: number; cancelled_bookings: number };
    // The camp is cancelled either way; a checkout left open cannot enrol and shows on the refund list if it takes money.
    await closeOpenCheckouts(db(), eventId).catch((failure) => console.error('[camps] could not close open checkouts:', failure instanceof Error ? failure.message : failure));
    return { ok: true, campCancelled: true, alreadyCancelled: done.already_cancelled, registered: done.registered, cancelledBookings: done.cancelled_bookings };
  } catch {
    return { ok: false, error: 'The result of the cancellation could not be confirmed. Reload the Camps page before trying again.' };
  }
}

export const cancelCamp = ownerAction({ args: ['event_id'], soft: true }, async function cancelCamp(eventId: string): Promise<CancelResult> {
  return runCancel(eventId);
});

/**
 * Ask or jump's and agents' single "archive". `confirmed` is true only after the
 * person approved the cancel-camp card; without it a booked camp is refused.
 */
export const archiveOrCancelCamp = ownerAction({ args: ['event_id'], soft: true }, async function archiveOrCancelCamp(
  eventId: string,
  confirmed: boolean,
): Promise<CancelResult | Result> {
  return confirmed === true ? runCancel(eventId) : archiveCampDraft(eventId);
});

/** After cancelling: who paid and what has been refunded, plus the unsent notice. Managers only. */
export const fetchCampCancellation = ownerAction({ args: ['event_id'], soft: true }, async function fetchCampCancellation(
  eventId: string,
): Promise<{ ok: true; families: FamilyRefund[]; notice: ReturnType<typeof campNotice> } | { ok: false; error: string }> {
  try {
    const { tenantId } = await schedulingActor();
    const { data: event, error } = await db()
      .from('camp_events')
      .select('name, location_id, camp_event_days(starts_at)')
      .eq('tenant_id', tenantId)
      .eq('id', eventId)
      .maybeSingle();
    if (error || !event) return { ok: false, error: 'Camp event unavailable.' };
    await requireSchedulingLocation(event.location_id as string);
    const families = await campRefunds(db(), tenantId, eventId);
    const firstDay = ((event.camp_event_days ?? []) as { starts_at: string }[]).map((day) => day.starts_at).sort()[0] ?? null;
    return { ok: true, families, notice: campNotice(event.name as string, firstDay, families) };
  } catch {
    return { ok: false, error: 'The refund list could not be loaded. Try again.' };
  }
});
