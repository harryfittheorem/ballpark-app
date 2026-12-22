import { ownerPage } from '@/lib/owner/scope';
/**
 * /admin/waivers — family waiver status dashboard.
 *
 * Shows every family in the tenant with their signed / unsigned / outdated
 * status for the active waiver version. Includes filter controls, CSV
 * export, contract editor, PDF download, and send-reminder (WaiversClient).
 *
 * Uses the service-role client for family_waivers reads so tenant-admin
 * RLS policies don't need to cover this cross-family read path.
 */

import { redirect } from "next/navigation";

import { readAppRole, readTenantId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/serviceClient";

import { StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";

import { WaiversClient, type WaiverRow } from "./WaiversClient";

async function WaiversPage() {
  const supabase = await createClient();

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) redirect("/login?reason=unauthenticated");
  if (readAppRole(session) !== "admin") redirect("/logout?reason=forbidden");

  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const svc = createServiceClient();

  const { data: activeWaiver } = await svc
    .from("waivers")
    .select("id, version, body_text, effective_date")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .maybeSingle();

  const { data: families } = await svc
    .from("families")
    .select("id, parent_first_name, parent_last_name, parent_email")
    .eq("tenant_id", tenantId)
    .order("parent_last_name", { ascending: true });

  const { data: activeSignedRecords } = activeWaiver
    ? await svc
        .from("family_waivers")
        .select("family_id, signed_at, app_version, waiver:waiver_id(version)")
        .eq("waiver_id", activeWaiver.id)
    : { data: [] };

  const { data: allOldWaivers } = await svc
    .from("waivers")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("is_active", false);

  const oldWaiverIds = (allOldWaivers ?? []).map((w) => w.id);

  const { data: oldSignedRecords } =
    oldWaiverIds.length > 0
      ? await svc
          .from("family_waivers")
          .select("family_id")
          .in("waiver_id", oldWaiverIds)
      : { data: [] };

  type SignedRecord = {
    family_id: string;
    signed_at: string;
    app_version: string | null;
    waiver: { version: number } | null;
  };

  const activeSignedMap = new Map<string, SignedRecord>();
  for (const r of activeSignedRecords ?? []) {
    const rec = r as unknown as SignedRecord;
    activeSignedMap.set(rec.family_id, rec);
  }

  const oldSignedFamilyIds = new Set<string>(
    (oldSignedRecords ?? []).map(
      (r) => (r as unknown as { family_id: string }).family_id,
    ),
  );

  const rows: WaiverRow[] = (families ?? []).map((f) => {
    const activeSigned = activeSignedMap.get(f.id);
    let status: WaiverRow["status"];
    if (activeSigned) {
      status = "signed";
    } else if (oldSignedFamilyIds.has(f.id)) {
      status = "outdated";
    } else {
      status = "unsigned";
    }

    return {
      family_id: f.id,
      parent_first_name: f.parent_first_name,
      parent_last_name: f.parent_last_name,
      parent_email: f.parent_email,
      signed_at: activeSigned?.signed_at ?? null,
      app_version: activeSigned?.app_version ?? null,
      waiver_version: activeSigned?.waiver?.version ?? null,
      status,
    };
  });

  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Families"
        title="Waivers"
        description={
          <>
            Liability waiver status for every family in your tenant.
            {activeWaiver
              ? ` Active version: v${activeWaiver.version}.`
              : " No active waiver is configured."}
          </>
        }
      />

      <WaiversClient
        rows={rows}
        activeVersion={activeWaiver?.version ?? null}
        activeWaiverBodyText={activeWaiver?.body_text ?? null}
        activeWaiverEffectiveDate={activeWaiver?.effective_date ?? null}
      />
    </StaffPage>
  );
}

export default ownerPage(WaiversPage);
