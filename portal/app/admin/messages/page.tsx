import { ownerPage } from '@/lib/owner/scope';
/**
 * /admin/messages — read-only inbox for the owner to see all coach↔family
 * messages across the tenant (both directions, newest first, max 200).
 *
 * Direction filter: All / Coach → Family / Parent → Coach.
 *
 * coach→family:  recipient_coach_user_id IS NULL
 * parent→coach:  recipient_coach_user_id IS NOT NULL
 *
 * Uses the service-role client so tenant-admin RLS policies don't need to
 * cover this read path.
 */

import Link from "next/link";
import { redirect } from "next/navigation";

import { MessageSquare, MessagesSquare, PlayCircle } from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { LinkButton } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice, StaffPage, StaffPageHeader } from "@/components/staff/StaffUI";
import { readAppRole, readTenantId, type AppRole } from "@/lib/auth";
import { getRequestAuth } from "@/lib/supabase/requestAuth";
import { createServiceClient } from "@/lib/supabase/serviceClient";

type MsgRow = {
  id: string;
  sender_user_id: string;
  sender_display: string | null;
  recipient_kid_id: string | null;
  recipient_coach_user_id: string | null;
  message_text: string | null;
  viewed_at: string | null;
  created_at: string;
  label: string | null;
  recipient_kid: { first_name: string; last_name: string | null } | null;
  recipient_family: { primary_location_id: string | null } | null;
  video: { mux_playback_id: string | null } | null;
};

type CoachRow = {
  user_id: string;
  first_name: string;
  last_name: string | null;
};

const DIRECTIONS = ["all", "coach_to_family", "parent_to_coach"] as const;
type Direction = (typeof DIRECTIONS)[number];

const DIRECTION_LABELS: Record<Direction, string> = {
  all: "All",
  coach_to_family: "Coach → Family",
  parent_to_coach: "Parent → Coach",
};

function muxThumb(playbackId: string) {
  return `https://image.mux.com/${playbackId}/thumbnail.jpg?width=320&time=2`;
}

function relativeTime(iso: string): string {
  const diffSec = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diffSec / 86400), "day");
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / (86400 * 7)), "week");
  return rtf.format(Math.round(diffSec / (86400 * 30)), "month");
}

function buildHref(dir: Direction): string {
  if (dir === "all") return "/admin/messages";
  return `/admin/messages?direction=${dir}`;
}

async function AdminMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ direction?: string }>;
}) {
  const sp = await searchParams;

  // Auth guard (admin layout also checks but belt-and-suspenders for direct hits).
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

  // Location-scoped GMs (admin) fail closed: only families at explicitly
  // granted staff_locations are visible (empty or error => zero threads).
  let allowedLocationIds: Set<string> | null = null;
  if (role === "admin") {
    const { data: grants, error: grantsError } = await supabase
      .from("staff_locations")
      .select("location_id")
      .eq("user_id", user.id);
    const ids = grantsError
      ? []
      : (grants ?? []).map((g) => g.location_id).filter(Boolean);
    allowedLocationIds = new Set(ids);
  }

  const activeDir: Direction =
    sp.direction && (DIRECTIONS as readonly string[]).includes(sp.direction)
      ? (sp.direction as Direction)
      : "all";

  // Service client to read coach_messages for this tenant.
  const svc = createServiceClient();

  // Load messages + kid name + family location + video mux_playback_id.
  let q = svc
    .from("coach_messages")
    .select(
      "id, sender_user_id, sender_display, recipient_kid_id, recipient_coach_user_id, " +
        "message_text, viewed_at, created_at, label, " +
        "recipient_kid:recipient_kid_id(first_name, last_name), " +
        "recipient_family:recipient_family_id(primary_location_id), " +
        "video:video_id(mux_playback_id)",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (activeDir === "coach_to_family") {
    q = q.is("recipient_coach_user_id", null);
  } else if (activeDir === "parent_to_coach") {
    q = q.not("recipient_coach_user_id", "is", null);
  }

  const { data: msgData, error: msgError } = await q;

  // Load coaches so we can resolve user_id → name.
  const { data: coachData } = await svc
    .from("coaches")
    .select("user_id, first_name, last_name")
    .eq("tenant_id", tenantId);

  const coaches = ((coachData ?? []) as unknown as CoachRow[]).reduce<
    Record<string, string>
  >((acc, c) => {
    acc[c.user_id] = [c.first_name, c.last_name].filter(Boolean).join(" ");
    return acc;
  }, {});

  const allRows = (msgData ?? []) as unknown as MsgRow[];
  const rows = allowedLocationIds
    ? allRows.filter((r) => {
        const fam = Array.isArray(r.recipient_family)
          ? r.recipient_family[0]
          : r.recipient_family;
        return !!fam?.primary_location_id && allowedLocationIds!.has(fam.primary_location_id);
      })
    : allRows;

  return (
    <StaffPage>
      <StaffPageHeader
        back={{ href: "/admin", label: "Back to admin" }}
        eyebrow="GM Inbox"
        title="Messages"
        description="Parent and athlete messages routed to your location's General Manager. Open any conversation to view the full thread and reply."
      />

      {/* Direction filter */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="st-eyebrow m-0">Direction</span>
        <nav className="st-chips" aria-label="Filter by direction">
          {DIRECTIONS.map((d) => (
            <Link
              key={d}
              href={buildHref(d)}
              aria-current={activeDir === d ? "page" : undefined}
              className="st-chip"
            >
              {DIRECTION_LABELS[d]}
            </Link>
          ))}
        </nav>
        <span className="ml-auto text-xs text-fg-3">
          {rows.length === 200 ? "Showing latest 200" : `${rows.length} message${rows.length !== 1 ? "s" : ""}`}
        </span>
      </div>

      {msgError ? (
        <Notice tone="danger">Failed to load messages: {msgError.message}</Notice>
      ) : rows.length === 0 ? (
        <EmptyState icon={<MessagesSquare size={20} />} title={activeDir === "all"
          ? "No messages yet."
          : `No ${DIRECTION_LABELS[activeDir].toLowerCase()} messages yet.`}>
          Messages between coaches and families will appear here.
        </EmptyState>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <ul className="st-list">
            {rows.map((row) => {
              const isParentToCoach = !!row.recipient_coach_user_id;

              // Resolve names for both directions.
              const coachName = isParentToCoach
                ? (coaches[row.recipient_coach_user_id!] ?? "Coach")
                : (coaches[row.sender_user_id] ?? "Coach");

              const kid = Array.isArray(row.recipient_kid)
                ? row.recipient_kid[0]
                : row.recipient_kid;
              const kidName = kid
                ? [kid.first_name, kid.last_name].filter(Boolean).join(" ")
                : "—";

              const senderName = isParentToCoach
                ? (row.sender_display?.trim() || "Parent")
                : coachName;
              const recipientName = isParentToCoach ? coachName : kidName;

              const video = Array.isArray(row.video) ? row.video[0] : row.video;
              const playbackId = video?.mux_playback_id ?? null;

              const preview = row.message_text?.trim() || (playbackId ? null : "(no text)");

              return (
                <li key={row.id} className="st-row is-hoverable">
                  {/* Mux thumbnail */}
                  {playbackId ? (
                    <a
                      href={`https://stream.mux.com/${playbackId}.m3u8`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="relative shrink-0"
                      title="Open video stream"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={muxThumb(playbackId)}
                        alt="Video thumbnail"
                        width={88}
                        height={50}
                        className="st-thumb transition-opacity hover:opacity-90"
                      />
                      <PlayCircle size={18} className="absolute inset-0 m-auto text-white drop-shadow" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="st-thumb grid place-items-center text-gold-deep" aria-hidden="true">
                      <MessageSquare size={16} />
                    </span>
                  )}

                  {/* Main info */}
                  <div className="st-row-main">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={isParentToCoach ? "accent" : "neutral"} pill>
                        {isParentToCoach ? "Parent → Coach" : "Coach → Family"}
                      </Badge>
                      <span className="text-sm font-semibold text-cream-light">
                        {senderName}
                        <span className="font-normal text-fg-3"> → </span>
                        {recipientName}
                      </span>
                      {!isParentToCoach && kidName !== recipientName && (
                        <span className="text-xs text-fg-3">
                          about {kidName}
                        </span>
                      )}
                      {row.label ? (
                        <Badge tone="info" pill>{row.label.replace(/_/g, " ")}</Badge>
                      ) : null}
                    </div>
                    {preview ? (
                      <p className="m-0 mt-1.5 truncate text-sm text-fg-2">
                        {preview}
                      </p>
                    ) : null}
                  </div>

                  {/* Meta: time + viewed + open thread */}
                  <div className="st-row-aside">
                    <span>{relativeTime(row.created_at)}</span>
                    {row.viewed_at ? (
                      <span className="text-xs text-fg-4">Viewed</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gold">
                        <span className="st-unread-dot" aria-hidden="true" />
                        Unread
                      </span>
                    )}
                    {row.recipient_kid_id ? (
                      <LinkButton href={`/admin/messages/${row.recipient_kid_id}`} variant="secondary" size="sm">
                        Reply
                      </LinkButton>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </StaffPage>
  );
}

export default ownerPage(AdminMessagesPage);
