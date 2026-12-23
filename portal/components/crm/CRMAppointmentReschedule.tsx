"use client";
import { useRef, useState } from "react";
import type { CalendarAppointment, CalendarSnapshot, RescheduleOptions } from "@/lib/crm/calendar-types";

export default function CRMAppointmentReschedule({ appointment, locationId, onSaved, live = false }: {
  /** The appointment's own location, which may not be the one in the sidebar. */
  appointment: CalendarAppointment; locationId: string; live?: boolean; onSaved: (snapshot: CalendarSnapshot) => void;
}) {
  const [open, setOpen] = useState(false), [date, setDate] = useState(""), [start, setStart] = useState("");
  const [options, setOptions] = useState<RescheduleOptions | null>(null);
  /** The date the listed times belong to; null until a lookup has succeeded. */
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(false), [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  const receipt = useRef({ start: "", key: "" });
  const latest = useRef(0);
  const url = (extra: Record<string, string> = {}) => `/api/crm/calendars?${new URLSearchParams({ ...(live ? {} : { preview: "1" }), location_id: locationId, ...extra })}`;

  async function load(day: string) {
    const request = ++latest.current;
    setLoading(true); setLoadError(""); setError(""); setStart(""); setLoadedDate(null);
    try {
      const response = await fetch(url({ reschedule_id: appointment.id, ...(day ? { date: day } : {}) }), { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.reschedule?.timezone) throw new Error(payload?.error || "Could not load times.");
      if (request !== latest.current) return;
      setOptions(payload.reschedule); setLoadedDate(day);
    } catch (e) {
      if (request === latest.current) setLoadError(e instanceof Error ? e.message : "Could not load times.");
    } finally { if (request === latest.current) setLoading(false); }
  }
  function toggle() {
    if (!open) void load(date);
    setOpen(!open);
  }
  async function save() {
    setSaving(true); setError("");
    if (receipt.current.start !== start) receipt.current = { start, key: crypto.randomUUID() };
    try {
      const response = await fetch(url(), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind: "reschedule", id: appointment.id, starts_at: start, key: receipt.current.key } }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Reschedule not confirmed.");
      onSaved(payload.snapshot); setOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Reschedule not confirmed."); }
    finally { setSaving(false); }
  }
  if (appointment.status !== "confirmed" || new Date(appointment.starts_at).getTime() <= Date.now()) return null;
  const loaded = !loading && !loadError && loadedDate === date;
  const slots = loaded && options ? options.slots : [];
  return <div className="cal-reschedule">
    <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" aria-expanded={open} onClick={toggle}>Reschedule</button>
    {open && <section className="cal-reschedule-panel" aria-label={`Reschedule ${appointment.parent}`}>
      <p className="cal-reschedule-note">Original appointment stays reserved until the new time is confirmed.{options ? ` Dates use ${options.timezone}.` : ""}</p>
      <label className="cal-reschedule-field"><span>New date</span><input aria-label="Reschedule date" className="ui-input" type="date" value={date} disabled={saving} onChange={e => { setDate(e.target.value); void load(e.target.value); }}/></label>
      <label className="cal-reschedule-field"><span>Available time</span><select aria-label="Reschedule time" className="ui-input" disabled={saving || !slots.length} value={start} onChange={e => setStart(e.target.value)}>
        <option value="">Select a time</option>{slots.map(s => <option key={s.starts_at} value={s.starts_at}>
          {new Intl.DateTimeFormat(undefined, { timeZone: options?.timezone, dateStyle: "medium", timeStyle: "long" }).format(new Date(s.starts_at))}
        </option>)}
      </select></label>
      {loading && <p className="cal-reschedule-note" role="status">{date ? "Loading times…" : "Loading calendar details…"}</p>}
      {date && loaded && !slots.length && <p className="cal-reschedule-note">No times available. Choose another date.</p>}
      {loadError && <p className="cal-reschedule-error" role="alert">{loadError} <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void load(date)}>Retry</button></p>}
      {error && <p className="cal-reschedule-error" role="alert">{error}</p>}
      <div className="cal-reschedule-actions">
        <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={saving || !start} onClick={() => void save()}>Confirm new time</button>
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setOpen(false)}>Keep original</button>
      </div>
    </section>}
  </div>;
}
