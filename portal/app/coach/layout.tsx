import PortalVitals from '@/components/PortalVitals';
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAppRole, isStaffPreset } from "@/lib/auth";
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { PortalShell } from "@/components/PortalShell";

type StaffAccessConfig = { instructor?: string[]; staff?: string[] } | null;

/** Owner's staff access config, used for nav visibility overrides. Non-fatal. */
async function loadStaffAccessConfig(supabase: SupabaseClient, userId: string): Promise<StaffAccessConfig> {
  try {
    const coachRow = await supabase.from('coaches').select('tenants(staff_access_config)').eq('user_id', userId).maybeSingle();
    const joined = coachRow.data?.tenants;
    const tenant = Array.isArray(joined) ? joined[0] : joined;
    if (tenant?.staff_access_config) return tenant.staff_access_config as StaffAccessConfig;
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
      <div className="mx-auto max-w-5xl px-6 py-8">{process.env.REPLIT_DEPLOYMENT==='1' && <PortalVitals/>}{children}</div>
    </PortalShell>
  );
}
