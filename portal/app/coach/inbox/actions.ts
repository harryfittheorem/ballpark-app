"use server";

import { ownerAction } from '@/lib/owner/scope';
import { teamScope } from '@/lib/agent/requestScope';
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCoachCapabilities, isStaffPreset, readAppRole, readTenantId } from "@/lib/auth";
import { instructorMessagingApproved, instructorMessagingGate } from "@/lib/coachingMessaging";

export const replyToThread = ownerAction({ soft: true }, async function replyToThread(
  formData: FormData,
): Promise<{ error: string } | undefined> {
  const kidId = String(formData.get("kid_id") ?? "").trim();
  const messageText = String(formData.get("message_text") ?? "").trim();

  if (!kidId || !messageText) return { error: "Missing required fields." };

  const supabase = await createClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();

  if (userErr || !user) return { error: "Not authenticated." };

  const {
    data: { session },
  } = await supabase.auth.getSession();

  let role = readAppRole(session);
  if (role === "parent" && typeof user.app_metadata?.app_role === "string") {
    const meta = user.app_metadata.app_role;
    if (meta === "coach" || meta === "admin" || meta === "owner" || meta === "super_admin") {
      role = meta;
    }
  }

  const isTenantWide = role === "owner" || role === "super_admin";

  // Location GMs (staff-preset coaches, admins) and owners can reply to parent threads.
  // Non-GM instructors remain blocked unless instructor messaging is explicitly approved.
  let isGm = isTenantWide || role === "admin";
  if (!isGm && role === "coach") {
    const caps = await getCoachCapabilities(supabase, user.id);
    isGm = isStaffPreset(caps);
  }
  if (!isGm && !instructorMessagingApproved()) {
    return { error: instructorMessagingGate };
  }

  // Resolve tenant_id from coaches row when present, falling back to JWT claim.
  const { data: coachRow } = await supabase
    .from("coaches")
    .select("tenant_id")
    .eq("user_id", user.id)
    .maybeSingle();

  const tenantId = (coachRow?.tenant_id as string | null) ?? readTenantId(session);
  if (!tenantId) {
    return { error: "Could not resolve your facility profile. Please sign out and back in." };
  }

  // Resolve family_id + primary_location_id from the kid row so we can enforce
  // location-scoped GM authorization before inserting.
  const { data: kid, error: kidErr } = await supabase
    .from("kids")
    .select("family_id, family:family_id(tenant_id, primary_location_id)")
    .eq("id", kidId)
    .maybeSingle();

  if (kidErr || !kid?.family_id) {
    return { error: "Could not find the athlete. Please refresh and try again." };
  }

  const fam = Array.isArray(kid.family) ? kid.family[0] : kid.family;
  if (!fam || fam.tenant_id !== tenantId) {
    return { error: "Athlete does not belong to your facility." };
  }

  // Location-scoped GMs (admin or staff-preset coach) may only reply to families
  // whose primary location they are assigned to manage.
  if (!isTenantWide && isGm) {
    if (!fam.primary_location_id) {
      return { error: "This family has no primary location assigned." };
    }
    const team = teamScope();
    const { data: authorized, error: authErr } = team
      ? { data: team.effectiveLocationIds.includes(fam.primary_location_id), error: null }
      : await supabase.rpc("is_location_gm", {
      p_user_id: user.id,
      p_location_id: fam.primary_location_id,
      p_tenant_id: tenantId,
    });
    if (authErr || !authorized) {
      return { error: "You can only reply to families assigned to your location." };
    }
  }

  const { error: insertErr } = await supabase.from("coach_messages").insert({
    sender_user_id: user.id,
    sender_display: "Infinite Hitting",
    recipient_kid_id: kidId,
    recipient_family_id: kid.family_id,
    message_text: messageText,
    video_id: null,
    label: null,
    tenant_id: tenantId,
  });

  if (insertErr) {
    return { error: `Failed to send message: ${insertErr.message}` };
  }

  revalidatePath("/coach/inbox");
  revalidatePath(`/coach/inbox/${kidId}`);
  revalidatePath("/admin/messages");
  revalidatePath(`/admin/messages/${kidId}`);
});
