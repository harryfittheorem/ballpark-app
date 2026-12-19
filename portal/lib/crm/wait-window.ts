import type { WorkflowStep, WorkflowTimeWindow } from "./suite-types";
import { validateAppointmentWait } from "./appointment-wait";

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DEFAULT_ADVANCE_WINDOW: WorkflowTimeWindow = {
  enabled: false,
  start_time: "09:00",
  end_time: "17:00",
  days: [1, 2, 3, 4, 5],
};

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function normalizeAdvanceWindow(window?: Partial<WorkflowTimeWindow> | null): WorkflowTimeWindow {
  if (!window || typeof window !== "object") {
    return { ...DEFAULT_ADVANCE_WINDOW, days: [...DEFAULT_ADVANCE_WINDOW.days] };
  }
  const days = Array.isArray(window.days)
    ? Array.from(new Set(window.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))).sort((a, b) => a - b)
    : [...DEFAULT_ADVANCE_WINDOW.days];
  return {
    enabled: Boolean(window.enabled),
    start_time: typeof window.start_time === "string" && window.start_time ? window.start_time : DEFAULT_ADVANCE_WINDOW.start_time,
    end_time: typeof window.end_time === "string" && window.end_time ? window.end_time : DEFAULT_ADVANCE_WINDOW.end_time,
    days,
  };
}

export function validateAdvanceWindow(window?: WorkflowTimeWindow | null): string | null {
  if (!window) return null;
  if (typeof window !== "object") {
    return "Advance window must be a valid configuration.";
  }
  const startMatch = TIME_RE.exec(window.start_time || "");
  const endMatch = TIME_RE.exec(window.end_time || "");
  if (!startMatch || !endMatch) {
    return "Advance window start and end times must use HH:MM 24-hour format.";
  }
  if (!Array.isArray(window.days)) {
    return "Advance window days must be a list of weekdays.";
  }
  const validDays = new Set<number>();
  for (const d of window.days) {
    if (!Number.isInteger(d) || d < 0 || d > 6) {
      return "Advance window days must be between Sunday and Saturday.";
    }
    validDays.add(d);
  }
  if (window.enabled) {
    const startMin = Number(startMatch[1]) * 60 + Number(startMatch[2]);
    const endMin = Number(endMatch[1]) * 60 + Number(endMatch[2]);
    if (startMin >= endMin) {
      return "Advance window start time must be earlier than end time.";
    }
    if (validDays.size === 0) {
      return "Select at least one day for the Advance window.";
    }
  }
  return null;
}

export function validateWaitStep(
  step: Pick<WorkflowStep, "type" | "minutes" | "advance_window" | "wait_mode" | "appointment_offset" | "appointment_offset_unit" | "appointment_offset_when" | "appointment_if_passed">,
): string | null {
  if (step.type === "reply_or_timeout") {
    if (!Number.isInteger(step.minutes) || Number(step.minutes) < 1 || Number(step.minutes) > 43200) {
      return "Set a wait duration between 1 and 43200 minutes.";
    }
    return null;
  }
  if (step.type !== "wait") return null;

  if (step.wait_mode === "appointment") {
    return validateAppointmentWait(step);
  }

  const windowErr = validateAdvanceWindow(step.advance_window);
  if (windowErr) return windowErr;

  const hasAdvanceWindow = Boolean(step.advance_window?.enabled);
  const minMinutes = hasAdvanceWindow ? 0 : 1;
  if (!Number.isInteger(step.minutes) || Number(step.minutes) < minMinutes || Number(step.minutes) > 43200) {
    return hasAdvanceWindow
      ? "Set a wait duration between 0 and 43200 minutes."
      : "Set a wait duration of at least 1 minute.";
  }
  return null;
}

function localWallParts(date: Date, timezone: string) {
  const tz = timezone || "America/Chicago";
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    dow: dowMap[get("weekday")] ?? 0,
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    second: Number(get("second")),
  };
}

function wallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  const desired = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = desired;
  for (let i = 0; i < 4; i++) {
    const p = localWallParts(new Date(guess), timezone);
    const actual = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = desired - actual;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/**
 * Pure mirror of PostgreSQL crm_workflow_next_window_start(p_now, p_tz, p_window).
 * Returns null if `now` is inside the window (or window is disabled).
 * Otherwise returns the next valid window start Date in UTC for the given IANA timezone.
 */
export function nextWorkflowWindowStart(
  now: Date,
  timezone: string,
  window?: WorkflowTimeWindow | null,
): Date | null {
  if (!window || !window.enabled) return null;
  const startMatch = TIME_RE.exec(window.start_time || "");
  const endMatch = TIME_RE.exec(window.end_time || "");
  if (!startMatch || !endMatch) return null;
  const startMin = Number(startMatch[1]) * 60 + Number(startMatch[2]);
  const endMin = Number(endMatch[1]) * 60 + Number(endMatch[2]);
  if (startMin >= endMin) return null;
  const days = new Set((window.days || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6));
  if (days.size === 0) return null;

  let tz = timezone || "America/Chicago";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "America/Chicago";
  }

  const local = localWallParts(now, tz);
  const nowMin = local.hour * 60 + local.minute;

  if (days.has(local.dow) && nowMin >= startMin && nowMin < endMin) {
    return null;
  }

  for (let offset = 0; offset <= 7; offset++) {
    const baseUtc = new Date(Date.UTC(local.year, local.month - 1, local.day + offset, 12, 0, 0));
    const candYear = baseUtc.getUTCFullYear();
    const candMonth = baseUtc.getUTCMonth() + 1;
    const candDay = baseUtc.getUTCDate();
    const candDow = baseUtc.getUTCDay();
    if (days.has(candDow) && (offset > 0 || nowMin < startMin)) {
      return wallTimeToUtc(candYear, candMonth, candDay, Number(startMatch[1]), Number(startMatch[2]), tz);
    }
  }
  return null;
}

/**
 * Compute the exact UTC resume timestamp for a workflow Wait step.
 * Adds `minutes` to `now` to get the base wake time, then snaps forward to the next
 * eligible day and hour in `timezone` if `advanceWindow` is enabled and the base wake
 * time falls outside the window.
 */
export function computeWaitResumeAt(
  now: Date,
  minutes: number,
  timezone: string,
  advanceWindow?: WorkflowTimeWindow | null,
): Date {
  const safeMinutes = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  const baseWakeAt = new Date(now.getTime() + safeMinutes * 60_000);
  if (!advanceWindow?.enabled) {
    return baseWakeAt;
  }
  return nextWorkflowWindowStart(baseWakeAt, timezone, advanceWindow) ?? baseWakeAt;
}

function formatTime12h(hhmm: string): string {
  const match = TIME_RE.exec(hhmm || "");
  if (!match) return hhmm;
  const hour24 = Number(match[1]);
  const minute = match[2];
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${suffix}`;
}

export function formatAdvanceWindowSummary(window?: WorkflowTimeWindow | null): string {
  if (!window?.enabled) return "";
  const days = Array.from(new Set((window.days || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))).sort(
    (a, b) => a - b,
  );
  if (days.length === 0) return "";
  const key = days.join(",");
  let dayLabel: string;
  if (key === "0,1,2,3,4,5,6") dayLabel = "Daily";
  else if (key === "1,2,3,4,5") dayLabel = "Mon–Fri";
  else if (key === "0,6") dayLabel = "Sat–Sun";
  else dayLabel = days.map(d => WEEKDAY_SHORT[d]).join(", ");
  return `${dayLabel} ${formatTime12h(window.start_time)}–${formatTime12h(window.end_time)}`;
}
