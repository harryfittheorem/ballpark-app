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

export function formatAppointmentWaitSummary(step: AppointmentWaitStep): string {
  const amount = Number.isInteger(step.appointment_offset) ? Number(step.appointment_offset) : 0;
  const unit = step.appointment_offset_unit || "hours";
  const label = amount === 1 ? unit.slice(0, -1) : unit;
  const when = step.appointment_offset_when === "after" ? "after" : "before";
  const passed = step.appointment_if_passed === "skip" ? "skip if that time has passed" : "continue immediately if that time has passed";
  return `Wait until ${amount} ${label} ${when} the appointment · ${passed}`;
}

/**
 * Target instant for an appointment wait.
 * `advanceWindowStart` pushes a target that falls outside the window forward.
 * Returns null when the run should proceed immediately.
 */
export function appointmentWaitTarget(input: {
  startsAt: Date;
  offset: number;
  unit: AppointmentWaitUnit;
  when: AppointmentWaitWhen;
  ifPassed: AppointmentIfPassed;
  now?: Date;
  advanceWindowStart?: (target: Date) => Date | null;
}): { action: "proceed" | "wait" | "skip"; at: Date } {
  const now = input.now ?? new Date();
  const delta = appointmentOffsetMs(input.offset, input.unit);
  const signed = input.when === "after" ? delta : -delta;
  let at = new Date(input.startsAt.getTime() + signed);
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
