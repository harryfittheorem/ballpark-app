import { ownerPage } from '@/lib/owner/scope';
import { notFound, redirect } from "next/navigation";
import { readAppRole, readTenantId, type AppRole } from "@/lib/auth";
import { getRequestAuth } from "@/lib/supabase/requestAuth";
import { createServiceClient } from "@/lib/supabase/serviceClient";
import { BackLink, Initials, Notice, StaffPage } from "@/components/staff/StaffUI";
import { InboxReplyForm } from "@/app/coach/inbox/InboxReplyForm";
import { ThreadMessages, type ThreadMessage } from "@/app/coach/inbox/[kidId]/ThreadMessages";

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

async function AdminMessageThreadPage({
  params,
}: {
  params: Promise<{ kidId: string }>;
}) {
  const { kidId } = await params;
  const { client: supabase, user, session } = await getRequestAuth();
  if (!user || !session) redirect("/login?reason=unauthenticated");

  let role: AppRole = readAppRole(session);
  if (role === "parent" && typeof user.app_metadata?.app_role === "string") {
    const meta = user.app_metadata.app_role as AppRole;
    if (meta === "admin" || meta === "owner" || meta === "super_admin") role = meta;
  }
  if (role !== "admin" && role !== "owner" && role !== "super_admin") {
    redirect("/logout?reason=forbidden");
  }
  const tenantId = readTenantId(session);
  if (!tenantId) redirect("/logout?reason=no-tenant");

  const svc = createServiceClient();

  const { data: kid } = await svc
    .from("kids")
    .select("id, first_name, last_name, family_id, family:family_id(tenant_id, primary_location_id)")
    .eq("id", kidId)
    .maybeSingle();

  if (!kid) notFound();
  const fam = Array.isArray(kid.family) ? kid.family[0] : kid.family;
  if (!fam || fam.tenant_id !== tenantId) notFound();

  // Location-scoped GMs (admin) fail closed: only threads for families at
  // explicitly granted staff_locations are accessible (empty or error => 404).
  if (role === "admin") {
    const { data: grants, error: grantsError } = await supabase
      .from("staff_locations")
      .select("location_id")
      .eq("user_id", user.id);
    if (grantsError) notFound();
    const allowedIds = new Set(
      (grants ?? []).map((g) => g.location_id).filter(Boolean),
    );
    if (!fam.primary_location_id || !allowedIds.has(fam.primary_location_id)) {
      notFound();
    }
  }

  const { data, error } = await svc
    .from("coach_messages")
    .select(
      "id, created_at, sender_user_id, sender_display, recipient_family_id, recipient_kid_id, recipient_coach_user_id, message_text, viewed_at, video:videos(id, status, mux_playback_id, duration_seconds, purpose)",
    )
    .eq("tenant_id", tenantId)
    .eq("recipient_kid_id", kidId)
    .order("created_at", { ascending: true });

  const raw = (data ?? []) as unknown as RawMessageRow[];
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
      <BackLink href="/admin/messages">Messages</BackLink>

      <section className="st-chat-shell" aria-label={`Conversation about ${kidDisplayName}`}>
        <header className="st-chat-head">
          <Initials name={kidDisplayName} />
          <div className="min-w-0">
            <h1 className="truncate">{kidDisplayName}</h1>
            <p>
              {initialMessages.length} message{initialMessages.length === 1 ? "" : "s"} · GM inbox · live updates on
            </p>
          </div>
        </header>

        {error ? (
          <div className="st-chat-scroll">
            <Notice tone="danger">Failed to load thread: {error.message}</Notice>
          </div>
        ) : (
          <ThreadMessages
            initialMessages={initialMessages}
            kidId={kidId}
            coachUserId={user.id}
            staffMode
          />
        )}

        <InboxReplyForm kidId={kidId} />
      </section>
    </StaffPage>
  );
}

export default ownerPage(AdminMessageThreadPage);
