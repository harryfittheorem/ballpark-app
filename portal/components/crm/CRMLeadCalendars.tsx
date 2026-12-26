"use client";

import { Drawer } from "@/components/ui/Modal";
import { Loader } from "@/components/ui/Loader";
import { Switch } from "@/components/ui/Switch";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ExternalLink, Link2, MoreHorizontal, Plus, Search, Settings2, Users, UserRound } from "lucide-react";
import { calendarKindLabel, type CalendarAppointment, type CalendarSnapshot, type LeadCalendar } from "../../lib/crm/calendar-types";
import type { FacilityLabels } from "../../lib/labels";
import "./crm-lead-calendars.css";
import CRMAppointmentReschedule from "./CRMAppointmentReschedule";
import CRMCalendarConnections from "./CRMCalendarConnections";
import CRMCalendarEditor from "./CRMCalendarEditor";
import { EvaluationServiceSettings } from "./EvaluationServiceSettings";
import {
  applyCalendarDefaults, blankCalendar, calendarToForm, calendarDetailsErrors, calendarHoursErrors, calendarLinkErrors,
  calendarPayload, calendarDraftKey, readCalendarDraft, type CalendarForm,
} from "../../lib/crm/calendar-form";

type CalendarWords = Pick<FacilityLabels, "staff" | "room" | "rooms" | "consultation">;
type Props = {
  locationId: string;
  onOpenThread: (id: string) => void;
  live?: boolean;
  /** Front Desk Calendar hub. A short list, type picker, and settings drawer. */
  embedded?: boolean;
  labels?: CalendarWords;
  locationSlot?: ReactNode;
  memberBookingPath?: string | null;
  staffHref?: string;
  onSaved?: () => void;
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
type Screen = "directory" | "type" | "editor" | "connections";
const initials = (name: string) => name.trim().split(/\s+/).map(part => part[0] ?? "").join("").slice(0, 2).toUpperCase();
const dateTime = (value: string, timezone: string) => new Intl.DateTimeFormat(undefined, { timeZone: timezone || undefined, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));

function apiMessage(body: unknown, fallback: string) {
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error;
  return fallback;
}

export default function CRMLeadCalendars({ locationId, onOpenThread, live = false, embedded = false, labels, locationSlot, memberBookingPath = null, staffHref, onSaved }: Props) {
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const loadVersion = useRef(0);
  const shownLocation = useRef(locationId);
  shownLocation.current = locationId;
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
  const visible = useMemo(() => calendars.filter(calendar => {
    const haystack = `${calendar.name} ${calendar.slug} ${calendar.kind} ${calendar.hosts.map(id => snapshot?.hosts.find(host => host.id === id)?.name ?? id).join(" ")}`.toLowerCase();
    const matchesQuery = haystack.includes(query.toLowerCase());
    if (embedded) return calendars.length <= 8 || matchesQuery;
    return matchesQuery && (kindFilter === "All types" || calendar.kind === kindFilter) && (modeFilter === "All calendars" || calendar.mode === modeFilter);
  }), [calendars, query, kindFilter, modeFilter, snapshot?.hosts, embedded]);
  const upcoming = useMemo(() => {
    return (snapshot?.appointments ?? []).filter(a => {
      const status = a.status.toLowerCase();
      return appointmentFilter === "all" || (appointmentFilter === "upcoming" ? !["cancelled", "completed", "no_show"].includes(status) : ["completed", "no_show", "cancelled"].includes(status));
    }).sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  }, [snapshot?.appointments, appointmentFilter]);

  const beginCreate = () => {
    if (!snapshot?.manage) return;
    setError(""); setResumedDraft(false);
    if (embedded) { setDraft(null); setScreen("type"); return; }
    setDraft(blankCalendar(snapshot.timezone)); setEditorSession(n => n + 1); setScreen("editor");
  };
  const chooseType = (mode: LeadCalendar["mode"]) => {
    if (!snapshot) return;
    setDraft({ ...blankCalendar(snapshot.timezone), mode });
    setResumedDraft(false); setEditorSession(n => n + 1); setError(""); setScreen("editor");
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
      setSavedDraft(structuredClone(draft)); setDraftError(""); leaveEditor(); setToast("Browser draft saved. Booking page not updated — open draft and click Save changes to publish."); return true;
    } catch { setError("Draft storage is unavailable. Your changes are still on this screen; keep editing or discard them explicitly."); return false; }
  };

  const persistCalendar = async (form: CalendarForm): Promise<LeadCalendar | null> => {
    if (!snapshot) return null;
    const prepared = applyCalendarDefaults(form, snapshot);
    const validation = { ...calendarDetailsErrors(form, snapshot), ...calendarHoursErrors(prepared), ...calendarLinkErrors(prepared) };
    if (Object.keys(validation).length) { setError(Object.values(validation)[0]); return null; }
    const calendar = calendarPayload(prepared);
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
      setSnapshot(next); if (resumedDraft) removeSavedDraft(); setToast("Calendar settings saved."); onSaved?.(); return saved;
    } catch (cause) { if (version === loadVersion.current) setError(cause instanceof Error ? cause.message : "Calendar save failed. Your changes are still on this screen."); return null; }
    finally { if (version === loadVersion.current) setBusy(false); }
  };
  const saveCalendar = () => draft ? persistCalendar(draft) : Promise.resolve(null);
  const toggleActive = async (record: LeadCalendar, active: boolean) => {
    const saved = await persistCalendar({ ...calendarToForm(record), active });
    if (saved) setToast(active ? `${saved.name} is active.` : `${saved.name} is inactive.`);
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
      setSnapshot(next); setToast(status === "cancelled" ? "Appointment cancelled." : `Appointment marked ${status === "no_show" ? "no-show" : "completed"}.`); onSaved?.();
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
  const staffWord = labels?.staff ?? "Staff";
  const staffLower = staffWord.toLowerCase();
  const oneStaff = staffLower === "staff" ? "One staff member" : `One ${staffLower}`;
  const cardClass = "crm-card";
  const tagClass = (off = false) => `clc-tag${off ? " off" : ""}`;
  const clearFilters = () => { setQuery(""); setKindFilter("All types"); setModeFilter("All calendars"); };
  const emptyCopy = calendars.length ? "Adjust your filters or search terms." : snapshot?.manage ? "Create the first calendar after confirming service, host, and hours with your team." : "No calendars are available for this location.";
  const copyMemberPath = async () => {
    if (!memberBookingPath) return;
    const url = memberBookingPath.startsWith("http") ? memberBookingPath : `${window.location.origin}${memberBookingPath}`;
    try { await navigator.clipboard.writeText(url); setCopiedPath(true); window.setTimeout(() => setCopiedPath(false), 2000); }
    catch { window.prompt("Copy this booking page link", url); }
  };
  const settingsDrawer = hub ? (
    <Drawer open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Settings" description="The public booking page and the visit this location offers.">
      <div className="cal-settings">
        <section>
          <h3 className="ui-section-label">Member booking page</h3>
          {memberBookingPath ? (
            <div className="st-link-box">
              <code>{memberBookingPath}</code>
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void copyMemberPath()}>{copiedPath ? "Copied" : "Copy"}</button>
              <a className="ui-btn ui-btn--ghost ui-btn--sm" href={memberBookingPath} target="_blank" rel="noopener noreferrer">Open</a>
            </div>
          ) : <p className="ui-helper">No public member link is configured for this account.</p>}
          <p className="ui-helper">Capacity, resources, and camps are in Settings.</p>
        </section>
        {snapshot?.manage && <EvaluationServiceSettings locationId={locationId} embedded />}
      </div>
    </Drawer>
  ) : null;
  const toolbar = hub ? (
    <div className="cal-hub-toolbar">
      <div className="cal-hub-toolbar-location">{locationSlot}</div>
      <div className="cal-hub-toolbar-actions">
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setSettingsOpen(true)}>Settings</button>
        {snapshot?.manage && <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={beginCreate}><Plus size={15} /> New calendar</button>}
      </div>
    </div>
  ) : null;

  if (loading && !snapshot) return <div className={rootClass}>{toolbar}{settingsDrawer}<Loader label="Loading calendars" /></div>;
  if (loadError && !snapshot) return <div className={rootClass}>{toolbar}{settingsDrawer}<div className="crm-error"><strong>Calendars could not be loaded</strong><p>{loadError}</p><button className={toneClass(hub, "secondary")} onClick={() => void load()}>Retry</button></div></div>;

  return <div className={rootClass}>
    {hub && screen === "type" && snapshot ? (
      <section className="cal-type-pick">
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => setScreen("directory")}>Back</button>
        <h2 className="st-section-title">New calendar</h2>
        <p className="ui-helper">Choose who this calendar books with. It stays inactive until you turn it on.</p>
        <div className="cal-type-grid">
          <button type="button" className="ui-card ui-card--interactive ui-card-pad-md cal-type-card" onClick={() => chooseType("Personal")}>
            <span className="clc-summary-mark" aria-hidden="true"><UserRound size={18} /></span>
            <strong>{oneStaff}</strong>
            <span>Families book this specific {staffLower}.</span>
          </button>
          <button type="button" className="ui-card ui-card--interactive ui-card-pad-md cal-type-card" onClick={() => chooseType("Shared pool")}>
            <span className="clc-summary-mark" aria-hidden="true"><Users size={18} /></span>
            <strong>Shared team (round robin)</strong>
            <span>One available {staffLower} from the team is assigned.</span>
          </button>
          <button type="button" className="ui-card ui-card--interactive ui-card-pad-md cal-type-card" onClick={() => chooseType("Calendar only")}>
            <span className="clc-summary-mark" aria-hidden="true"><CalendarDays size={18} /></span>
            <strong>Calendar only</strong>
            <span>Book the time and resource without assigning a coach.</span>
          </button>
        </div>
      </section>
    ) : hub && screen === "directory" ? <>
      {toolbar}
      {settingsDrawer}
      {loadError && <div className="clc-alert" role="alert">{loadError}<button className="clc-link-button" onClick={() => void load()}>Retry</button></div>}
      {snapshot?.manage && (savedDraft || draftError) && <div className="clc-alert clc-ok" role="status"><div><strong>{draftError ? "Saved draft needs attention" : `Continue setting up ${savedDraft?.name || "your calendar"}`}</strong><p>{draftError || "Saved only in this browser tab, for your sign-in and this location. Not active or published."}</p></div>
        {savedDraft && <button className={toneClass(true, "secondary")} onClick={() => { setDraft(structuredClone(savedDraft)); setResumedDraft(true); setEditorSession(n => n + 1); setError(""); setScreen("editor"); }}>Resume setup</button>}
        <button className={toneClass(true, "ghost")} onClick={() => { if (window.confirm("Discard the saved draft in this tab? Published calendars will not change.")) removeSavedDraft(); }}>Discard saved draft</button>
      </div>}
      {calendars.length > 8 && (
        <label className="cal-hub-search">
          <Search size={15} />
          <input className="ui-input" placeholder="Search calendars" aria-label="Search calendars" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
      )}
      {error && <div className="clc-alert" role="alert">{error}<button className="clc-link-button" onClick={() => setError("")}>Dismiss</button></div>}
      <section className="ui-card ui-card--solid">
        {visible.length === 0 ? (
          <div className="clc-empty cal-hub-empty">
            <p>{calendars.length ? "No matching calendars." : "No calendars yet."}</p>
            {calendars.length > 0 ? <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setQuery("")}>Clear search</button> : snapshot?.manage ? <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={beginCreate}><Plus size={15} /> New calendar</button> : null}
          </div>
        ) : (
          <div className="clc-table-wrap">
            <table className="clc-table clc-table--simple">
              <thead><tr><th>Name</th><th>Type</th><th>Books with</th><th>Active</th><th>Link</th><th aria-label="Actions" /></tr></thead>
              <tbody>{visible.map(record => {
                const people = record.hosts.map(id => snapshot?.hosts.find(host => host.id === id)?.name ?? id);
                return <tr key={record.id}>
                  <td><div className="clc-name"><span><b>{record.name}</b><small>{calendarKindLabel(record.kind)}</small></span></div></td>
                  <td><span className="ui-badge ui-badge--pill ui-badge--accent">{record.mode === "Calendar only" ? <><CalendarDays size={13} /> Calendar only</> : record.mode === "Shared pool" ? <><Users size={13} /> Shared pool</> : <><UserRound size={13} /> Personal</>}</span></td>
                  <td><div className="clc-person">{record.mode === "Calendar only" ? <span>No coach assigned</span> : record.mode === "Shared pool" ? <span>{people.length} available</span> : <><span className="clc-avatar" title={people[0] ?? ""}>{initials(people[0] ?? "?")}</span><span>{people[0] ?? "—"}</span></>}</div></td>
                  <td><Switch checked={record.active} disabled={!snapshot?.manage || busy} aria-label={`${record.active ? "Deactivate" : "Activate"} ${record.name}`} onCheckedChange={checked => void toggleActive(record, checked)} /></td>
                  <td><button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void copyBookingUrl(record.slug)}><Link2 size={13} /> Copy link</button></td>
                  <td><KebabMenu name={record.name} bookingHref={`/book-lead/${encodeURIComponent(record.slug)}`} onEdit={snapshot?.manage ? () => beginEdit(record) : undefined} onCopy={() => void copyBookingUrl(record.slug)} /></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        )}
      </section>
    </> : screen === "directory" ? <>
      <div className="clc-head">
        <div><div className="crm-eyebrow">CALENDARS</div><h1>Calendars</h1><p>One workspace for calendars, staff, availability, connections, and upcoming appointments.</p></div>
        <div className="clc-actions">
          <button className={toneClass(false, "secondary")} onClick={() => setScreen("connections")}><Link2 size={14} /> Connections</button>
          <button className={toneClass(false, "ghost")} onClick={() => void load()} disabled={loading}>Refresh</button>
          {snapshot?.manage && <button className={toneClass(false, "primary")} onClick={beginCreate}><Plus size={15} /> New calendar</button>}
        </div>
      </div>
      {loadError && <div className="clc-alert" role="alert">{loadError}<button className="clc-link-button" onClick={() => void load()}>Retry</button></div>}
      {snapshot?.manage && (savedDraft || draftError) && <div className="clc-alert clc-ok" role="status"><div><strong>{draftError ? "Saved draft needs attention" : `Continue setting up ${savedDraft?.name || "your calendar"}`}</strong><p>{draftError || "Saved only in this browser tab, for your sign-in and this location. Not active or published."}</p></div>
        {savedDraft && <button className={toneClass(false, "secondary")} onClick={() => { setDraft(structuredClone(savedDraft)); setResumedDraft(true); setEditorSession(n => n + 1); setError(""); setScreen("editor"); }}>Resume setup</button>}
        <button className={toneClass(false, "ghost")} onClick={() => { if (window.confirm("Discard the saved draft in this tab? Published calendars will not change.")) removeSavedDraft(); }}>Discard saved draft</button>
      </div>}
      <section className="crm-card clc-summary">
        <div className="clc-summary-lead"><span className="clc-summary-mark"><CalendarDays size={17} /></span><span><b>Appointments for your front desk</b><small>Calendar-only bookings reserve a time and resource without assigning a coach.</small></span></div>
        <div className="clc-stat"><strong>{calendars.filter(item => item.active).length}</strong><span>active calendars</span></div>
        <div className="clc-stat"><strong>{calendars.length}</strong><span>calendars</span></div>
      </section>
      {snapshot?.manage && <EvaluationServiceSettings locationId={locationId} />}
      <div className="clc-toolbar">
        <label className="clc-search"><Search size={15} /><input className="clc-field" placeholder="Search calendars or hosts" aria-label="Search calendars" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <select className="clc-field" aria-label="Filter appointment type" value={kindFilter} onChange={event => setKindFilter(event.target.value)}><option value="All types">All types</option><option value="Assessment">{calendarKindLabel("Assessment")}</option><option value="Reassessment">{calendarKindLabel("Reassessment")}</option><option value="Custom">{calendarKindLabel("Custom")}</option></select>
        <select className="clc-field" aria-label="Filter calendar mode" value={modeFilter} onChange={event => setModeFilter(event.target.value)}><option>All calendars</option><option>Calendar only</option><option>Personal</option><option>Shared pool</option></select>
      </div>
      <section className={cardClass}>
        <div className="clc-table-wrap"><table className="clc-table"><thead><tr><th>Calendar</th><th>Appointment type</th><th>Assignment</th><th>Host(s)</th><th>Service</th><th>Public link</th><th>Status</th><th aria-label="Actions" /></tr></thead>
          <tbody>{visible.map(record => {
            const people = record.hosts.map(id => snapshot?.hosts.find(host => host.id === id)?.name ?? id);
            const serviceName = snapshot?.services.find(service => service.id === record.service_id)?.name ?? record.service_id;
            return <tr key={record.id}>
              <td><div className="clc-name"><span className="clc-icon"><CalendarDays size={16} /></span><span><b>{record.name}</b><small>{calendarKindLabel(record.kind)}</small></span></div></td>
              <td><span className={tagClass()}>{calendarKindLabel(record.kind)}</span></td>
              <td><span className={tagClass()}>{record.mode === "Calendar only" ? <CalendarDays size={13} /> : record.mode === "Shared pool" ? <Users size={13} /> : <UserRound size={13} />}{record.mode}</span></td>
              <td><div className="clc-person">{record.mode === "Calendar only" ? <span>No coach assigned</span> : <><span className="clc-avatar" title={people.join(", ")}>{people.length > 1 ? people.length : initials(people[0] ?? "?")}</span><span>{record.mode === "Shared pool" ? `${people.length} available` : people[0] ?? "—"}</span></>}</div></td>
              <td>{serviceName}<small className="clc-subline">{record.duration} min</small></td>
              <td><button className="clc-link-button" onClick={() => void copyBookingUrl(record.slug)}><Link2 size={13} /> Copy link</button></td>
              <td><span className={tagClass(!record.active)}>{record.active ? "Active" : "Inactive"}</span></td>
              <td><div className="clc-row-actions"><a className="clc-icon-btn" aria-label={`Preview ${record.name} booking page`} title="Preview booking page" href={`/book-lead/${encodeURIComponent(record.slug)}`} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /></a>{snapshot?.manage && <button className="clc-icon-btn" aria-label={`Edit ${record.name}`} title="Edit calendar" onClick={() => beginEdit(record)}><Settings2 size={15} /></button>}</div></td>
            </tr>;
          })}</tbody></table>
          {visible.length === 0 && <div className="clc-empty"><strong>{calendars.length ? "No matching calendars" : "No lead calendars yet"}</strong><p>{emptyCopy}</p>{calendars.length > 0 && <button className="crm-btn" onClick={clearFilters}>Clear filters</button>}</div>}
        </div>
        <div className="clc-foot"><span>Public links open without a membership login. Keep member class booking on its existing path.</span><span>{visible.length} of {calendars.length} calendars</span></div>
      </section>
      <div className="clc-head" style={{ marginTop: 27 }}>
        <div><div className="crm-eyebrow">FRONT DESK QUEUE</div><h1 style={{ fontSize: 27 }}>Appointments</h1><p>Review visits, record outcomes, cancel, or open the lead thread.</p></div>
        <select className="clc-field" style={{ width: "auto", minWidth: 150 }} aria-label="Filter appointments" value={appointmentFilter} onChange={event => setAppointmentFilter(event.target.value)}><option value="upcoming">Upcoming</option><option value="past">Past / resolved</option><option value="all">All appointments</option></select>
      </div>
      {error && <div className="clc-alert" role="alert">{error}<button className="clc-link-button" onClick={() => setError("")}>Dismiss</button></div>}
      <section className={`${cardClass} clc-section`}>
        {upcoming.length ? <div className="clc-appointments">{upcoming.map(appointment => <div key={appointment.id}><AppointmentRow appointment={appointment} timezone={snapshot?.timezone ?? ""} manageable={!!snapshot} busy={busy} onThread={() => appointment.thread_id && onOpenThread(appointment.thread_id)} onAction={(kind, status) => void updateAppointment(appointment, kind, status)} /><CRMAppointmentReschedule key={locationId} appointment={appointment} locationId={locationId} live={live} onSaved={next => { if (shownLocation.current === locationId) setSnapshot(next); }}/></div>)}</div>
          : <div className="clc-empty"><strong>No appointments in this view</strong><p>New public lead bookings will appear here when the calendar service is connected.</p></div>}
      </section>
    </> : screen === "connections" ? (
      <section style={{ display: "grid", gap: 14 }}>
        <div className="clc-head">
          <div>
            <button type="button" className={toneClass(hub, "ghost")} onClick={() => setScreen("directory")} style={{ marginBottom: 8 }}>← Back to Calendars</button>
            <h1>Connections</h1>
            <p>Connect external calendars and video conferencing to sync appointments and avoid double bookings.</p>
          </div>
        </div>
        <CRMCalendarConnections locationId={locationId} />
      </section>
    ) : draft && snapshot && <CRMCalendarEditor key={editorSession}
      form={draft} snapshot={snapshot} busy={busy} error={error} onPatch={patch}
      onExit={leaveEditor} onSaveDraft={saveDraft} onSave={saveCalendar} onCopy={copyBookingUrl} onCreate={beginCreate}
      embedded={hub} labels={labels} staffHref={staffHref}
    />}
    {toast && <div className="clc-toast" role="status">{toast}</div>}
  </div>;
}

function KebabMenu({ name, bookingHref, onEdit, onCopy }: {
  name: string; bookingHref: string; onEdit?: () => void; onCopy: () => void;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  useEffect(() => {
    if (!open) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 6, left: Math.max(8, rect.right - 196) });
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return <>
    <button ref={buttonRef} type="button" className="ui-iconbtn ui-iconbtn--sm" aria-label={`More actions for ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(current => !current)}><MoreHorizontal size={16} /></button>
    {open && typeof document !== "undefined" && createPortal(
      <div ref={menuRef} role="menu" className="cal-menu-pop" style={{ top: pos.top, left: pos.left }}>
        {onEdit && <button type="button" role="menuitem" aria-label={`Edit ${name}`} onClick={() => { setOpen(false); onEdit(); }}>Edit</button>}
        <button type="button" role="menuitem" onClick={() => { setOpen(false); onCopy(); }}>Copy link</button>
        <a role="menuitem" href={bookingHref} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>Open booking page</a>
      </div>,
      document.body,
    )}
  </>;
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
    <div><strong>{appointment.parent || appointment.athlete || "Contact"}</strong><small>{appointment.calendar_name} · {dateTime(appointment.starts_at, timezone)}</small></div>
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
