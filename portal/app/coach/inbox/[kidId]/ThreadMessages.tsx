"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { MessageCircle, PlayCircle } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Spinner } from "@/components/ui/Loader";
import { createClient } from "@/lib/supabase/client";

export type ThreadMessage = {
  id: string;
  created_at: string;
  sender_user_id: string;
  sender_display: string | null;
  recipient_family_id: string | null;
  recipient_kid_id: string | null;
  recipient_coach_user_id: string | null;
  message_text: string | null;
  viewed_at: string | null;
  video: {
    id: string;
    status: string;
    mux_playback_id: string | null;
    duration_seconds: number | null;
    purpose: string;
  } | null;
};

const RTF = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffSec = Math.round((then - now) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return RTF.format(diffSec, "second");
  if (abs < 3600) return RTF.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return RTF.format(Math.round(diffSec / 3600), "hour");
  if (abs < 86400 * 7) return RTF.format(Math.round(diffSec / 86400), "day");
  if (abs < 86400 * 30)
    return RTF.format(Math.round(diffSec / (86400 * 7)), "week");
  if (abs < 86400 * 365)
    return RTF.format(Math.round(diffSec / (86400 * 30)), "month");
  return RTF.format(Math.round(diffSec / (86400 * 365)), "year");
}

interface Props {
  initialMessages: ThreadMessage[];
  kidId: string;
  coachUserId: string;
  /** When true (GM/staff view), treat any staff-authored message (recipient_coach_user_id === null) as outbound. */
  staffMode?: boolean;
}

export function ThreadMessages({ initialMessages, kidId, coachUserId, staffMode = false }: Props) {
  const [messages, setMessages] = useState<ThreadMessage[]>(initialMessages);
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasScrolledRef = useRef(false);

  // Sync state when the server re-renders with updated initialMessages after
  // revalidatePath. useState only uses the prop on mount, so without this
  // effect the component never reflects the new message from the server render.
  const lastInitialId = initialMessages[initialMessages.length - 1]?.id ?? "";
  useEffect(() => {
    setMessages(initialMessages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastInitialId, initialMessages.length]);

  // Scroll to the newest message: jump on first paint, glide smoothly after.
  // Scrolls only the chat pane so the page itself never jumps.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: hasScrolledRef.current ? "smooth" : "auto" });
    hasScrolledRef.current = true;
  }, [messages.length]);

  // Supabase Realtime: append new messages without a page reload.
  useEffect(() => {
    const supabase = createClient();

    const channel = supabase
      .channel(`portal-coach-thread-${kidId}-${coachUserId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "coach_messages",
          filter: `recipient_kid_id=eq.${kidId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, unknown>;

          // Guard: only messages in this (kid, coach) thread (unless viewing full GM thread).
          if (
            !staffMode &&
            row.sender_user_id !== coachUserId &&
            row.recipient_coach_user_id !== coachUserId
          ) {
            return;
          }

          const id = row.id as string;

          setMessages((prev) => {
            if (prev.some((m) => m.id === id)) return prev;

            const msg: ThreadMessage = {
              id,
              created_at: row.created_at as string,
              sender_user_id: row.sender_user_id as string,
              sender_display: (row.sender_display as string | null) ?? null,
              recipient_family_id:
                (row.recipient_family_id as string | null) ?? null,
              recipient_kid_id:
                (row.recipient_kid_id as string | null) ?? kidId,
              recipient_coach_user_id:
                (row.recipient_coach_user_id as string | null) ?? null,
              message_text: (row.message_text as string | null) ?? null,
              viewed_at: (row.viewed_at as string | null) ?? null,
              // Video rows inserted via Mux webhook arrive after processing;
              // the INSERT itself has no video join. Show null (no bubble).
              video: null,
            };

            return [...prev, msg];
          });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [kidId, coachUserId, staffMode]);

  if (messages.length === 0) {
    return (
      <div ref={scrollRef} className="st-chat-scroll justify-center">
        <EmptyState plain icon={<MessageCircle size={20} />} title="No messages yet in this thread.">
          Send the first message below.
        </EmptyState>
      </div>
    );
  }

  let lastDay = "";

  return (
    <div ref={scrollRef} className="st-chat-scroll" role="log" aria-live="polite" aria-label="Conversation">
      {messages.map((msg) => {
        const isSelf = staffMode
          ? msg.sender_user_id === coachUserId || msg.recipient_coach_user_id === null
          : msg.sender_user_id === coachUserId;
        const video = msg.video;
        const created = new Date(msg.created_at);
        const valid = !Number.isNaN(created.getTime());
        const timeStr = valid ? relativeTime(msg.created_at) : "";
        const dayKey = valid ? created.toDateString() : "";
        const showDay = dayKey !== "" && dayKey !== lastDay;
        if (showDay) lastDay = dayKey;

        return (
          <Fragment key={msg.id}>
            {showDay ? (
              <span className="st-day">
                {created.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
              </span>
            ) : null}
            <div className={`st-msg ${isSelf ? "st-msg--mine" : "st-msg--theirs"}`}>
              {!isSelf ? (
                <p className="st-msg-sender">{msg.sender_display ?? "Family"}</p>
              ) : null}

              {video?.mux_playback_id ? (
                <div className="st-bubble st-bubble--media" style={{ width: 248 }}>
                  <div className="relative aspect-video overflow-hidden rounded-[14px] bg-black">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`https://image.mux.com/${video.mux_playback_id}/thumbnail.jpg?width=480`}
                      alt="Video thumbnail"
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                      <PlayCircle size={40} className="text-white drop-shadow" aria-hidden="true" />
                    </div>
                  </div>
                  <p className="m-0 px-2.5 py-1.5 text-xs opacity-80">Video message</p>
                </div>
              ) : video ? (
                <div className="st-bubble inline-flex items-center gap-2">
                  <Spinner size={14} />
                  <span>Processing video…</span>
                </div>
              ) : (
                <div className="st-bubble">{msg.message_text ?? ""}</div>
              )}

              {timeStr ? (
                <span className="st-msg-meta">
                  {isSelf ? "You · " : ""}
                  <time dateTime={msg.created_at} title={created.toLocaleString()}>{timeStr}</time>
                </span>
              ) : null}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
