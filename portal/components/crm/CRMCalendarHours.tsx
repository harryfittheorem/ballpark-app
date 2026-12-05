"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Plus, SlidersHorizontal, X } from "lucide-react";
import type { CalendarSnapshot, CalendarWindow } from "../../lib/crm/calendar-types";
import { CALENDAR_DAYS, calendarHoursErrors, type CalendarErrors, type CalendarForm } from "../../lib/crm/calendar-form";
import { CalendarField, hoursSummary } from "./CRMCalendarFields";

type Props = {
  form: CalendarForm; snapshot: CalendarSnapshot; errors: CalendarErrors;
  onPatch: (value: Partial<CalendarForm>) => void; onErrors: (value: CalendarErrors) => void;
  staffLabel?: string;
};

function pluralWord(word: string) {
  const lower = word.toLowerCase();
  if (lower === "staff") return "staff";
  if (/(ch|sh|x|s|z)$/.test(lower)) return `${lower}es`;
  return `${lower}s`;
}

export default function CRMCalendarHours({ form, snapshot, errors, onPatch, onErrors, staffLabel }: Props) {
  const [selectedDays, setSelectedDays] = useState<number[]>([]);
  const [start, setStart] = useState("09:00"), [end, setEnd] = useState("17:00");
  const [rulesOpen, setRulesOpen] = useState(() => [form.before, form.after, form.notice, form.horizon].some(v => v === ""));
  const [exceptionsOpen, setExceptionsOpen] = useState(false);
  const [date, setDate] = useState(""), [host, setHost] = useState("");
  const [windows, setWindows] = useState<CalendarWindow[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [exceptionError, setExceptionError] = useState("");
  const [applied, setApplied] = useState("");
  useEffect(() => {
    if (["before", "after", "notice", "horizon"].some(k => errors[k])) setRulesOpen(true);
    if (errors.exceptions || errors.availability?.startsWith("Special date")) setExceptionsOpen(true);
  }, [errors]);
  const patchDay = (day: number, next: CalendarWindow[]) => onPatch({ weekly: form.weekly.map(d => d.day === day ? { ...d, windows: next } : d) });
  const apply = () => {
    if (!selectedDays.length || !start || !end || end <= start) { onErrors({ availability: "Choose days and an end time later than the start." }); return; }
    onPatch({ weekly: form.weekly.map(d => selectedDays.includes(d.day) ? { ...d, windows: [{ start, end }] } : d) });
    onErrors({}); setApplied(`Hours applied to ${selectedDays.length} ${selectedDays.length === 1 ? "day" : "days"}.`);
  };
  const resetException = () => { setEditing(null); setDate(""); setHost(""); setWindows([]); setExceptionError(""); };
  const addException = () => {
    const entry = { date, ...(host ? { host_id: host } : {}), windows: windows.map(w => ({ ...w })) };
    const next = editing === null ? [...form.exceptions, entry] : form.exceptions.map((e, i) => i === editing ? entry : e);
    const validation = calendarHoursErrors({ ...form, active: false, weekly: form.weekly.map(d => ({ ...d, windows: [] })), exceptions: next });
    const error = validation.exceptions || validation.availability;
    if (error) { setExceptionError(error); return; }
    onPatch({ exceptions: next }); resetException(); onErrors({});
  };
  const setExceptionWindow = (index: number, patch: Partial<CalendarWindow>) => setWindows(current => current.map((w, i) => i === index ? { ...w, ...patch } : w));
  const staffLower = staffLabel?.toLowerCase();
  const staffPlural = staffLabel ? pluralWord(staffLabel) : "";
  const allHosts = staffPlural ? `All selected ${staffPlural}` : "All selected coaches";
  const missingHost = staffLower ? `Unavailable ${staffLower}` : "Unavailable coach";
  const ruleFields = [
    ["before", "Before each visit · minutes"], ["after", "After each visit · minutes"],
    ["notice", "How much notice is needed? · hours"], ["horizon", "How far ahead can people book? · days"],
  ] as const;
  return <>
    <div className="ccp-apply-panel" data-field="availability" tabIndex={-1}>
      <div><strong>Apply the same hours to selected days</strong><small className="ccp-cell-sub">This replaces existing hours only on the days you select.</small>
        <div className="ccp-day-pills">{CALENDAR_DAYS.map((name, day) => <button key={name} className={`ccp-day-pill ${selectedDays.includes(day) ? "selected" : ""}`} aria-pressed={selectedDays.includes(day)} onClick={() => setSelectedDays(current => current.includes(day) ? current.filter(d => d !== day) : [...current, day])}>{name.slice(0, 3)}</button>)}</div></div>
      <div className="ccp-hours-inputs"><input className="ccp-control" type="time" aria-label="Hours start" value={start} onChange={e => setStart(e.target.value)} /><span>to</span><input className="ccp-control" type="time" aria-label="Hours end" value={end} onChange={e => setEnd(e.target.value)} /><button className="ccp-btn small" onClick={apply}>Apply</button></div>
    </div>
    {applied && <p className="ccp-hint" role="status">{applied}</p>}
    {errors.availability && <p className="ccp-hint error" role="alert">{errors.availability}</p>}
    <div className="ccp-day-list">{form.weekly.map(day => <div className={`ccp-day-row ${day.windows.length ? "" : "closed"}`} key={day.day}>
      <label className="ccp-day-toggle"><input type="checkbox" checked={!!day.windows.length} onChange={e => patchDay(day.day, e.target.checked ? [{ start, end }] : [])} />{CALENDAR_DAYS[day.day]}</label>
      <div className="ccp-windows">{day.windows.length ? <>{day.windows.map((w, index) => <div className="ccp-window" key={index}>
        <input className="ccp-control" type="time" aria-label={`${CALENDAR_DAYS[day.day]} window ${index + 1} starts`} value={w.start} onChange={e => patchDay(day.day, day.windows.map((range, i) => i === index ? { ...range, start: e.target.value } : range))} /><span>to</span>
        <input className="ccp-control" type="time" aria-label={`${CALENDAR_DAYS[day.day]} window ${index + 1} ends`} value={w.end} onChange={e => patchDay(day.day, day.windows.map((range, i) => i === index ? { ...range, end: e.target.value } : range))} />
        <button className="ccp-icon-btn" aria-label={`Remove ${CALENDAR_DAYS[day.day]} window ${index + 1}`} onClick={() => patchDay(day.day, day.windows.filter((_, i) => i !== index))}><X size={14} /></button>
      </div>)}<button className="ccp-add-window" onClick={() => patchDay(day.day, [...day.windows, { start: "", end: "" }])}><Plus size={13} /> Add another time</button></> : <span className="ccp-hint">Closed</span>}</div>
    </div>)}</div>
    <div className="ccp-rule-box" style={{ marginTop: 16 }} data-field="exceptions" tabIndex={-1}>
      <button className="ccp-rule-toggle" aria-expanded={exceptionsOpen} aria-controls="ccp-exceptions" onClick={() => setExceptionsOpen(!exceptionsOpen)}><span><strong>Time off & special hours · optional</strong><small>{staffLower && staffPlural ? `Close a date or change hours for all ${staffPlural} or one ${staffLower}.` : "Close a date or change hours for all coaches or one coach."}</small></span><ChevronDown size={16} /></button>
      {exceptionsOpen && <div className="ccp-rule-content ccp-exceptions" id="ccp-exceptions">
        {errors.exceptions && <p className="ccp-hint error" role="alert">{errors.exceptions}</p>}
        {form.exceptions.map((e, index) => <div className="ccp-exception-summary" key={index}><div><strong>{e.date}</strong><span className="ccp-exception-host">{e.host_id ? snapshot.hosts.find(h => h.id === e.host_id)?.name || missingHost : allHosts}</span></div><span className="ccp-hint">{hoursSummary(e.windows)}</span>
          <div className="ccp-inline"><button className="ccp-back" onClick={() => { setEditing(index); setDate(e.date); setHost(e.host_id || ""); setWindows(e.windows.map(w => ({ ...w }))); setExceptionError(""); }}>Edit</button><button className="ccp-icon-btn" aria-label={`Remove exception ${e.date}`} onClick={() => { onPatch({ exceptions: form.exceptions.filter((_, i) => i !== index) }); resetException(); }}><X size={14} /></button></div></div>)}
        <div className="ccp-exception-form">
          <CalendarField field="exception-date" label="Date"><input id="ccp-exception-date" className="ccp-control" type="date" value={date} onChange={e => setDate(e.target.value)} /></CalendarField>
          <CalendarField field="exception-host" label="Applies to"><select id="ccp-exception-host" className="ccp-control" value={host} onChange={e => setHost(e.target.value)}><option value="">{allHosts}</option>{form.hosts.map(id => <option key={id} value={id}>{snapshot.hosts.find(h => h.id === id)?.name || missingHost}</option>)}</select></CalendarField>
          <CalendarField field="exception-kind" label="That date will be" full><select id="ccp-exception-kind" className="ccp-control" value={windows.length ? "special" : "closed"} onChange={e => setWindows(e.target.value === "special" ? [{ start: "", end: "" }] : [])}><option value="closed">Closed</option><option value="special">Open at different hours</option></select></CalendarField>
          {!!windows.length && <div className="ccp-field full"><span className="ccp-label">Special time windows</span>{windows.map((w, i) => <div className="ccp-hours-inputs" key={i}><input className="ccp-control" type="time" aria-label={`Special hours window ${i + 1} starts`} value={w.start} onChange={e => setExceptionWindow(i, { start: e.target.value })} /><span>to</span><input className="ccp-control" type="time" aria-label={`Special hours window ${i + 1} ends`} value={w.end} onChange={e => setExceptionWindow(i, { end: e.target.value })} />{windows.length > 1 && <button className="ccp-icon-btn" aria-label={`Remove special hours window ${i + 1}`} onClick={() => setWindows(current => current.filter((_, n) => n !== i))}><X size={14} /></button>}</div>)}<button className="ccp-add-window" onClick={() => setWindows(current => [...current, { start: "", end: "" }])}><Plus size={13} /> Add another time</button></div>}
          {exceptionError && <p className="ccp-hint error" role="alert">{exceptionError}</p>}
          <div className="ccp-inline full"><button className="ccp-btn small" onClick={addException}><Plus size={13} />{editing === null ? "Add date" : "Update date"}</button>{editing !== null && <button className="ccp-btn small" onClick={resetException}>Cancel editing date</button>}</div>
        </div>
      </div>}
    </div>
    <div className="ccp-rule-box" id="ccp-booking-rules" style={{ marginTop: 14 }}>
      <button className="ccp-rule-toggle" aria-expanded={rulesOpen} aria-controls="ccp-rule-fields" onClick={() => setRulesOpen(!rulesOpen)}><span><strong><SlidersHorizontal size={13} /> Booking rules</strong><small>{ruleFields.some(([key]) => form[key] === "") ? "Set these required rules before activating. No sample defaults are used." : "Buffers, notice and how far ahead families can book."}</small></span><ChevronDown size={16} /></button>
      {rulesOpen && <div className="ccp-rule-content" id="ccp-rule-fields"><div className="ccp-rule-grid">{ruleFields.map(([key, label]) => <CalendarField key={key} label={label} field={`rule-${key}`} errors={{ [`rule-${key}`]: errors[key] }}><input id={`ccp-rule-${key}`} data-field={key} aria-invalid={!!errors[key]} aria-describedby={`ccp-error-rule-${key}`} className="ccp-control" type="number" step="1" min={key === "horizon" ? "1" : "0"} value={form[key]} onChange={e => onPatch({ [key]: e.target.value })} placeholder="Required" /></CalendarField>)}</div></div>}
    </div>
    <label className="ccp-day-toggle" style={{ marginTop: 16 }}><input type="checkbox" checked={!form.active} onChange={e => onPatch({ active: !e.target.checked })} />Keep this calendar inactive until it is ready</label>
    {!form.active && <p className="ccp-hint">You can save it with no open hours; public booking will remain disabled.</p>}
  </>;
}
