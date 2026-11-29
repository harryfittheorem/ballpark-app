import type { CalendarSnapshot } from "./_types";

// Fictional preview settings, not read from the working account or location.
export const sampleAccount = {
  name: "Frisco Academy",
  timezone: "America/Chicago",
  before: 0, after: 10, notice: 4, horizon: 30,
};
export function sampleSnapshot(): CalendarSnapshot {
  return {
    calendars: [], appointments: [], manage: true, timezone: sampleAccount.timezone,
    hosts: [{ id: "sample-maya", name: "Maya Chen" }, { id: "sample-jordan", name: "Jordan Blake" }],
    services: [{ id: "sample-assessment", name: "Hitting assessment", duration: 30 }, { id: "sample-reassessment", name: "Progress reassessment", duration: 45 }],
    resources: [{ cage: "Cage 1" }, { cage: "Cage 2" }],
  };
}
let state = sampleSnapshot();
// Local adapter shadows fetch in copied components. Never contacts a provider.
export async function previewFetch(_url: string, options?: RequestInit): Promise<Response> {
  if (options?.method === "POST") {
    const body = JSON.parse(String(options.body ?? "{}"));
    if (body.command?.kind === "save") {
      const calendar = { ...body.command.calendar, id: body.command.calendar.id || crypto.randomUUID() };
      state = { ...state, calendars: [...state.calendars.filter(c => c.id !== calendar.id), calendar] };
    } else {
      return Response.json({ error: "This extracted reference does not change real appointments." }, { status: 409 });
    }
  }
  if (_url.includes("lead-booking")) return Response.json({ calendar: { slots: [] } });
  return Response.json({ snapshot: structuredClone(state) });
}
