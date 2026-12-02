import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAppRole, isStaffPreset } from "@/lib/auth";
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { PortalShell } from "@/components/PortalShell";

type StaffAccessConfig = { instructor?: string[]; staff?: string[] } | null;

/** Owner's staff access config, used for nav visibility overrides. Non-fatal. */
async function loadStaffAccessConfig(supabase: SupabaseClient, userId: string): Promise<StaffAccessConfig> {
  try {
    const coachRow = await supabase.from('coaches').select('tenant_id').eq('user_id', userId).maybeSingle();
    if (coachRow.data?.tenant_id) {
      const tenantRow = await supabase.from('tenants').select('staff_access_config').eq('id', coachRow.data.tenant_id).maybeSingle();
      if (tenantRow.data?.staff_access_config) return tenantRow.data.staff_access_config as StaffAccessConfig;
    }
  } catch { /* non-fatal */ }
  return null;
}

export default async function CoachLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Shared with the page for this request: one verified getUser() call.
  const { client: supabase, user, session } = await getRequestAuth();
  if (!user) redirect("/login?reason=unauthenticated");

  const role = readAppRole(session);

  if (role === "admin") redirect("/admin");
  if (role !== "coach") {
    redirect("/logout?reason=parent");
  }

  // Independent reads run together; capabilities are shared with the page.
  const [caps, staffAccessConfig] = await Promise.all([
    getRequestCoachCapabilities(user.id),
    loadStaffAccessConfig(supabase, user.id),
  ]);
  const isStaff = isStaffPreset(caps);

  return (
    <PortalShell role="coach" email={user.email ?? null} isStaff={isStaff} staffAccessConfig={staffAccessConfig}>
      <div className="mx-auto max-w-5xl px-6 py-8">{children}</div>
    </PortalShell>
  );
}
