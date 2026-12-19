import type { CalendarAppointment, LeadCalendar } from "./calendar-types";
import type {
  AppointmentEnrollTarget,
  AppointmentStatusFilterRow,
  AppointmentStatusValue,
  WorkflowTrigger,
} from "./suite-types";

export type AppointmentFilterKind = AppointmentStatusFilterRow["kind"];
export type AppointmentStatusOperator = "is" | "is_not";

export const APPOINTMENT_ENROLL_TARGETS: Array<{
  value: AppointmentEnrollTarget;
  label: string;
  description: string;
}> = [
  { value: "contact_only", label: "Contact only", description: "Enroll only the primary contact" },
];

export const APPOINTMENT_EVENT_TYPES: Array<{ value: string; label: string }> = [
  { value: "Normal", label: "Normal" },
  { value: "Assessment", label: "Assessment" },
  { value: "Reassessment", label: "Reassessment" },
  { value: "Custom", label: "Custom" },
];

/**
 * Stored status values match public.bookings.status exactly so filters match real records.
 * Labels reflect the GoHighLevel / front-desk terminology.
 */
export const APPOINTMENT_STATUS_OPTIONS: Array<{ value: AppointmentStatusValue; label: string }> = [
  { value: "confirmed", label: "Confirmed" },
  { value: "completed", label: "Showed" },
  { value: "no_show", label: "No show" },
  { value: "cancelled", label: "Cancelled" },
];

export const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  confirmed: "Confirmed",
  completed: "Showed",
  no_show: "No show",
  cancelled: "Cancelled",
};

export const APPOINTMENT_FILTER_LABELS: Record<AppointmentFilterKind, string> = {
  event_type: "Event type",
  status: "Appointment status is",
  calendar: "In calendar",
};

export function createEmptyAppointmentFilter(kind: AppointmentFilterKind): AppointmentStatusFilterRow {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `af-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (kind === "event_type") return { id, kind: "event_type", event_type: "Normal" };
  if (kind === "status") return { id, kind: "status", operator: "is", statuses: ["confirmed"] };
  return { id, kind: "calendar", calendar_ids: [] };
}

export function getAppointmentEnrollTarget(trigger?: WorkflowTrigger | null): AppointmentEnrollTarget {
  const raw = trigger?.filters?.who_to_enroll;
  // Guest enrollment is no longer offered. Saved guest values still read so old
  // workflows keep their meaning until the trigger is saved again as contact only.
  if (raw === "contact_and_guests" || raw === "guests_only") return raw;
  return "contact_only";
}

/** The status shown in the single-select editor. Legacy rows may still store several. */
export function primaryAppointmentStatus(statuses: AppointmentStatusValue[] | undefined): AppointmentStatusValue | "" {
  if (!statuses || statuses.length !== 1) return "";
  return statuses[0];
}

export function getAppointmentTriggerFilterRows(trigger?: WorkflowTrigger | null): AppointmentStatusFilterRow[] {
  if (!trigger || trigger.type !== "appointment_status") return [];
  const f = trigger.filters;
  if (!f) return [];
  if (Array.isArray(f.appointment_filters)) {
    return f.appointment_filters.map((row, i) => ({
      ...row,
      id: row.id || `af-${i}`,
    }));
  }
  return [];
}

export function formatAppointmentStatusLabel(status: string): string {
  const key = status.trim().toLowerCase();
  return APPOINTMENT_STATUS_LABELS[key] || status;
}

export function validateAppointmentTriggerFilters(
  rows: AppointmentStatusFilterRow[],
  calendars: LeadCalendar[],
  options?: { loaded?: boolean },
): { fieldErrors: Record<string, string>; warnings: string[] } {
  const fieldErrors: Record<string, string> = {};
  const warnings: string[] = [];
  const loaded = options?.loaded !== false;
  const validEventTypes = new Set(APPOINTMENT_EVENT_TYPES.map(e => e.value.toLowerCase()));
  const validStatuses = new Set(APPOINTMENT_STATUS_OPTIONS.map(s => s.value));
  const calendarMap = new Map(calendars.map(c => [c.id, c]));

  for (const row of rows) {
    if (row.kind === "event_type") {
      const val = (row.event_type || "").trim();
      if (!val || !validEventTypes.has(val.toLowerCase())) {
        fieldErrors[row.id] = "Select a valid event type.";
      }
    } else if (row.kind === "status") {
      if (row.operator !== "is" && row.operator !== "is_not") {
        fieldErrors[row.id] = "Choose Is or Is not.";
      } else if (!Array.isArray(row.statuses) || row.statuses.length === 0) {
        fieldErrors[row.id] = "Select at least one appointment status.";
      } else if (row.statuses.some(s => !validStatuses.has(s))) {
        fieldErrors[row.id] = "One or more selected appointment statuses are invalid.";
      }
    } else if (row.kind === "calendar") {
      const ids = Array.isArray(row.calendar_ids) ? row.calendar_ids.filter(Boolean) : [];
      if (loaded && calendars.length > 0 && ids.length > 0) {
        const missing = ids.filter(id => !calendarMap.has(id));
        if (missing.length > 0) {
          warnings.push(
            missing.length === 1
              ? "A selected calendar has been deleted."
              : `${missing.length} selected calendars have been deleted.`,
          );
        }
      }
    }
  }

  return { fieldErrors, warnings };
}

export function formatAppointmentTriggerSummary(
  trigger: WorkflowTrigger,
  calendars: LeadCalendar[],
): string {
  const rows = getAppointmentTriggerFilterRows(trigger);
  if (rows.length === 0) {
    return "No filters: fires on any appointment status change";
  }
  const parts: string[] = [];
  for (const row of rows) {
    if (row.kind === "event_type" && row.event_type) {
      parts.push(`Event type is ${row.event_type}`);
    } else if (row.kind === "status" && row.statuses.length > 0) {
      const op = row.operator === "is_not" ? "is not" : "is";
      const labels = row.statuses.map(formatAppointmentStatusLabel);
      const label = labels.length === 1 ? labels[0] : `${labels[0]} +${labels.length - 1}`;
      parts.push(`Status ${op} ${label}`);
    } else if (row.kind === "calendar") {
      if (row.calendar_ids.length === 0) {
        parts.push("In any calendar");
      } else {
        const names = row.calendar_ids.map(id => calendars.find(c => c.id === id)?.name || "Deleted calendar");
        const label = names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
        parts.push(`In calendar ${label}`);
      }
    }
  }
  if (parts.length === 0) return "No filters: fires on any appointment status change";
  if (parts.length <= 2) return parts.join(" • ");
  return `${parts[0]} • ${parts[1]} • +${parts.length - 2} more`;
}

export function evaluateAppointmentTriggerMatch(
  trigger: WorkflowTrigger,
  appointment: Pick<CalendarAppointment, "id" | "calendar_id" | "calendar_name" | "kind" | "status"> | null | undefined,
  calendars: LeadCalendar[] = [],
): { matched: boolean; passedFilters: string[]; failedFilters: string[] } {
  const rows = getAppointmentTriggerFilterRows(trigger);
  const passedFilters: string[] = [];
  const failedFilters: string[] = [];

  if (!appointment) {
    return {
      matched: false,
      passedFilters: [],
      failedFilters: ["No appointment selected or found for this contact."],
    };
  }

  if (rows.length === 0) {
    return {
      matched: true,
      passedFilters: ["No filters (matches any appointment status change)"],
      failedFilters: [],
    };
  }

  const apptStatus = (appointment.status || "").trim().toLowerCase();
  const apptKind = (appointment.kind || "").trim();
  const apptCalendarName =
    calendars.find(c => c.id === appointment.calendar_id)?.name ||
    appointment.calendar_name ||
    appointment.calendar_id;

  for (const row of rows) {
    if (row.kind === "event_type") {
      const expected = (row.event_type || "").trim();
      // "Normal" matches all standard calendar appointments; specific kinds match their stored calendar kind.
      const ok =
        expected.toLowerCase() === "normal"
          ? true
          : apptKind.toLowerCase() === expected.toLowerCase();
      if (ok) {
        passedFilters.push(`Event type is "${expected}"`);
      } else {
        failedFilters.push(`Event type: expected "${expected}", appointment is "${apptKind || "Normal"}"`);
      }
    } else if (row.kind === "status") {
      const expectedList = row.statuses.map(s => s.toLowerCase());
      const inList = expectedList.includes(apptStatus);
      const ok = row.operator === "is_not" ? !inList : inList;
      const opText = row.operator === "is_not" ? "is not" : "is";
      const expectedLabels = row.statuses.map(formatAppointmentStatusLabel).join(", ");
      const actualLabel = formatAppointmentStatusLabel(apptStatus);
      if (ok) {
        passedFilters.push(`Appointment status ${opText} ${expectedLabels} (actual: ${actualLabel})`);
      } else {
        failedFilters.push(`Appointment status: expected ${opText} ${expectedLabels}, appointment is ${actualLabel}`);
      }
    } else if (row.kind === "calendar") {
      if (row.calendar_ids.length === 0) {
        passedFilters.push("In calendar: any calendar");
      } else {
        const ok = row.calendar_ids.includes(appointment.calendar_id);
        const expectedNames = row.calendar_ids.map(
          id => calendars.find(c => c.id === id)?.name || `Deleted calendar (${id.slice(0, 8)})`,
        );
        if (ok) {
          passedFilters.push(`In calendar "${apptCalendarName}"`);
        } else {
          failedFilters.push(
            `In calendar: expected ${expectedNames.map(n => `"${n}"`).join(" or ")}, appointment is in "${apptCalendarName}"`,
          );
        }
      }
    }
  }

  return {
    matched: failedFilters.length === 0,
    passedFilters,
    failedFilters,
  };
}
