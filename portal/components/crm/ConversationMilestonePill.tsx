"use client";

import { useState } from "react";
import {
  Award,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  CreditCard,
  GitBranch,
  PhoneCall,
  TrendingUp,
} from "lucide-react";
import type { ConversationMilestone, MilestoneCategory } from "./conversation-milestones";

function CategoryIcon({ category }: { category: MilestoneCategory }) {
  switch (category) {
    case "appointment":
      return <CalendarDays size={12} aria-hidden="true" />;
    case "stage":
      return <TrendingUp size={12} aria-hidden="true" />;
    case "call":
      return <PhoneCall size={12} aria-hidden="true" />;
    case "workflow":
      return <GitBranch size={12} aria-hidden="true" />;
    case "membership":
      return <Award size={12} aria-hidden="true" />;
    case "payment":
      return <CreditCard size={12} aria-hidden="true" />;
  }
}

function formatTime(value: string, timezone?: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  }
}

export default function ConversationMilestonePill({
  milestone,
  timezone,
}: {
  milestone: ConversationMilestone;
  timezone?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails = Boolean(milestone.detail || milestone.actorLabel);
  const timestamp = formatTime(milestone.at, timezone);

  return (
    <div
      className={`cx-milestone-row cx-milestone-${milestone.tone}`}
      data-milestone-category={milestone.category}
      role="note"
      aria-label={`${milestone.title}${timestamp ? `, ${timestamp}` : ""}`}
    >
      <div className="cx-milestone-pill">
        <span className="cx-milestone-icon">
          <CategoryIcon category={milestone.category} />
        </span>
        <span className="cx-milestone-title">{milestone.title}</span>
        {timestamp && <time className="cx-milestone-time">{timestamp}</time>}
        {hasDetails && (
          <button
            type="button"
            className="cx-milestone-expand"
            aria-expanded={expanded}
            aria-label={expanded ? "Hide milestone details" : "Show milestone details"}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}
      </div>
      {expanded && hasDetails && (
        <div className="cx-milestone-detail">
          {milestone.detail && <p>{milestone.detail}</p>}
          {milestone.actorLabel && <small>By {milestone.actorLabel}</small>}
        </div>
      )}
    </div>
  );
}
