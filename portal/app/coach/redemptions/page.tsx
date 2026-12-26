import { ownerPage } from '@/lib/owner/scope';
/**
 * /coach/redemptions — staff-coach fulfillment surface.
 *
 * Mirrors /admin/redemptions but is gated to coaches with
 * capabilities.preset = 'staff'. Uses separate server actions that
 * verify staff status server-side before writing via the service role.
 */

import { redirect } from "next/navigation";
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { readTenantId, isStaffPreset } from "@/lib/auth";
import { fulfillByCode, fulfillById } from "./actions";
import { RedemptionsView, type RedemptionPendingRow, type RedemptionRecentRow } from "@/app/admin/redemptions/RedemptionsView";

export const dynamic = "force-dynamic";

async function CoachRedemptionsPage({
  searchParams,
}: {
  searchParams?: Promise<{ ok?: string; error?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user, session } = await getRequestAuth();
  if (!user) redirect("/login?reason=unauthenticated");

  const caps = await getRequestCoachCapabilities(user.id);
  if (!isStaffPreset(caps)) redirect("/coach");

  const tenantId = readTenantId(session) ?? "";
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const { data: pending } = await supabase
    .from("orders")
    .select(
      "id, redemption_code, created_at, amount_paid_points, " +
        "product:product_id(name), kid:kid_id(first_name, last_name)",
    )
    .eq("tenant_id", tenantId)
    .eq("payment_method", "points")
    .eq("status", "ordered")
    .order("created_at", { ascending: true });

  const { data: recent } = await supabase
    .from("orders")
    .select(
      "id, redemption_code, fulfilled_at, amount_paid_points, " +
        "product:product_id(name), kid:kid_id(first_name, last_name)",
    )
    .eq("tenant_id", tenantId)
    .eq("status", "fulfilled")
    .order("fulfilled_at", { ascending: false })
    .limit(10);

  return (
    <RedemptionsView
      ok={sp.ok}
      error={sp.error}
      pending={(pending ?? []) as unknown as RedemptionPendingRow[]}
      recent={(recent ?? []) as unknown as RedemptionRecentRow[]}
      fulfillByCode={fulfillByCode}
      fulfillById={fulfillById}
    />
  );
}

export default ownerPage(CoachRedemptionsPage);
