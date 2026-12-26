"use server";
/**
 * Admin server actions for tenant settings.
 *
 * RLS pins tenant_id and restricts writes to app_role IN ('admin','owner').
 * These actions add explicit server-side authz (requireAdmin), input
 * sanitisation, and fail-loud error paths consistent with other admin actions.
 */

import { ownerAction } from '@/lib/owner/scope';
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import { readAppRole, readTenantId } from "@/lib/auth";
import { teamScope } from "@/lib/agent/requestScope";

async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) redirect("/login?reason=unauthenticated");
  const role = readAppRole(session);
  if (role !== "admin" && role !== "owner") {
    redirect("/logout?reason=forbidden");
  }
  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");
  return { supabase, tenantId, role, userId: session.user.id };
}

export const saveFacilityId = ownerAction({ tenantWide: true, redirectTo: '/admin/settings' }, async function saveFacilityId(formData: FormData) {
  const { supabase, tenantId } = await requireAdmin();

  const raw = formData.get("hittrax_facility_id");
  const value = typeof raw === "string" ? raw.trim() : "";

  const { error } = await supabase
    .from("tenants")
    .update({ hittrax_facility_id: value || null })
    .eq("id", tenantId);

  if (error) {
    redirect(
      `/admin/settings?error=${encodeURIComponent(error.message)}`,
    );
  }

  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1");
});

export const toggleCageRental = ownerAction({ redirectTo: '/admin/settings' }, async function toggleCageRental(formData: FormData) {
  const { supabase, tenantId, role, userId } = await requireAdmin();

  const locationId = formData.get("location_id");
  const enabledRaw = formData.get("enabled");

  if (typeof locationId !== "string" || !locationId) {
    redirect("/admin/settings?error=Invalid+location");
  }

  // Admin users may only toggle cage rental for locations assigned to them.
  if (role === "admin") {
    const team = teamScope();
    const { data: staffLoc } = team
      ? { data: team.effectiveLocationIds.includes(locationId) }
      : await supabase
      .from("staff_locations")
      .select("location_id")
      .eq("user_id", userId)
      .eq("location_id", locationId)
      .maybeSingle();

    if (!staffLoc) {
      redirect(
        `/admin/settings?error=${encodeURIComponent("You are not authorized to manage this location.")}`,
      );
    }
  }

  const enabled = enabledRaw === "true";

  // Direct authenticated UPDATEs on locations are restricted to super_admin;
  // use the service-role client after explicit server-side role/tenant/location checks.
  const serviceClient = createServiceClient();
  const { data: updated, error } = await (
    serviceClient as unknown as import("@supabase/supabase-js").SupabaseClient
  )
    .from("locations")
    .update({ cage_rental_enabled: enabled })
    .eq("id", locationId)
    .eq("tenant_id", tenantId)
    .select("id")
    .maybeSingle();

  if (error) {
    redirect(
      `/admin/settings?error=${encodeURIComponent(error.message)}`,
    );
  }
  if (!updated) {
    redirect("/admin/settings?error=Location+not+found");
  }

  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1");
});
