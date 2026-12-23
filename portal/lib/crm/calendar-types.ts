import type { PublicBookingCopy } from "../labels";

export type CalendarWindow = { start: string; end: string };
export type LeadCalendar = {
  revision?: number;
  id: string; slug: string; name: string; kind: 'Assessment' | 'Reassessment' | 'Custom';
  mode: 'Personal' | 'Shared pool' | 'Calendar only'; active: boolean; description: string;
  timezone: string; duration: number; before: number; after: number; notice: number; horizon: number;
  hosts: string[]; service_id: string; cage: string;
  weekly: { day: number; windows: CalendarWindow[] }[];
  exceptions: { date: string; host_id?: string; windows: CalendarWindow[] }[];
};
export type CalendarAppointment = {
  id: string; calendar_id: string; calendar_name: string; kind: string; thread_id: string;
   parent: string; athlete: string; starts_at: string; ends_at: string; host: string | null; status: string;
};
export type BookingAppointmentDetail = {
  booking_id: string;
  appointment_id: string | null;
  calendar_id: string | null;
  calendar_name: string | null;
  calendar_kind: string | null;
  service_name: string | null;
  host_name: string | null;
  starts_at: string | null;
  ends_at: string | null;
  duration_minutes: number | null;
  cage: string | null;
  location_name: string | null;
  status: string | null;
  note: string;
};
export type RescheduleOptions = {
  timezone: string; calendar_name: string; slots: { starts_at: string; ends_at: string }[];
};
export type CalendarSnapshot = {
  calendars: LeadCalendar[]; hosts: { id: string; name: string }[];
  services: { id: string; name: string; duration: number }[];
  resources: { cage: string }[]; appointments: CalendarAppointment[];
  manage: boolean; timezone: string;
  viewer_id?: string;
};
/** UI labels only. Stored kind values stay Assessment, Reassessment, and Custom. */
export function calendarKindLabel(kind: string): string {
  if (kind === 'Assessment') return 'Appointment';
  if (kind === 'Reassessment') return 'Follow-up';
  if (kind === 'Custom') return 'Custom';
  return kind;
}

export type PublicCalendar = Pick<LeadCalendar, 'name' | 'description' | 'kind' | 'timezone' | 'duration' | 'active'> & {
  location: string; slots: { starts_at: string; ends_at: string }[];
  preset?: string;
  copy?: PublicBookingCopy;
};
