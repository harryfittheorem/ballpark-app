"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, Copy, Eye, Info,
  Link2, Plus, UserRound, Users,
} from "lucide-react";
import { calendarKindLabel, type CalendarSnapshot, type LeadCalendar } from "../../lib/crm/calendar-types";
import type { FacilityLabels } from "../../lib/labels";
import {
  CALENDAR_DAYS, applyCalendarDefaults, calendarDetailsErrors, calendarHoursErrors, calendarLinkErrors,
  calendarTimezoneOptions, formatTimezoneLabel, makeCalendarSlug,
  type CalendarErrors, type CalendarForm,
} from "../../lib/crm/calendar-form";
import CRMCalendarHours from "./CRMCalendarHours";
import { CalendarField, hoursSummary } from "./CRMCalendarFields";
import "./crm-calendar-editor.css";

const initials = (name: string) => name.trim().split(/\s+/).map(p => p[0]).join("").slice(0, 2).toUpperCase();
type CalendarWords = Pick<FacilityLabels, "staff" | "room" | "rooms" | "consultation">;
type Props = {
  form: CalendarForm; snapshot: CalendarSnapshot; busy: boolean; error: string;
  onPatch: (patch: Partial<CalendarForm>) => void; onExit: () => void;
  onSaveDraft: () => boolean; onSave: () => Promise<LeadCalendar | null>;
  onCopy: (slug: string) => Promise<void>; onCreate: () => void;
  embedded?: boolean;
  labels?: CalendarWords;
  staffHref?: string;
};

function pluralWord(word: string) {
  const lower = word.toLowerCase();
  if (lower === "staff") return "staff";
  if (/(ch|sh|x|s|z)$/.test(lower)) return `${lower}es`;
  return `${lower}s`;
}

export default function CRMCalendarEditor({ form, snapshot, busy, error, onPatch: savePatch, onExit, onSaveDraft, onSave, onCopy, onCreate, embedded = false, labels, staffHref }: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [errors, setErrors] = useState<CalendarErrors>({});
  const [dialog, setDialog] = useState<"exit" | "visitor" | null>(null);
  const [saved, setSaved] = useState<LeadCalendar | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const modal = useRef<HTMLDivElement>(null);
  const original = useRef(JSON.stringify(form));
  const isDirty = !saved && original.current !== JSON.stringify(form);
  const staffLower = labels?.staff.toLowerCase();
  const staffPlural = labels ? pluralWord(labels.staff) : "staff";
  const person = !staffLower || staffLower === "staff" ? "staff member" : staffLower;
  const unavailableHost = staffLower ? `Unavailable ${staffLower}` : "Unavailable staff";
  const names = form.hosts.map(id => snapshot.hosts.find(h => h.id === id)?.name || unavailableHost);
  const slug = form.slug.trim() || makeCalendarSlug(form.name);
  const timezoneGroups = calendarTimezoneOptions(form.timezone, snapshot.timezone);
  const openDays = form.weekly.filter(d => d.windows.length);
  const invalid = (field: string) => ({ "aria-invalid": !!errors[field], "aria-describedby": errors[field] ? `ccp-error-${field}` : undefined });
  const onPatch = (updates: Partial<CalendarForm>) => {
    savePatch(updates);
    setErrors(current => {
      if (!Object.keys(current).length) return current;
      const candidate = { ...form, ...updates };
      const remaining = { ...calendarDetailsErrors(candidate, snapshot), ...calendarHoursErrors(candidate), ...calendarLinkErrors(candidate) };
      return Object.fromEntries(Object.keys(current).filter(key => remaining[key]).map(key => [key, remaining[key]]));
    });
  };

  useEffect(() => { title.current?.focus(); }, [step, saved]);
  useEffect(() => {
    if (!isDirty) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [isDirty]);
  useEffect(() => {
    if (!dialog) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modal.current?.querySelector<HTMLElement>("button, input, select, textarea, a[href]")?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setDialog(null);
      if (event.key !== "Tab") return;
      const controls = modal.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input,select,textarea,a[href]");
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", keyboard);
    return () => { window.removeEventListener("keydown", keyboard); previous?.focus(); };
  }, [dialog, busy]);
  const showErrors = (next: CalendarErrors) => {
    setErrors(next);
    const field = Object.keys(next)[0];
    if (field) window.setTimeout(() => document.querySelector<HTMLElement>(`.ccp [data-field="${field}"]`)?.focus(), 0);
    return !field;
  };
  const next = () => {
    if (step === 1) {
      const stepOneErrors = { ...calendarDetailsErrors(form, snapshot), ...calendarLinkErrors(form) };
      if ((form.before === "" || form.after === "") && showErrors(stepOneErrors)) {
        savePatch({ before: form.before || "0", after: form.after || "0" });
      }
      if (showErrors(stepOneErrors)) setStep(2);
    } else if (step === 2 && showErrors(calendarHoursErrors(applyCalendarDefaults(form, snapshot)))) setStep(3);
  };
  const submit = async () => {
    const prepared = applyCalendarDefaults(form, snapshot);
    const details = { ...calendarDetailsErrors(form, snapshot), ...calendarLinkErrors(form) };
    const hours = calendarHoursErrors(prepared);
    if (Object.keys(details).length) { setStep(1); showErrors(details); return; }
    if (Object.keys(hours).length) { setStep(2); showErrors(hours); return; }
    const result = await onSave();
    if (result) setSaved(result);
  };
  const exit = () => isDirty ? setDialog("exit") : onExit();
  const toggleHost = (id: string) => {
    const hosts = form.hosts.includes(id) ? form.hosts.filter(h => h !== id) : [...form.hosts, id];
    onPatch({ hosts: form.mode === "Personal" ? hosts.slice(-1) : hosts });
  };
  const bookingLink = (record: LeadCalendar) => `/book-lead/${encodeURIComponent(record.slug)}`;

  const heading = saved ? "Calendar saved" : form.id ? "Edit calendar" : "Create a calendar";
  return <div className={embedded ? "ccp ccp--hub" : "ccp"}><div className="ccp-shell">
    <div className="ccp-shell-head">
      <div><button className="ccp-back" onClick={saved ? onExit : exit} disabled={busy}><ArrowLeft size={15} /> All calendars</button>
        {embedded ? <h2 className="st-section-title" ref={title} tabIndex={-1}>{heading}</h2> : <><div className="ccp-eyebrow">LEAD CALENDARS</div><h1 className="ccp-title" ref={title} tabIndex={-1}>{heading}</h1></>}
        <p className="ccp-subtitle">{saved ? "Your changes are saved." : "Choose the appointment, set your hours, and review before sharing. New calendars start inactive."}</p></div>
      {!saved && <button className="ccp-btn" onClick={() => setDialog("exit")} disabled={busy}>Save or exit</button>}
    </div>
    {error && <div className="ccp-alert" role="alert">{error}</div>}
    {saved ? <section className="ccp-card ccp-success">
      <span className="ccp-success-mark"><Check size={26} /></span><h2>{saved.name} {saved.active ? "is ready" : "was saved as inactive"}</h2>
      <p>{saved.active ? "People can use this link to find an open time without signing in." : "Public booking is disabled until you activate this calendar."}</p>
      <div className="ccp-link-box"><Link2 size={15} /><span className="ccp-link-text">{typeof window === "undefined" ? "" : window.location.origin}{bookingLink(saved)}</span>
        <button className="ccp-btn small" onClick={() => void onCopy(saved.slug)}><Copy size={13} /> Copy booking link</button></div>
      <div className="ccp-inline"><a className="ccp-btn" href={bookingLink(saved)} target="_blank" rel="noopener noreferrer"><Eye size={14} /> Preview booking page</a>
        <button className="ccp-btn" onClick={onExit}>Calendars</button><button className="ccp-btn primary" onClick={onCreate}><Plus size={14} /> Create another</button></div>
    </section> : <>
      <nav className="ccp-steps" aria-label="Calendar setup progress">{["Appointment details", "Available hours", "Review & activate"].map((label, i) =>
        <div key={label} className={`ccp-step ${step === i + 1 ? "active" : step > i + 1 ? "done" : ""}`} aria-current={step === i + 1 ? "step" : undefined}><span className="ccp-step-number">{step > i + 1 ? <Check size={13} /> : i + 1}</span>{label}</div>)}</nav>
      <div className="ccp-layout"><section className="ccp-card ccp-main-card">
        <fieldset disabled={busy} className="ccp-fieldset">
          <div className="ccp-card-heading"><div><h2>{step === 1 ? "Appointment details" : step === 2 ? "Available hours" : "Review your calendar"}</h2>
            <p>{step === 1 ? "Set the appointment people book and who will meet them." : step === 2 ? "Apply hours to several days, then adjust anything that differs." : "Nothing changes until you save. Confirm the details below."}</p></div><span className="ccp-badge">Step {step} of 3</span></div>
          {step === 1 && <div className="ccp-form-grid">
            <CalendarField field="name" label="Calendar name" errors={errors} full><input id="ccp-name" data-field="name" className="ccp-control" maxLength={120} value={form.name} {...invalid("name")} onChange={e => onPatch({ name: e.target.value })} placeholder={labels ? `For example, ${labels.consultation}` : "For example, Intro appointment"} /></CalendarField>
            <CalendarField field="description" label="Description" errors={errors} full hint="Shown to clients on the public booking page. Include location, directions, commute info, phone, email, or what to bring."><textarea id="ccp-description" data-field="description" className="ccp-control" rows={4} maxLength={2000} value={form.description} {...invalid("description")} onChange={e => onPatch({ description: e.target.value })} placeholder="Add location address, directions, parking or commute details, phone, email, or what clients should expect..." /></CalendarField>
            <CalendarField field="slug" label="Custom URL" errors={errors} full hint={form.id ? "Customize this calendar's booking link slug. Changing it updates the booking URL; previously shared links using the old slug will stop working." : "Generated from the calendar name, or type your own slug using lowercase letters, numbers, and hyphens."}><div className="ccp-url-group"><span className="ccp-url-prefix">/book-lead/</span><input id="ccp-slug" data-field="slug" className="ccp-control ccp-url-input" maxLength={100} value={slug} {...invalid("slug")} onChange={e => onPatch({ slug: e.target.value.toLowerCase().replace(/\s+/g, "-") })} placeholder="custom-calendar-slug" /></div></CalendarField>
            <CalendarField field="kind" label="Appointment type"><select id="ccp-kind" className="ccp-control" value={form.kind} onChange={e => onPatch({ kind: e.target.value as LeadCalendar["kind"] })}><option value="Assessment">{calendarKindLabel("Assessment")}</option><option value="Reassessment">{calendarKindLabel("Reassessment")}</option><option value="Custom">{calendarKindLabel("Custom")}</option></select></CalendarField>
            <CalendarField field="duration" label="Duration" errors={errors} hint="Any length in minutes. This calendar keeps its own duration."><input id="ccp-duration" data-field="duration" className="ccp-control" type="number" min={1} step={1} value={form.duration} {...invalid("duration")} onChange={e => onPatch({ duration: e.target.value })} /></CalendarField>
            <CalendarField field="before" label="Buffer before" hint="Optional minutes. Saved as 0 when left blank."><input id="ccp-before" className="ccp-control" type="number" min={0} step={1} value={form.before} onChange={e => onPatch({ before: e.target.value })} /></CalendarField>
            <CalendarField field="after" label="Buffer after" hint="Optional minutes. Saved as 0 when left blank."><input id="ccp-after" className="ccp-control" type="number" min={0} step={1} value={form.after} onChange={e => onPatch({ after: e.target.value })} /></CalendarField>
             <div className="ccp-field full"><span className="ccp-label">Who can be booked?</span><div className="ccp-choice-row">
               {([
                 { mode: "Calendar only", icon: <CalendarDays size={17} />, title: "Calendar only", description: "Book the time and resource. No coach is assigned." },
                 { mode: "Personal", icon: <UserRound size={17} />, title: "One staff member", description: "Contacts book this specific staff member." },
                 { mode: "Shared pool", icon: <Users size={17} />, title: "Available staff", description: "One available staff member from this group is assigned." },
               ] as const).map(({ mode, icon, title: choiceTitle, description }) => <button className={`ccp-choice ${form.mode === mode ? "selected" : ""}`} aria-pressed={form.mode === mode} key={mode} onClick={() => onPatch({ mode, hosts: mode === "Calendar only" ? [] : mode === "Personal" ? form.hosts.slice(0, 1) : form.hosts })}>{icon}<span><strong>{choiceTitle}</strong><small>{description}</small></span></button>)}
            </div></div>
             {form.mode === "Calendar only" ? <div className="ccp-info-strip full"><Info size={15} /><span>Bookings reserve the selected service, calendar hours, and location resource. No coach is assigned at booking or check-in.</span></div> : <div className="ccp-field full"><span className="ccp-label">{form.mode === "Personal" ? `Choose the ${person}` : "Choose who is in this shared group"}</span>
              <div className="ccp-hosts" data-field="hosts" tabIndex={-1}>{snapshot.hosts.map(host => <button className={`ccp-host ${form.hosts.includes(host.id) ? "selected" : ""}`} key={host.id} aria-pressed={form.hosts.includes(host.id)} onClick={() => toggleHost(host.id)}><span className="ccp-avatar">{initials(host.name)}</span>{host.name}{form.hosts.includes(host.id) && <Check size={13} />}</button>)}</div>
              {errors.hosts && <small className="ccp-hint error">{errors.hosts}</small>}
              {!snapshot.hosts.length && <p className="ccp-hint">No active staff are assigned to this location yet. {staffHref ? <a href={staffHref}>Add staff</a> : "Add staff"} before this calendar can name who will meet the contact.</p>}
             </div>}
            <CalendarField field="timezone" label="Timezone" errors={errors} full hint={snapshot.timezone ? `Defaults to account timezone (${snapshot.timezone}). Choose any timezone for this calendar.` : "Choose the timezone used for this calendar's availability and bookings."}>
              <select id="ccp-timezone" data-field="timezone" className="ccp-control" value={form.timezone} {...invalid("timezone")} onChange={e => onPatch({ timezone: e.target.value })}>
                {!form.timezone && <option value="">Select a timezone</option>}
                <optgroup label="Common timezones">
                  {timezoneGroups.common.map(zone => <option key={zone} value={zone}>{formatTimezoneLabel(zone, snapshot.timezone)}</option>)}
                </optgroup>
                {timezoneGroups.other.length > 0 && (
                  <optgroup label="All timezones">
                    {timezoneGroups.other.map(zone => <option key={zone} value={zone}>{formatTimezoneLabel(zone)}</option>)}
                  </optgroup>
                )}
              </select>
            </CalendarField>
          </div>}
          {step === 2 && <CRMCalendarHours form={form} onPatch={onPatch} snapshot={snapshot} errors={errors} onErrors={setErrors} staffLabel={labels?.staff} />}
          {step === 3 && <>
            <div className="ccp-review-grid">
              <div className="ccp-review-box"><h3><CalendarDays size={15} /> Appointment</h3><strong>{form.name}</strong><p>{calendarKindLabel(form.kind)} · {form.duration || "—"} minutes{form.before || form.after ? ` · buffer ${form.before || "0"}/${form.after || "0"}` : ""}</p><p>{form.mode === "Calendar only" ? "Calendar-only · no coach assigned" : form.mode === "Personal" ? "Personal calendar" : (staffLower ? `One available ${staffLower} from a shared group` : "One available staff member from a shared group")}</p>{names.length > 0 && <p>{names.join(", ")}</p>}<p><Clock3 size={12} /> {form.timezone}</p><p><Link2 size={12} /> /book-lead/{slug}</p>{form.description && <p className="ccp-preline">{form.description}</p>}<button className="ccp-back" onClick={() => setStep(1)}>Edit details</button></div>
              <div className="ccp-review-box"><h3><Clock3 size={15} /> Weekly hours</h3>{form.weekly.map(day => <div className="ccp-review-week" key={day.day}><b>{CALENDAR_DAYS[day.day].slice(0, 3)}</b><span>{hoursSummary(day.windows)}</span></div>)}<button className="ccp-back" onClick={() => setStep(2)}>Edit hours</button></div>
              <div className="ccp-review-box"><h3>Booking rules</h3><p>Before / after each visit: <strong>{form.before} / {form.after} minutes</strong></p><p>Minimum notice: <strong>{form.notice} hours</strong></p><p>Book up to <strong>{form.horizon} {Number(form.horizon) === 1 ? "day" : "days"} ahead</strong></p><button className="ccp-back" onClick={() => setStep(2)}>Review booking rules</button></div>
              <div className="ccp-review-box"><h3>Time off & special hours</h3>{form.exceptions.length ? form.exceptions.map((e, i) => <p key={i}><strong>{e.date}</strong><br />{e.host_id ? snapshot.hosts.find(h => h.id === e.host_id)?.name : `All selected ${staffPlural || "staff"}`} · {hoursSummary(e.windows)}</p>) : <p>No date exceptions.</p>}</div>
            </div>
             <div className="ccp-info-strip" style={{ marginTop: 14 }}><Info size={15} /><span>{form.mode === "Calendar only" ? "Slots respect calendar hours, location capacity, the selected resource, existing bookings, and buffers. No coach is assigned." : staffLower ? `Slots also respect each ${staffLower}’s availability, existing appointments, and buffers. Public booking does not replace member sessions.` : "Slots also respect each staff member’s availability, existing appointments, and buffers. Public booking does not replace member sessions."}</span></div>
            <div className="ccp-form-grid" style={{ marginTop: 18 }}>
              <CalendarField field="active" label="Calendar status" full><select className="ccp-control" id="ccp-active" value={form.active ? "active" : "inactive"} onChange={e => onPatch({ active: e.target.value === "active" })}><option value="active">Active · allow lead bookings</option><option value="inactive">Inactive · do not allow bookings</option></select></CalendarField>
            </div>
          </>}
          {!!Object.keys(errors).length && <div className="ccp-alert" role="alert">Please review the highlighted fields before continuing.</div>}
          <div className="ccp-form-footer"><button className="ccp-btn ghost" onClick={() => step === 1 ? exit() : (setErrors({}), setStep(step === 3 ? 2 : 1))}><ArrowLeft size={14} />{step === 1 ? "Exit setup" : "Back"}</button>
            <div className="ccp-footer-right">{step === 3 ? <><button className="ccp-btn" onClick={() => setDialog("visitor")}><Eye size={14} /> Preview booking page</button><button className="ccp-btn primary" onClick={() => void submit()}>{busy ? "Saving…" : form.id ? "Save changes" : form.active ? "Activate calendar" : "Save inactive calendar"}<Check size={14} /></button></> : <button className="ccp-btn primary" onClick={next}>{step === 1 ? "Continue to hours" : "Review calendar"}<ArrowRight size={14} /></button>}</div>
          </div>
        </fieldset>
      </section><aside className="ccp-sidebar">
        <section className="ccp-card ccp-side-card"><h3 className="ccp-side-title"><CalendarDays size={15} /> Calendar at a glance</h3><strong>{form.name || "Your new calendar"}</strong>
           <dl className="ccp-glance"><div><dt>Custom URL</dt><dd>{slug ? `/book-lead/${slug}` : "Set a slug"}</dd></div><div><dt>Duration</dt><dd>{form.duration ? `${form.duration} minutes` : "Set a length"}</dd></div><div><dt>Assignment</dt><dd>{form.mode === "Calendar only" ? "No coach assigned" : names.join(", ") || "Not selected"}</dd></div><div><dt>Hours</dt><dd>{openDays.length ? `${openDays.length} days a week` : "Not set yet"}</dd></div><div><dt>Timezone</dt><dd>{form.timezone || "Not configured"}</dd></div></dl><p className="ccp-side-note">Public appointments stay separate from member sessions.</p></section>
        <section className="ccp-card ccp-side-card"><h3 className="ccp-side-title"><Info size={15} /> Good to know</h3><p className="ccp-hint">New calendars default to your account location&apos;s timezone, and each calendar can use its own timezone.</p><p className="ccp-hint">No booking policy is assumed. Confirm buffers, notice and advance-booking rules before activation.</p><button className="ccp-btn small" onClick={() => setDialog("exit")} disabled={busy}>Save draft or leave</button></section>
      </aside></div>
    </>}
    {dialog && <div className="ccp-modal-backdrop"><div className="ccp-modal" ref={modal} role="dialog" aria-modal="true" aria-labelledby="ccp-dialog-title">
      <h2 id="ccp-dialog-title">{dialog === "exit" ? "Keep your calendar setup?" : "Booking page preview"}</h2>
      {dialog === "exit" ? <>
        <p>Save an incomplete draft in this browser tab, or discard only your current changes. Saving a draft does not activate or change a calendar.</p><p>Drafts are private to your sign-in and location, survive a refresh, and end when this browser session is closed.</p>
        {error && <p className="ccp-hint error" role="alert">{error}</p>}
        <div className="ccp-modal-actions"><button className="ccp-btn" onClick={() => setDialog(null)}>Keep editing</button><button className="ccp-btn danger" onClick={onExit}>Discard current changes</button><button className="ccp-btn primary" onClick={() => { if (onSaveDraft()) setDialog(null); }} disabled={!snapshot.viewer_id}>Save draft in this tab</button></div>
      </> : <>
        <p>Preview of these unsaved details. Live dates and availability are calculated on the public page after saving.</p>
        <div className="ccp-visitor"><h3>{form.name}</h3><p className="ccp-preline">{form.description || calendarKindLabel(form.kind)}</p><p>{form.duration || "—"} minute visit · {form.timezone}</p><p>{form.mode === "Calendar only" ? "No coach assignment" : form.mode === "Personal" ? names[0] : (staffLower ? `One available ${staffLower} from the team` : "One available staff member from the team")}</p>
          <p>People choose an available time and provide their contact details. No member login is required.</p></div>
        <div className="ccp-modal-actions"><button className="ccp-btn primary" onClick={() => setDialog(null)}>Close preview</button></div>
      </>}
    </div></div>}
  </div></div>;
}
