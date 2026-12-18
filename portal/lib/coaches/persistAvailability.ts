import type { SupabaseClient } from '@supabase/supabase-js';

import { normalizeHHMM, validateAvailabilityWindows, type AvailabilityWindow } from './availability';

export async function persistCoachAvailability(
  service: SupabaseClient,
  tenantId: string,
  input: { coachId: string; locationId: string; windows: AvailabilityWindow[] },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const validationError = validateAvailabilityWindows(input.windows);
  if (validationError) return { ok: false, error: validationError };

  const [{ data: coach }, { data: location }] = await Promise.all([
    service.from('coaches').select('id').eq('id', input.coachId).eq('tenant_id', tenantId).maybeSingle(),
    service.from('locations').select('id').eq('id', input.locationId).eq('tenant_id', tenantId).maybeSingle(),
  ]);
  if (!coach) return { ok: false, error: 'Coach not found.' };
  if (!location) return { ok: false, error: 'Location not found.' };

  const { error: delErr } = await service
    .from('coach_availability')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('coach_id', input.coachId)
    .eq('location_id', input.locationId)
    .eq('is_recurring', true)
    .is('effective_until', null);
  if (delErr) return { ok: false, error: `Could not update availability: ${delErr.message}` };

  if (input.windows.length > 0) {
    const rows = input.windows.map((window) => ({
      tenant_id: tenantId,
      coach_id: input.coachId,
      location_id: input.locationId,
      day_of_week: window.day_of_week,
      start_time: `${normalizeHHMM(window.start_time)}:00`,
      end_time: `${normalizeHHMM(window.end_time)}:00`,
      is_recurring: true,
    }));
    const { error: insErr } = await service.from('coach_availability').insert(rows);
    if (insErr) return { ok: false, error: `Could not save availability: ${insErr.message}` };
  }
  return { ok: true };
}
