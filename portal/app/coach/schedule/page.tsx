import { ownerPage } from '@/lib/owner/scope';
import { redirect } from "next/navigation";
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { isStaffPreset } from "@/lib/auth";
import { SchedulePageContent } from "@/app/owner/schedule/SchedulePageContent";

export const dynamic = "force-dynamic";

async function CoachSchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user } = await getRequestAuth();
  if (!user) redirect("/login?reason=unauthenticated");

  const caps = await getRequestCoachCapabilities(user.id);
  if (!isStaffPreset(caps)) redirect("/coach");

  const { date } = await searchParams;
  const day = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) ? date : undefined;
  return <SchedulePageContent basePath="/coach/schedule" date={day} />;
}

export default ownerPage(CoachSchedulePage);
