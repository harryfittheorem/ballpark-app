const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Calendar Connections migration, API routes, and UI include all GHL calendar & video providers", () => {
  const migration = fs.readFileSync(
    path.join(__dirname, "../../supabase/migrations/20261224150000_crm_calendar_connections.sql"),
    "utf8",
  );
  for (const provider of [
    "google_calendar",
    "outlook_calendar",
    "icloud_calendar",
    "calendly",
    "google_meet",
    "zoom",
    "microsoft_teams",
  ]) {
    assert.match(migration, new RegExp(`'${provider}'`), `migration includes ${provider}`);
  }
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /conflict_calendar_ids/);
  assert.match(migration, /sync_mode/);

  const ui = fs.readFileSync(
    path.join(__dirname, "../components/crm/CRMCalendarConnections.tsx"),
    "utf8",
  );
  for (const label of [
    "Connected calendars",
    "Google Calendar",
    "Outlook Calendar",
    "iCloud Calendar",
    "Calendly",
    "Video conferencing",
    "Google Meet",
    "Zoom",
    "Microsoft Teams",
    "Google Meet requires Google Calendar to be connected",
    "Connect Google calendar",
    "Manage",
    "Sync direction",
    "Check for conflicts",
  ]) {
    assert.ok(ui.includes(label), `UI includes "${label}"`);
  }

  const hub = fs.readFileSync(
    path.join(__dirname, "../components/calendar/CalendarHub.tsx"),
    "utf8",
  );
  assert.match(hub, /id:\s*'connections',\s*label:\s*'Connections'/);
  assert.match(hub, /<CRMCalendarConnections/);

  const leadCals = fs.readFileSync(
    path.join(__dirname, "../components/crm/CRMLeadCalendars.tsx"),
    "utf8",
  );
  assert.match(leadCals, /Connections/);
  assert.match(leadCals, /<CRMCalendarConnections/);
});

test("Outlook Calendar and Zoom cards are hidden (commented out) until they are needed", () => {
  const ui = fs.readFileSync(path.join(__dirname, "../components/crm/CRMCalendarConnections.tsx"), "utf8");
  const live = ui.split(/\r?\n/).filter(line => !line.trim().startsWith("//")).join("\n");
  assert.doesNotMatch(live, /id:\s*"outlook_calendar"/);
  assert.doesNotMatch(live, /id:\s*"zoom"/);
  assert.match(ui, /\/\/\s*id:\s*"outlook_calendar"/, "kept as a comment so it can be restored");
  assert.match(ui, /\/\/\s*id:\s*"zoom"/, "kept as a comment so it can be restored");
  assert.match(live, /id:\s*"google_calendar"/);
  assert.match(live, /id:\s*"microsoft_teams"/);
});
