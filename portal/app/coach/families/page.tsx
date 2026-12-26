import { ownerPage } from '@/lib/owner/scope';
import { redirect } from "next/navigation";
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { readTenantId, isStaffPreset } from "@/lib/auth";
import { getStaffFamilyDirectory } from "@/lib/supabase/ownerQueries";
import { StaffFamiliesContent } from "@/components/StaffFamiliesContent";

export const dynamic = "force-dynamic";

async function CoachFamiliesPage() {
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user, session } = await getRequestAuth();
  if (!user) redirect("/login?reason=unauthenticated");

  const caps = await getRequestCoachCapabilities(user.id);
  if (!isStaffPreset(caps)) redirect("/coach");

  const tenantId = readTenantId(session) ?? "";
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const families = await getStaffFamilyDirectory(supabase, tenantId);

  return <StaffFamiliesContent families={families} />;
}

export default ownerPage(CoachFamiliesPage);
