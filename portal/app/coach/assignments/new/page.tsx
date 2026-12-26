import { ownerPage } from '@/lib/owner/scope';
import { getRequestAuth } from "@/lib/supabase/requestAuth";
import { AssignmentForm } from "./AssignmentForm";
import { Users } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice, StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";

type Kid = {
  id: string;
  first_name: string;
  last_name: string;
};

type DrillVideo = {
  id: string;
  title: string | null;
  created_at: string;
};

async function NewAssignmentPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user } = await getRequestAuth();

  const [kidsRes, videosRes] = await Promise.all([
    supabase
      .from("kids")
      .select("id, first_name, last_name")
      .order("first_name", { ascending: true }),
    supabase
      .from("videos")
      .select("id, title, created_at")
      .eq("uploaded_by_user_id", user!.id)
      .eq("purpose", "drill")
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  const kids = (kidsRes.data ?? []) as Kid[];
  const videos = (videosRes.data ?? []) as DrillVideo[];
  const { error: errParam } = await searchParams;

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/coach/assignments", label: "Back" }}
        eyebrow="Assignments"
        title="New assignment"
        description="Send a drill to one of your families."
      />

      {errParam ? <Notice tone="danger">{errParam}</Notice> : null}

      {kids.length === 0 ? (
        <EmptyState icon={<Users size={20} />} title="No one to assign to yet">
          There are no kids in your tenant yet, so there&apos;s no one to
          assign a drill to.
        </EmptyState>
      ) : (
        <AssignmentForm kids={kids} recentVideos={videos} />
      )}
    </StaffPage>
  );
}

export default ownerPage(NewAssignmentPage);
