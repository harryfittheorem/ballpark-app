/** GoHighLevel-style wait relative to the triggering appointment start. */

export type AppointmentWaitUnit = "minutes" | "hours" | "days";
export type AppointmentWaitWhen = "before" | "after";
export type AppointmentIfPassed = "proceed" | "skip";

export interface AppointmentWaitStep {
  wait_mode?: "duration" | "appointment" | null;
  minutes?: number | null;
  appointment_offset?: number | null;
  appointment_offset_unit?: AppointmentWaitUnit | null;
  appointment_offset_when?: AppointmentWaitWhen | null;
  appointment_if_passed?: AppointmentIfPassed | null;
}

export const APPOINTMENT_WAIT_PRESETS: Array<{
  id: string;
  label: string;
  offset: number;
  unit: AppointmentWaitUnit;
}> = [
  { id: "1-day", label: "1 day before", offset: 1, unit: "days" },
  { id: "6-hours", label: "6 hours before", offset: 6, unit: "hours" },
  { id: "2-hours", label: "2 hours before", offset: 2, unit: "hours" },
];

const UNITS: AppointmentWaitUnit[] = ["minutes", "hours", "days"];

export function appointmentOffsetMs(amount: number, unit: AppointmentWaitUnit): number {
  const mult = unit === "days" ? 86_400_000 : unit === "hours" ? 3_600_000 : 60_000;
  return amount * mult;
}

export function validateAppointmentWait(step: AppointmentWaitStep): string | null {
  if (step.wait_mode !== "appointment") return null;
  const amount = step.appointment_offset;
  if (!Number.isInteger(amount) || amount == null || amount < 0 || amount > 43200) {
    return "Set an appointment offset between 0 and 43200.";
  }
  if (!step.appointment_offset_unit || !UNITS.includes(step.appointment_offset_unit)) {
    return "Choose minutes, hours, or days for the appointment offset.";
  }
  if (step.appointment_offset_when !== "before" && step.appointment_offset_when !== "after") {
    return "Choose whether to wait before or after the appointment.";
  }
  if (step.appointment_if_passed !== "proceed" && step.appointment_if_passed !== "skip") {
    return "Choose what happens when the appointment time has already passed.";
  }
  return null;
}

export function formatAppointmentWaitSummary(step: AppointmentWaitStep, timezone?: string | null): string {
  const amount = Number.isInteger(step.appointment_offset) ? Number(step.appointment_offset) : 0;
  const unit = step.appointment_offset_unit || "hours";
  const label = amount === 1 ? unit.slice(0, -1) : unit;
  const when = step.appointment_offset_when === "after" ? "after" : "before";
  const passed = step.appointment_if_passed === "skip" ? "skip if that time has passed" : "continue immediately if that time has passed";
  const zone = timezone?.trim() ? ` · ${timezone.trim()}` : "";
  return `Wait until ${amount} ${label} ${when} the appointment${zone} · ${passed}`;
}

function safeTimeZone(timezone?: string | null): string {
  const tz = (timezone || "America/Chicago").trim() || "America/Chicago";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "America/Chicago";
  }
}

function zonedParts(date: Date, timezone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

function wallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timezone: string,
): Date {
  const desired = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = desired;
  for (let i = 0; i < 4; i++) {
    const p = zonedParts(new Date(guess), timezone);
    const actual = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = desired - actual;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/** Shift an instant by calendar days in `timezone`, keeping the local clock time across DST. */
export function shiftAppointmentDays(startsAt: Date, days: number, timezone?: string | null): Date {
  const tz = safeTimeZone(timezone);
  const local = zonedParts(startsAt, tz);
  const shifted = new Date(Date.UTC(local.year, local.month - 1, local.day + days, 12, 0, 0));
  return wallTimeToUtc(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    local.hour,
    local.minute,
    local.second,
    tz,
  );
}

export function appointmentWaitInstant(input: {
  startsAt: Date;
  offset: number;
  unit: AppointmentWaitUnit;
  when: AppointmentWaitWhen;
  timezone?: string | null;
}): Date {
  const sign = input.when === "after" ? 1 : -1;
  if (input.unit === "days") {
    return shiftAppointmentDays(input.startsAt, sign * input.offset, input.timezone);
  }
  return new Date(input.startsAt.getTime() + sign * appointmentOffsetMs(input.offset, input.unit));
}

/**
 * Target instant for an appointment wait.
 * Day offsets keep the appointment's local clock time in `timezone` across DST.
 * Hour and minute offsets are elapsed time from the appointment start.
 */
export function appointmentWaitTarget(input: {
  startsAt: Date;
  offset: number;
  unit: AppointmentWaitUnit;
  when: AppointmentWaitWhen;
  ifPassed: AppointmentIfPassed;
  now?: Date;
  timezone?: string | null;
  advanceWindowStart?: (target: Date) => Date | null;
}): { action: "proceed" | "wait" | "skip"; at: Date } {
  const now = input.now ?? new Date();
  let at = appointmentWaitInstant(input);
  if (input.advanceWindowStart) {
    const shifted = input.advanceWindowStart(at);
    if (shifted) at = shifted;
  }
  if (at.getTime() <= now.getTime()) {
    return input.ifPassed === "skip"
      ? { action: "skip", at }
      : { action: "proceed", at: now };
  }
  return { action: "wait", at };
}
