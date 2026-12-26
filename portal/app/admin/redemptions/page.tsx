import { ownerPage } from '@/lib/owner/scope';
/**
 * /admin/redemptions — front-desk fulfillment surface (v0.7 task #122).
 *
 * Lists every pending (status='ordered', payment_method='points') order
 * for the admin's tenant + a manual-code-entry form. Submitting either
 * the form or the per-row "Mark fulfilled" button calls the
 * `mark_redemption_fulfilled(p_code)` RPC.
 *
 * Two scan paths: a `<QRScanner />` client component that uses
 * `html5-qrcode` + `getUserMedia` to read the parent's QR straight off
 * the customer's phone screen and auto-submits the manual form; and the
 * manual 8-char input for browsers without camera permission.
 */

import { redirect } from "next/navigation";

import { readAppRole, readTenantId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

import { fulfillByCode, fulfillById } from "./actions";
import { RedemptionsView, type RedemptionPendingRow, type RedemptionRecentRow } from "@/app/admin/redemptions/RedemptionsView";

async function RedemptionsPage({
  searchParams,
}: {
  searchParams?: Promise<{ ok?: string; error?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) redirect("/login?reason=unauthenticated");
  if (readAppRole(session) !== "admin") redirect("/logout?reason=forbidden");
  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const { data: pending } = await supabase
    .from("orders")
    .select(
      "id, redemption_code, created_at, amount_paid_points, payment_method, " +
        "status, kid_id, product:product_id(name), kid:kid_id(first_name, last_name)",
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

export default ownerPage(RedemptionsPage);
