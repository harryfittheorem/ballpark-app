import { ownerPage } from '@/lib/owner/scope';
import { Notice, StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";
import { TrainingVideoForm } from "./TrainingVideoForm";

async function NewTrainingVideoPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin/training-videos", label: "Back to catalog" }}
        eyebrow="Training videos"
        title="New training video"
        description="Upload a clip via Mux or paste an existing Mux playback id. Publish is on by default — uncheck it to save as a draft you can publish later from the catalog list."
      />

      {sp.error ? <Notice tone="danger">{sp.error}</Notice> : null}

      <TrainingVideoForm />
    </StaffPage>
  );
}

export default ownerPage(NewTrainingVideoPage);
