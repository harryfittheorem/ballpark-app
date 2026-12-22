"use server";

import { ownerAction } from '@/lib/owner/scope';
import {forgetCoachSessions} from '@/lib/agent/delegatedSession';
import {agentTarget} from '@/lib/agent/requestScope';
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import { readAppRole, readTenantId } from "@/lib/auth";
import {
  normalizeHHMM,
  validateAvailabilityWindows,
  type AvailabilityWindow,
} from "@/lib/coaches/availability";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireOwnerOrAdmin() {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) redirect("/login?reason=unauthenticated");
  const role = readAppRole(session);
  if (role !== "owner" && role !== "admin" && !agentTarget(session.user.id)) redirect("/logout?reason=forbidden");
  const tenantId = agentTarget(session.user.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");
  return { supabase, tenantId };
}

/**
 * Update the `capabilities.preset` for a coach row. Only owner/admin may call
 * this. The preset must be "instructor" or "staff" — anything else is rejected.
 */
export const updateCoachPreset = ownerAction({ tenantWide: true }, async function updateCoachPreset(formData: FormData) {
  const coachId = (formData.get("coachId") as string | null) ?? "";
  const preset = (formData.get("preset") as string | null) ?? "";

  if (!coachId) throw new Error("coachId is required");
  if (preset !== "instructor" && preset !== "staff") {
    throw new Error(`Invalid preset: ${preset}`);
  }

  const { supabase, tenantId } = await requireOwnerOrAdmin();

  const { error } = await supabase
    .from("coaches")
    .update({ capabilities: { preset } })
    .eq("id", coachId)
    .eq("tenant_id", tenantId);

  if (error) throw new Error(`Failed to update preset: ${error.message}`);

  await forgetCoachSessions(coachId);
  revalidatePath("/owner/coaches");
});

export type CoachAvailabilityLocation = {
  id: string;
  name: string;
  timezone: string;
};

export type CoachAvailabilityData = {
  ok: true;
  coachName: string;
  locations: CoachAvailabilityLocation[];
  rowsByLocation: Record<string, AvailabilityWindow[]>;
} | {
  ok: false;
  error: string;
};

export const getCoachAvailability = ownerAction({ args: ['coach_id'], soft: true }, async function getCoachAvailability(coachId: string): Promise<CoachAvailabilityData> {
  if (!UUID_RE.test(coachId)) return { ok: false, error: "Invalid coach ID." };
  const { tenantId } = await requireOwnerOrAdmin();
  const service = createServiceClient();

  const { data: coach, error: coachErr } = await service
    .from("coaches")
    .select("id, first_name, last_name, primary_location_id")
    .eq("id", coachId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (coachErr || !coach) return { ok: false, error: "Coach not found." };

  const [{ data: assigned }, { data: allLocations }, { data: availRows }] = await Promise.all([
    service.from("coach_locations").select("location_id, is_primary").eq("coach_id", coachId),
    service.from("locations").select("id, name, timezone").eq("tenant_id", tenantId).eq("is_active", true).order("name"),
    service
      .from("coach_availability")
      .select("location_id, day_of_week, start_time, end_time")
      .eq("tenant_id", tenantId)
      .eq("coach_id", coachId)
      .eq("is_recurring", true)
      .is("effective_until", null)
      .order("day_of_week")
      .order("start_time"),
  ]);

  const locList = (allLocations ?? []) as Array<{ id: string; name: string; timezone: string | null }>;
  const assignedIds = new Set(((assigned ?? []) as Array<{ location_id: string }>).map(r => r.location_id));
  if (coach.primary_location_id) assignedIds.add(coach.primary_location_id as string);

  const filteredLocs = (assignedIds.size > 0 ? locList.filter(l => assignedIds.has(l.id)) : locList).map(l => ({
    id: l.id,
    name: l.name,
    timezone: l.timezone || "America/Chicago",
  }));

  const rowsByLocation: Record<string, AvailabilityWindow[]> = {};
  for (const loc of filteredLocs) rowsByLocation[loc.id] = [];
  for (const r of (availRows ?? []) as Array<{ location_id: string; day_of_week: number; start_time: string; end_time: string }>) {
    if (!rowsByLocation[r.location_id]) rowsByLocation[r.location_id] = [];
    rowsByLocation[r.location_id].push({
      day_of_week: r.day_of_week,
      start_time: r.start_time,
      end_time: r.end_time,
    });
  }

  return {
    ok: true,
    coachName: `${coach.first_name ?? ""} ${coach.last_name ?? ""}`.trim() || "Coach",
    locations: filteredLocs,
    rowsByLocation,
  };
});

export const saveCoachAvailability = ownerAction({ soft: true }, async function saveCoachAvailability(input: {
  coachId: string;
  locationId: string;
  windows: AvailabilityWindow[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!UUID_RE.test(input.coachId) || !UUID_RE.test(input.locationId)) {
    return { ok: false, error: "Invalid coach or location." };
  }
  const validationError = validateAvailabilityWindows(input.windows);
  if (validationError) return { ok: false, error: validationError };

  const { tenantId } = await requireOwnerOrAdmin();
  const service = createServiceClient();

  const [{ data: coach }, { data: location }] = await Promise.all([
    service.from("coaches").select("id").eq("id", input.coachId).eq("tenant_id", tenantId).maybeSingle(),
    service.from("locations").select("id").eq("id", input.locationId).eq("tenant_id", tenantId).maybeSingle(),
  ]);
  if (!coach) return { ok: false, error: "Coach not found." };
  if (!location) return { ok: false, error: "Location not found." };

  const { error: delErr } = await service
    .from("coach_availability")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("coach_id", input.coachId)
    .eq("location_id", input.locationId)
    .eq("is_recurring", true)
    .is("effective_until", null);

  if (delErr) return { ok: false, error: `Could not update availability: ${delErr.message}` };

  if (input.windows.length > 0) {
    const rows = input.windows.map(w => ({
      tenant_id: tenantId,
      coach_id: input.coachId,
      location_id: input.locationId,
      day_of_week: w.day_of_week,
      start_time: `${normalizeHHMM(w.start_time)}:00`,
      end_time: `${normalizeHHMM(w.end_time)}:00`,
      is_recurring: true,
    }));
    const { error: insErr } = await service.from("coach_availability").insert(rows);
    if (insErr) return { ok: false, error: `Could not save availability: ${insErr.message}` };
  }

  revalidatePath("/owner/coaches");
  revalidatePath("/admin/coaches");
  revalidatePath("/owner/calendar");
  revalidatePath("/admin/calendar");
  return { ok: true };
});
