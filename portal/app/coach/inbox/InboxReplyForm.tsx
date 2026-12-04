"use client";

import { useRef, useState, useTransition } from "react";
import { Send } from "lucide-react";
import { Spinner } from "@/components/ui/Loader";
import { replyToThread } from "./actions";

export function InboxReplyForm({ kidId }: { kidId: string }) {
  const [pending, startTransition] = useTransition();
  const [sendError, setSendError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = textareaRef.current?.value?.trim();
    if (!text) return;

    setSendError(null);

    // Optimistically clear the textarea; restore if the action fails.
    if (textareaRef.current) textareaRef.current.value = "";

    const fd = new FormData();
    fd.append("kid_id", kidId);
    fd.append("message_text", text);

    startTransition(async () => {
      const result = await replyToThread(fd);
      if (result?.error) {
        setSendError(result.error);
        // Restore the unsent text so the coach doesn't lose it.
        if (textareaRef.current) textareaRef.current.value = text;
      }
    });
  }

  return (
    <div>
      <form onSubmit={handleSubmit} className="st-composer" data-sending={pending || undefined} aria-busy={pending}>
        <label htmlFor="inbox-reply" className="sr-only">Reply</label>
        <textarea
          id="inbox-reply"
          ref={textareaRef}
          name="message_text"
          rows={2}
          required
          autoFocus
          placeholder="Type your reply…"
        />
        <button type="submit" disabled={pending} className="st-send" aria-label={pending ? "Sending" : "Send"}>
          {pending ? <Spinner size={14} /> : <Send size={15} aria-hidden="true" />}
          <span className="hidden sm:inline">{pending ? "Sending…" : "Send"}</span>
        </button>
      </form>
      {sendError && (
        <p className="st-composer-error" role="alert">{sendError}</p>
      )}
    </div>
  );
}
