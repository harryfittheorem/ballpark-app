import { ownerPage } from '@/lib/owner/scope';
import { notFound } from "next/navigation";
import { isStaffPreset } from "@/lib/auth";
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { BackLink, Initials, Notice, StaffPage } from "@/components/staff/StaffUI";
import { InboxReplyForm } from "../InboxReplyForm";
import { ThreadMessages, type ThreadMessage } from "./ThreadMessages";

type VideoRow = {
  id: string;
  status: string;
  mux_playback_id: string | null;
  duration_seconds: number | null;
  purpose: string;
};

type RawMessageRow = {
  id: string;
  created_at: string;
  sender_user_id: string;
  sender_display: string | null;
  recipient_family_id: string | null;
  recipient_kid_id: string | null;
  recipient_coach_user_id: string | null;
  message_text: string | null;
  viewed_at: string | null;
  video: VideoRow | VideoRow[] | null;
};

function normalizeVideo(
  raw: VideoRow | VideoRow[] | null,
): ThreadMessage["video"] {
  const v = Array.isArray(raw) ? (raw[0] ?? null) : raw;
  if (!v) return null;
  return {
    id: v.id,
    status: v.status,
    mux_playback_id: v.mux_playback_id,
    duration_seconds: v.duration_seconds,
    purpose: v.purpose,
  };
}

async function CoachInboxThreadPage({
  params,
}: {
  params: Promise<{ kidId: string }>;
}) {
  const { kidId } = await params;
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user } = await getRequestAuth();
  const caps = await getRequestCoachCapabilities(user!.id);
  const isGm = isStaffPreset(caps);

  // Fetch kid info for the header
  const { data: kid } = await supabase
    .from("kids")
    .select("id, first_name, last_name, family_id")
    .eq("id", kidId)
    .maybeSingle();

  if (!kid) notFound();

  // Fetch bidirectional thread — location GMs see the full location thread via RLS.
  let q = supabase
    .from("coach_messages")
    .select(
      "id, created_at, sender_user_id, sender_display, recipient_family_id, recipient_kid_id, recipient_coach_user_id, message_text, viewed_at, video:videos(id, status, mux_playback_id, duration_seconds, purpose)",
    )
    .eq("recipient_kid_id", kidId)
    .order("created_at", { ascending: true });

  if (!isGm) {
    q = q.or(`sender_user_id.eq.${user!.id},recipient_coach_user_id.eq.${user!.id}`);
  }

  const { data, error } = await q;

  const raw = (data ?? []) as unknown as RawMessageRow[];

  // Normalise into the shape ThreadMessages expects.
  const initialMessages: ThreadMessage[] = raw.map((msg) => ({
    id: msg.id,
    created_at: msg.created_at,
    sender_user_id: msg.sender_user_id,
    sender_display: msg.sender_display,
    recipient_family_id: msg.recipient_family_id,
    recipient_kid_id: msg.recipient_kid_id,
    recipient_coach_user_id: msg.recipient_coach_user_id,
    message_text: msg.message_text,
    viewed_at: msg.viewed_at,
    video: normalizeVideo(msg.video),
  }));

  const kidDisplayName = [kid.first_name, kid.last_name]
    .filter(Boolean)
    .join(" ");

  return (
    <StaffPage tight>
      <BackLink href="/coach/inbox">Inbox</BackLink>

      <section className="st-chat-shell" aria-label={`Conversation about ${kidDisplayName}`}>
        <header className="st-chat-head">
          <Initials name={kidDisplayName} />
          <div className="min-w-0">
            <h1 className="truncate">{kidDisplayName}</h1>
            <p>
              {initialMessages.length} message{initialMessages.length === 1 ? "" : "s"} · live updates on
            </p>
          </div>
        </header>

        {error ? (
          <div className="st-chat-scroll">
            <Notice tone="danger">Failed to load thread: {error.message}</Notice>
          </div>
        ) : (
          /* Chat bubbles — live via Realtime */
          <ThreadMessages
            initialMessages={initialMessages}
            kidId={kidId}
            coachUserId={user!.id}
            staffMode={isGm}
          />
        )}

        {/* Reply composer */}
        <InboxReplyForm kidId={kidId} />
      </section>
    </StaffPage>
  );
}

export default ownerPage(CoachInboxThreadPage);
