import type { CalendarSnapshot, LeadCalendar } from "./calendar-types";

export const CALENDAR_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const COMMON_CALENDAR_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "America/Vancouver",
  "America/Mexico_City",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
  "UTC",
] as const;

export function formatTimezoneLabel(zone: string, accountDefault?: string): string {
  let offset = "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(new Date());
    offset = parts.find(p => p.type === "timeZoneName")?.value ?? "";
  } catch { /* fallback to bare IANA name */ }
  const cleanName = zone.replaceAll("_", " ");
  const base = offset ? `${cleanName} (${offset})` : cleanName;
  return accountDefault && zone === accountDefault ? `${base} — Account default` : base;
}

export function calendarTimezoneOptions(current?: string, accountDefault?: string): { common: string[]; other: string[] } {
  const commonSet = new Set<string>();
  if (accountDefault) commonSet.add(accountDefault);
  if (current) commonSet.add(current);
  for (const zone of COMMON_CALENDAR_TIMEZONES) commonSet.add(zone);
  const allSupported = typeof Intl !== "undefined" && typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : [];
  const other = allSupported.filter(zone => !commonSet.has(zone));
  return { common: Array.from(commonSet), other };
}
export type CalendarForm = Omit<LeadCalendar, "duration" | "before" | "after" | "notice" | "horizon"> & {
  duration: string; before: string; after: string; notice: string; horizon: string;
};
export type CalendarErrors = Record<string, string>;
export const makeCalendarSlug = (name: string) => name.toLowerCase().trim().normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export function blankCalendar(timezone: string): CalendarForm {
  return {
    id: "", slug: "", name: "", kind: "Assessment", mode: "Calendar only", active: false, description: "",
    timezone, duration: "", before: "", after: "", notice: "", horizon: "", hosts: [], service_id: "",
    cage: "", weekly: CALENDAR_DAYS.map((_, day) => ({ day, windows: [] })), exceptions: [],
  };
}
export function calendarToForm(calendar: LeadCalendar): CalendarForm {
  return {
    ...structuredClone(calendar), duration: String(calendar.duration), before: String(calendar.before),
    after: String(calendar.after), notice: String(calendar.notice), horizon: String(calendar.horizon),
    weekly: CALENDAR_DAYS.map((_, day) => ({
      day, windows: calendar.weekly.find(item => item.day === day)?.windows.map(w => ({ ...w })) ?? [],
    })),
  };
}
export function matchingService(form: CalendarForm, snapshot: CalendarSnapshot) {
  const duration = Number(form.duration);
  return snapshot.services.find(service => service.id === form.service_id && service.duration === duration)
    ?? snapshot.services.find(service => service.duration === duration);
}

/** Keeps a matching service or a chosen cage when the location already has one. Neither is required. */
export function applyCalendarDefaults(form: CalendarForm, snapshot: CalendarSnapshot): CalendarForm {
  const service = matchingService(form, snapshot);
  const resource = snapshot.resources.find(item => item.cage === form.cage);
  return {
    ...form,
    service_id: service?.id ?? "",
    cage: resource?.cage ?? "",
    before: form.before === "" ? "0" : form.before,
    after: form.after === "" ? "0" : form.after,
  };
}

export function calendarDetailsErrors(form: CalendarForm, snapshot: CalendarSnapshot): CalendarErrors {
  const errors: CalendarErrors = {};
  if (!form.name.trim() || form.name.trim().length > 120) errors.name = "Enter a calendar name of 1–120 characters.";
  const duration = Number(form.duration);
  if (!/^\d+$/.test(form.duration) || !Number.isSafeInteger(duration) || duration <= 0) {
    errors.duration = "Enter the appointment length in minutes.";
  }
  if ((form.mode === "Calendar only" && form.hosts.length !== 0) ||
    (form.mode !== "Calendar only" && (!form.hosts.length || (form.mode === "Personal" && form.hosts.length !== 1))) ||
    form.hosts.some(id => !snapshot.hosts.some(h => h.id === id)) ||
    new Set(form.hosts).size !== form.hosts.length) {
    errors.hosts = form.mode === "Personal"
      ? "Choose one staff member. Add staff for this location if nobody is listed."
      : form.mode === "Calendar only" ? "A calendar-only booking must not assign staff."
      : "Choose at least one staff member.";
  }
  try {
    if (!form.timezone) throw new Error("missing");
    new Intl.DateTimeFormat("en-US", { timeZone: form.timezone });
  } catch { errors.timezone = "Choose a valid timezone for this calendar."; }
  if (form.description.length > 2000) errors.description = "Use no more than 2,000 characters.";
  return errors;
}
export function calendarHoursErrors(form: CalendarForm): CalendarErrors {
  const errors: CalendarErrors = {};
  for (const key of ["before", "after", "notice", "horizon"] as const) {
    if (!/^\d+$/.test(form[key]) || !Number.isSafeInteger(Number(form[key]))) errors[key] = "Enter a whole number of zero or more.";
  }
  if (!errors.horizon && Number(form.horizon) < 1) errors.horizon = "Choose at least one day for advance booking.";
  if (form.active && !form.weekly.some(d => d.windows.length)) errors.availability = "Add at least one open time, or save this calendar as inactive.";
  for (const [index, day] of [...form.weekly, ...form.exceptions].entries()) {
    const label = index < 7 ? CALENDAR_DAYS[form.weekly[index].day] : `Special date ${form.exceptions[index - 7].date || "(missing date)"}`;
    const windows = [...day.windows].sort((a, b) => a.start.localeCompare(b.start));
    if (windows.some(w => !/^([01]\d|2[0-3]):[0-5]\d$/.test(w.start) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(w.end) || w.end <= w.start)) {
      errors.availability = `${label}: choose an end time later than each start.`;
    } else if (windows.some((w, i) => i > 0 && w.start < windows[i - 1].end)) {
      errors.availability = `${label} has overlapping hours.`;
    }
  }
  const exceptions = new Set<string>();
  for (const exception of form.exceptions) {
    const parsed = new Date(`${exception.date}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exception.date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== exception.date)
      errors.exceptions = "Choose a valid date for every special-hours entry.";
    if (exception.host_id && !form.hosts.includes(exception.host_id)) errors.exceptions = "A special-hours staff member must be assigned to this calendar.";
    const key = `${exception.date}:${exception.host_id || ""}`;
    if (exceptions.has(key)) errors.exceptions = "There is already an entry for this date and staff selection.";
    exceptions.add(key);
  }
  return errors;
}
export function calendarLinkErrors(form: CalendarForm): CalendarErrors {
  const slug = form.slug.trim() || makeCalendarSlug(form.name);
  return /^[a-z0-9][a-z0-9-]{2,99}$/.test(slug) ? {} : { slug: "Use 3–100 lowercase letters, numbers and hyphens for the public link." };
}
export function calendarPayload(form: CalendarForm): LeadCalendar {
  return {
    ...form, name: form.name.trim(), slug: form.slug.trim() || makeCalendarSlug(form.name),
    duration: Number(form.duration), before: Number(form.before), after: Number(form.after),
    notice: Number(form.notice), horizon: Number(form.horizon),
    exceptions: form.exceptions.map(({ date, host_id, windows }) => ({ date, ...(host_id ? { host_id } : {}), windows })),
  };
}

/** Session-only draft, explicitly scoped to both the signed-in operator and location. */
export function calendarDraftKey(viewer: string, location: string) {
  return `clubhouse-calendar-draft:${viewer}:${location}`;
}
export function readCalendarDraft(raw: string | null): CalendarForm | null {
  if (!raw) return null;
  const value = JSON.parse(raw);
  const strings = ["id", "slug", "name", "kind", "mode", "description", "timezone", "duration", "before", "after", "notice", "horizon", "service_id", "cage"];
  if (!value || strings.some(k => typeof value[k] !== "string") || typeof value.active !== "boolean" ||
    !Array.isArray(value.hosts) || value.hosts.some((h: unknown) => typeof h !== "string") ||
    !Array.isArray(value.weekly) || value.weekly.length !== 7 || !Array.isArray(value.exceptions) ||
    value.weekly.some((d: { day: number }, i: number) => d?.day !== i) ||
    [...value.weekly, ...value.exceptions].some((d: { windows: unknown[] }) =>
      !Array.isArray(d?.windows) || d.windows.some((w: unknown) =>
        !w || typeof w !== "object" || !("start" in w) || !("end" in w) || typeof w.start !== "string" || typeof w.end !== "string")) ||
    value.exceptions.some((e: { date: unknown; host_id?: unknown }) => typeof e.date !== "string" || (e.host_id !== undefined && typeof e.host_id !== "string")))
    throw new Error("The saved draft could not be read. Discard it to start a new calendar.");
  return value as CalendarForm;
}
