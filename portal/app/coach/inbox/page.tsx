import { ownerPage } from '@/lib/owner/scope';
import { getRequestAuth, getRequestCoachCapabilities } from "@/lib/supabase/requestAuth";
import { isStaffPreset } from "@/lib/auth";
import { Badge } from "@/components/ui/Badge";
import { Notice, StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";
import { InboxList, type ConversationRow } from "./InboxList";

type RawRow = {
  id: string;
  message_text: string | null;
  video_id: string | null;
  viewed_at: string | null;
  created_at: string;
  sender_user_id: string;
  recipient_kid_id: string | null;
  recipient_family_id: string | null;
  recipient_coach_user_id: string | null;
  recipient_kid:
    | { first_name: string; last_name: string | null }
    | { first_name: string; last_name: string | null }[]
    | null;
};

function kidNameFromRow(row: RawRow): string {
  const k = row.recipient_kid;
  if (!k) return "Unknown";
  const item = Array.isArray(k) ? k[0] : k;
  if (!item) return "Unknown";
  return [item.first_name, item.last_name].filter(Boolean).join(" ");
}

async function CoachInboxPage() {
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user } = await getRequestAuth();
  const caps = await getRequestCoachCapabilities(user!.id);
  const isGm = isStaffPreset(caps);

  let q = supabase
    .from("coach_messages")
    .select(
      "id, message_text, video_id, viewed_at, created_at, sender_user_id, recipient_kid_id, recipient_family_id, recipient_coach_user_id, recipient_kid:recipient_kid_id(first_name, last_name)",
    )
    .order("created_at", { ascending: false });

  // Location GMs see all parent threads for their location via RLS; regular
  // coaches only see threads where they are the sender or named recipient.
  if (!isGm) {
    q = q.or(`sender_user_id.eq.${user!.id},recipient_coach_user_id.eq.${user!.id}`);
  }

  const { data, error } = await q;

  if (error) {
    return (
      <StaffPage>
        <StaffPageHeader eyebrow="Coach messages" title="Inbox" />
        <Notice tone="danger">Failed to load messages: {error.message}</Notice>
      </StaffPage>
    );
  }

  const rows = (data ?? []) as unknown as RawRow[];

  // Group by recipient_kid_id — one conversation per kid.
  // Walk newest-first so first encounter = latest message.
  const folder = new Map<string, ConversationRow>();
  for (const row of rows) {
    const kidId = row.recipient_kid_id;
    if (!kidId) continue;
    if (folder.has(kidId)) continue;

    const isInbound = row.sender_user_id !== user!.id;
    folder.set(kidId, {
      kidId,
      kidName: kidNameFromRow(row),
      lastMessageText: row.message_text,
      lastHasVideo: !!row.video_id,
      lastCreatedAt: row.created_at,
      lastIsInbound: isInbound,
      hasUnread: isInbound && !row.viewed_at,
    });
  }

  const conversations = Array.from(folder.values());

  const unreadCount = conversations.filter((c) => c.hasUnread).length;

  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Coach messages"
        title="Inbox"
        description="One conversation per athlete — tap to view the full thread and reply."
        actions={unreadCount > 0 ? <Badge tone="accent" pill dot>{unreadCount} unread</Badge> : undefined}
      />

      {/* InboxList is a client component that subscribes to Realtime and
          calls router.refresh() when a new message arrives, re-running this
          server component so the grouped list stays current automatically. */}
      <InboxList conversations={conversations} coachUserId={user!.id} />
    </StaffPage>
  );
}

export default ownerPage(CoachInboxPage);
