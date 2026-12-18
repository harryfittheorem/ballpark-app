import type { SalesOpportunity } from "./pipeline-types";

export type ActivityTimeframe = "all" | "today" | "week" | "month";
export type DateFilterField = "expected_close" | "due_at" | "created_at" | "updated_at";

export type PipelineSummaryMetrics = {
  leads: {
    total: number;
    newInPeriod: number;
    periodLabel: string;
    newToday: number;
    newThisWeek: number;
    newThisMonth: number;
  };
  status: {
    Open: number;
    Won: number;
    Lost: number;
    Abandoned: number;
  };
  activity: {
    today: number;
    week: number;
    month: number;
  };
};

export function getReferenceDate(generatedAt?: string | null, fallback = new Date()): Date {
  if (generatedAt) {
    const parsed = Date.parse(generatedAt);
    if (Number.isFinite(parsed)) return new Date(parsed);
  }
  return fallback;
}

export function getTimeframeStart(timeframe: ActivityTimeframe, referenceDate: Date): number | null {
  if (timeframe === "all") return null;
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const date = referenceDate.getDate();
  if (timeframe === "today") {
    return new Date(year, month, date, 0, 0, 0, 0).getTime();
  }
  if (timeframe === "week") {
    const dayOfWeek = referenceDate.getDay();
    return new Date(year, month, date - dayOfWeek, 0, 0, 0, 0).getTime();
  }
  return new Date(year, month, 1, 0, 0, 0, 0).getTime();
}

function parseTimestamp(value?: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getOpportunityTimestamp(
  item: Pick<SalesOpportunity, "created_at" | "updated_at">,
  mode: "created" | "activity" = "activity"
): number | null {
  if (mode === "created") return parseTimestamp(item.created_at);
  return parseTimestamp(item.updated_at) ?? parseTimestamp(item.created_at);
}

export function matchesTimeframe(
  item: Pick<SalesOpportunity, "created_at" | "updated_at">,
  timeframe: ActivityTimeframe,
  referenceDate: Date,
  mode: "created" | "activity" = "activity"
): boolean {
  if (timeframe === "all") return true;
  const start = getTimeframeStart(timeframe, referenceDate);
  if (start === null) return true;
  const ts = getOpportunityTimestamp(item, mode);
  return ts !== null && ts >= start;
}

export function toLocalDateKey(value?: string | null): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return "";
  const d = new Date(parsed);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function matchesDateRange(
  item: Pick<SalesOpportunity, "expected_close" | "due_at" | "created_at" | "updated_at">,
  dateField: DateFilterField,
  dateFrom: string,
  dateTo: string
): boolean {
  if (!dateFrom && !dateTo) return true;
  const raw =
    dateField === "created_at"
      ? item.created_at
      : dateField === "updated_at"
        ? (item.updated_at ?? item.created_at)
        : dateField === "due_at"
          ? item.due_at
          : item.expected_close;
  const key = toLocalDateKey(raw);
  const afterFrom = !dateFrom || (Boolean(key) && key >= dateFrom);
  const beforeTo = !dateTo || (Boolean(key) && key <= dateTo);
  return afterFrom && beforeTo;
}

export function computePipelineMetrics(
  scopedWithoutTimeframe: readonly SalesOpportunity[],
  visible: readonly SalesOpportunity[],
  timeframe: ActivityTimeframe,
  referenceDate: Date
): PipelineSummaryMetrics {
  const status = { Open: 0, Won: 0, Lost: 0, Abandoned: 0 };
  for (const item of visible) {
    if (item.status in status) status[item.status] += 1;
  }

  let newToday = 0;
  let newThisWeek = 0;
  let newThisMonth = 0;
  let activeToday = 0;
  let activeWeek = 0;
  let activeMonth = 0;

  const todayStart = getTimeframeStart("today", referenceDate)!;
  const weekStart = getTimeframeStart("week", referenceDate)!;
  const monthStart = getTimeframeStart("month", referenceDate)!;

  for (const item of scopedWithoutTimeframe) {
    const createdTs = getOpportunityTimestamp(item, "created");
    if (createdTs !== null) {
      if (createdTs >= todayStart) newToday += 1;
      if (createdTs >= weekStart) newThisWeek += 1;
      if (createdTs >= monthStart) newThisMonth += 1;
    }
    const activityTs = getOpportunityTimestamp(item, "activity");
    if (activityTs !== null) {
      if (activityTs >= todayStart) activeToday += 1;
      if (activityTs >= weekStart) activeWeek += 1;
      if (activityTs >= monthStart) activeMonth += 1;
    }
  }

  const periodMode: Exclude<ActivityTimeframe, "all"> = timeframe === "all" ? "month" : timeframe;
  const newInPeriod = visible.filter((item) => matchesTimeframe(item, periodMode, referenceDate, "created")).length;
  const periodLabel =
    timeframe === "today"
      ? "new today"
      : timeframe === "week"
        ? "new this week"
        : "new this month";

  return {
    leads: {
      total: visible.length,
      newInPeriod,
      periodLabel,
      newToday,
      newThisWeek,
      newThisMonth,
    },
    status,
    activity: {
      today: activeToday,
      week: activeWeek,
      month: activeMonth,
    },
  };
}
