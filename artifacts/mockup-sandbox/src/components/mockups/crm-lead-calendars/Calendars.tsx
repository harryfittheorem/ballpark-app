import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft,
  ChevronRight, CircleHelp, Clock3, Copy, ExternalLink, Link2, MapPin,
  Plus, Search, Settings2, ShieldCheck, SlidersHorizontal, UserRound, Users, X
} from "lucide-react";
import "./_group.css";

type Screen = "directory" | "availability" | "booking";
type CalendarKind = "Assessment" | "Reassessment" | "Custom";
type CalendarMode = "Personal" | "Shared pool";
type Window = { start: string; end: string };
type DayPlan = { day: string; enabled: boolean; windows: Window[] };
type Exception = { id: string; date: string; label: string; kind: "Time off" | "Extra hours" };
type CalendarRecord = {
  id: string; name: string; kind: CalendarKind; mode: CalendarMode; owner: string;
  staff: string[]; location: string; duration: number; link: string; active: boolean;
  description: string; plans: DayPlan[]; timezone: string; before: number; after: number;
  notice: number; horizon: number; exceptions: Exception[];
};
type Guest = { guardian: string; email: string; phone: string; athlete: string; age: string; consent: boolean };

const staff = ["Maya Chen", "Jordan Lee", "Evan Brooks", "Nina Patel"];
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayShort = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const datesAhead = (offset: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const shiftDate = (iso: string, offset: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const dayDistance = (date: string, from: string) => {
  const [year, month, day] = date.split("-").map(Number);
  const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / 86400000);
};
const dateLabel = (iso: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", options);
const initials = (name: string) => name.split(" ").map(part => part[0]).join("").slice(0, 2).toUpperCase();
const seedPlans = (): DayPlan[] => dayNames.map((day, index) => ({
  day, enabled: [1, 2, 3, 4, 5, 6].includes(index),
  windows: index === 6 ? [{ start: "09:00", end: "13:00" }] :
    [1, 2, 3, 4, 5].includes(index) ? [{ start: "14:00", end: "19:00" }] : []
}));
const sharedSeed: CalendarRecord = {
  id: "shared-assessment", name: "Hitting assessment", kind: "Assessment", mode: "Shared pool",
  owner: "Maya Chen", staff: ["Maya Chen", "Jordan Lee", "Evan Brooks"], location: "Frisco Academy · 1201 Main St",
  duration: 45, link: "clubhouse.test/book/hitting-assessment", active: true,
  description: "A first-look hitting assessment for a new athlete. Meet the coaching team, review goals, and see the facility.",
  plans: seedPlans(), timezone: "America/Chicago", before: 10, after: 10, notice: 12, horizon: 45,
  exceptions: [
    { id: "timeoff", date: datesAhead(4), label: "Maya Chen · coach time off", kind: "Time off" },
    { id: "extra", date: datesAhead(6), label: "Saturday assessment hours", kind: "Extra hours" }
  ]
};
const seedCalendars: CalendarRecord[] = [
  sharedSeed,
  { ...sharedSeed, id: "maya-reassess", name: "Maya · Athlete reassessment", kind: "Reassessment", mode: "Personal", owner: "Maya Chen", staff: ["Maya Chen"], duration: 30, link: "clubhouse.test/book/maya-reassessment", location: "Frisco Academy · Cage 4", description: "A focused progress check-in for returning athletes.", active: true },
  { ...sharedSeed, id: "jordan-custom", name: "Jordan · Hitting consult", kind: "Custom", mode: "Personal", owner: "Jordan Lee", staff: ["Jordan Lee"], duration: 30, link: "clubhouse.test/book/jordan-consult", active: true, location: "Frisco Academy · Front desk", description: "A short conversation about goals, fit, and next steps." },
  { ...sharedSeed, id: "shared-reassess", name: "Progress check-in", kind: "Reassessment", mode: "Shared pool", owner: "Nina Patel", staff: ["Nina Patel", "Evan Brooks"], duration: 30, link: "clubhouse.test/book/progress-check-in", active: false, location: "Frisco Academy · Cage 2", description: "A quick progress check for returning athletes." }
];
const blankGuest = (): Guest => ({ guardian: "", email: "", phone: "", athlete: "", age: "", consent: false });
const newCalendar = (): CalendarRecord => ({
  ...sharedSeed, id: `calendar-${Date.now()}`, name: "", kind: "Assessment", mode: "Personal",
  owner: "Maya Chen", staff: ["Maya Chen"], location: "Frisco Academy · 1201 Main St", duration: 45,
  link: "clubhouse.test/book/new-calendar", description: "", active: true, plans: seedPlans(), exceptions: []
});
const zonedInstant = (date: string, time: string, timezone: string) => {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  let stamp = Date.UTC(year, month - 1, day, hour, minute);
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(stamp));
    const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
    const formatted = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"));
    stamp += Date.UTC(year, month - 1, day, hour, minute) - formatted;
  }
  return new Date(stamp);
};
const displayTime = (date: string, time: string, calendarTimezone: string, displayTimezone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: displayTimezone, hour: "numeric", minute: "2-digit" })
    .format(zonedInstant(date, time, calendarTimezone));
const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
const fromMinutes = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function BrandHeader({ screen, go }: { screen: Screen; go: (next: Screen) => void }) {
  return <>
    <header className="cl-topbar">
      <div className="cl-brand"><span className="cl-mark">C<span>.</span></span><span><strong>Clubhouse</strong><small>INFINITE HITTING</small></span></div>
      <button className="cl-location"><i /> Frisco Academy <ChevronDown size={14} /></button>
      <span className="cl-preview"><i /> Local design preview <span>· sample data</span></span>
      <div className="cl-user" aria-label="Signed in as Maya Chen">MC</div>
    </header>
    <nav className="cl-nav" aria-label="CRM navigation">
      {["Dashboard", "Contacts", "Conversations"].map(item => <span key={item}>{item}</span>)}
      <button className="active" onClick={() => go("directory")}>Calendars</button>
      {["Automation", "Sites"].map(item => <span key={item}>{item}</span>)}
    </nav>
    {screen !== "booking" && <div className="cl-subnav">
      <button className={screen === "directory" ? "active" : ""} onClick={() => go("directory")}><CalendarDays size={14} /> Calendar list</button>
      <button className={screen === "availability" ? "active" : ""} onClick={() => go("availability")}><Settings2 size={14} /> Availability</button>
      <button onClick={() => go("booking")}><ExternalLink size={14} /> Booking preview</button>
    </div>}
  </>;
}

function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <label className={`cl-field ${className}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function AppNotice({ children }: { children: ReactNode }) {
  return <div className="cl-preview-note"><ShieldCheck size={15} /><span>{children}</span></div>;
}

export function Calendars() {
  const initial = (() => {
    if (typeof window === "undefined") return "directory" as Screen;
    const screen = new URLSearchParams(window.location.search).get("screen");
    return screen === "availability" || screen === "booking" ? screen : "directory";
  })();
  const [screen, setScreen] = useState<Screen>(initial);
  const [calendars, setCalendars] = useState<CalendarRecord[]>(seedCalendars);
  const [activeId, setActiveId] = useState(sharedSeed.id);
  const [draft, setDraft] = useState<CalendarRecord>(sharedSeed);
  const [editing, setEditing] = useState(initial === "availability");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("All appointment types");
  const [modeFilter, setModeFilter] = useState("All calendars");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [bookingDate, setBookingDate] = useState(datesAhead(2));
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [guest, setGuest] = useState<Guest>(blankGuest());
  const [bookingStep, setBookingStep] = useState<"details" | "review" | "confirmed" | "manage">("details");
  const [bookingId, setBookingId] = useState("CH-2048");
  const [cancelled, setCancelled] = useState(false);
  const [memberFlowOpen, setMemberFlowOpen] = useState(false);
  const [calendarChoice, setCalendarChoice] = useState(sharedSeed.id);
  const [timeZone, setTimeZone] = useState("America/Chicago");
  const active = calendars.find(calendar => calendar.id === activeId) ?? sharedSeed;
  const publicCalendar = screen === "booking" && editing && draft.id === calendarChoice
    ? draft
    : calendars.find(calendar => calendar.id === calendarChoice) ?? active;
  const visible = useMemo(() => calendars.filter(calendar =>
    `${calendar.name} ${calendar.owner} ${calendar.staff.join(" ")} ${calendar.kind}`.toLowerCase().includes(query.toLowerCase()) &&
    (kindFilter === "All appointment types" || calendar.kind === kindFilter) &&
    (modeFilter === "All calendars" || calendar.mode === modeFilter)
  ), [calendars, query, kindFilter, modeFilter]);
  const bookingOptions = useMemo(() => {
    const options = calendars.filter(calendar => calendar.active || calendar.id === calendarChoice)
      .map(calendar => editing && calendar.id === draft.id ? draft : calendar);
    if (editing && !options.some(calendar => calendar.id === draft.id)) options.unshift(draft);
    return options;
  }, [calendars, calendarChoice, editing, draft]);

  const go = (next: Screen) => {
    if (next === "booking" && screen === "availability" && editing) {
      setCalendarChoice(draft.id);
      setActiveId(draft.id);
      setTimeZone(draft.timezone);
    }
    setScreen(next);
    const url = new URL(window.location.href);
    url.searchParams.set("screen", next);
    window.history.replaceState({}, "", url.toString());
    if (next === "availability" && !editing) {
      const target = calendars.find(calendar => calendar.id === activeId) ?? calendars.find(calendar => calendar.id === sharedSeed.id) ?? sharedSeed;
      setActiveId(target.id);
      setDraft({ ...target, plans: target.plans.map(day => ({ ...day, windows: day.windows.map(window => ({ ...window })) })), exceptions: [...target.exceptions] });
      setEditing(true);
    }
    if (next === "booking") {
      setBookingStep("details");
      setSelectedSlot("");
    }
  };
  const toast = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 2600);
  };
  const beginEdit = (record: CalendarRecord) => {
    setActiveId(record.id);
    setDraft({ ...record, plans: record.plans.map(day => ({ ...day, windows: day.windows.map(window => ({ ...window })) })), exceptions: [...record.exceptions] });
    setEditing(true);
    setScreen("availability");
    const url = new URL(window.location.href); url.searchParams.set("screen", "availability"); window.history.replaceState({}, "", url.toString());
  };
  const beginCreate = () => {
    const next = newCalendar();
    setActiveId(next.id); setDraft(next); setEditing(true); setScreen("availability");
    const url = new URL(window.location.href); url.searchParams.set("screen", "availability"); window.history.replaceState({}, "", url.toString());
  };
  const saveCalendar = () => {
    if (!draft.name.trim()) { setError("Add a calendar name to continue."); return; }
    if (!draft.staff.length) { setError("Choose at least one available staff member."); return; }
    if (draft.plans.every(day => !day.enabled || !day.windows.length)) { setError("Add at least one weekly availability window."); return; }
    if (draft.plans.some(day => day.enabled && day.windows.some(window => !window.start || !window.end || toMinutes(window.end) <= toMinutes(window.start)))) {
      setError("Each enabled time window needs an end time after its start time.");
      return;
    }
    setCalendars(current => current.some(calendar => calendar.id === draft.id)
      ? current.map(calendar => calendar.id === draft.id ? { ...draft, name: draft.name.trim() } : calendar)
      : [{ ...draft, name: draft.name.trim() }, ...current]);
    setError(""); setEditing(false); toast("Calendar saved in this local preview.");
  };
  const cancelEdit = () => { setError(""); setEditing(false); setDraft(active); };
  const patchDraft = (updates: Partial<CalendarRecord>) => setDraft(current => ({ ...current, ...updates }));
  const setPlan = (index: number, updater: (day: DayPlan) => DayPlan) => patchDraft({ plans: draft.plans.map((day, i) => i === index ? updater(day) : day) });
  const addException = () => patchDraft({ exceptions: [...draft.exceptions, { id: `ex-${Date.now()}`, date: datesAhead(7), label: "Time off · add details", kind: "Time off" }] });
  const toggleCalendar = (record: CalendarRecord) => {
    setCalendars(current => current.map(calendar => calendar.id === record.id ? { ...calendar, active: !calendar.active } : calendar));
    toast(`${record.name} ${record.active ? "deactivated" : "activated"} in this local preview.`);
  };
  const copyLink = async (link: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(`https://${link}`);
      toast("Preview link copied.");
    } catch {
      toast("Couldn’t copy. Select the preview link to copy it.");
    }
  };
  const days = Array.from({ length: 7 }, (_, index) => datesAhead(index + weekOffset * 7));
  const dateDay = new Date(`${bookingDate}T12:00:00`).getDay();
  const busyDate = datesAhead(2);
  const slots = useMemo(() => {
    const distance = dayDistance(bookingDate, datesAhead(0));
    if (distance < 0 || distance > publicCalendar.horizon) return [];
    const plan = publicCalendar.plans[dateDay];
    const extraHours = publicCalendar.exceptions.some(exception => exception.date === bookingDate && exception.kind === "Extra hours");
    const windows = [...(plan?.enabled ? plan.windows : []), ...(extraHours && !plan?.enabled ? [{ start: "09:00", end: "13:00" }] : [])];
    if (!windows.length) return [];
    const result: { time: string; available: boolean; reason?: string; host: string }[] = [];
    const dayOff = publicCalendar.exceptions.filter(exception => exception.date === bookingDate && exception.kind === "Time off");
    const unavailableStaff = publicCalendar.staff.filter(person => dayOff.some(exception =>
      !publicCalendar.staff.some(name => exception.label.toLowerCase().includes(name.toLowerCase())) ||
      exception.label.toLowerCase().includes(person.toLowerCase())
    ));
    windows.forEach(window => {
      const start = toMinutes(window.start);
      const end = toMinutes(window.end);
      for (let time = start; time + publicCalendar.duration <= end; time += 30) {
        const at = fromMinutes(time);
        const busy = bookingDate === busyDate && at === "15:00";
        const availableHosts = publicCalendar.staff.filter(person => !unavailableStaff.includes(person));
        const host = publicCalendar.mode === "Shared pool" ? availableHosts[0] ?? publicCalendar.staff[0] : publicCalendar.staff[0];
        const timeOff = publicCalendar.mode === "Personal"
          ? unavailableStaff.includes(publicCalendar.owner)
          : availableHosts.length === 0;
        result.push({ time: at, available: !busy && !timeOff, reason: busy ? "Sample member booking" : timeOff ? "Coach time off" : undefined, host });
      }
    });
    return result;
  }, [publicCalendar, dateDay, bookingDate, busyDate]);
  const chosenSlot = slots.find(slot => slot.time === selectedSlot);
  const openPublic = (record: CalendarRecord) => {
    setEditing(false);
    setCalendarChoice(record.id);
    setActiveId(record.id);
    setDraft(record);
    setTimeZone(record.timezone);
    go("booking");
  };
  const previewDraft = () => {
    setCalendarChoice(draft.id);
    setActiveId(draft.id);
    setTimeZone(draft.timezone);
    go("booking");
  };
  const submitDetails = () => {
    if (!selectedSlot) { setError("Choose an available time first."); return; }
    if (!guest.guardian.trim() || !guest.email.trim() || !guest.athlete.trim()) { setError("Add the guardian name, email, and athlete name to continue."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guest.email)) { setError("Enter a valid email address."); return; }
    setError(""); setBookingStep("review");
  };
  const confirmBooking = () => {
    setBookingId(`CH-${Math.floor(3000 + Math.random() * 6000)}`);
    setBookingStep("confirmed");
  };
  const startReschedule = () => { setCancelled(false); setSelectedSlot(""); setBookingStep("details"); toast("Choose a new time to reschedule this sample booking."); };
  const cancelBooking = () => { setCancelled(true); setBookingStep("manage"); toast("Sample booking cancelled locally."); };

  return <div className="cl-app">
    {screen !== "booking" && <BrandHeader screen={screen} go={go} />}
    {screen === "directory" && <main className="cl-main">
      <div className="cl-heading">
        <div><div className="cl-eyebrow">CALENDARS · FRISCO ACADEMY</div><h1>Calendars</h1><p>Keep assessment slots and staff availability in one familiar place.</p></div>
        <div className="cl-head-actions"><button className="cl-button" onClick={() => go("booking")}><ExternalLink size={15} /> Booking preview</button><button className="cl-button primary" onClick={beginCreate}><Plus size={16} /> New calendar</button></div>
      </div>
      <section className="cl-summary">
        <div className="cl-summary-label"><span className="cl-summary-mark"><CalendarDays size={17} /></span><span><b>One calendar per appointment type</b><small>Personal calendars book one coach; shared pools assign one available host.</small></span></div>
        <div className="cl-summary-stat"><b>{calendars.filter(calendar => calendar.active).length}</b><span>active calendars</span></div>
        <div className="cl-summary-stat"><b>{calendars.filter(calendar => calendar.kind === "Assessment").length}</b><span>first assessments</span></div>
        <div className="cl-summary-stat"><b>{calendars.filter(calendar => calendar.kind === "Reassessment").length}</b><span>reassessments</span></div>
      </section>
      <section className="cl-booking-paths" aria-label="Separate lead and member booking paths">
        <article className="lead-path">
          <span className="cl-path-mark"><Users size={16}/></span>
          <div><b>Lead appointments · no member login</b><p>Share an assessment or reassessment link. Families pick an available time and submit guardian and athlete details.</p></div>
          <button className="cl-button primary" onClick={() => go("booking")}>Preview lead booking</button>
        </article>
        <article className="member-path">
          <span className="cl-path-mark"><UserRound size={16}/></span>
          <div><b>Member classes · existing sign-in stays</b><p>Members keep using the current signed-in booking calendar for their athletes and class credits.</p></div>
          <span className="cl-member-badge"><ShieldCheck size={13}/>Login required · unchanged</span>
        </article>
      </section>
      <div className="cl-toolbar">
        <div className="cl-search"><Search size={16} /><input aria-label="Search calendars" placeholder="Search calendars or staff…" value={query} onChange={event => setQuery(event.target.value)} />{query && <button aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}</div>
        <label className="cl-filter"><SlidersHorizontal size={15} /><select aria-label="Filter by appointment type" value={kindFilter} onChange={event => setKindFilter(event.target.value)}><option>All appointment types</option><option>Assessment</option><option>Reassessment</option><option>Custom</option></select></label>
        <select className="cl-select-filter" aria-label="Filter by calendar ownership" value={modeFilter} onChange={event => setModeFilter(event.target.value)}><option>All calendars</option><option>Personal</option><option>Shared pool</option></select>
        <span className="cl-results">{visible.length} calendars</span>
      </div>
      <section className="cl-table-card">
        <div className="cl-table-scroll"><table className="cl-table">
          <thead><tr><th>Calendar</th><th>Appointment type</th><th>Availability</th><th>Assigned staff</th><th>Duration</th><th>Status</th><th aria-label="Actions"></th></tr></thead>
          <tbody>{visible.map(record => <tr key={record.id}>
            <td><div className="cl-calendar-cell"><span className={`cl-cal-icon ${record.kind.toLowerCase()}`}><CalendarDays size={17} /></span><span><b>{record.name}</b><small>{record.location.split(" · ")[0]} · <button onClick={() => openPublic(record)}>Preview link</button></small></span></div></td>
            <td><span className={`cl-type ${record.kind.toLowerCase()}`}>{record.kind === "Assessment" ? "New assessment" : record.kind === "Reassessment" ? "Reassessment" : "Custom"}</span></td>
            <td><span className={`cl-mode ${record.mode === "Shared pool" ? "pool" : ""}`}>{record.mode === "Shared pool" ? <Users size={14} /> : <UserRound size={14} />}{record.mode}</span></td>
            <td><div className="cl-staff-cell"><span className="cl-avatars">{record.staff.slice(0, 3).map(person => <i title={person} key={person}>{initials(person)}</i>)}</span><span>{record.mode === "Shared pool" ? `${record.staff.length} available hosts` : record.staff[0]}</span></div></td>
            <td>{record.duration} min</td>
            <td><span className={`cl-status ${record.active ? "on" : "off"}`}><i />{record.active ? "Active" : "Inactive"}</span></td>
            <td><div className="cl-row-actions"><button className="cl-icon-button" aria-label={`Edit ${record.name} availability`} title="Edit calendar" onClick={() => beginEdit(record)}><Settings2 size={15} /></button><button className="cl-activation-toggle" aria-label={`${record.active ? "Deactivate" : "Activate"} ${record.name}`} onClick={() => toggleCalendar(record)}>{record.active ? "Deactivate" : "Activate"}</button></div></td>
          </tr>)}</tbody>
        </table>{visible.length === 0 && <div className="cl-empty"><span><Search size={20} /></span><b>No calendars found</b><p>Try another name or clear a filter.</p><button className="cl-button" onClick={() => { setQuery(""); setKindFilter("All appointment types"); setModeFilter("All calendars"); }}>Clear filters</button></div>}</div>
        <div className="cl-table-foot"><span>Calendar links are separate and can be shared from each row.</span><button onClick={() => go("availability")}>Manage weekly availability <ArrowRight size={14} /></button></div>
      </section>
      <div className="cl-two-notes">
        <div className="cl-note-card"><span className="cl-note-icon"><Users size={16} /></span><div><b>Shared means one host, not everyone</b><p>A family books one appointment. The pool picks an available coach for that slot.</p></div></div>
        <div className="cl-note-card"><span className="cl-note-icon amber"><CircleHelp size={16} /></span><div><b>Member booking conflicts</b><p>Intended behavior: member bookings should block matching staff time. This prototype uses a visible sample busy slot only.</p></div></div>
      </div>
      <AppNotice>Illustrative settings and sample records only. Changes stay in this browser preview and reset on reload.</AppNotice>
    </main>}

    {screen === "availability" && <main className="cl-main cl-editor-main">
      <div className="cl-backline"><button onClick={() => { setEditing(false); go("directory"); }}><ArrowLeft size={15} /> All calendars</button><span>/</span><span>{draft.id === sharedSeed.id ? "Hitting assessment" : draft.name || "New calendar"}</span></div>
      <div className="cl-heading cl-editor-heading">
        <div><div className="cl-eyebrow">CALENDAR SETTINGS · LOCAL PREVIEW</div><h1>{editing ? (draft.name || "New calendar") : active.name}</h1><p>Set who can be booked and when, then preview the public booking flow.</p></div>
        <div className="cl-head-actions">{editing ? <><button className="cl-button" onClick={previewDraft}><ExternalLink size={15} /> Booking preview</button><button className="cl-button" onClick={cancelEdit}>Cancel</button></> : <button className="cl-button" onClick={() => openPublic(active)}><ExternalLink size={15} /> Booking preview</button>}<button className="cl-button primary" onClick={editing ? saveCalendar : () => beginEdit(active)}>{editing ? <><Check size={15} /> Save changes</> : <><Settings2 size={15} /> Edit calendar</>}</button></div>
      </div>
      {error && <div className="cl-inline-error" role="alert"><CircleHelp size={15} />{error}</div>}
      {!editing && <div className="cl-save-banner"><CheckCircle2 size={17} /><span><b>Changes saved in local preview</b><small>These settings are not published or connected to an active calendar.</small></span><button onClick={() => openPublic(active)}>View booking preview <ArrowRight size={14} /></button></div>}
      <div className="cl-editor-grid">
        <section className="cl-panel cl-settings-panel">
          <div className="cl-panel-head"><span className="cl-step">01</span><div><h2>Appointment setup</h2><p>Calendar identity, location, and who can be booked.</p></div></div>
          <div className="cl-form-grid">
            <Field label="Calendar name"><input disabled={!editing} value={draft.name} placeholder="e.g. Hitting assessment" onChange={event => patchDraft({ name: event.target.value })} /></Field>
            <Field label="Appointment type"><select disabled={!editing} value={draft.kind} onChange={event => patchDraft({ kind: event.target.value as CalendarKind })}><option>Assessment</option><option>Reassessment</option><option>Custom</option></select></Field>
            {draft.kind === "Custom" && <Field label="Custom type label" hint="Use a short name families recognize."><input disabled={!editing} value={draft.name} onChange={event => patchDraft({ name: event.target.value })} /></Field>}
            <Field label="Appointment duration"><select disabled={!editing} value={draft.duration} onChange={event => patchDraft({ duration: Number(event.target.value) })}>{[15, 30, 45, 60, 75, 90].map(value => <option key={value} value={value}>{value} minutes</option>)}</select></Field>
            <Field label="Location"><input disabled={!editing} value={draft.location} onChange={event => patchDraft({ location: event.target.value })} /></Field>
            <Field label="Public description" className="full"><textarea disabled={!editing} rows={3} value={draft.description} onChange={event => patchDraft({ description: event.target.value })} placeholder="What should a family expect?" /></Field>
            <div className="cl-field full"><span>Staff assignment</span>
              <div className="cl-segmented">
                {(["Personal", "Shared pool"] as CalendarMode[]).map(mode => <button key={mode} disabled={!editing} className={draft.mode === mode ? "selected" : ""} onClick={() => patchDraft({ mode, staff: mode === "Personal" ? [draft.owner] : draft.staff.length > 1 ? draft.staff : [draft.owner, ...staff.filter(person => person !== draft.owner).slice(0, 2)] })}>{mode === "Personal" ? <UserRound size={15} /> : <Users size={15} />}{mode}</button>)}
              </div>
              <small>{draft.mode === "Shared pool" ? "One appointment is assigned to one available host from this pool." : "Appointments are assigned to this one staff member."}</small>
            </div>
            {draft.mode === "Personal" ? <Field label="Calendar owner"><select disabled={!editing} value={draft.owner} onChange={event => patchDraft({ owner: event.target.value, staff: [event.target.value] })}>{staff.map(person => <option key={person}>{person}</option>)}</select></Field>
              : <Field label="Available staff pool" hint="A family books one host, not the whole team."><div className={`cl-check-list ${editing ? "" : "disabled"}`}>{staff.map(person => <label key={person}><input disabled={!editing} type="checkbox" checked={draft.staff.includes(person)} onChange={event => patchDraft({ staff: event.target.checked ? [...draft.staff, person] : draft.staff.filter(value => value !== person) })} /><span className="cl-mini-avatar">{initials(person)}</span>{person}</label>)}</div></Field>}
            <Field label="Shareable booking link" hint="Unique link for this appointment type. Select the link to copy it if clipboard access is unavailable."><div className="cl-link-input"><Link2 size={15} /><input aria-label="Selectable preview link" readOnly={!editing} value={draft.link} onChange={event => patchDraft({ link: event.target.value })} /><button title="Copy link" aria-label="Copy preview link" onClick={() => void copyLink(draft.link)}><Copy size={14} /></button></div></Field>
          </div>
        </section>
        <section className="cl-panel cl-policy-panel">
          <div className="cl-panel-head"><span className="cl-step">02</span><div><h2>Booking rules</h2><p>Small guardrails for a clear family booking experience.</p></div></div>
          <div className="cl-form-grid two">
            <Field label="Timezone"><select disabled={!editing} value={draft.timezone} onChange={event => patchDraft({ timezone: event.target.value })}><option value="America/Chicago">Central Time · Chicago</option><option value="America/Denver">Mountain Time · Denver</option><option value="America/New_York">Eastern Time · New York</option><option value="America/Los_Angeles">Pacific Time · Los Angeles</option></select></Field>
            <Field label="Minimum notice"><select disabled={!editing} value={draft.notice} onChange={event => patchDraft({ notice: Number(event.target.value) })}>{[0, 4, 12, 24, 48].map(value => <option key={value} value={value}>{value === 0 ? "No minimum" : `${value} hours`}</option>)}</select></Field>
            <Field label="Buffer before"><select disabled={!editing} value={draft.before} onChange={event => patchDraft({ before: Number(event.target.value) })}>{[0, 5, 10, 15, 30].map(value => <option key={value} value={value}>{value} min</option>)}</select></Field>
            <Field label="Buffer after"><select disabled={!editing} value={draft.after} onChange={event => patchDraft({ after: Number(event.target.value) })}>{[0, 5, 10, 15, 30].map(value => <option key={value} value={value}>{value} min</option>)}</select></Field>
            <Field label="Booking horizon" className="full"><select disabled={!editing} value={draft.horizon} onChange={event => patchDraft({ horizon: Number(event.target.value) })}>{[14, 30, 45, 60, 90].map(value => <option key={value} value={value}>{value} days ahead</option>)}</select></Field>
          </div>
          <div className="cl-policy-tip"><ShieldCheck size={16} /><span>Member bookings should be treated as conflicts for the assigned coach. Calendar conflict connections are not active in this preview.</span></div>
        </section>
      </div>
      <section className="cl-panel cl-hours-panel">
        <div className="cl-panel-head cl-hours-head"><span className="cl-step">03</span><div><h2>Weekly availability</h2><p>Choose days and add more than one window when needed.</p></div><span className="cl-timezone-pill"><Clock3 size={13} />{draft.timezone === "America/Chicago" ? "Central Time" : draft.timezone.split("/").pop()?.replace("_", " ")}</span></div>
        <div className="cl-weekly">
          {draft.plans.map((day, index) => <div className={`cl-day-row ${day.enabled ? "" : "disabled"}`} key={day.day}>
            <label className="cl-day-toggle"><input type="checkbox" disabled={!editing} checked={day.enabled} onChange={event => setPlan(index, current => ({ ...current, enabled: event.target.checked, windows: event.target.checked && !current.windows.length ? [{ start: "14:00", end: "19:00" }] : current.windows }))} /><span>{dayShort[index]}</span></label>
            {day.enabled ? <div className="cl-window-list">{day.windows.map((window, windowIndex) => <div className="cl-window" key={`${day.day}-${windowIndex}`}><input aria-label={`${day.day} start time`} type="time" disabled={!editing} value={window.start} onChange={event => setPlan(index, current => ({ ...current, windows: current.windows.map((item, i) => i === windowIndex ? { ...item, start: event.target.value } : item) }))} /><span>to</span><input aria-label={`${day.day} end time`} type="time" disabled={!editing} value={window.end} onChange={event => setPlan(index, current => ({ ...current, windows: current.windows.map((item, i) => i === windowIndex ? { ...item, end: event.target.value } : item) }))} />{day.windows.length > 1 && editing && <button aria-label={`Remove ${day.day} time window`} onClick={() => setPlan(index, current => ({ ...current, windows: current.windows.filter((_, i) => i !== windowIndex) }))}><X size={14} /></button>}</div>)}
              {editing && <button className="cl-add-window" onClick={() => setPlan(index, current => ({ ...current, windows: [...current.windows, { start: "18:00", end: "20:00" }] }))}><Plus size={13} /> Add window</button>}</div>
              : <span className="cl-unavailable">Unavailable</span>}
          </div>)}
        </div>
      </section>
      <section className="cl-panel cl-exceptions-panel">
        <div className="cl-panel-head cl-exception-head"><span className="cl-step">04</span><div><h2>Dates & exceptions</h2><p>Overrides for days that do not follow the weekly pattern.</p></div>{editing && <button className="cl-button" onClick={addException}><Plus size={14} /> Add exception</button>}</div>
        <div className="cl-exception-list">
          {draft.exceptions.map(exception => <div className="cl-exception" key={exception.id}><span className={`cl-ex-icon ${exception.kind === "Time off" ? "off" : ""}`}><CalendarDays size={15} /></span>{editing ? <div className="cl-exception-fields"><input aria-label="Exception description" value={exception.label} onChange={event => patchDraft({ exceptions: draft.exceptions.map(item => item.id === exception.id ? { ...item, label: event.target.value } : item) })} /><input aria-label="Exception date" type="date" value={exception.date} onChange={event => patchDraft({ exceptions: draft.exceptions.map(item => item.id === exception.id ? { ...item, date: event.target.value } : item) })} /><select aria-label="Exception type" value={exception.kind} onChange={event => patchDraft({ exceptions: draft.exceptions.map(item => item.id === exception.id ? { ...item, kind: event.target.value as Exception["kind"] } : item) })}><option>Time off</option><option>Extra hours</option></select></div> : <span><b>{exception.label}</b><small>{dateLabel(exception.date, { weekday: "long", month: "short", day: "numeric", year: "numeric" })} · {exception.kind}</small></span>}{editing && <button aria-label="Remove date exception" onClick={() => patchDraft({ exceptions: draft.exceptions.filter(item => item.id !== exception.id) })}><X size={15} /></button>}</div>)}
          {draft.exceptions.length === 0 && <div className="cl-exception-empty">No dates off or extra hours added.</div>}
        </div>
        <AppNotice>Example dates are illustrative. A real conflict service would need to check member bookings before exposing a slot.</AppNotice>
      </section>
      <div className="cl-editor-bottom"><span>Unsaved edits stay on this screen until you choose Save changes.</span><div><button className="cl-button" onClick={previewDraft}><ExternalLink size={14} /> Preview booking page</button>{editing && <button className="cl-button primary" onClick={saveCalendar}><Check size={15} /> Save changes</button>}</div></div>
    </main>}

    {screen === "booking" && <main className="cl-public-shell">
      <div className="cl-public-top"><button className="cl-public-back" onClick={() => go("directory")}><ArrowLeft size={15} /> Return to CRM preview</button><span className="cl-public-preview"><i /> Booking page preview · local only</span></div>
      <div className="cl-public-card">
        <aside className="cl-public-intro">
          <div className="cl-public-logo"><span className="cl-mark">C<span>.</span></span><div><b>Clubhouse</b><small>INFINITE HITTING</small></div></div>
          <div className="cl-public-label">BOOK A VISIT</div>
          <h1>{publicCalendar.name}</h1>
          <p>{publicCalendar.description || "Meet the coaching team and find the right next step for your athlete."}</p>
          <div className="cl-public-meta"><span><Clock3 size={15} />{publicCalendar.duration} minutes</span><span><MapPin size={15} />{publicCalendar.location}</span><span>{publicCalendar.mode === "Shared pool" ? <Users size={15} /> : <UserRound size={15} />}{publicCalendar.mode === "Shared pool" ? `One available coach from ${publicCalendar.staff.length}` : publicCalendar.staff[0]}</span></div>
          <div className="cl-public-type">{publicCalendar.kind === "Assessment" ? "NEW ATHLETE · ASSESSMENT" : publicCalendar.kind === "Reassessment" ? "RETURNING ATHLETE · REASSESSMENT" : "APPOINTMENT"}</div>
          <div className="cl-public-footnote"><ShieldCheck size={15} />No member login or paid membership needed to request a visit.</div>
          <div className="cl-member-entry">
            <div><b>Already a member?</b><p>Your classes still use the existing signed-in member calendar. This public link is only for lead appointments.</p></div>
            <button className="cl-member-entry-button" onClick={() => setMemberFlowOpen(value => !value)} aria-expanded={memberFlowOpen}>
              <UserRound size={14}/>{memberFlowOpen ? "Hide member calendar details" : "Member calendar"}
            </button>
            {memberFlowOpen && <div className="cl-member-entry-detail" role="status">
              <strong><ShieldCheck size={14}/> Member sign-in remains required.</strong>
              <span>Members continue through the current account-based booking flow to choose a linked athlete, class and eligible credits. This lead calendar design does not replace or change that path.</span>
              <button onClick={() => setMemberFlowOpen(false)}>Return to lead booking</button>
            </div>}
          </div>
          <button className="cl-public-settings" onClick={() => beginEdit(publicCalendar)}><Settings2 size={14} /> Calendar settings</button>
        </aside>
        <section className="cl-booking-content">
              <div className="cl-booking-head">
            <div><span className="cl-public-label">SELECT A TIME</span><h2>{bookingStep === "confirmed" ? "You’re on the calendar" : bookingStep === "manage" ? "Booking update" : bookingStep === "review" ? "Review your visit" : "Find a time that works"}</h2></div>
            <label className="cl-book-type"><span>Calendar</span><select aria-label="Select booking calendar" value={calendarChoice} onChange={event => { const choice = bookingOptions.find(calendar => calendar.id === event.target.value); if (choice) { setEditing(false); setCalendarChoice(choice.id); setActiveId(choice.id); setDraft(choice); setTimeZone(choice.timezone); setSelectedSlot(""); setBookingStep("details"); } }}>{bookingOptions.map(calendar => <option key={calendar.id} value={calendar.id}>{calendar.name || "New calendar (draft)"}</option>)}</select></label>
          </div>
          {bookingStep === "confirmed" ? <div className="cl-confirmation">
            <div className="cl-confirm-icon"><Check size={27} /></div><div className="cl-confirm-kicker">LOCAL PREVIEW CONFIRMATION</div><h3>{cancelled ? "Booking cancelled" : "Visit requested"}</h3>
            <p>{cancelled ? "This sample appointment is now cancelled locally." : "Your visit is shown as confirmed in this prototype. No message was sent."}</p>
            <div className="cl-confirm-details"><div><small>Appointment</small><b>{publicCalendar.name}</b></div><div><small>Date & time · {timeZone === "America/Chicago" ? "Central Time" : timeZone.split("/").pop()?.replace("_", " ")}</small><b>{dateLabel(bookingDate, { weekday: "long", month: "long", day: "numeric" })} · {displayTime(bookingDate, selectedSlot, publicCalendar.timezone, timeZone)}</b></div><div><small>Athlete</small><b>{guest.athlete}</b></div><div><small>Coach</small><b>{chosenSlot?.host || publicCalendar.staff[0]}</b></div><div><small>Confirmation reference</small><b>{bookingId}</b></div></div>
            <div className="cl-confirm-actions"><button className="cl-button" onClick={startReschedule}>Reschedule sample</button><button className="cl-button danger" onClick={cancelBooking}>Cancel sample</button></div>
            <small className="cl-confirm-local">Changes apply only to this local preview; no outbound confirmation is sent.</small>
          </div> : bookingStep === "manage" ? <div className="cl-manage-state"><div className="cl-manage-icon"><CheckCircle2 size={25} /></div><h3>Sample booking cancelled</h3><p>This preview state does not contact the family or change a live calendar.</p><button className="cl-button primary" onClick={() => { setCancelled(false); setBookingStep("details"); }}>Book another sample visit</button></div>
          : <div className="cl-booking-flow">
            {bookingStep === "details" ? <>
              <div className="cl-calendar-select">
                <div className="cl-month-row"><button aria-label="Previous week" onClick={() => { setWeekOffset(value => value - 1); setBookingDate(date => shiftDate(date, -7)); setSelectedSlot(""); }}><ChevronLeft size={17} /></button><b>{dateLabel(bookingDate, { month: "long", year: "numeric" })}</b><button aria-label="Next week" onClick={() => { setWeekOffset(value => value + 1); setBookingDate(date => shiftDate(date, 7)); setSelectedSlot(""); }}><ChevronRight size={17} /></button></div>
                <div className="cl-day-picker">{days.map(date => {
                  const day = new Date(`${date}T12:00:00`).getDay();
                  const dateSlots = publicCalendar.plans[day]?.enabled || publicCalendar.exceptions.some(exception => exception.date === date && exception.kind === "Extra hours");
                  const inRange = dayDistance(date, datesAhead(0)) >= 0 && dayDistance(date, datesAhead(0)) <= publicCalendar.horizon;
                  return <button key={date} disabled={!dateSlots || !inRange} aria-pressed={bookingDate === date} className={bookingDate === date ? "selected" : ""} onClick={() => { setBookingDate(date); setSelectedSlot(""); setError(""); }}><small>{dayShort[day]}</small><b>{new Date(`${date}T12:00:00`).getDate()}</b><i className={dateSlots && inRange ? "dot" : ""} /></button>;
                })}</div>
                <div className="cl-zone-row"><label>Times shown in</label><select aria-label="Booking timezone" value={timeZone} onChange={event => setTimeZone(event.target.value)}><option value="America/Chicago">Central Time (CT)</option><option value="America/Denver">Mountain Time (MT)</option><option value="America/New_York">Eastern Time (ET)</option><option value="America/Los_Angeles">Pacific Time (PT)</option></select></div>
              </div>
              <div className="cl-slot-area">
                <div className="cl-slot-date"><b>{dateLabel(bookingDate, { weekday: "long", month: "long", day: "numeric" })}</b><span>{publicCalendar.duration} min visit</span></div>
                {publicCalendar.exceptions.filter(exception => exception.date === bookingDate && exception.kind === "Time off").map(exception => <div className="cl-sample-impact" key={exception.id}><span><CalendarDays size={14} /></span><span><b>{exception.id === "timeoff" ? "Sample time off" : "Time off"}</b><small>{exception.label}. {publicCalendar.mode === "Shared pool" ? "Other available pool coaches can still host." : "No appointments are offered for this calendar."}</small></span></div>)}
                {bookingDate === busyDate && <div className="cl-sample-impact busy"><span><Clock3 size={14} /></span><span><b>Sample member booking at {displayTime(busyDate, "15:00", publicCalendar.timezone, timeZone)}</b><small>This time is shown as unavailable for review; no live conflict service is connected.</small></span></div>}
                <div className="cl-time-slots">{slots.length ? slots.map(slot => <button key={slot.time} disabled={!slot.available} aria-pressed={selectedSlot === slot.time} className={`${selectedSlot === slot.time ? "selected" : ""} ${!slot.available ? "unavailable" : ""}`} onClick={() => { setSelectedSlot(slot.time); setError(""); }}><span>{displayTime(bookingDate, slot.time, publicCalendar.timezone, timeZone)}</span>{slot.available ? <small>Select</small> : <small>{slot.reason === "Sample member booking" ? "Booked" : "Time off"}</small>}</button>) : <div className="cl-no-slots"><span><CalendarDays size={17} /></span><b>No times available</b><small>Choose another day or preview a different calendar.</small></div>}</div>
                {slots.length > 0 && <div className="cl-slot-legend"><span><i />Available</span><span><i className="busy-dot" />Sample conflict / unavailable</span></div>}
              </div>
              <div className="cl-guest-form">
                <div className="cl-form-section-title"><span className="cl-step">01</span><div><h3>Who’s visiting?</h3><p>Guardian contact and athlete details. No account required.</p></div></div>
                <div className="cl-form-grid">
                  <Field label="Parent / guardian name"><input autoComplete="name" value={guest.guardian} placeholder="e.g. Avery Morgan" onChange={event => setGuest(current => ({ ...current, guardian: event.target.value }))} /></Field>
                  <Field label="Email address"><input autoComplete="email" type="email" value={guest.email} placeholder="name@example.test" onChange={event => setGuest(current => ({ ...current, email: event.target.value }))} /></Field>
                  <Field label="Phone (optional)"><input autoComplete="tel" type="tel" value={guest.phone} placeholder="(214) 555-0100" onChange={event => setGuest(current => ({ ...current, phone: event.target.value }))} /></Field>
                  <Field label="Athlete name"><input value={guest.athlete} placeholder="Player’s name" onChange={event => setGuest(current => ({ ...current, athlete: event.target.value }))} /></Field>
                  <Field label="Athlete age / team (optional)"><input value={guest.age} placeholder="e.g. 10U" onChange={event => setGuest(current => ({ ...current, age: event.target.value }))} /></Field>
                </div>
                <label className="cl-consent"><input type="checkbox" checked={guest.consent} onChange={event => setGuest(current => ({ ...current, consent: event.target.checked }))} /><span><b>Optional marketing updates</b><small>Send me occasional academy news and program updates. Not required for this booking.</small></span></label>
                {error && <div className="cl-inline-error" role="alert"><CircleHelp size={15} />{error}</div>}
                <div className="cl-book-footer"><span>By requesting a visit, you’re not enrolling in a paid membership.</span><button className="cl-button primary" onClick={submitDetails} disabled={!selectedSlot}>Review visit <ArrowRight size={15} /></button></div>
              </div>
            </> : <div className="cl-review">
              <button className="cl-review-back" onClick={() => setBookingStep("details")}><ArrowLeft size={14} /> Back to details</button>
              <div className="cl-form-section-title"><span className="cl-step">02</span><div><h3>Check the details</h3><p>Confirm this sample visit before the local preview state.</p></div></div>
              <div className="cl-review-card"><div><small>Appointment</small><b>{publicCalendar.name} · {publicCalendar.duration} minutes</b></div><div><small>Date and time</small><b>{dateLabel(bookingDate, { weekday: "long", month: "long", day: "numeric" })} at {displayTime(bookingDate, selectedSlot, publicCalendar.timezone, timeZone)} · {timeZone === "America/Chicago" ? "Central Time" : timeZone.split("/").pop()?.replace("_", " ")}</b></div><div><small>Location</small><b>{publicCalendar.location}</b></div><div><small>Guardian contact</small><b>{guest.guardian} · {guest.email}</b></div><div><small>Athlete</small><b>{guest.athlete}{guest.age ? ` · ${guest.age}` : ""}</b></div><div><small>Available host</small><b>{chosenSlot?.host || publicCalendar.staff[0]}</b></div><div><small>Marketing updates</small><b>{guest.consent ? "Opted in (optional)" : "Not opted in"}</b></div></div>
              <div className="cl-review-caution"><ShieldCheck size={16} /><span>This is a local simulation. It does not create a live booking, send a confirmation, or change contact permissions.</span></div>
              {error && <div className="cl-inline-error" role="alert">{error}</div>}
              <div className="cl-book-footer"><span>Reviewing a local sample before confirming.</span><button className="cl-button primary" onClick={confirmBooking}><Check size={15} /> Confirm sample visit</button></div>
            </div>}
          </div>}
        </section>
      </div>
      <div className="cl-public-bottom"><span>Clubhouse · Infinite Hitting</span><span>Preview only · no payments · no external calendar connection</span></div>
    </main>}
    {notice && <div className="cl-toast" role="status"><CheckCircle2 size={16} />{notice}<button aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={14} /></button></div>}
  </div>;
}
