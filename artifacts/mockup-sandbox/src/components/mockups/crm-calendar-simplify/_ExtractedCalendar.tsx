"use client";
import { previewFetch as fetch } from "./_fixture";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft, CalendarDays, Check, Clock3, ExternalLink, Link2, Plus, Search,
  Settings2, Users, UserRound, X
} from "lucide-react";
import type { CalendarAppointment, CalendarSnapshot, CalendarWindow, LeadCalendar } from "./_types";
import "./_calendar.css";
import CRMAppointmentReschedule from "./_Reschedule";

type Props = { locationId: string; onOpenThread: (id: string) => void };
type Screen = "directory" | "editor";
type CalendarForm = Omit<LeadCalendar, "duration" | "before" | "after" | "notice" | "horizon"> & {
  duration: string; before: string; after: string; notice: string; horizon: string;
};
type DraftException = { date: string; host_id: string; windows: CalendarWindow[] };
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const blankCalendar = (): CalendarForm => ({
  id: "", slug: "", name: "", kind: "Assessment", mode: "Personal", active: true, description: "",
  timezone: "", duration: "", before: "", after: "", notice: "", horizon: "", hosts: [], service_id: "",
  cage: "", weekly: dayNames.map((_, day) => ({ day, windows: [] })), exceptions: []
});
const toForm = (calendar: LeadCalendar): CalendarForm => ({
  ...calendar, duration: String(calendar.duration), before: String(calendar.before), after: String(calendar.after),
  notice: String(calendar.notice), horizon: String(calendar.horizon),
  weekly: dayNames.map((_, day) => ({ day, windows: calendar.weekly.find(item => item.day === day)?.windows.map(w => ({ ...w })) ?? [] })),
  exceptions: calendar.exceptions.map(item => ({ ...item, host_id: item.host_id ?? "", windows: item.windows.map(w => ({ ...w })) }))
});
const makeSlug = (value: string) => value.toLowerCase().trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const initials = (name: string) => name.trim().split(/\s+/).map(part => part[0] ?? "").join("").slice(0, 2).toUpperCase();
const dateTime = (value: string, timezone: string) => new Intl.DateTimeFormat(undefined, { timeZone: timezone || undefined, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));

function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <label className={`clc-control ${className}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
function Section({ step, title, description, children }: { step: string; title: string; description: string; children: ReactNode }) {
  return <section className="crm-card clc-section"><div className="clc-section-head"><span className="clc-step">{step}</span><div><h2>{title}</h2><p>{description}</p></div></div>{children}</section>;
}
function apiMessage(body: unknown, fallback: string) {
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error;
  return fallback;
}

export default function CRMLeadCalendars({ locationId, onOpenThread }: Props) {
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [screen, setScreen] = useState<Screen>("editor");
  const [draft, setDraft] = useState<CalendarForm | null>(() => blankCalendar());
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("All types");
  const [modeFilter, setModeFilter] = useState("All calendars");
  const [appointmentFilter, setAppointmentFilter] = useState("upcoming");

  const load = useCallback(async () => {
    setLoading(true); setLoadError("");
    try {
      const params = new URLSearchParams({ preview: "1", location_id: locationId });
      const response = await fetch(`/api/crm/calendars?${params}`, { credentials: "include", cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiMessage(body, `Calendar service unavailable (${response.status}).`));
      if (!body?.snapshot || !Array.isArray(body.snapshot.calendars)) throw new Error("Calendar service returned an unexpected response.");
      setSnapshot(body.snapshot as CalendarSnapshot);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Could not load calendars. Retry the request.");
    } finally { setLoading(false); }
  }, [locationId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(""), 3000); return () => window.clearTimeout(timer); }, [toast]);

  const calendars = useMemo(() => snapshot?.calendars ?? [], [snapshot?.calendars]);
  const visible = useMemo(() => calendars.filter(calendar =>
    `${calendar.name} ${calendar.slug} ${calendar.kind} ${calendar.hosts.map(id => snapshot?.hosts.find(host => host.id === id)?.name ?? id).join(" ")}`.toLowerCase().includes(query.toLowerCase()) &&
    (kindFilter === "All types" || calendar.kind === kindFilter) && (modeFilter === "All calendars" || calendar.mode === modeFilter)
  ), [calendars, query, kindFilter, modeFilter, snapshot?.hosts]);
  const upcoming = useMemo(() => {
    return (snapshot?.appointments ?? []).filter(a => {
      const status = a.status.toLowerCase();
      return appointmentFilter === "all" || (appointmentFilter === "upcoming" ? !["cancelled", "completed", "no_show"].includes(status) : ["completed", "no_show", "cancelled"].includes(status));
    }).sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  }, [snapshot?.appointments, appointmentFilter]);

  const beginCreate = () => {
    setDraft(blankCalendar()); setError(""); setScreen("editor");
  };
  const beginEdit = (record: LeadCalendar) => {
    setDraft(toForm(record)); setError(""); setScreen("editor");
  };
  const patch = (updates: Partial<CalendarForm>) => setDraft(current => current ? { ...current, ...updates } : current);
  const patchDay = (day: number, transform: (windows: CalendarWindow[]) => CalendarWindow[]) => {
    if (!draft) return;
    patch({ weekly: draft.weekly.map(item => item.day === day ? { ...item, windows: transform(item.windows) } : item) });
  };
  const patchException = (index: number, updates: Partial<DraftException>) => {
    if (!draft) return;
    patch({ exceptions: draft.exceptions.map((item, i) => i === index ? { ...item, ...updates } : item) });
  };

  const saveCalendar = async () => {
    if (!draft || !snapshot) return;
    const slug = (draft.slug.trim() || makeSlug(draft.name)).toLowerCase();
    if (!draft.name.trim() || !slug) return setError("Enter a calendar name and a valid public slug.");
    if (!/^[a-z0-9][a-z0-9-]{2,99}$/.test(slug)) return setError("Use 3–100 lowercase letters, numbers, and hyphens in the public slug.");
    const service = snapshot.services.find(item => item.id === draft.service_id);
    if (!service) return setError("Choose a service for this calendar.");
    if (Number(draft.duration) !== service.duration) return setError(`Duration must match the selected service (${service.duration} minutes).`);
    if (!draft.cage || !snapshot.resources.some(item => item.cage === draft.cage)) return setError("Choose a cage from the available resources.");
    if (!draft.timezone) return setError("Choose a timezone.");
    const numeric = [["Duration", draft.duration], ["Buffer before", draft.before], ["Buffer after", draft.after], ["Minimum notice", draft.notice], ["Booking horizon", draft.horizon]] as const;
    for (const [label, value] of numeric) if (value.trim() === "" || !Number.isFinite(Number(value)) || Number(value) < 0) return setError(`${label} must be entered as a non-negative number.`);
    if (!Number.isInteger(Number(draft.duration)) || !Number.isInteger(Number(draft.before)) || !Number.isInteger(Number(draft.after)) || !Number.isInteger(Number(draft.notice)) || !Number.isInteger(Number(draft.horizon))) return setError("Duration, buffers, notice, and horizon must be whole numbers.");
    if (!draft.hosts.length || (draft.mode === "Personal" && draft.hosts.length !== 1)) return setError(draft.mode === "Personal" ? "A personal calendar needs exactly one host." : "Choose at least one available host.");
    if (draft.weekly.some(day => day.windows.some(w => !w.start || !w.end || w.end <= w.start))) return setError("Every weekly window needs an end time later than its start time.");
    if (draft.exceptions.some(day => !day.date || day.windows.some(w => !w.start || !w.end || w.end <= w.start))) return setError("Each dated exception needs a date and valid time windows, or leave windows empty to close that date.");
    const calendar: LeadCalendar = {
      ...draft, slug, name: draft.name.trim(), duration: Number(draft.duration), before: Number(draft.before),
      after: Number(draft.after), notice: Number(draft.notice), horizon: Number(draft.horizon),
      weekly: draft.weekly.map(day => ({ day: day.day, windows: day.windows.map(w => ({ ...w })) })),
      exceptions: draft.exceptions.map(({ date, host_id, windows }) => ({ date, ...(host_id ? { host_id } : {}), windows: windows.map(w => ({ ...w })) }))
    };
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/crm/calendars?preview=1&location_id=${encodeURIComponent(locationId)}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind: "save", calendar } })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiMessage(body, `Could not save calendar (${response.status}).`));
      const next = (body?.snapshot ?? body) as CalendarSnapshot;
      if (!next || !Array.isArray(next.calendars)) throw new Error("Calendar service returned an unexpected save response.");
      setSnapshot(next); setDraft(null); setScreen("directory"); setToast("Calendar settings saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Calendar save failed. Your changes are still on this screen."); }
    finally { setBusy(false); }
  };

  const updateAppointment = async (appointment: CalendarAppointment, kind: "outcome" | "cancel", status: "completed" | "no_show" | "cancelled") => {
    if (!snapshot) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/crm/calendars?preview=1&location_id=${encodeURIComponent(locationId)}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind, id: appointment.id, status } })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiMessage(body, `Appointment update failed (${response.status}).`));
      const next = (body?.snapshot ?? body) as CalendarSnapshot;
      if (!next || !Array.isArray(next.appointments)) throw new Error("Calendar service returned an unexpected appointment response.");
      setSnapshot(next); setToast(status === "cancelled" ? "Appointment cancelled." : `Appointment marked ${status === "no_show" ? "no-show" : "completed"}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Appointment update failed. Retry when the service is available."); }
    finally { setBusy(false); }
  };
  const copyBookingUrl = async (slug: string) => {
    const url = `${window.location.origin}/book-lead/${encodeURIComponent(slug)}`;
    try { await navigator.clipboard.writeText(url); setToast("Booking link copied."); }
    catch { window.prompt("Copy this booking link", url); }
  };

  if (loading && !snapshot) return <div className="clc"><div className="clc-loading" aria-label="Loading calendars" /></div>;
  if (loadError && !snapshot) return <div className="clc"><div className="crm-error"><strong>Calendars could not be loaded</strong><p>{loadError}</p><button className="crm-btn" onClick={() => void load()}>Retry</button></div></div>;

  return <div className="clc">
    {screen === "directory" ? <>
      <div className="clc-head">
        <div><div className="crm-eyebrow">LEAD SCHEDULING · CALENDARS</div><h1>Lead calendars</h1><p>One clear workspace for assessments, coaches, availability, and upcoming visits.</p></div>
        <div className="clc-actions"><button className="crm-btn quiet" onClick={() => void load()} disabled={loading}>Refresh</button>{snapshot?.manage && <button className="crm-btn gold" onClick={beginCreate}><Plus size={15} /> New calendar</button>}</div>
      </div>
      {loadError && <div className="clc-alert" role="alert">{loadError}<button className="clc-link-button" onClick={() => void load()}>Retry</button></div>}
      <section className="crm-card clc-summary">
        <div className="clc-summary-lead"><span className="clc-summary-mark"><CalendarDays size={17} /></span><span><b>Appointments built for your front desk</b><small>Personal books one coach; a shared pool assigns one available host.</small></span></div>
        <div className="clc-stat"><strong>{calendars.filter(item => item.active).length}</strong><span>active calendars</span></div>
        <div className="clc-stat"><strong>{calendars.filter(item => item.kind === "Assessment").length}</strong><span>assessments</span></div>
        <div className="clc-stat"><strong>{calendars.filter(item => item.kind === "Reassessment").length}</strong><span>reassessments</span></div>
      </section>
      <div className="clc-toolbar">
        <label className="clc-search"><Search size={15} /><input className="clc-field" placeholder="Search calendars or hosts" aria-label="Search calendars" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <select className="clc-field" aria-label="Filter appointment type" value={kindFilter} onChange={event => setKindFilter(event.target.value)}><option>All types</option><option>Assessment</option><option>Reassessment</option><option>Custom</option></select>
        <select className="clc-field" aria-label="Filter calendar mode" value={modeFilter} onChange={event => setModeFilter(event.target.value)}><option>All calendars</option><option>Personal</option><option>Shared pool</option></select>
      </div>
      <section className="crm-card">
        <div className="clc-table-wrap"><table className="clc-table"><thead><tr><th>Calendar</th><th>Appointment type</th><th>Assignment</th><th>Host(s)</th><th>Service</th><th>Public link</th><th>Status</th><th aria-label="Actions" /></tr></thead>
          <tbody>{visible.map(record => {
            const people = record.hosts.map(id => snapshot?.hosts.find(host => host.id === id)?.name ?? id);
            const serviceName = snapshot?.services.find(service => service.id === record.service_id)?.name ?? record.service_id;
            return <tr key={record.id}>
              <td><div className="clc-name"><span className="clc-icon"><CalendarDays size={16} /></span><span><b>{record.name}</b><small>{record.kind} · {record.cage}</small></span></div></td>
              <td><span className="clc-tag">{record.kind}</span></td>
              <td><span className="clc-tag">{record.mode === "Shared pool" ? <Users size={13} /> : <UserRound size={13} />}{record.mode}</span></td>
              <td><div className="clc-person"><span className="clc-avatar" title={people.join(", ")}>{people.length > 1 ? people.length : initials(people[0] ?? "?")}</span><span>{record.mode === "Shared pool" ? `${people.length} available` : people[0] ?? "—"}</span></div></td>
              <td>{serviceName}<small className="clc-subline">{record.duration} min</small></td>
              <td><button className="clc-link-button" onClick={() => void copyBookingUrl(record.slug)}><Link2 size={13} /> Copy link</button></td>
              <td><span className={`clc-tag ${record.active ? "" : "off"}`}>{record.active ? "Active" : "Inactive"}</span></td>
              <td><div className="clc-row-actions"><button className="clc-icon-btn" aria-label={`Copy ${record.name} booking link`} title="Copy booking link" onClick={() => void copyBookingUrl(record.slug)}><ExternalLink size={14} /></button>{snapshot?.manage && <button className="clc-icon-btn" aria-label={`Edit ${record.name}`} title="Edit calendar" onClick={() => beginEdit(record)}><Settings2 size={15} /></button>}</div></td>
            </tr>;
          })}</tbody></table>
          {visible.length === 0 && <div className="clc-empty"><strong>{calendars.length ? "No matching calendars" : "No lead calendars yet"}</strong><p>{calendars.length ? "Adjust your filters or search terms." : snapshot?.manage ? "Create the first calendar after confirming service, host, and hours with your team." : "No calendars are available for this location."}</p>{calendars.length > 0 && <button className="crm-btn" onClick={() => { setQuery(""); setKindFilter("All types"); setModeFilter("All calendars"); }}>Clear filters</button>}</div>}
        </div>
        <div className="clc-foot"><span>Public links open without a membership login. Keep member class booking on its existing path.</span><span>{visible.length} of {calendars.length} calendars</span></div>
      </section>

      <div className="clc-head" style={{ marginTop: 27 }}>
        <div><div className="crm-eyebrow">FRONT DESK QUEUE</div><h1 style={{ fontSize: 27 }}>Appointments</h1><p>Review visits, record outcomes, cancel, or open the lead thread.</p></div>
        <select className="clc-field" style={{ width: "auto", minWidth: 150 }} aria-label="Filter appointments" value={appointmentFilter} onChange={event => setAppointmentFilter(event.target.value)}><option value="upcoming">Upcoming</option><option value="past">Past / resolved</option><option value="all">All appointments</option></select>
      </div>
      {error && <div className="clc-alert" role="alert">{error}<button className="clc-link-button" onClick={() => setError("")}>Dismiss</button></div>}
      <section className="crm-card clc-section">
        {upcoming.length ? <div className="clc-appointments">{upcoming.map(appointment => <div key={appointment.id}><AppointmentRow appointment={appointment} timezone={snapshot?.timezone ?? ""} manageable={!!snapshot} busy={busy} onThread={() => appointment.thread_id && onOpenThread(appointment.thread_id)} onAction={(kind, status) => void updateAppointment(appointment, kind, status)} />{snapshot && <CRMAppointmentReschedule appointment={appointment} snapshot={snapshot} locationId={locationId} onSaved={setSnapshot}/>}</div>)}</div>
          : <div className="clc-empty"><strong>No appointments in this view</strong><p>New public lead bookings will appear here when the calendar service is connected.</p></div>}
      </section>
    </> : draft && <Editor
      draft={draft} snapshot={snapshot!} busy={busy} error={error} onBack={() => { setScreen("directory"); setDraft(null); setError(""); }}
      onPatch={patch} onDay={patchDay} onException={patchException} onAddException={() => patch({ exceptions: [...draft.exceptions, { date: "", host_id: "", windows: [] }] })}
      onRemoveException={index => patch({ exceptions: draft.exceptions.filter((_, i) => i !== index) })}
      onSave={() => void saveCalendar()}
    />}
    {toast && <div className="clc-toast" role="status">{toast}</div>}
  </div>;
}

function AppointmentRow({ appointment, timezone, manageable, busy, onThread, onAction }: {
  appointment: CalendarAppointment; timezone: string; manageable: boolean; busy: boolean;
  onThread: () => void; onAction: (kind: "outcome" | "cancel", status: "completed" | "no_show" | "cancelled") => void;
}) {
  const status = appointment.status.toLowerCase();
  const pending = !["completed", "no_show", "cancelled"].includes(status);
  const outcomeReady = new Date(appointment.starts_at).getTime() <= Date.now();
  return <article className="clc-appointment">
    <div><strong>{appointment.parent || "Lead"} · {appointment.athlete || "Athlete"}</strong><small>{appointment.calendar_name} · {dateTime(appointment.starts_at, timezone)}</small></div>
    <div><strong>{appointment.host || "Host not assigned"}</strong><small><span className={`clc-tag ${pending ? "" : "off"}`}>{appointment.status}</span></small></div>
    <div className="clc-appointment-actions">
      {appointment.thread_id && <button className="crm-btn quiet" onClick={onThread}>Open thread</button>}
      {manageable && pending && <>
        {outcomeReady && <><button className="crm-btn" disabled={busy} onClick={() => onAction("outcome", "completed")}>Complete</button>
          <button className="crm-btn" disabled={busy} onClick={() => onAction("outcome", "no_show")}>No-show</button></>}
        <button className="crm-btn warn" disabled={busy} onClick={() => { if (window.confirm(`Cancel ${appointment.calendar_name} for ${appointment.parent || "this lead"}?`)) onAction("cancel", "cancelled"); }}>Cancel</button>
      </>}
    </div>
  </article>;
}

function Editor({ draft, snapshot, busy, error, onBack, onPatch, onDay, onException, onAddException, onRemoveException, onSave }: {
  draft: CalendarForm; snapshot: CalendarSnapshot; busy: boolean; error: string;
  onBack: () => void; onPatch: (updates: Partial<CalendarForm>) => void;
  onDay: (day: number, transform: (windows: CalendarWindow[]) => CalendarWindow[]) => void;
  onException: (index: number, updates: Partial<DraftException>) => void; onAddException: () => void; onRemoveException: (index: number) => void;
  onSave: () => void;
}) {
  const selectedService = snapshot.services.find(item => item.id === draft.service_id);
  const hostToggle = (id: string, checked: boolean) => {
    const hosts = checked ? [...draft.hosts, id] : draft.hosts.filter(host => host !== id);
    onPatch({ hosts: draft.mode === "Personal" ? hosts.slice(-1) : hosts });
  };
  const selectMode = (mode: LeadCalendar["mode"]) => onPatch({ mode, hosts: mode === "Personal" ? draft.hosts.slice(0, 1) : draft.hosts });
  return <>
    <div className="clc-editor-top"><button className="clc-back" onClick={onBack}><ArrowLeft size={15} /> All calendars</button><span>{draft.id ? "Edit calendar" : "New calendar"} · changes are saved to the staging calendar service</span></div>
    <div className="clc-head"><div><div className="crm-eyebrow">CALENDAR SETTINGS</div><h1>{draft.name || "New calendar"}</h1><p>Set the service, cage, hosts, booking rules, and exact operating windows.</p></div><div className="clc-actions"><button className="crm-btn quiet" onClick={onBack}>Discard</button><button className="crm-btn gold" disabled={busy} onClick={onSave}><Check size={15} />{busy ? "Saving…" : "Save calendar"}</button></div></div>
    {error && <div className="clc-alert" role="alert">{error}</div>}
    <div className="clc-editor-grid">
      <Section step="01" title="Appointment setup" description="The service determines the booked duration.">
        <div className="clc-form-grid">
          <Field label="Calendar name"><input className="clc-field" value={draft.name} onChange={event => onPatch({ name: event.target.value })} placeholder="Name this calendar" /></Field>
          <Field label="Appointment type"><select className="clc-field" value={draft.kind} onChange={event => onPatch({ kind: event.target.value as LeadCalendar["kind"] })}><option>Assessment</option><option>Reassessment</option><option>Custom</option></select></Field>
          <Field label="Public slug" hint={draft.id ? "This link stays fixed so existing management links keep working." : "The shareable path segment."}><input className="clc-field" readOnly={!!draft.id} value={draft.slug} onChange={event => onPatch({ slug: event.target.value.toLowerCase() })} placeholder="e.g. hitting-assessment" /></Field>
          <Field label="Service"><select className="clc-field" value={draft.service_id} onChange={event => { const service = snapshot.services.find(item => item.id === event.target.value); onPatch({ service_id: event.target.value, duration: service ? String(service.duration) : "" }); }}><option value="">Select a service</option>{snapshot.services.map(service => <option key={service.id} value={service.id}>{service.name} · {service.duration} min</option>)}</select></Field>
          <Field label="Duration (minutes)" hint={selectedService ? `Must match ${selectedService.name}: ${selectedService.duration} minutes.` : "Select the service first."}><input className="clc-field" type="number" min="1" step="1" value={draft.duration} readOnly={!!selectedService} onChange={event => onPatch({ duration: event.target.value })} placeholder="Required" /></Field>
          <Field label="Cage / resource"><select className="clc-field" value={draft.cage} onChange={event => onPatch({ cage: event.target.value })}><option value="">Select a cage</option>{snapshot.resources.map(resource => <option key={resource.cage} value={resource.cage}>{resource.cage}</option>)}</select></Field>
          <Field label="Description for families" className="full"><textarea className="clc-field" rows={3} value={draft.description} onChange={event => onPatch({ description: event.target.value })} placeholder="What should a family expect at this visit?" /></Field>
          <div className="clc-control full"><span>Host assignment</span><div className="clc-mode">{(["Personal", "Shared pool"] as const).map(mode => <button type="button" key={mode} className={draft.mode === mode ? "selected" : ""} onClick={() => selectMode(mode)}>{mode === "Personal" ? <UserRound size={14} /> : <Users size={14} />}{mode}</button>)}</div><small>Personal calendars have exactly one host. Shared calendars assign one available host to a booking.</small></div>
          <div className="clc-control full"><span>{draft.mode === "Personal" ? "Calendar host" : "Available hosts"}</span><div className="clc-checkbox-list">{snapshot.hosts.map(host => <label key={host.id}><input type={draft.mode === "Personal" ? "radio" : "checkbox"} name="calendar-host" checked={draft.hosts.includes(host.id)} onChange={event => hostToggle(host.id, event.target.checked)} /><span className="clc-avatar">{initials(host.name)}</span>{host.name}</label>)}</div></div>
          <Field label="Timezone"><select className="clc-field" value={draft.timezone} onChange={event => onPatch({ timezone: event.target.value })}><option value="">Select a timezone</option>{Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone").map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>) : ["America/Chicago", "America/Denver", "America/New_York", "America/Los_Angeles"].map(zone => <option key={zone}>{zone}</option>)}</select></Field>
          <Field label="Calendar status"><select className="clc-field" value={draft.active ? "active" : "inactive"} onChange={event => onPatch({ active: event.target.value === "active" })}><option value="active">Active</option><option value="inactive">Inactive</option></select></Field>
        </div>
      </Section>
      <Section step="02" title="Booking rules" description="Required values are intentionally left blank for a new calendar.">
        <div className="clc-form-grid">
          <Field label="Buffer before · minutes"><input className="clc-field" type="number" min="0" step="1" value={draft.before} onChange={event => onPatch({ before: event.target.value })} placeholder="Required" /></Field>
          <Field label="Buffer after · minutes"><input className="clc-field" type="number" min="0" step="1" value={draft.after} onChange={event => onPatch({ after: event.target.value })} placeholder="Required" /></Field>
          <Field label="Minimum notice · hours"><input className="clc-field" type="number" min="0" step="1" value={draft.notice} onChange={event => onPatch({ notice: event.target.value })} placeholder="Required" /></Field>
          <Field label="Booking horizon · days"><input className="clc-field" type="number" min="0" step="1" value={draft.horizon} onChange={event => onPatch({ horizon: event.target.value })} placeholder="Required" /></Field>
          <div className="clc-alert clc-ok" style={{ gridColumn: "1/-1", margin: "3px 0 0" }}><Clock3 size={15} /><span>Times are evaluated in the calendar timezone. Public booking presents selectable display timezones without changing the underlying appointment instant.</span></div>
        </div>
      </Section>
    </div>
    <Section step="03" title="Weekly availability" description="An empty day is closed. Add only the hours the front desk has confirmed.">
      <div className="clc-week">{dayNames.map((name, day) => {
        const plan = draft.weekly.find(item => item.day === day) ?? { day, windows: [] };
        return <div className="clc-day" key={day}><div className="clc-day-check"><CalendarDays size={14} /><strong>{name}</strong></div><div className="clc-windows">
          {plan.windows.length ? plan.windows.map((window, index) => <div className="clc-window" key={`${day}-${index}`}><input aria-label={`${name} start time`} className="clc-field" type="time" value={window.start} onChange={event => onDay(day, list => list.map((item, i) => i === index ? { ...item, start: event.target.value } : item))} /><span>to</span><input aria-label={`${name} end time`} className="clc-field" type="time" value={window.end} onChange={event => onDay(day, list => list.map((item, i) => i === index ? { ...item, end: event.target.value } : item))} /><button className="clc-remove" aria-label={`Remove ${name} window`} onClick={() => onDay(day, list => list.filter((_, i) => i !== index))}><X size={14} /></button></div>) : <small className="clc-muted">Closed</small>}
          <button className="clc-add" onClick={() => onDay(day, list => [...list, { start: "", end: "" }])}><Plus size={13} /> Add hours</button>
        </div></div>;
      })}</div>
    </Section>
    <Section step="04" title="Dated exceptions" description="An empty exception window list closes the date. A host can optionally receive a date-specific override.">
      <div className="clc-actions" style={{ marginBottom: 8 }}><button className="crm-btn" onClick={onAddException}><Plus size={14} /> Add dated exception</button></div>
      {draft.exceptions.map((exception, index) => <div className="clc-exception" key={`${exception.date}-${index}`}>
        <input className="clc-field" aria-label="Exception date" type="date" value={exception.date} onChange={event => onException(index, { date: event.target.value })} />
        <select className="clc-field" aria-label="Exception host override" value={exception.host_id} onChange={event => onException(index, { host_id: event.target.value })}><option value="">All calendar hosts</option>{draft.hosts.map(id => <option key={id} value={id}>{snapshot.hosts.find(host => host.id === id)?.name ?? id}</option>)}</select>
        <div className="clc-windows">{exception.windows.length ? exception.windows.map((window, windowIndex) => <div className="clc-window" key={windowIndex}><input className="clc-field" type="time" aria-label={`Exception ${index + 1} start time`} value={window.start} onChange={event => onException(index, { windows: exception.windows.map((item, i) => i === windowIndex ? { ...item, start: event.target.value } : item) })} /><span>to</span><input className="clc-field" type="time" aria-label={`Exception ${index + 1} end time`} value={window.end} onChange={event => onException(index, { windows: exception.windows.map((item, i) => i === windowIndex ? { ...item, end: event.target.value } : item) })} /><button className="clc-remove" aria-label="Remove exception window" onClick={() => onException(index, { windows: exception.windows.filter((_, i) => i !== windowIndex) })}><X size={14} /></button></div>) : <small className="clc-muted">Closed on this date</small>}<button className="clc-add" onClick={() => onException(index, { windows: [...exception.windows, { start: "", end: "" }] })}><Plus size={13} /> Add hours</button></div>
        <button className="clc-remove" aria-label="Remove dated exception" onClick={() => onRemoveException(index)}><X size={14} /></button>
      </div>)}
      {!draft.exceptions.length && <div className="clc-empty">No dated exceptions. Add one only when hours differ from the weekly pattern.</div>}
    </Section>
    <div className="clc-actions" style={{ justifyContent: "flex-end", margin: "4px 0 24px" }}><button className="crm-btn quiet" onClick={onBack}>Discard</button><button className="crm-btn gold" disabled={busy} onClick={onSave}><Check size={15} />{busy ? "Saving…" : "Save calendar"}</button></div>
  </>;
}
