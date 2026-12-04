"use client";

import Link from "next/link";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { DrillVideoField } from "../../new/DrillVideoField";
import { updateAssignment } from "./actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, TextArea } from "@/components/ui/Input";

type RecentVideo = {
  id: string;
  title: string | null;
  created_at: string;
};

type Initial = {
  id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  drill_video_id: string | null;
  current_drill_video: { id: string; title: string | null } | null;
};

function SubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  const isDisabled = disabled || pending;
  return (
    <Button type="submit" disabled={isDisabled} loading={pending} loadingLabel="Saving…">
      Save changes
    </Button>
  );
}

export function EditAssignmentForm({
  initial,
  recentVideos,
  kidName,
}: {
  initial: Initial;
  recentVideos: RecentVideo[];
  kidName: string;
}) {
  const [uploadBusy, setUploadBusy] = useState(false);

  // Stitch the currently-attached drill video into the recent list (deduped)
  // so the "Pick from recent" dropdown can reflect the existing selection
  // even if it's older than the last 20 uploads.
  const mergedRecent: RecentVideo[] = (() => {
    if (
      !initial.current_drill_video ||
      recentVideos.some((v) => v.id === initial.current_drill_video!.id)
    ) {
      return recentVideos;
    }
    return [
      {
        id: initial.current_drill_video.id,
        title: initial.current_drill_video.title,
        created_at: new Date(0).toISOString(),
      },
      ...recentVideos,
    ];
  })();

  return (
    <Card accent padding="lg">
      <form action={updateAssignment} className="grid gap-5">
        <input type="hidden" name="assignment_id" value={initial.id} />

        <div className="st-notice st-notice--info">
          <div>
            Editing the drill for{" "}
            <span className="font-semibold text-cream-light">{kidName}</span>. The
            recipient cannot be changed — cancel and re-create if you sent it to
            the wrong kid.
          </div>
        </div>

        <Input
          id="title"
          name="title"
          type="text"
          required
          maxLength={120}
          defaultValue={initial.title}
          label="Drill title"
        />

        <TextArea
          id="description"
          name="description"
          required
          rows={4}
          defaultValue={initial.description ?? ""}
          label="Drill description"
        />

        <DrillVideoField
          recent={mergedRecent}
          onBusyChange={setUploadBusy}
          initialPickedId={initial.drill_video_id ?? ""}
        />

        <Input
          id="due_date"
          name="due_date"
          type="date"
          defaultValue={initial.due_date ?? ""}
          label="Due date"
          optional
        />

        <div className="st-form-foot">
          {uploadBusy ? (
            <span className="text-xs text-fg-3" role="status">
              Waiting for video upload to finish…
            </span>
          ) : null}
          <Link href={`/coach/assignments/${initial.id}`} className="ui-btn ui-btn--ghost">
            Discard changes
          </Link>
          <SubmitButton disabled={uploadBusy} />
        </div>
      </form>
    </Card>
  );
}
