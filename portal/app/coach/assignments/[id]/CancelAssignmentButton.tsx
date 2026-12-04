"use client";

import { useFormStatus } from "react-dom";
import { cancelAssignment } from "./edit/actions";
import { FormSubmit } from "@/components/ui/FormSubmit";

function ConfirmingButton() {
  const { pending } = useFormStatus();
  return (
    <FormSubmit
      disabled={pending}
      onClick={(e) => {
        if (
          !window.confirm(
            "Cancel this assignment? The family will no longer see it. This cannot be undone.",
          )
        ) {
          e.preventDefault();
        }
      }}
      className="ui-btn ui-btn--danger ui-btn--md shrink-0"
    >
      {pending ? "Cancelling…" : "Cancel assignment"}
    </FormSubmit>
  );
}

export function CancelAssignmentButton({
  assignmentId,
}: {
  assignmentId: string;
}) {
  return (
    <form action={cancelAssignment}>
      <input type="hidden" name="assignment_id" value={assignmentId} />
      <ConfirmingButton />
    </form>
  );
}
