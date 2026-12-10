export type ConversationActivityItem = {
  id: string;
  type: string;
  at: string;
  actor: string | null;
  actor_label?: string | null;
  source: string;
  outcome: string;
  summary: string;
};

export type MilestoneCategory =
  | "appointment"
  | "stage"
  | "call"
  | "workflow"
  | "membership"
  | "payment";

export type MilestoneTone = "neutral" | "positive" | "warning" | "danger";

export type ConversationMilestone = {
  id: string;
  category: MilestoneCategory;
  tone: MilestoneTone;
  title: string;
  detail: string | null;
  outcome: string | null;
  at: string;
  actorLabel: string | null;
};

export type TimelineEntry<T extends { id: string; created_at: string }> =
  | { kind: "message"; at: string; item: T }
  | { kind: "milestone"; at: string; item: ConversationMilestone };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LOW_SIGNAL_TYPES = new Set([
  "tag",
  "profile",
  "note",
  "task",
  "conversation",
]);

function cleanSummary(raw: string): string {
  return (raw || "").replace(/\s+/g, " ").trim();
}

function isCallActivity(item: ConversationActivityItem): boolean {
  if (item.type === "call") return true;
  if (item.type !== "communication") return false;
  const hay = `${item.source || ""} ${item.summary || ""}`.toLowerCase();
  return /\b(call|calling|voicemail|missed call|completed call|no-answer|no answer)\b/.test(hay) &&
    !/\b(callback)\b/.test(hay);
}

/**
 * Selects only high-signal milestones suitable for inline pills in Conversations.
 * Keeps low-level noise (tag edits, profile updates, private notes, tasks, and
 * regular SMS/email messages) in the dedicated Activity tab.
 */
export function isHighSignalMilestone(item: ConversationActivityItem): boolean {
  if (!item || !item.id || !item.at) return false;
  if (Number.isNaN(Date.parse(item.at))) return false;
  if (LOW_SIGNAL_TYPES.has(item.type)) return false;

  if (item.type === "booking") return true;
  if (item.type === "opportunity") return true;
  if (item.type === "workflow") return true;
  if (item.type === "membership") return true;
  if (isCallActivity(item)) return true;

  if (item.type === "payment") {
    const outcome = (item.outcome || "").toLowerCase();
    const summary = (item.summary || "").toLowerCase();
    return outcome === "failed" || outcome === "refunded" || /failed|refunded|declined/.test(summary);
  }

  return false;
}

function resolveCategory(item: ConversationActivityItem): MilestoneCategory | null {
  if (item.type === "booking") return "appointment";
  if (item.type === "opportunity") return "stage";
  if (item.type === "workflow") return "workflow";
  if (item.type === "membership") return "membership";
  if (item.type === "payment") return "payment";
  if (isCallActivity(item)) return "call";
  return null;
}

function resolveTone(category: MilestoneCategory, outcomeRaw: string, summaryRaw: string): MilestoneTone {
  const outcome = outcomeRaw.toLowerCase();
  const summary = summaryRaw.toLowerCase();
  if (
    outcome === "failed" ||
    outcome === "no_show" ||
    outcome === "missed" ||
    outcome === "cancelled" ||
    outcome === "canceled" ||
    /payment failed|no[- ]show|missed call|cancelled|canceled/.test(summary)
  ) {
    return "danger";
  }
  if (
    outcome === "paused" ||
    outcome === "held" ||
    outcome === "cancel_requested" ||
    outcome === "refunded" ||
    /paused|held|cancellation requested|rescheduled|refunded/.test(summary)
  ) {
    return "warning";
  }
  if (
    outcome === "completed" ||
    outcome === "confirmed" ||
    outcome === "active" ||
    outcome === "enrolled" ||
    outcome === "resumed" ||
    outcome === "paid" ||
    category === "appointment" && /confirmed|completed|showed|booked/.test(summary)
  ) {
    return "positive";
  }
  return "neutral";
}

function formatAppointmentTitle(item: ConversationActivityItem): { title: string; detail: string | null } {
  const outcome = (item.outcome || "").toLowerCase();
  const summary = cleanSummary(item.summary);
  let prefix = "Appointment updated";
  if (outcome === "confirmed" || /booked|confirmed/i.test(summary)) prefix = "Appointment booked";
  else if (outcome === "completed" || /completed|showed/i.test(summary)) prefix = "Appointment showed";
  else if (outcome === "no_show" || /no[-_ ]show/i.test(summary)) prefix = "Appointment no-show";
  else if (outcome === "cancelled" || outcome === "canceled" || /cancel/i.test(summary)) prefix = "Appointment cancelled";
  else if (/reschedul/i.test(summary)) prefix = "Appointment rescheduled";

  const cleaned = summary
    .replace(/^booking\s*[:·-]\s*/i, "")
    .replace(/^appointment\s*[:·-]\s*/i, "")
    .trim();

  if (!cleaned || cleaned.toLowerCase() === "time not recorded") {
    return { title: prefix, detail: null };
  }
  // If cleaned is an ISO timestamp, format it concisely
  const isoMatch = cleaned.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  if (isoMatch) {
    const parsed = new Date(cleaned);
    if (!Number.isNaN(parsed.getTime())) {
      const formatted = new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(parsed);
      return { title: `${prefix} · ${formatted}`, detail: null };
    }
  }
  if (cleaned.length <= 72) {
    return { title: `${prefix} · ${cleaned}`, detail: null };
  }
  return { title: prefix, detail: cleaned };
}

function formatMilestoneCopy(
  category: MilestoneCategory,
  item: ConversationActivityItem,
): { title: string; detail: string | null } {
  const summary = cleanSummary(item.summary);
  const outcome = (item.outcome || "").trim();

  if (category === "appointment") {
    return formatAppointmentTitle(item);
  }

  if (category === "stage") {
    const cleaned = summary
      .replace(/^(move_stage|stage|opportunity)\s*[:·-]\s*/i, "")
      .trim();
    if (!cleaned || /^move_stage$/i.test(summary)) {
      return { title: "Pipeline stage updated", detail: null };
    }
    if (cleaned.length <= 80) {
      return {
        title: /stage|moved|pipeline/i.test(cleaned) ? cleaned : `Stage: ${cleaned}`,
        detail: null,
      };
    }
    return { title: `Stage: ${cleaned.slice(0, 72)}…`, detail: cleaned };
  }

  if (category === "call") {
    const lower = `${outcome} ${summary}`.toLowerCase();
    const base =
      /missed|no[- ]answer|busy|failed|canceled/.test(lower)
        ? "Missed call"
        : /completed|ended|answered/.test(lower)
          ? "Completed call"
          : "Call logged";
    const extra = summary && summary.toLowerCase() !== base.toLowerCase() && summary.toLowerCase() !== "call"
      ? summary
      : null;
    if (extra && extra.length <= 72) {
      return { title: extra.replace(/^call\s*[:·-]\s*/i, "").trim() || base, detail: null };
    }
    return { title: base, detail: extra };
  }

  if (category === "workflow") {
    const parts = summary.split(" · ");
    const main = parts[0] || "Workflow activity";
    const rest = parts.slice(1).join(" · ").trim();
    if (main.length <= 80) {
      return { title: main, detail: rest || null };
    }
    return { title: `${main.slice(0, 72)}…`, detail: summary };
  }

  if (category === "membership") {
    const cleaned = summary.replace(/^enrollment\s*[:·-]\s*/i, "").trim();
    if (cleaned.length <= 80) {
      return { title: cleaned || "Membership updated", detail: null };
    }
    return { title: `${cleaned.slice(0, 72)}…`, detail: cleaned };
  }

  // payment
  if (summary.length <= 80) {
    return { title: summary || "Payment alert", detail: null };
  }
  return { title: `${summary.slice(0, 72)}…`, detail: summary };
}

export function toConversationMilestone(item: ConversationActivityItem): ConversationMilestone | null {
  if (!isHighSignalMilestone(item)) return null;
  const category = resolveCategory(item);
  if (!category) return null;

  const { title, detail } = formatMilestoneCopy(category, item);
  const actorLabel = item.actor_label
    ? item.actor_label
    : item.actor && item.actor !== "unknown" && !UUID_RE.test(item.actor)
      ? item.actor
      : null;

  return {
    id: item.id,
    category,
    tone: resolveTone(category, item.outcome || "", item.summary || ""),
    title,
    detail,
    outcome: item.outcome || null,
    at: item.at,
    actorLabel,
  };
}

export function extractConversationMilestones(items: ConversationActivityItem[]): ConversationMilestone[] {
  const seen = new Set<string>();
  const milestones: ConversationMilestone[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    const milestone = toConversationMilestone(item);
    if (!milestone) continue;
    seen.add(item.id);
    milestones.push(milestone);
  }
  return milestones.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
}

export function mergeMessagesAndMilestones<T extends { id: string; created_at: string }>(
  messages: T[],
  milestones: ConversationMilestone[],
  showActivity: boolean,
): TimelineEntry<T>[] {
  const entries: TimelineEntry<T>[] = messages.map((item) => ({
    kind: "message" as const,
    at: item.created_at,
    item,
  }));

  if (showActivity && milestones.length > 0) {
    const seen = new Set<string>();
    for (const milestone of milestones) {
      if (seen.has(milestone.id)) continue;
      seen.add(milestone.id);
      entries.push({ kind: "milestone" as const, at: milestone.at, item: milestone });
    }
  }

  return entries.sort((a, b) => {
    const diff = Date.parse(a.at) - Date.parse(b.at);
    if (diff !== 0 && !Number.isNaN(diff)) return diff;
    // Stable tie-breaker: milestones before messages at the exact same millisecond, then by id
    if (a.kind !== b.kind) return a.kind === "milestone" ? -1 : 1;
    return a.item.id.localeCompare(b.item.id);
  });
}
