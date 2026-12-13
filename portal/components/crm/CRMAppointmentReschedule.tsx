"use client";
import { useRef, useState } from "react";
import type { CalendarAppointment, CalendarSnapshot, PublicCalendar } from "@/lib/crm/calendar-types";

export default function CRMAppointmentReschedule({ appointment, snapshot, locationId, onSaved, live = false }: {
  appointment: CalendarAppointment; snapshot: CalendarSnapshot; locationId: string; live?: boolean; onSaved: (snapshot: CalendarSnapshot) => void;
}) {
  const [open, setOpen] = useState(false), [date, setDate] = useState(""), [start, setStart] = useState("");
  const [slots, setSlots] = useState<PublicCalendar["slots"]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const receipt = useRef({ start: "", key: "" });
  const calendar = snapshot.calendars.find(c => c.id === appointment.calendar_id);
  async function load(day: string) {
    setDate(day); setStart(""); setSlots([]); setError(""); if (!day || !calendar) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/crm/lead-booking?${new URLSearchParams({ slug: calendar.slug, date: day })}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load times.");
      setSlots(payload.calendar.slots);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load times."); }
    finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setError("");
    if (receipt.current.start !== start) receipt.current = { start, key: crypto.randomUUID() };
    try {
      const response = await fetch(`/api/crm/calendars?${new URLSearchParams({ ...(live ? {} : { preview: '1' }), location_id: locationId })}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind: "reschedule", id: appointment.id, starts_at: start, key: receipt.current.key } }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Reschedule not confirmed.");
      onSaved(payload.snapshot); setOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Reschedule not confirmed."); }
    finally { setBusy(false); }
  }
  if (appointment.status !== "confirmed" || new Date(appointment.starts_at).getTime() <= Date.now()) return null;
  return <div className="cal-reschedule">
    <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" aria-expanded={open} onClick={() => setOpen(!open)}>Reschedule</button>
    {open && <section className="cal-reschedule-panel" aria-label={`Reschedule ${appointment.parent}`}>
      <p className="cal-reschedule-note">Original appointment stays reserved until the new time is confirmed. Dates use {calendar?.timezone}.</p>
      <label className="cal-reschedule-field"><span>New date</span><input aria-label="Reschedule date" className="ui-input" type="date" value={date} disabled={busy} onChange={e => void load(e.target.value)}/></label>
      <label className="cal-reschedule-field"><span>Available time</span><select aria-label="Reschedule time" className="ui-input" disabled={busy} value={start} onChange={e => setStart(e.target.value)}>
        <option value="">Select a time</option>{slots.map(s => <option key={s.starts_at} value={s.starts_at}>
          {new Intl.DateTimeFormat(undefined, { timeZone: calendar?.timezone, dateStyle: "medium", timeStyle: "long" }).format(new Date(s.starts_at))}
        </option>)}
      </select></label>
      {date && !busy && !slots.length && <p className="cal-reschedule-note">No times available. Choose another date.</p>}
      {error && <p className="cal-reschedule-error" role="alert">{error}</p>}
      <div className="cal-reschedule-actions">
        <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={busy || !start} onClick={() => void save()}>Confirm new time</button>
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setOpen(false)}>Keep original</button>
      </div>
    </section>}
  </div>;
}
