import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, ChevronDown, Clock3,
  Copy, Eye, Info, Link2, MapPin, Plus, Search, ShieldCheck, SlidersHorizontal,
  UserRound, Users, X,
} from "lucide-react";
import { sampleAccount, sampleSnapshot } from "./_fixture";
import type { CalendarWindow, LeadCalendar } from "./_types";
import "./_proposed.css";

type Mode = LeadCalendar["mode"];
type Kind = LeadCalendar["kind"];
type Window = CalendarWindow;
type Day = { day: number; windows: Window[] };
type Exception = { date: string; mode: "closed" | "special"; hostId: string; windows: Window[] };
type Form = {
  name: string;
  kind: Kind;
  description: string;
  serviceId: string;
  mode: Mode;
  hosts: string[];
  cage: string;
  weekly: Day[];
  exceptions: Exception[];
  before: string;
  after: string;
  notice: string;
  horizon: string;
};
type LocalCalendar = { id: string; name: string; kind: Kind; mode: Mode; hosts: string[]; serviceId: string; cage: string; weekly: Day[]; exceptions: Exception[]; link: string };
type Appointment = { id: string; parent: string; athlete: string; calendar: string; date: string; host: string; status: "Booked" | "Completed" | "Cancelled" | "No-show" };
type View = "wizard" | "directory" | "success";
type Dialog = "exit" | "visitor" | null;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const initialForm = (): Form => ({
  name: "", kind: "Assessment", description: "", serviceId: "", mode: "Personal", hosts: [],
  cage: "", weekly: DAYS.map((_, day) => ({ day, windows: [] })), exceptions: [],
  before: String(sampleAccount.before), after: String(sampleAccount.after),
  notice: String(sampleAccount.notice), horizon: String(sampleAccount.horizon),
});
const seededForm = (): Form => {
  const form = initialForm();
  return {
    ...form, name: "Hitting assessment · Frisco", serviceId: "sample-assessment", mode: "Shared pool",
    hosts: ["sample-maya", "sample-jordan"], cage: "Cage 1",
    weekly: form.weekly.map((day) => [1, 2, 3, 4, 5].includes(day.day) ? { ...day, windows: [{ start: "09:00", end: "12:00" }, { start: "13:00", end: "17:00" }] } : day),
  };
};
const makeSlug = (value: string) => value.toLowerCase().trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const initials = (value: string) => value.trim().split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase();
const timeLabel = (time: string) => {
  if (!time) return "";
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
};
const summarizeWindows = (windows: Window[]) => windows.map((window) => `${timeLabel(window.start)}–${timeLabel(window.end)}`).join(", ");
const localLink = (slug: string) => `https://clubhouse.example.test/book-lead/${slug}`;

export function Proposed() {
  const snapshot = useMemo(() => sampleSnapshot(), []);
  const deepLinkStep = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("step") : null;
  const deepLink = deepLinkStep === "hours" || deepLinkStep === "review";
  const [form, setForm] = useState<Form>(() => deepLink ? seededForm() : initialForm());
  const [step, setStep] = useState<1 | 2 | 3>(() => deepLinkStep === "hours" ? 2 : deepLinkStep === "review" ? 3 : 1);
  const [view, setView] = useState<View>("wizard");
  const [directoryTab, setDirectoryTab] = useState<"calendars" | "appointments">("calendars");
  const [calendars, setCalendars] = useState<LocalCalendar[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([
    { id: "visit-1", parent: "Taylor Morgan", athlete: "Avery", calendar: "Hitting assessment", date: "Today · 4:30 PM", host: "Maya Chen", status: "Booked" },
    { id: "visit-2", parent: "Sam Rivera", athlete: "Noah", calendar: "Progress reassessment", date: "Tomorrow · 10:00 AM", host: "Jordan Blake", status: "Booked" },
    { id: "visit-3", parent: "Jamie Lee", athlete: "Parker", calendar: "Hitting assessment", date: "Mon · 2:00 PM", host: "Maya Chen", status: "Completed" },
  ]);
  const [appointmentFilter, setAppointmentFilter] = useState<"upcoming" | "all" | "past">("upcoming");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState("");
  const [errorMap, setErrorMap] = useState<Record<string, string>>({});
  const [draftSaved, setDraftSaved] = useState(false);
  const [savedDraft, setSavedDraft] = useState<Form | null>(null);
  const [expandedRules, setExpandedRules] = useState(false);
  const [exceptionsOpen, setExceptionsOpen] = useState(false);
  const [selectedDays, setSelectedDays] = useState<number[]>([]);
  const [applyStart, setApplyStart] = useState("09:00");
  const [applyEnd, setApplyEnd] = useState("17:00");
  const [exceptionDate, setExceptionDate] = useState("");
  const [exceptionMode, setExceptionMode] = useState<"closed" | "special">("closed");
  const [exceptionHost, setExceptionHost] = useState("");
  const [exceptionWindows, setExceptionWindows] = useState<Window[]>([{ start: "09:00", end: "12:00" }]);
  const [activatedLink, setActivatedLink] = useState("");
  const [filter, setFilter] = useState("All types");
  const dialogReturnFocus = useRef<HTMLElement | null>(null);
  const dialogInitialFocus = useRef<HTMLButtonElement | null>(null);

  const selectedService = snapshot.services.find((service) => service.id === form.serviceId);
  const hostNames = form.hosts.map((id) => snapshot.hosts.find((host) => host.id === id)?.name ?? id);
  const activeDays = form.weekly.filter((day) => day.windows.length > 0);
  const filteredCalendars = calendars.filter((calendar) =>
    `${calendar.name} ${calendar.kind} ${calendar.cage} ${calendar.hosts.join(" ")}`.toLowerCase().includes(query.toLowerCase()) &&
    (filter === "All types" || calendar.kind === filter));
  const shownAppointments = appointments.filter((appointment) => {
    if (appointmentFilter === "upcoming") return appointment.status === "Booked";
    if (appointmentFilter === "past") return appointment.status !== "Booked";
    return true;
  });

  useEffect(() => {
    if (!dialog) return;
    const focusTimer = window.setTimeout(() => dialogInitialFocus.current?.focus(), 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDialog(null);
        window.setTimeout(() => dialogReturnFocus.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [dialog]);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  };
  const patch = (updates: Partial<Form>) => setForm((current) => ({ ...current, ...updates }));
  const patchDay = (dayIndex: number, transform: (windows: Window[]) => Window[]) =>
    patch({ weekly: form.weekly.map((item) => item.day === dayIndex ? { ...item, windows: transform(item.windows) } : item) });
  const toggleHost = (id: string) => {
    const chosen = form.hosts.includes(id);
    const hosts = chosen ? form.hosts.filter((host) => host !== id) : [...form.hosts, id];
    patch({ hosts: form.mode === "Personal" ? (chosen ? [] : [id]) : hosts });
  };
  const setMode = (mode: Mode) => patch({ mode, hosts: mode === "Personal" ? form.hosts.slice(0, 1) : form.hosts });
  const focusError = (key: string) => {
    window.setTimeout(() => document.querySelector<HTMLElement>(`[data-field="${key}"]`)?.focus(), 40);
  };
  const openDialog = (next: Exclude<Dialog, null>) => {
    dialogReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDialog(next);
  };
  const closeDialog = () => {
    setDialog(null);
    window.setTimeout(() => dialogReturnFocus.current?.focus(), 0);
  };
  const validateDetails = () => {
    const next: Record<string, string> = {};
    if (!form.name.trim()) next.name = "Add a name families will recognize.";
    if (!selectedService) next.service = "Choose an appointment service.";
    if (!form.hosts.length) next.hosts = form.mode === "Personal" ? "Choose the coach for this calendar." : "Choose at least one available coach.";
    if (form.mode === "Personal" && form.hosts.length !== 1) next.hosts = "A personal calendar uses one coach.";
    if (!form.cage) next.cage = "Choose the cage for these visits.";
    setErrorMap(next);
    if (Object.keys(next).length) {
      focusError(Object.keys(next)[0]);
      return false;
    }
    return true;
  };
  const validateHours = (requireAvailability = true) => {
    const next: Record<string, string> = {};
    let found = false;
    for (const [key, label, value] of [
      ["before", "Buffer before", form.before], ["after", "Buffer after", form.after],
      ["notice", "Minimum notice", form.notice], ["horizon", "Booking horizon", form.horizon],
    ] as const) {
      if (value.trim() === "" || !Number.isInteger(Number(value)) || Number(value) < 0) {
        next[key] = `${label} must be a whole number of zero or more.`;
      }
    }
    if (Number(form.horizon) === 0 && form.horizon.trim() !== "") {
      next.horizon = "Choose at least one day for advance booking.";
    }
    for (const day of form.weekly) {
      if (day.windows.length) found = true;
      const sorted = [...day.windows].sort((a, b) => a.start.localeCompare(b.start));
      for (let index = 0; index < sorted.length; index++) {
        const range = sorted[index];
        if (!range.start || !range.end || range.end <= range.start) {
          next[`day-${day.day}`] = `${DAYS[day.day]} needs an end time later than its start.`;
          break;
        }
        if (index > 0 && range.start < sorted[index - 1].end) {
          next[`day-${day.day}`] = `${DAYS[day.day]} has overlapping hours. Adjust one of the windows.`;
          break;
        }
      }
    }
    for (const item of form.exceptions) {
      if (!item.date) next.exception = "Add a date to each special-hours entry.";
      if (item.hostId && !form.hosts.includes(item.hostId)) next.exception = "Choose a coach who is assigned to this calendar.";
      if (item.mode === "special") {
        const sorted = [...item.windows].sort((a, b) => a.start.localeCompare(b.start));
        if (!sorted.length || sorted.some((range) => !range.start || !range.end || range.end <= range.start)) {
          next.exception = "Special hours need an end time later than each start.";
        } else if (sorted.some((range, index) => index > 0 && range.start < sorted[index - 1].end)) {
          next.exception = "Special hours on the same date cannot overlap.";
        }
      }
    }
    const exceptionKeys = form.exceptions.map((item) => `${item.date}|${item.hostId}`);
    if (new Set(exceptionKeys).size !== exceptionKeys.length) next.exception = "That date already has an entry for this coach selection.";
    if (requireAvailability && !found) next.availability = "Add at least one open time before moving to review.";
    setErrorMap(next);
    if (Object.keys(next).length) {
      if (["before", "after", "notice", "horizon"].some((key) => !!next[key])) setExpandedRules(true);
      if (next.exception) {
        setExceptionsOpen(true);
        focusError("exceptionDate");
      } else {
        focusError(Object.keys(next)[0]);
      }
      return false;
    }
    return true;
  };
  const nextStep = () => {
    if (step === 1 && validateDetails()) setStep(2);
    if (step === 2 && validateHours()) setStep(3);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const previousStep = () => {
    setStep((current) => current === 3 ? 2 : 1);
    setErrorMap({});
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const activate = () => {
    if (!validateDetails()) { setStep(1); return; }
    if (!validateHours()) { setStep(2); return; }
    const slug = makeSlug(form.name) || "new-calendar";
    const link = localLink(slug);
    const record: LocalCalendar = {
      id: `local-${Date.now()}`, name: form.name.trim(), kind: form.kind, mode: form.mode,
      hosts: hostNames, serviceId: form.serviceId, cage: form.cage, weekly: form.weekly,
      exceptions: structuredClone(form.exceptions), link,
    };
    setCalendars((current) => [record, ...current]);
    setActivatedLink(link);
    setView("success");
    setErrorMap({});
  };
  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      notify("Booking link copied.");
    } catch {
      window.prompt("Copy this preview booking link", link);
    }
  };
  const saveLocalDraft = () => {
    setSavedDraft(structuredClone(form));
    setDraftSaved(true);
    setDialog(null);
    setView("directory");
    setDirectoryTab("calendars");
    notify("Draft saved in this preview only.");
  };
  const newCalendar = () => {
    setForm(initialForm());
    setStep(1);
    setView("wizard");
    setActivatedLink("");
    setErrorMap({});
  };
  const addException = () => {
    if (!exceptionDate) {
      setErrorMap({ exceptionDate: "Choose a date first." });
      focusError("exceptionDate");
      return;
    }
    if (form.exceptions.some((item) => item.date === exceptionDate && item.hostId === exceptionHost)) {
      setErrorMap({ exceptionDuplicate: "There is already an entry for this date and coach selection." });
      focusError("exceptionDate");
      return;
    }
    if (exceptionMode === "special") {
      const sorted = [...exceptionWindows].sort((a, b) => a.start.localeCompare(b.start));
      const invalid = sorted.some((range) => !range.start || !range.end || range.end <= range.start);
      const overlap = sorted.some((range, index) => index > 0 && range.start < sorted[index - 1].end);
      if (invalid || overlap) {
        setErrorMap({ exceptionHours: overlap ? "Special-time windows cannot overlap." : "Choose an end time later than each start." });
        focusError("exceptionStart");
        return;
      }
    }
    patch({ exceptions: [...form.exceptions, {
      date: exceptionDate,
      mode: exceptionMode,
      hostId: exceptionHost,
      windows: exceptionMode === "special" ? exceptionWindows.map((range) => ({ ...range })) : [],
    }] });
    setExceptionDate("");
    setExceptionHost("");
    setExceptionWindows([{ start: "09:00", end: "12:00" }]);
    setErrorMap({});
  };
  const applyHours = () => {
    if (!selectedDays.length || !applyStart || !applyEnd || applyEnd <= applyStart) {
      setErrorMap({ apply: "Choose days and a later end time." });
      return;
    }
    patch({
      weekly: form.weekly.map((day) => selectedDays.includes(day.day)
        ? { ...day, windows: [{ start: applyStart, end: applyEnd }] }
        : day),
    });
    setErrorMap({});
    notify(`Hours applied to ${selectedDays.length} ${selectedDays.length === 1 ? "day" : "days"}.`);
  };
  const patchAppointment = (id: string, status: Appointment["status"]) => {
    setAppointments((current) => current.map((appointment) => appointment.id === id ? { ...appointment, status } : appointment));
    notify(`Visit marked ${status.toLowerCase()} in this preview.`);
  };
  const exitWizard = () => {
    openDialog("exit");
  };

  const pageHeader = view === "directory" ? (
    <div className="ccp-shell-head">
      <div><div className="ccp-eyebrow">Front desk · Scheduling</div><h1 className="ccp-title">Lead calendars</h1><p className="ccp-subtitle">Keep visits, coaches, and open hours easy to check.</p></div>
      <button className="ccp-btn primary" onClick={newCalendar}><Plus size={15} /> New calendar</button>
    </div>
  ) : view === "wizard" ? (
    <div className="ccp-shell-head">
      <div>
        <button className="ccp-back" onClick={exitWizard}><ArrowLeft size={15} /> All calendars</button>
        <div className="ccp-eyebrow">New lead calendar</div>
        <h1 className="ccp-title">{form.name || "Set up a calendar"}</h1>
        <p className="ccp-subtitle">A few clear choices, then a quick review before it goes live.</p>
      </div>
      <div className="ccp-top-actions">
        <span className="ccp-preview-tag">Preview only · no live changes</span>
        <button className="ccp-btn ghost" onClick={exitWizard}>Exit setup</button>
      </div>
    </div>
  ) : null;

  return (
    <div className="ccp">
      <div className="ccp-shell">
        <header className="ccp-topbar">
          <div className="ccp-brand">
            <span className="ccp-brand-mark"><CalendarDays size={19} /></span>
            <span><span className="ccp-brand-name">Clubhouse</span><span className="ccp-brand-sub">Infinite Hitting</span></span>
          </div>
          <div className="ccp-account"><span className="ccp-account-dot" /> Frisco Academy <span aria-hidden="true">·</span> Preview workspace</div>
        </header>
        {pageHeader}

        {view === "wizard" && (
          <>
            <div className="ccp-steps" aria-label="Calendar setup progress">
              {(["Appointment details", "Available hours", "Review & activate"] as const).map((label, index) => {
                const number = (index + 1) as 1 | 2 | 3;
                return <div className={`ccp-step ${step === number ? "active" : step > number ? "done" : ""}`} key={label}>
                  <span className="ccp-step-number">{step > number ? <Check size={13} /> : number}</span><span>{label}</span>
                </div>;
              })}
            </div>
            <div className="ccp-layout">
              <main className="ccp-card ccp-main-card">
                {step === 1 && (
                  <>
                    <div className="ccp-card-heading">
                      <div><h2>Appointment details</h2><p>Set the visit families are booking and who will meet them.</p></div>
                      <span className="ccp-badge"><span className="ccp-account-dot" /> Step 1 of 3</span>
                    </div>
                    <div className="ccp-form-grid">
                      <div className="ccp-field full">
                        <label className="ccp-label" htmlFor="ccp-name">Calendar name</label>
                        <input id="ccp-name" data-field="name" className="ccp-control" value={form.name} onChange={(event) => patch({ name: event.target.value })} placeholder="For example, Hitting assessment" aria-invalid={!!errorMap.name} />
                        {errorMap.name && <small className="ccp-hint error">{errorMap.name}</small>}
                      </div>
                      <div className="ccp-field">
                        <label className="ccp-label" htmlFor="ccp-kind">Appointment type</label>
                        <select id="ccp-kind" className="ccp-control" value={form.kind} onChange={(event) => patch({ kind: event.target.value as Kind })}>
                          <option>Assessment</option><option>Reassessment</option><option>Custom</option>
                        </select>
                      </div>
                      <div className="ccp-field">
                        <label className="ccp-label" htmlFor="ccp-service">Service</label>
                        <select id="ccp-service" data-field="service" className="ccp-control" value={form.serviceId} aria-invalid={!!errorMap.service} onChange={(event) => patch({ serviceId: event.target.value })}>
                          <option value="">Choose a service</option>{snapshot.services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
                        </select>
                        {errorMap.service ? <small className="ccp-hint error">{errorMap.service}</small> : <small className="ccp-hint">{selectedService ? `${selectedService.duration} minutes · set by this service` : "The service sets the visit length."}</small>}
                      </div>
                      {selectedService && <div className="ccp-info-strip full"><Clock3 size={15} /><span><strong>{selectedService.duration} minute visit</strong> · Duration follows “{selectedService.name}” and can’t be changed here.</span></div>}
                      <div className="ccp-field full">
                        <span className="ccp-label">Who can be booked?</span>
                        <div className="ccp-choice-row">
                          <button type="button" className={`ccp-choice ${form.mode === "Personal" ? "selected" : ""}`} onClick={() => setMode("Personal")}>
                            <UserRound className="ccp-choice-icon" size={17} /><span><strong>One coach</strong><small>Families book this specific coach.</small></span>
                          </button>
                          <button type="button" className={`ccp-choice ${form.mode === "Shared pool" ? "selected" : ""}`} onClick={() => setMode("Shared pool")}>
                            <Users className="ccp-choice-icon" size={17} /><span><strong>Available coach</strong><small>One coach from this shared group is assigned.</small></span>
                          </button>
                        </div>
                      </div>
                      <div className="ccp-field full">
                        <span className="ccp-label">{form.mode === "Personal" ? "Choose the coach" : "Choose who is in this shared group"}</span>
                        <div className="ccp-hosts" data-field="hosts" tabIndex={-1} aria-invalid={!!errorMap.hosts}>
                          {snapshot.hosts.map((host) => <button type="button" key={host.id} className={`ccp-host ${form.hosts.includes(host.id) ? "selected" : ""}`} onClick={() => toggleHost(host.id)} aria-pressed={form.hosts.includes(host.id)}>
                            <span className="ccp-avatar">{initials(host.name)}</span>{host.name}{form.hosts.includes(host.id) && <Check size={13} />}
                          </button>)}
                        </div>
                        {errorMap.hosts ? <small className="ccp-hint error">{errorMap.hosts}</small> : <small className="ccp-hint">{form.mode === "Personal" ? "Select exactly one host." : "At booking time, one available coach is assigned."}</small>}
                      </div>
                      <div className="ccp-field">
                        <label className="ccp-label" htmlFor="ccp-cage">Required cage</label>
                        <select id="ccp-cage" data-field="cage" className="ccp-control" value={form.cage} aria-invalid={!!errorMap.cage} onChange={(event) => patch({ cage: event.target.value })}>
                          <option value="">Choose a cage</option>{snapshot.resources.map((resource) => <option key={resource.cage}>{resource.cage}</option>)}
                        </select>
                        {errorMap.cage && <small className="ccp-hint error">{errorMap.cage}</small>}
                      </div>
                      <div className="ccp-field">
                        <label className="ccp-label">Timezone</label>
                        <div className="ccp-control" style={{ display: "flex", alignItems: "center", gap: 8, background: "#f6f8f4" }}><MapPin size={15} color="#28654e" /> From account settings</div>
                        <small className="ccp-hint">{sampleAccount.timezone.replaceAll("_", " ")} · preview account setting</small>
                      </div>
                      <div className="ccp-field full">
                        <label className="ccp-label" htmlFor="ccp-description">A note for families <span style={{ fontWeight: 400, color: "#839087" }}>· optional</span></label>
                        <textarea id="ccp-description" className="ccp-control" rows={2} value={form.description} onChange={(event) => patch({ description: event.target.value })} placeholder="What should a family know before they arrive?" style={{ resize: "vertical" }} />
                      </div>
                    </div>
                    <div className="ccp-form-footer">
                      <button className="ccp-btn ghost" onClick={exitWizard}>Save or exit</button>
                      <button className="ccp-btn primary" onClick={nextStep}>Continue to hours <ArrowRight size={15} /></button>
                    </div>
                  </>
                )}
                {step === 2 && (
                  <>
                    <div className="ccp-card-heading">
                      <div><h2>Available hours</h2><p>Choose the times this calendar can be booked. Closed days stay closed.</p></div>
                      <span className="ccp-badge">{activeDays.length} {activeDays.length === 1 ? "day" : "days"} open</span>
                    </div>
                    <div className="ccp-apply-panel" data-field="availability" tabIndex={-1}>
                      <div>
                        <span className="ccp-label">Apply the same hours to selected days</span>
                        <div className="ccp-day-pills">{DAYS.map((day, index) => <button type="button" key={day} className={`ccp-day-pill ${selectedDays.includes(index) ? "selected" : ""}`} onClick={() => setSelectedDays((current) => current.includes(index) ? current.filter((item) => item !== index) : [...current, index])} aria-pressed={selectedDays.includes(index)}>{SHORT_DAYS[index]}</button>)}</div>
                      </div>
                      <div className="ccp-inline">
                        <div className="ccp-hours-inputs"><input aria-label="Hours start" className="ccp-control" type="time" value={applyStart} onChange={(event) => setApplyStart(event.target.value)} /><span>to</span><input aria-label="Hours end" className="ccp-control" type="time" value={applyEnd} onChange={(event) => setApplyEnd(event.target.value)} /></div>
                        <button className="ccp-btn small primary ccp-apply-button" onClick={applyHours}><Check size={13} /> Apply</button>
                      </div>
                      {errorMap.apply && <small className="ccp-hint error" style={{ gridColumn: "1 / -1" }}>{errorMap.apply}</small>}
                    </div>
                    <div className="ccp-day-list">
                      {DAYS.map((name, dayIndex) => {
                        const plan = form.weekly[dayIndex];
                        const isOpen = plan.windows.length > 0;
                        return <div className={`ccp-day-row ${isOpen ? "" : "closed"}`} key={name}>
                          <label className="ccp-day-toggle"><input type="checkbox" checked={isOpen} onChange={(event) => patchDay(dayIndex, () => event.target.checked ? [{ start: "", end: "" }] : [])} /><span>{name}</span></label>
                          <div className="ccp-windows">
                            {isOpen ? plan.windows.map((windowRange, windowIndex) => <div className="ccp-window" key={`${dayIndex}-${windowIndex}`}>
                              <input data-field={`day-${dayIndex}`} className="ccp-control" aria-label={`${name} window ${windowIndex + 1} starts`} type="time" value={windowRange.start} onChange={(event) => patchDay(dayIndex, (list) => list.map((item, index) => index === windowIndex ? { ...item, start: event.target.value } : item))} aria-invalid={!!errorMap[`day-${dayIndex}`]} />
                              <span>to</span>
                              <input className="ccp-control" aria-label={`${name} window ${windowIndex + 1} ends`} type="time" value={windowRange.end} onChange={(event) => patchDay(dayIndex, (list) => list.map((item, index) => index === windowIndex ? { ...item, end: event.target.value } : item))} />
                              <button className="ccp-icon-btn" aria-label={`Remove ${name} hours`} onClick={() => patchDay(dayIndex, (list) => list.filter((_, index) => index !== windowIndex))}><X size={14} /></button>
                            </div>) : <small className="ccp-hint">Closed</small>}
                            {isOpen && <button className="ccp-add-window" onClick={() => patchDay(dayIndex, (list) => [...list, { start: "", end: "" }])}><Plus size={13} /> Add another time</button>}
                            {errorMap[`day-${dayIndex}`] && <small className="ccp-hint error">{errorMap[`day-${dayIndex}`]}</small>}
                          </div>
                        </div>;
                      })}
                    </div>
                    {errorMap.availability && <p className="ccp-hint error" role="alert">{errorMap.availability}</p>}
                    <div className="ccp-rule-box" style={{ marginTop: 14 }}>
                      <button className="ccp-rule-toggle" onClick={() => setExceptionsOpen((open) => !open)} aria-expanded={exceptionsOpen}>
                        <span><strong>Time off & special hours <span className="ccp-hint">· optional</span></strong><small>{form.exceptions.length ? `${form.exceptions.length} date${form.exceptions.length > 1 ? "s" : ""} added` : "Close a day or set different hours for a specific date."}</small></span>
                        <ChevronDown size={16} style={{ transform: exceptionsOpen ? "rotate(180deg)" : undefined }} />
                      </button>
                      {exceptionsOpen && <div className="ccp-rule-content">
                        <div className="ccp-exceptions">
                          {form.exceptions.map((item, index) => <div className="ccp-exception-summary" key={`${item.date}-${item.hostId}-${index}`}>
                            <div><span className="ccp-badge neutral">{item.date}</span><span className="ccp-exception-host">{item.hostId ? snapshot.hosts.find((host) => host.id === item.hostId)?.name : "All available coaches"}</span></div>
                            <span className="ccp-hint">{item.mode === "closed" ? "Closed all day" : summarizeWindows(item.windows)}</span>
                            <button className="ccp-icon-btn" aria-label="Remove exception" onClick={() => patch({ exceptions: form.exceptions.filter((_, itemIndex) => itemIndex !== index) })}><X size={14} /></button>
                          </div>)}
                          <div className="ccp-exception-form">
                            <div className="ccp-field"><label className="ccp-label" htmlFor="ccp-exception-date">Date</label><input id="ccp-exception-date" data-field="exceptionDate" className="ccp-control" type="date" value={exceptionDate} onChange={(event) => setExceptionDate(event.target.value)} /></div>
                            <div className="ccp-field"><label className="ccp-label" htmlFor="ccp-exception-host">Applies to</label><select id="ccp-exception-host" className="ccp-control" value={exceptionHost} onChange={(event) => setExceptionHost(event.target.value)}><option value="">All available coaches</option>{form.hosts.map((id) => <option key={id} value={id}>{snapshot.hosts.find((host) => host.id === id)?.name ?? id}</option>)}</select><small className="ccp-hint">Optional: choose one coach for a personal exception.</small></div>
                            <div className="ccp-field"><label className="ccp-label" htmlFor="ccp-exception-kind">That date will be</label><select id="ccp-exception-kind" className="ccp-control" value={exceptionMode} onChange={(event) => setExceptionMode(event.target.value as "closed" | "special")}><option value="closed">Closed</option><option value="special">Open at different hours</option></select></div>
                            {exceptionMode === "special" && <div className="ccp-field full"><span className="ccp-label">Special hours</span>
                              <div className="ccp-exception-windows">
                                {exceptionWindows.map((range, index) => <div className="ccp-hours-inputs" key={index}>
                                  <input data-field={index === 0 ? "exceptionStart" : `exceptionStart-${index}`} className="ccp-control" type="time" aria-label={`Special hours window ${index + 1} starts`} value={range.start} onChange={(event) => setExceptionWindows((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, start: event.target.value } : item))} />
                                  <span>to</span>
                                  <input className="ccp-control" type="time" aria-label={`Special hours window ${index + 1} ends`} value={range.end} onChange={(event) => setExceptionWindows((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, end: event.target.value } : item))} />
                                  {exceptionWindows.length > 1 && <button className="ccp-icon-btn" aria-label={`Remove special hours window ${index + 1}`} onClick={() => setExceptionWindows((current) => current.filter((_, itemIndex) => itemIndex !== index))}><X size={14} /></button>}
                                </div>)}
                                <button className="ccp-add-window" onClick={() => setExceptionWindows((current) => [...current, { start: "13:00", end: "17:00" }])}><Plus size={13} /> Add another time</button>
                              </div>
                              {errorMap.exceptionHours && <small className="ccp-hint error">{errorMap.exceptionHours}</small>}
                            </div>}
                            {errorMap.exceptionDate && <small className="ccp-hint error">{errorMap.exceptionDate}</small>}
                            {errorMap.exceptionDuplicate && <small className="ccp-hint error">{errorMap.exceptionDuplicate}</small>}
                            <div className="ccp-field full"><button className="ccp-btn small" onClick={addException}><Plus size={13} /> Add date</button></div>
                          </div>
                        </div>
                      </div>}
                    </div>
                    {errorMap.exception && <p className="ccp-hint error" role="alert">{errorMap.exception}</p>}
                    <div className="ccp-rule-box" id="ccp-booking-rules" style={{ marginTop: 12 }}>
                      <button className="ccp-rule-toggle" onClick={() => setExpandedRules((open) => !open)} aria-expanded={expandedRules}>
                        <span><strong>Advanced booking rules</strong><small>Starts from illustrative account settings · {form.before} min before, {form.after} min after, {form.notice}h notice, {form.horizon} days ahead</small></span>
                        <ChevronDown size={16} style={{ transform: expandedRules ? "rotate(180deg)" : undefined }} />
                      </button>
                      {expandedRules && <div className="ccp-rule-content">
                        <div className="ccp-rule-grid">
                          {([
                            ["before", "Buffer before", "minutes", form.before],
                            ["after", "Buffer after", "minutes", form.after],
                            ["notice", "How much notice is needed?", "hours", form.notice],
                            ["horizon", "How far ahead can people book?", "days", form.horizon],
                          ] as const).map(([key, label, unit, value]) => <div className="ccp-field" key={key}>
                            <label className="ccp-label" htmlFor={`ccp-rule-${key}`}>{label} · {unit}</label>
                            <input id={`ccp-rule-${key}`} data-field={key} className="ccp-control" type="number" min="0" step="1" value={value} aria-invalid={!!errorMap[key]} onChange={(event) => patch({ [key]: event.target.value })} />
                            {errorMap[key] && <small className="ccp-hint error">{errorMap[key]}</small>}
                          </div>)}
                        </div>
                        <div className="ccp-info-strip" style={{ marginTop: 12 }}><Info size={14} /><span>These values are inherited from the fictional sample account for this preview. Confirm your actual policy before using it; nothing here changes account settings.</span></div>
                      </div>}
                    </div>
                    <div className="ccp-form-footer">
                      <button className="ccp-btn" onClick={previousStep}><ArrowLeft size={14} /> Back</button>
                      <button className="ccp-btn primary" onClick={nextStep}>Review calendar <ArrowRight size={15} /></button>
                    </div>
                  </>
                )}
                {step === 3 && (
                  <>
                    <div className="ccp-card-heading">
                      <div><h2>Review & activate</h2><p>Make sure the right people and hours are attached before you turn this preview calendar on.</p></div>
                      <span className="ccp-badge"><ShieldCheck size={13} /> Ready to review</span>
                    </div>
                    <div className="ccp-review-grid">
                      <div className="ccp-review-box">
                        <h3><CalendarDays size={15} /> Appointment</h3>
                        <p><strong>{form.name || "Untitled calendar"}</strong></p>
                        <p>{form.kind} · {selectedService?.name || "No service selected"} · {selectedService?.duration ?? "—"} min</p>
                        <p>{form.mode === "Personal" ? "One coach" : "One available coach from shared group"} · {hostNames.join(", ") || "No coach selected"}</p>
                        <p>Required resource · {form.cage || "No cage selected"}</p>
                        {form.description && <p>{form.description}</p>}
                      </div>
                      <div className="ccp-review-box">
                        <h3><MapPin size={15} /> Calendar timezone</h3>
                        <p><strong>From account settings</strong></p>
                        <p>{sampleAccount.timezone.replaceAll("_", " ")}</p>
                        <small className="ccp-hint">Preview fixture setting for {sampleAccount.name}; not read from the connected account.</small>
                      </div>
                      <div className="ccp-review-box">
                        <h3><Clock3 size={15} /> Weekly availability</h3>
                        {activeDays.length ? activeDays.map((day) => <div className="ccp-review-week" key={day.day}><b>{DAYS[day.day]}</b><span>{summarizeWindows(day.windows)}</span></div>) : <p>No open hours added.</p>}
                        {form.exceptions.map((item, index) => <div className="ccp-review-week" key={`${item.date}-${item.hostId}-${index}`}>
                          <b>{item.date}</b><span>{item.hostId ? snapshot.hosts.find((host) => host.id === item.hostId)?.name : "All available coaches"} · {item.mode === "closed" ? "Closed" : summarizeWindows(item.windows)}</span>
                        </div>)}
                      </div>
                      <div className="ccp-review-box">
                        <h3><SlidersHorizontal size={15} /> Booking rules</h3>
                        <p>Before visit · <strong>{form.before} min</strong></p>
                        <p>After visit · <strong>{form.after} min</strong></p>
                        <p>Minimum notice · <strong>{form.notice} hours</strong></p>
                        <p>Book up to · <strong>{form.horizon} days ahead</strong></p>
                        <button className="ccp-btn small" style={{ marginTop: 7 }} onClick={() => { setExpandedRules(true); setStep(2); setTimeout(() => document.querySelector("#ccp-booking-rules")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60); }}>Review booking rules</button>
                      </div>
                      <div className="ccp-review-box" style={{ gridColumn: "1 / -1" }}>
                        <h3><Link2 size={15} /> Booking link</h3>
                        <p>A link is created when you activate. It won’t be available to copy before then.</p>
                        <p><strong>Public lead booking:</strong> families can book without a membership login. Member class booking stays on its existing signed-in flow.</p>
                      </div>
                    </div>
                    <div className="ccp-policy-disclaimer"><Info size={15} /><span>These booking rules are illustrative settings from the fictional preview account. Confirm your academy’s actual policy before using it. This preview will not change account settings.</span></div>
                    {(Object.keys(errorMap).length > 0) && <div className="ccp-hint error" role="alert" style={{ marginTop: 10 }}>Fix the highlighted setup details and availability before activating.</div>}
                    <div className="ccp-form-footer">
                      <button className="ccp-btn" onClick={previousStep}><ArrowLeft size={14} /> Back</button>
                      <div className="ccp-footer-right">
                        <button className="ccp-btn" onClick={() => openDialog("visitor")}><Eye size={14} /> Preview booking page</button>
                        <button className="ccp-btn primary" onClick={activate}><Check size={15} /> Activate calendar</button>
                      </div>
                    </div>
                  </>
                )}
              </main>
              <aside className="ccp-sidebar">
                <section className="ccp-card ccp-side-card">
                  <h3 className="ccp-side-title"><CheckCircle2 size={15} /> At a glance</h3>
                  <div className="ccp-summary-list">
                    <div className="ccp-summary-item"><span>Service</span><strong>{selectedService?.name || "Choose service"}</strong></div>
                    <div className="ccp-summary-item"><span>Visit length</span><strong>{selectedService ? `${selectedService.duration} min` : "Set by service"}</strong></div>
                    <div className="ccp-summary-item"><span>Who books</span><strong>{form.mode === "Personal" ? "One coach" : "Available coach"}</strong></div>
                    <div className="ccp-summary-item"><span>Open days</span><strong>{activeDays.length ? activeDays.map((day) => SHORT_DAYS[day.day]).join(", ") : "Not set yet"}</strong></div>
                    <div className="ccp-summary-item"><span>Timezone</span><strong>{sampleAccount.timezone.replace("America/", "")}</strong></div>
                  </div>
                  <p className="ccp-side-note">A public lead booking calendar is separate from your members’ signed-in class and credit flow.</p>
                </section>
                <section className="ccp-card ccp-side-card">
                  <h3 className="ccp-side-title"><Info size={15} /> Good to know</h3>
                  <p className="ccp-hint">The timezone follows the overall account setting. It is shown here, not editable in calendar setup.</p>
                  <p className="ccp-hint" style={{ marginTop: 9 }}>Booking rules start with clearly labeled sample account values. Review them with your team.</p>
                  <button className="ccp-btn small" style={{ marginTop: 11 }} onClick={() => openDialog("exit")}>Save draft or leave</button>
                </section>
              </aside>
            </div>
          </>
        )}

        {view === "success" && (
          <section className="ccp-card ccp-success">
            <span className="ccp-success-mark"><Check size={27} /></span>
            <div className="ccp-eyebrow">Preview activation complete</div>
            <h2>{form.name || "Your calendar"} is ready</h2>
            <p>This changed local preview state only. No live calendar, account settings, messages, or bookings were changed.</p>
            <div className="ccp-link-box"><Link2 size={15} color="#28654e" /><span className="ccp-link-text">{activatedLink}</span><button className="ccp-btn small" onClick={() => void copyLink(activatedLink)}><Copy size={13} /> Copy booking link</button></div>
            <div className="ccp-inline" style={{ justifyContent: "center" }}>
              <button className="ccp-btn" onClick={() => openDialog("visitor")}><Eye size={14} /> Preview booking page</button>
              <button className="ccp-btn" onClick={() => { setView("directory"); setDirectoryTab("calendars"); }}><ArrowLeft size={14} /> Calendars</button>
              <button className="ccp-btn primary" onClick={newCalendar}><Plus size={14} /> Create another</button>
            </div>
          </section>
        )}

        {view === "directory" && (
          <section className="ccp-card" style={{ padding: 17 }}>
            {draftSaved && savedDraft && <div className="ccp-info-strip" style={{ marginBottom: 13 }}><Info size={15} /><span>“{savedDraft.name || "Untitled calendar"}” is saved in this preview only, until refresh. <button className="ccp-link-button" style={{ border: 0, padding: 0, background: "none", color: "#28654e", fontWeight: 750 }} onClick={() => { setForm(structuredClone(savedDraft)); setView("wizard"); setStep(1); setErrorMap({}); }}>Resume setup</button></span></div>}
            <div className="ccp-directory-tabs" role="tablist">
              <button className={`ccp-tab ${directoryTab === "calendars" ? "active" : ""}`} onClick={() => setDirectoryTab("calendars")} role="tab" aria-selected={directoryTab === "calendars"}>Calendars <span className="ccp-badge neutral">{calendars.length}</span></button>
              <button className={`ccp-tab ${directoryTab === "appointments" ? "active" : ""}`} onClick={() => setDirectoryTab("appointments")} role="tab" aria-selected={directoryTab === "appointments"}>Appointments <span className="ccp-badge neutral">{appointments.filter((appointment) => appointment.status === "Booked").length}</span></button>
            </div>
            {directoryTab === "calendars" ? <>
              <div className="ccp-toolbar">
                <label className="ccp-search"><Search size={15} /><input className="ccp-control" aria-label="Search calendars" placeholder="Search calendars, coaches, cages" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
                <select className="ccp-control" style={{ width: 150 }} aria-label="Filter appointment type" value={filter} onChange={(event) => setFilter(event.target.value)}><option>All types</option><option>Assessment</option><option>Reassessment</option><option>Custom</option></select>
              </div>
              {filteredCalendars.length ? <div className="ccp-table-wrap"><table className="ccp-table"><thead><tr><th>Calendar</th><th>Assignment</th><th>Hosts</th><th>Service / resource</th><th>Availability</th><th>Booking link</th></tr></thead><tbody>
                {filteredCalendars.map((calendar) => <tr key={calendar.id}>
                  <td><strong>{calendar.name}</strong><span className="ccp-cell-sub">{calendar.kind} · Active in preview</span></td>
                  <td>{calendar.mode === "Personal" ? "One coach" : "Shared group"}</td><td>{calendar.hosts.join(", ")}</td>
                  <td>{snapshot.services.find((service) => service.id === calendar.serviceId)?.name}<span className="ccp-cell-sub">{calendar.cage}</span></td>
                  <td>{calendar.weekly.filter((day) => day.windows.length).length} days weekly</td>
                  <td><button className="ccp-btn small" onClick={() => void copyLink(calendar.link)}><Copy size={12} /> Copy link</button></td>
                </tr>)}
              </tbody></table></div> : <div className="ccp-empty"><strong>{calendars.length ? "No matching calendars" : "No calendars activated yet"}</strong><p>{calendars.length ? "Try another search or type filter." : "Set up a lead calendar for public assessment bookings. Nothing here changes the live account."}</p><button className="ccp-btn primary" onClick={newCalendar}><Plus size={14} /> Set up a calendar</button></div>}
            </> : <>
              <div className="ccp-toolbar">
                <p className="ccp-hint" style={{ flex: 1, margin: 0 }}>Fictional appointment queue. Actions below update this screen only.</p>
                <select className="ccp-control" style={{ width: 165 }} aria-label="Filter appointments" value={appointmentFilter} onChange={(event) => setAppointmentFilter(event.target.value as "upcoming" | "all" | "past")}><option value="upcoming">Upcoming</option><option value="past">Past / resolved</option><option value="all">All appointments</option></select>
              </div>
              {shownAppointments.length ? <div className="ccp-table-wrap"><table className="ccp-table"><thead><tr><th>Family / athlete</th><th>Visit</th><th>When</th><th>Coach</th><th>Status</th><th>Local actions</th></tr></thead><tbody>
                {shownAppointments.map((appointment) => <tr key={appointment.id}>
                  <td><strong>{appointment.parent}</strong><span className="ccp-cell-sub">{appointment.athlete}</span></td><td>{appointment.calendar}</td><td>{appointment.date}</td><td>{appointment.host}</td>
                  <td><span className={`ccp-badge ${appointment.status === "Booked" ? "" : "neutral"}`}>{appointment.status}</span></td>
                  <td>{appointment.status === "Booked" ? <div className="ccp-inline">
                    <button className="ccp-btn small" onClick={() => patchAppointment(appointment.id, "Completed")}>Complete</button>
                    <button className="ccp-btn small" onClick={() => patchAppointment(appointment.id, "No-show")}>No-show</button>
                    <button className="ccp-btn small danger" onClick={() => { if (window.confirm("Cancel this fictional preview visit?")) patchAppointment(appointment.id, "Cancelled"); }}>Cancel</button>
                  </div> : <span className="ccp-hint">No action needed</span>}</td>
                </tr>)}
              </tbody></table></div> : <div className="ccp-empty"><strong>No appointments in this view</strong><p>Filters apply to this fictional local preview queue only.</p></div>}
            </>}
            <div className="ccp-side-note">Preview fixture only. Public leads do not need a membership login. Existing member class booking remains in the signed-in athlete, classes, and credits flow.</div>
          </section>
        )}
      </div>

      {dialog === "exit" && <div className="ccp-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog(); }}>
        <section className="ccp-modal" role="dialog" aria-modal="true" aria-labelledby="ccp-exit-title">
          <h2 id="ccp-exit-title">Leave calendar setup?</h2>
          <p>Your entries are still in this screen. Save an incomplete draft locally, discard it, or keep working. This preview does not save to the CRM.</p>
          <div className="ccp-modal-actions">
            <button ref={dialogInitialFocus} className="ccp-btn" onClick={closeDialog}>Keep editing</button>
            <button className="ccp-btn danger" onClick={() => { setForm(initialForm()); setView("directory"); setDialog(null); setErrorMap({}); }}>Discard current changes</button>
            <button className="ccp-btn primary" onClick={saveLocalDraft}>Save draft · preview only</button>
          </div>
        </section>
      </div>}
      {dialog === "visitor" && <div className="ccp-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog(); }}>
        <section className="ccp-modal" role="dialog" aria-modal="true" aria-labelledby="ccp-visitor-title">
          <h2 id="ccp-visitor-title">Booking page preview</h2>
          <p>This is a local visitor-page illustration, not a live link or booking flow.</p>
          <div className="ccp-visitor">
            <div className="ccp-eyebrow">Infinite Hitting · Frisco Academy</div>
            <h3>{form.name || "Your appointment"}</h3>
            <p>{selectedService?.name || "Choose a service"} · {selectedService?.duration ?? "—"} minutes · {sampleAccount.timezone.replace("America/", "")}</p>
            {form.description && <p>{form.description}</p>}
            <div className="ccp-visitor-slot">{activeDays.length ? `${DAYS[activeDays[0].day]} · ${summarizeWindows(activeDays[0].windows)}` : "Choose available times in setup to preview hours."}</div>
            <div className="ccp-visitor-slot">Families can book a lead visit without a membership login.</div>
            <div className="ccp-visitor-slot">Members continue using their existing signed-in classes and credits flow.</div>
          </div>
          <div className="ccp-modal-actions"><button ref={dialogInitialFocus} className="ccp-btn primary" onClick={closeDialog}>Close preview</button></div>
        </section>
      </div>}
      {toast && <div className="ccp-toast" role="status">{toast}</div>}
    </div>
  );
}

export default Proposed;
