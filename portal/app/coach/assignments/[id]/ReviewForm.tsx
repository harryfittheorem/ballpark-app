"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { Send } from "lucide-react";
import { Spinner } from "@/components/ui/Loader";
import {
  reviewAssignment,
  type ReviewFormState,
} from "./review-actions";

const INITIAL: ReviewFormState = { error: null };

function SubmitButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      data-loading={pending || undefined}
      className="ui-btn ui-btn--primary ui-btn--md"
    >
      {pending ? <Spinner size={14} /> : <Send size={14} aria-hidden="true" />}
      {pending ? "Saving…" : "Submit review"}
    </button>
  );
}

export function ReviewForm({ assignmentId }: { assignmentId: string }) {
  const [state, formAction] = useActionState(reviewAssignment, INITIAL);
  const [rating, setRating] = useState<number>(0);
  const [feedback, setFeedback] = useState<string>("");

  const canSubmit = rating >= 1 && rating <= 5 && feedback.trim().length >= 10;

  return (
    <form action={formAction} className="grid gap-5">
      <input type="hidden" name="assignment_id" value={assignmentId} />
      <input type="hidden" name="rating" value={rating} />

      <div className="space-y-2">
        <span className="ui-label">Rating</span>
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((n) => {
            const active = n <= rating;
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                onClick={() => setRating(n)}
                aria-label={`${n} star${n === 1 ? "" : "s"}`}
                className={`flex h-11 w-11 items-center justify-center rounded-xl border text-2xl leading-none transition-[transform,colors] active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ui-focus)] ${
                  active
                    ? "border-gold bg-gold/10 text-gold shadow-[0_0_14px_rgb(var(--ui-gold-rgb)/0.25)]"
                    : "border-[color:var(--ui-line-gold-strong)] bg-[color:var(--ui-raised)] text-fg-4 hover:border-gold/60 hover:text-gold"
                }`}
              >
                {active ? "★" : "☆"}
              </button>
            );
          })}
          <span className="ml-3 text-sm text-fg-2">
            {rating > 0 ? `${rating} / 5` : "Select a rating"}
          </span>
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="feedback" className="ui-label">
          Feedback
        </label>
        <textarea
          id="feedback"
          name="feedback"
          rows={5}
          minLength={10}
          maxLength={2000}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          placeholder="What did they do well? What should they work on next?"
          className="ui-input resize-none"
          required
        />
        <p className={`m-0 text-xs ${feedback.length > 0 && feedback.trim().length < 10 ? "text-danger" : "text-fg-3"}`}>
          {feedback.trim().length} characters (min 10)
        </p>
      </div>

      {state.error ? (
        <div className="st-notice st-notice--danger" role="alert">
          {state.error}
        </div>
      ) : null}

      <div className="st-form-foot">
        <SubmitButton disabled={!canSubmit} />
      </div>
    </form>
  );
}
