import { bookingTime, locationDay } from '../calendar/bookingDay';
import { isAllowedHref } from './catalogue';
import type { AssistantContext } from './context';

type SavedBooking = { id: string; tenant_id: string; location_id: string; scheduled_start: string; scheduled_end: string; status: string };
type BookingOutcome = { result?: { response?: { ok?: boolean; booking?: SavedBooking; series?: { bookings?: SavedBooking[] } } } };

/** Only trust the saved row in the ledger response, never proposal times or generated URLs. */
export async function bookingReceipt(ctx: AssistantContext, outcome: unknown) {
  const staff = ctx.role === 'coach' && ctx.isStaff;
  if (!ctx.tenantId || (ctx.role !== 'owner' && ctx.role !== 'admin' && !staff)) return null;
  const response = (outcome as BookingOutcome | null)?.result?.response;
  const booking = response?.booking ?? response?.series?.bookings?.[0];
  if (response?.ok !== true || !booking?.id || !booking.location_id || booking.tenant_id !== ctx.tenantId || booking.status !== 'confirmed'
    || !(Date.parse(booking.scheduled_end) > Date.parse(booking.scheduled_start))) return null;
  if (staff && !ctx.effectiveLocationIds?.includes(booking.location_id)) return null;
  const permission = staff ? { error: null, data: true } : await ctx.userClient.rpc('can_manage_booking_location', { p_tenant_id: ctx.tenantId, p_location_id: booking.location_id });
  if (permission.error || permission.data !== true) return null;
  const { data, error } = await ctx.userClient.from('locations').select('name, timezone').eq('tenant_id', ctx.tenantId).eq('id', booking.location_id).maybeSingle();
  if (error || !data?.name) return null;
  const zone = data.timezone || 'America/Chicago';
  const query = new URLSearchParams({ view: 'calendar', span: 'day', date: locationDay(booking.scheduled_start, zone), location: booking.location_id, booking: booking.id });
  const href = staff ? `/coach/schedule?date=${locationDay(booking.scheduled_start, zone)}` : `/${ctx.role}/calendar?${query}`;
  if (ctx.effectiveLocationIds&&!ctx.effectiveLocationIds.includes(booking.location_id))return null;
  // The parameters come from the saved row above, so only the page itself needs checking.
  if (!isAllowedHref(ctx, href.split('?')[0])) return null;
  const when = bookingTime(booking.scheduled_start, booking.scheduled_end, zone);
  return { href, text: `${response.series ? 'First session confirmed' : 'Confirmed'}: ${when} (${zone}) · ${data.name}` };
}
