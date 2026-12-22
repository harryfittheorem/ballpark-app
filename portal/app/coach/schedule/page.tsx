import { ownerPage } from '@/lib/owner/scope';
import { redirect } from "next/navigation";
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { isStaffPreset } from "@/lib/auth";
import { SchedulePageContent } from "@/app/owner/schedule/SchedulePageContent";

export const dynamic = "force-dynamic";

async function CoachSchedulePage() {
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user } = await getRequestAuth();
  if (!user) redirect("/login?reason=unauthenticated");

  const caps = await getRequestCoachCapabilities(user.id);
  if (!isStaffPreset(caps)) redirect("/coach");

  return <SchedulePageContent basePath="/coach/schedule" />;
}

export default ownerPage(CoachSchedulePage);
