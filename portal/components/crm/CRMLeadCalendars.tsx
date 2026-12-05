"use client";

import { EmptyState } from "@/components/ui/EmptyState";
import { Loader } from "@/components/ui/Loader";
import { StatTile } from "@/components/ui/StatTile";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ExternalLink, Link2, Plus, Search, Settings2, Users, UserRound } from "lucide-react";
import type { CalendarAppointment, CalendarSnapshot, LeadCalendar } from "../../lib/crm/calendar-types";
import type { FacilityLabels } from "../../lib/labels";
import "./crm-lead-calendars.css";
import CRMAppointmentReschedule from "./CRMAppointmentReschedule";
import CRMCalendarEditor from "./CRMCalendarEditor";
import { EvaluationServiceSettings } from "./EvaluationServiceSettings";
import {
  blankCalendar, calendarToForm, calendarDetailsErrors, calendarHoursErrors, calendarLinkErrors,
  calendarPayload, calendarDraftKey, readCalendarDraft, type CalendarForm,
} from "../../lib/crm/calendar-form";

type CalendarWords = Pick<FacilityLabels, "staff" | "room" | "rooms" | "consultation">;
type Props = {
  locationId: string;
  onOpenThread: (id: string) => void;
  live?: boolean;
  /** Front Desk Calendar hub. Drops the inner page title and uses Clubhouse controls. */
  embedded?: boolean;
  labels?: CalendarWords;
};
type ActionTone = "primary" | "secondary" | "ghost" | "danger";

function toneClass(embedded: boolean, tone: ActionTone) {
  if (!embedded) {
    if (tone === "primary") return "crm-btn gold";
    if (tone === "ghost") return "crm-btn quiet";
    if (tone === "danger") return "crm-btn warn";
    return "crm-btn";
  }
  const variant = tone === "primary" ? "primary" : tone === "danger" ? "danger" : tone === "ghost" ? "ghost" : "secondary";
  return `ui-btn ui-btn--${variant} ui-btn--sm`;
}
type Screen = "directory" | "editor";
const initials = (name: string) => name.trim().split(/\s+/).map(part => part[0] ?? "").join("").slice(0, 2).toUpperCase();
const dateTime = (value: string, timezone: string) => new Intl.DateTimeFormat(undefined, { timeZone: timezone || undefined, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));

function apiMessage(body: unknown, fallback: string) {
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error;
  return fallback;
}

export default function CRMLeadCalendars({ locationId, onOpenThread, live = false, embedded = false, labels }: Props) {
  const calendarUrl = (location: string) => {
    const params = new URLSearchParams({ location_id: location });
    if (!live) params.set('preview', '1');
    return `/api/crm/calendars?${params}`;
  };
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [screen, setScreen] = useState<Screen>("directory");
  const [draft, setDraft] = useState<CalendarForm | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("All types");
  const [modeFilter, setModeFilter] = useState("All calendars");
  const [appointmentFilter, setAppointmentFilter] = useState("upcoming");
  const [savedDraft, setSavedDraft] = useState<CalendarForm | null>(null);
  const [draftError, setDraftError] = useState("");
  const [resumedDraft, setResumedDraft] = useState(false);
  const [editorSession, setEditorSession] = useState(0);
  const loadVersion = useRef(0);
  const draftKey = snapshot?.viewer_id ? calendarDraftKey(snapshot.viewer_id, locationId) : null;

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true); setLoadError("");
    try {
      const params = new URLSearchParams({ location_id: locationId });
      if (!live) params.set("preview", "1");
      const response = await fetch(`/api/crm/calendars?${params}`, { credentials: "include", cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiMessage(body, `Calendar service unavailable (${response.status}).`));
      if (!body?.snapshot || !Array.isArray(body.snapshot.calendars)) throw new Error("Calendar service returned an unexpected response.");
      if (version === loadVersion.current) setSnapshot(body.snapshot as CalendarSnapshot);
    } catch (cause) {
      if (version === loadVersion.current) setLoadError(cause instanceof Error ? cause.message : "Could not load calendars. Retry the request.");
    } finally { if (version === loadVersion.current) setLoading(false); }
  }, [locationId, live]);
  useEffect(() => {
    setSnapshot(null); setDraft(null); setScreen("directory"); setError(""); setBusy(false);
    void load();
    return () => { loadVersion.current++; };
  }, [load]);
  useEffect(() => {
    setSavedDraft(null); setDraftError("");
    if (!draftKey) return;
    try { setSavedDraft(readCalendarDraft(window.sessionStorage.getItem(draftKey))); }
    catch (cause) { setDraftError(cause instanceof Error ? cause.message : "Draft storage is unavailable in this browser."); }
  }, [draftKey]);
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
    if (!snapshot?.manage) return;
    setDraft(blankCalendar(snapshot.timezone)); setResumedDraft(false); setEditorSession(n => n + 1); setError(""); setScreen("editor");
  };
  const beginEdit = (record: LeadCalendar) => {
    setDraft(calendarToForm(record)); setResumedDraft(false); setEditorSession(n => n + 1); setError(""); setScreen("editor");
  };
  const patch = (updates: Partial<CalendarForm>) => setDraft(current => current ? { ...current, ...updates } : current);
  const leaveEditor = () => { setScreen("directory"); setDraft(null); setError(""); };
  const removeSavedDraft = () => {
    if (!draftKey) return;
    try { window.sessionStorage.removeItem(draftKey); setSavedDraft(null); setDraftError(""); }
    catch { setDraftError("The draft could not be removed from this browser tab."); }
  };
  const saveDraft = () => {
    if (!draft || !draftKey) return false;
    try {
      window.sessionStorage.setItem(draftKey, JSON.stringify(draft));
      setSavedDraft(structuredClone(draft)); setDraftError(""); leaveEditor(); setToast("Draft saved in this browser tab."); return true;
    } catch { setError("Draft storage is unavailable. Your changes are still on this screen; keep editing or discard them explicitly."); return false; }
  };

  const saveCalendar = async (): Promise<LeadCalendar | null> => {
    if (!draft || !snapshot) return null;
    const validation = { ...calendarDetailsErrors(draft, snapshot), ...calendarHoursErrors(draft), ...calendarLinkErrors(draft) };
    if (Object.keys(validation).length) { setError(Object.values(validation)[0]); return null; }
    const calendar = calendarPayload(draft);
    const version = loadVersion.current;
    setBusy(true); setError("");
    try {
      const response = await fetch(calendarUrl(locationId), {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind: "save", calendar } })
      });
      const body = await response.json().catch(() => null);
      if (version !== loadVersion.current) return null;
      if (!response.ok) throw new Error(apiMessage(body, `Could not save calendar (${response.status}).`));
      const next = (body?.snapshot ?? body) as CalendarSnapshot;
      if (!next || !Array.isArray(next.calendars)) throw new Error("Calendar service returned an unexpected save response.");
      const saved = next.calendars.find(record => record.slug === calendar.slug);
      if (!saved) throw new Error("Save response did not include this calendar. Your changes are still on this screen.");
      setSnapshot(next); if (resumedDraft) removeSavedDraft(); setToast("Calendar settings saved."); return saved;
    } catch (cause) { if (version === loadVersion.current) setError(cause instanceof Error ? cause.message : "Calendar save failed. Your changes are still on this screen."); return null; }
    finally { if (version === loadVersion.current) setBusy(false); }
  };

  const updateAppointment = async (appointment: CalendarAppointment, kind: "outcome" | "cancel", status: "completed" | "no_show" | "cancelled") => {
    if (!snapshot) return;
    const version = loadVersion.current;
    setBusy(true); setError("");
    try {
      const response = await fetch(calendarUrl(locationId), {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: { kind, id: appointment.id, status } })
      });
      const body = await response.json().catch(() => null);
      if (version !== loadVersion.current) return;
      if (!response.ok) throw new Error(apiMessage(body, `Appointment update failed (${response.status}).`));
      const next = (body?.snapshot ?? body) as CalendarSnapshot;
      if (!next || !Array.isArray(next.appointments)) throw new Error("Calendar service returned an unexpected appointment response.");
      setSnapshot(next); setToast(status === "cancelled" ? "Appointment cancelled." : `Appointment marked ${status === "no_show" ? "no-show" : "completed"}.`);
    } catch (cause) { if (version === loadVersion.current) setError(cause instanceof Error ? cause.message : "Appointment update failed. Retry when the service is available."); }
    finally { if (version === loadVersion.current) setBusy(false); }
  };
  const copyBookingUrl = async (slug: string) => {
    const url = `${window.location.origin}/book-lead/${encodeURIComponent(slug)}`;
    try { await navigator.clipboard.writeText(url); setToast("Booking link copied."); }
    catch { window.prompt("Copy this booking link", url); }
  };

  const hub = embedded;
  const rootClass = hub ? "clc clc--hub" : "clc";
  const staffLower = (labels?.staff ?? "staff").toLowerCase();
  const cardClass = hub ? "ui-card ui-card--solid" : "crm-card";
  const fieldClass = hub ? "ui-input" : "clc-field";
  const tagClass = (off = false) => hub ? `ui-badge ui-badge--pill ${off ? "ui-badge--neutral" : "ui-badge--accent"}` : `clc-tag${off ? " off" : ""}`;
  const iconClass = hub ? "ui-iconbtn ui-iconbtn--sm ui-iconbtn--secondary" : "clc-icon-btn";
  const clearFilters = () => { setQuery(""); setKindFilter("All types"); setModeFilter("All calendars"); };
  const emptyCopy = calendars.length ? "Adjust your filters or search terms." : snapshot?.manage ? "Create the first calendar after confirming service, host, and hours with your team." : "No calendars are available for this location.";

  if (loading && !snapshot) return <div className={rootClass}><Loader label="Loading calendars" /></div>;
  if (loadError && !snapshot) return <div className={rootClass}><div className="crm-error"><strong>Calendars could not be loaded</strong><p>{loadError}</p><button className={toneClass(hub, "secondary")} onClick={() => void load()}>Retry</button></div></div>;

  return <div className={rootClass}>
    {screen === "directory" ? <>
      <div className="clc-head">
        {hub ? (
          <div>
            <h2 className="st-section-title">Lead calendars</h2>
            <p className="ui-helper">Visits, {staffLower} availability, and upcoming bookings in one place.</p>
          </div>
        ) : (
          <div><div className="crm-eyebrow">LEAD SCHEDULING · CALENDARS</div><h1>Lead calendars</h1><p>One clear workspace for assessments, coaches, availability, and upcoming visits.</p></div>
        )}
        <div className="clc-actions">
          <button className={toneClass(hub, "ghost")} onClick={() => void load()} disabled={loading}>Refresh</button>
          {snapshot?.manage && <button className={toneClass(hub, "primary")} onClick={beginCreate}><Plus size={15} /> {hub ? "Add calendar" : "New calendar"}</button>}
        </div>
      </div>
      {loadError && <div className="clc-alert" role="alert">{loadError}<button className="clc-link-button" onClick={() => void load()}>Retry</button></div>}
      {snapshot?.manage && (savedDraft || draftError) && <div className="clc-alert clc-ok" role="status"><div><strong>{draftError ? "Saved draft needs attention" : `Continue setting up ${savedDraft?.name || "your calendar"}`}</strong><p>{draftError || "Saved only in this browser tab, for your sign-in and this location. Not active or published."}</p></div>
        {savedDraft && <button className={toneClass(hub, "secondary")} onClick={() => { setDraft(structuredClone(savedDraft)); setResumedDraft(true); setEditorSession(n => n + 1); setError(""); setScreen("editor"); }}>Resume setup</button>}
        <button className={toneClass(hub, "ghost")} onClick={() => { if (window.confirm("Discard the saved draft in this tab? Published calendars will not change.")) removeSavedDraft(); }}>Discard saved draft</button>
      </div>}
      {hub ? (
        <>
          <section className="ui-card ui-card--solid ui-card-pad-md cal-hub-intro">
            <span className="clc-summary-mark" aria-hidden="true"><CalendarDays size={17} /></span>
            <div>
              <h3 className="ui-card-title">Appointments built for your front desk</h3>
              <p className="ui-card-subtitle">Personal books one {staffLower}; a shared pool assigns one available host.</p>
            </div>
          </section>
          <div className="cal-hub-stat-grid">
            <StatTile label="Active calendars" value={calendars.filter(item => item.active).length} />
            <StatTile label="Assessments" value={calendars.filter(item => item.kind === "Assessment").length} />
            <StatTile label="Reassessments" value={calendars.filter(item => item.kind === "Reassessment").length} />
          </div>
        </>
      ) : (
        <section className="crm-card clc-summary">
          <div className="clc-summary-lead"><span className="clc-summary-mark"><CalendarDays size={17} /></span><span><b>Appointments built for your front desk</b><small>Personal books one coach; a shared pool assigns one available host.</small></span></div>
          <div className="clc-stat"><strong>{calendars.filter(item => item.active).length}</strong><span>active calendars</span></div>
          <div className="clc-stat"><strong>{calendars.filter(item => item.kind === "Assessment").length}</strong><span>assessments</span></div>
          <div className="clc-stat"><strong>{calendars.filter(item => item.kind === "Reassessment").length}</strong><span>reassessments</span></div>
        </section>
      )}
      {snapshot?.manage && <EvaluationServiceSettings locationId={locationId} embedded={hub} />}
      <div className="clc-toolbar">
        {hub ? (
          <label className="ui-field clc-search">
            <span className="ui-label">Search</span>
            <span className="cal-hub-search"><Search size={15} /><input className="ui-input" placeholder="Search calendars or hosts" aria-label="Search calendars" value={query} onChange={event => setQuery(event.target.value)} /></span>
          </label>
        ) : (
          <label className="clc-search"><Search size={15} /><input className="clc-field" placeholder="Search calendars or hosts" aria-label="Search calendars" value={query} onChange={event => setQuery(event.target.value)} /></label>
        )}
        {hub ? (
          <label className="ui-field">
            <span className="ui-label">Type</span>
            <select className="ui-input" aria-label="Filter appointment type" value={kindFilter} onChange={event => setKindFilter(event.target.value)}><option>All types</option><option>Assessment</option><option>Reassessment</option><option>Custom</option></select>
          </label>
        ) : (
          <select className="clc-field" aria-label="Filter appointment type" value={kindFilter} onChange={event => setKindFilter(event.target.value)}><option>All types</option><option>Assessment</option><option>Reassessment</option><option>Custom</option></select>
        )}
        {hub ? (
          <label className="ui-field">
            <span className="ui-label">Calendar</span>
            <select className="ui-input" aria-label="Filter calendar mode" value={modeFilter} onChange={event => setModeFilter(event.target.value)}><option>All calendars</option><option>Personal</option><option>Shared pool</option></select>
          </label>
        ) : (
          <select className="clc-field" aria-label="Filter calendar mode" value={modeFilter} onChange={event => setModeFilter(event.target.value)}><option>All calendars</option><option>Personal</option><option>Shared pool</option></select>
        )}
      </div>
      <section className={cardClass}>
        <div className="clc-table-wrap"><table className="clc-table"><thead><tr><th>Calendar</th><th>Appointment type</th><th>Assignment</th><th>Host(s)</th><th>Service</th><th>Public link</th><th>Status</th><th aria-label="Actions" /></tr></thead>
          <tbody>{visible.map(record => {
            const people = record.hosts.map(id => snapshot?.hosts.find(host => host.id === id)?.name ?? id);
            const serviceName = snapshot?.services.find(service => service.id === record.service_id)?.name ?? record.service_id;
            return <tr key={record.id}>
              <td><div className="clc-name"><span className="clc-icon"><CalendarDays size={16} /></span><span><b>{record.name}</b><small>{record.kind} · {record.cage}</small></span></div></td>
              <td><span className={tagClass()}>{record.kind}</span></td>
              <td><span className={tagClass()}>{record.mode === "Shared pool" ? <Users size={13} /> : <UserRound size={13} />}{record.mode}</span></td>
              <td><div className="clc-person"><span className="clc-avatar" title={people.join(", ")}>{people.length > 1 ? people.length : initials(people[0] ?? "?")}</span><span>{record.mode === "Shared pool" ? `${people.length} available` : people[0] ?? "—"}</span></div></td>
              <td>{serviceName}<small className="clc-subline">{record.duration} min</small></td>
              <td><button className={hub ? "ui-btn ui-btn--ghost ui-btn--sm" : "clc-link-button"} onClick={() => void copyBookingUrl(record.slug)}><Link2 size={13} /> Copy link</button></td>
              <td><span className={tagClass(!record.active)}>{record.active ? "Active" : "Inactive"}</span></td>
              <td><div className="clc-row-actions"><a className={iconClass} aria-label={`Preview ${record.name} booking page`} title="Preview booking page" href={`/book-lead/${encodeURIComponent(record.slug)}`} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /></a>{snapshot?.manage && <button className={iconClass} aria-label={`Edit ${record.name}`} title="Edit calendar" onClick={() => beginEdit(record)}><Settings2 size={15} /></button>}</div></td>
            </tr>;
          })}</tbody></table>
          {visible.length === 0 && (hub ? (
            <EmptyState icon={<CalendarDays size={18} />} title={calendars.length ? "No matching calendars" : "No lead calendars yet"} action={calendars.length > 0 ? <button type="button" className={toneClass(true, "secondary")} onClick={clearFilters}>Clear filters</button> : snapshot?.manage ? <button type="button" className="ui-btn ui-btn--primary ui-btn--md" onClick={beginCreate}><Plus size={15} /> Add calendar</button> : undefined}>{emptyCopy}</EmptyState>
          ) : (
            <div className="clc-empty"><strong>{calendars.length ? "No matching calendars" : "No lead calendars yet"}</strong><p>{emptyCopy}</p>{calendars.length > 0 && <button className="crm-btn" onClick={clearFilters}>Clear filters</button>}</div>
          ))}
        </div>
        <div className="clc-foot"><span>Public links open without a membership login. Keep member class booking on its existing path.</span><span>{visible.length} of {calendars.length} calendars</span></div>
      </section>

      <div className="clc-head" style={hub ? undefined : { marginTop: 27 }}>
        {hub ? (
          <div>
            <h2 className="st-section-title">Appointments</h2>
            <p className="ui-helper">Review visits, record outcomes, cancel, or open the lead thread.</p>
          </div>
        ) : (
          <div><div className="crm-eyebrow">FRONT DESK QUEUE</div><h1 style={{ fontSize: 27 }}>Appointments</h1><p>Review visits, record outcomes, cancel, or open the lead thread.</p></div>
        )}
        {hub ? (
          <label className="ui-field">
            <span className="ui-label">Show</span>
            <select className={fieldClass} aria-label="Filter appointments" value={appointmentFilter} onChange={event => setAppointmentFilter(event.target.value)}><option value="upcoming">Upcoming</option><option value="past">Past / resolved</option><option value="all">All appointments</option></select>
          </label>
        ) : (
          <select className="clc-field" style={{ width: "auto", minWidth: 150 }} aria-label="Filter appointments" value={appointmentFilter} onChange={event => setAppointmentFilter(event.target.value)}><option value="upcoming">Upcoming</option><option value="past">Past / resolved</option><option value="all">All appointments</option></select>
        )}
      </div>
      {error && <div className="clc-alert" role="alert">{error}<button className="clc-link-button" onClick={() => setError("")}>Dismiss</button></div>}
      <section className={`${cardClass} clc-section`}>
        {upcoming.length ? <div className="clc-appointments">{upcoming.map(appointment => <div key={appointment.id}><AppointmentRow embedded={hub} appointment={appointment} timezone={snapshot?.timezone ?? ""} manageable={!!snapshot} busy={busy} onThread={() => appointment.thread_id && onOpenThread(appointment.thread_id)} onAction={(kind, status) => void updateAppointment(appointment, kind, status)} />{snapshot && <CRMAppointmentReschedule appointment={appointment} snapshot={snapshot} locationId={locationId} live={live} onSaved={setSnapshot}/>}</div>)}</div>
          : hub ? <EmptyState plain title="No appointments in this view">New public lead bookings will appear here when the calendar service is connected.</EmptyState> : <div className="clc-empty"><strong>No appointments in this view</strong><p>New public lead bookings will appear here when the calendar service is connected.</p></div>}
      </section>
    </> : draft && snapshot && <CRMCalendarEditor key={editorSession}
      form={draft} snapshot={snapshot} busy={busy} error={error} onPatch={patch}
      onExit={leaveEditor} onSaveDraft={saveDraft} onSave={saveCalendar} onCopy={copyBookingUrl} onCreate={beginCreate}
      embedded={hub} labels={labels}
    />}
    {toast && <div className="clc-toast" role="status">{toast}</div>}
  </div>;
}

function AppointmentRow({ appointment, timezone, manageable, busy, onThread, onAction, embedded = false }: {
  appointment: CalendarAppointment; timezone: string; manageable: boolean; busy: boolean; embedded?: boolean;
  onThread: () => void; onAction: (kind: "outcome" | "cancel", status: "completed" | "no_show" | "cancelled") => void;
}) {
  const status = appointment.status.toLowerCase();
  const pending = !["completed", "no_show", "cancelled"].includes(status);
  const outcomeReady = new Date(appointment.starts_at).getTime() <= Date.now();
  const badge = embedded ? `ui-badge ui-badge--pill ${pending ? "ui-badge--accent" : "ui-badge--neutral"}` : `clc-tag ${pending ? "" : "off"}`;
  return <article className="clc-appointment">
    <div><strong>{appointment.parent || "Lead"} · {appointment.athlete || "Athlete"}</strong><small>{appointment.calendar_name} · {dateTime(appointment.starts_at, timezone)}</small></div>
    <div><strong>{appointment.host || "Host not assigned"}</strong><small><span className={badge}>{appointment.status}</span></small></div>
    <div className="clc-appointment-actions">
      {appointment.thread_id && <button className={toneClass(embedded, "ghost")} onClick={onThread}>Open thread</button>}
      {manageable && pending && <>
        {outcomeReady && <><button className={toneClass(embedded, "secondary")} disabled={busy} onClick={() => onAction("outcome", "completed")}>Complete</button>
          <button className={toneClass(embedded, "secondary")} disabled={busy} onClick={() => onAction("outcome", "no_show")}>No-show</button></>}
        <button className={toneClass(embedded, "danger")} disabled={busy} onClick={() => { if (window.confirm(`Cancel ${appointment.calendar_name} for ${appointment.parent || "this lead"}?`)) onAction("cancel", "cancelled"); }}>Cancel</button>
      </>}
    </div>
  </article>;
}
