export type CalendarProviderId =
  | "google_calendar"
  | "outlook_calendar"
  | "icloud_calendar"
  | "calendly";

export type VideoProviderId =
  | "google_meet"
  | "zoom"
  | "microsoft_teams";

export type ConnectionProviderId = CalendarProviderId | VideoProviderId;

export type SyncMode = "two_way" | "one_way" | "read_only";

export type ExternalCalendarItem = {
  id: string;
  name: string;
  primary?: boolean;
  accessRole?: string;
};

export type CalendarConnectionView = {
  provider: ConnectionProviderId;
  category: "calendar" | "video";
  status: "connected" | "authorizing" | "error" | "disconnected";
  account_email: string | null;
  account_name: string | null;
  linked_calendar_id: string | null;
  linked_calendar_name: string | null;
  conflict_calendar_ids: string[];
  available_calendars: ExternalCalendarItem[];
  sync_mode: SyncMode;
  auto_create_meeting_link: boolean;
  last_synced_at: string | null;
  last_error: string | null;
  /** Whether server-side credentials/support are configured for this provider. */
  ready: boolean;
  setup_hint: string | null;
};

export type CalendarConnectionsSnapshot = {
  location_id: string;
  connections: CalendarConnectionView[];
};

export const CALENDAR_PROVIDERS: CalendarProviderId[] = [
  "google_calendar",
  "outlook_calendar",
  "icloud_calendar",
  "calendly",
];

export const VIDEO_PROVIDERS: VideoProviderId[] = [
  "google_meet",
  "zoom",
  "microsoft_teams",
];

export const ALL_CONNECTION_PROVIDERS: ConnectionProviderId[] = [
  ...CALENDAR_PROVIDERS,
  ...VIDEO_PROVIDERS,
];

export function providerCategory(provider: ConnectionProviderId): "calendar" | "video" {
  return CALENDAR_PROVIDERS.includes(provider as CalendarProviderId) ? "calendar" : "video";
}
