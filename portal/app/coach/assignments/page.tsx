import { ownerPage } from '@/lib/owner/scope';
import Link from "next/link";
import { getRequestAuth } from "@/lib/supabase/requestAuth";
import { Card } from "@/components/ui/Card";
import { ChevronRight, ClipboardList, Plus } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { LinkButton } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Initials, Notice, StaffPage, StaffPageHeader, StaffSection } from "@/components/staff/StaffUI";

type Status = "pending" | "submitted" | "reviewed";

type Row = {
  id: string;
  title: string;
  status: Status;
  due_date: string | null;
  created_at: string;
  kid: { first_name: string } | { first_name: string }[] | null;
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

function formatDueDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function kidName(row: Row): string {
  const k = row.kid;
  if (!k) return "Unknown";
  if (Array.isArray(k)) return k[0]?.first_name ?? "Unknown";
  return k.first_name;
}

const STATUS_LABEL: Record<Status, string> = {
  pending: "To do",
  submitted: "Submitted",
  reviewed: "Completed",
};

const STATUS_TONE: Record<Status, BadgeTone> = {
  pending: "warning",
  submitted: "info",
  reviewed: "success",
};

async function CoachAssignmentsPage() {
  // Shared with the layout for this request: one verified getUser() call.
  const { client: supabase, user } = await getRequestAuth();

  const { data, error } = await supabase
    .from("assignments")
    .select(
      "id, title, status, due_date, created_at, kid:kid_id(first_name)",
    )
    .eq("coach_user_id", user!.id)
    .order("created_at", { ascending: false });

  if (error) {
    return (
      <StaffPage>
        <StaffPageHeader eyebrow="Drills" title="Assignments" />
        <Notice tone="danger">Failed to load assignments: {error.message}</Notice>
      </StaffPage>
    );
  }

  const rows = (data ?? []) as Row[];

  const groups: Array<{ status: Status; rows: Row[] }> = [
    { status: "submitted", rows: rows.filter((r) => r.status === "submitted") },
    { status: "pending", rows: rows.filter((r) => r.status === "pending") },
    { status: "reviewed", rows: rows.filter((r) => r.status === "reviewed") },
  ];

  const emptyCopy: Record<Status, string> = {
    submitted: "No submissions waiting.",
    pending: "Nothing here.",
    reviewed: "Nothing here.",
  };

  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Drills"
        title="Assignments"
        description="Drills you have assigned to your families."
        actions={
          <LinkButton href="/coach/assignments/new" icon={<Plus size={15} aria-hidden="true" />}>
            New assignment
          </LinkButton>
        }
      />

      {rows.length === 0 ? (
        <EmptyState icon={<ClipboardList size={20} />} title="No assignments yet">
          You haven&apos;t created any assignments yet. Tap{" "}
          <span className="font-semibold text-cream-light">New assignment</span>{" "}
          to send a drill to one of your families.
        </EmptyState>
      ) : (
        <div className="grid gap-7">
          {groups.map((group) => (
            <StaffSection key={group.status} title={STATUS_LABEL[group.status]} count={group.rows.length} muted={group.status === "reviewed"}>
              {group.rows.length === 0 ? (
                <p className="m-0 rounded-xl border border-dashed border-[color:var(--ui-line)] px-4 py-3 text-center text-xs text-fg-3">
                  {emptyCopy[group.status]}
                </p>
              ) : (
                <Card padding="none" className="overflow-hidden">
                  <ul className="st-list">
                    {group.rows.map((row) => (
                      <li key={row.id}>
                        <Link href={`/coach/assignments/${row.id}`} className="st-row items-center">
                          <Initials name={kidName(row)} />
                          <div className="st-row-main">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="st-row-title">{row.title}</span>
                              <Badge tone={STATUS_TONE[row.status]} pill>
                                {STATUS_LABEL[row.status]}
                              </Badge>
                            </div>
                            <p className="st-row-meta truncate">
                              For {kidName(row)}
                              {row.due_date ? ` • due ${formatDueDate(row.due_date)}` : ""}
                            </p>
                          </div>
                          <div className="st-row-aside">
                            <span>{relativeTime(row.created_at)}</span>
                            {row.status === "submitted" ? (
                              <Badge tone="warning" pill dot>Needs review</Badge>
                            ) : null}
                          </div>
                          <ChevronRight size={16} className="st-row-chevron" aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </StaffSection>
          ))}
        </div>
      )}
    </StaffPage>
  );
}

export default ownerPage(CoachAssignmentsPage);
