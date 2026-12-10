"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Plus, Search, Trash2, X } from "lucide-react";
import type { CRMState } from "@/lib/crm/types";
import type { SuiteSnapshot, SuiteWorkflow, WorkflowStep } from "@/lib/crm/suite-types";
import CRMExperienceDialog from "./CRMExperienceDialog";
import type { ReactNode } from "react";
import "./ghl-experience.css";

type Props = {
  snapshot: SuiteSnapshot; state: CRMState; workflow: SuiteWorkflow | null; steps: WorkflowStep[];
  selectedId: string; busy: boolean; readOnly: boolean;
  value: (key: string, fallback?: string) => string; setValue: (key: string, value: string) => void;
  onSelect: (id: string) => void; onSteps: (steps: WorkflowStep[]) => void;
  onSave: () => Promise<boolean>; onTest: (threadId: string) => Promise<boolean>;
  onOpenLocationWorkflow: () => void;
  onCreateTag?: (name: string) => Promise<{ id: string; name: string } | null>;
  feedback?: ReactNode;
};

type TagOption = { id: string; name: string };

function WorkflowTagPicker({
  label,
  value,
  valueMode,
  tags,
  disabled,
  placeholder,
  onSelect,
  onCreateTag,
}: {
  label: string;
  value: string;
  valueMode: "id" | "name";
  tags: TagOption[];
  disabled: boolean;
  placeholder: string;
  onSelect: (nextValue: string) => void;
  onCreateTag?: (name: string) => Promise<{ id: string; name: string } | null>;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const selectedTag = value
    ? tags.find(t => (valueMode === "id" ? t.id === value : t.name.toLowerCase() === value.toLowerCase()))
    : undefined;
  const selectedLabel = selectedTag?.name || (valueMode === "name" ? value : "");
  const trimmed = search.trim();
  const matches = tags.filter(t => !trimmed || t.name.toLowerCase().includes(trimmed.toLowerCase()));
  const exactMatch = Boolean(trimmed) && tags.some(t => t.name.trim().toLowerCase() === trimmed.toLowerCase());
  const canCreate = Boolean(onCreateTag && trimmed && !exactMatch && !disabled);

  const handleCreate = async () => {
    if (!canCreate || !onCreateTag || creating) return;
    setCreating(true);
    try {
      const created = await onCreateTag(trimmed);
      if (created) {
        onSelect(valueMode === "id" ? created.id : created.name);
        setSearch("");
        setOpen(false);
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="cg-tag-combobox">
      <span className="cg-tag-combobox-label">{label}</span>
      {selectedLabel && (
        <div className="cg-tag-selected-row">
          <span className="cg-tag-pill">{selectedLabel}</span>
          {!disabled && (
            <button
              type="button"
              className="cg-tag-clear"
              aria-label={`Clear ${label.toLowerCase()}`}
              onClick={() => onSelect("")}
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}
      <div className="cg-tag-search-wrap">
        <Search size={13} />
        <input
          type="text"
          aria-label={label}
          placeholder={placeholder}
          maxLength={80}
          disabled={disabled || creating}
          value={search}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 160)}
          onChange={e => { setSearch(e.target.value); setOpen(true); }}
          onKeyDown={e => {
            if (e.key === "Enter" && canCreate && !matches.length) {
              e.preventDefault();
              void handleCreate();
            }
          }}
        />
      </div>
      {(open || Boolean(trimmed)) && !disabled && (
        <div className="cg-tag-dropdown" role="listbox" aria-label={`${label} options`}>
          {matches.map(tag => {
            const isSelected = valueMode === "id" ? value === tag.id : value.toLowerCase() === tag.name.toLowerCase();
            return (
              <button
                type="button"
                key={tag.id}
                className={isSelected ? "selected" : ""}
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  onSelect(valueMode === "id" ? tag.id : tag.name);
                  setSearch("");
                  setOpen(false);
                }}
              >
                <span>{tag.name}</span>
                {isSelected && <Check size={12} />}
              </button>
            );
          })}
          {canCreate && (
            <button
              type="button"
              className="cg-tag-create-btn"
              disabled={creating}
              onMouseDown={e => e.preventDefault()}
              onClick={() => void handleCreate()}
            >
              <span className="cg-tag-create-plus"><Plus size={12} /></span>
              <span>{creating ? "Creating…" : <>Create &amp; select <strong>&ldquo;{trimmed}&rdquo;</strong></>}</span>
            </button>
          )}
          {!matches.length && !canCreate && <p className="cg-tag-empty">No matching tags.</p>}
        </div>
      )}
    </div>
  );
}
const kinds: { type: WorkflowStep["type"]; label: string }[] = [
  { type: "wait", label: "Wait" }, { type: "branch", label: "Condition" },
  { type: "reply_or_timeout", label: "Reply or timeout" }, { type: "task", label: "Staff task" },
  { type: "tag", label: "Apply tag" }, { type: "draft", label: "Message draft" },
  { type: "sms", label: "SMS action" }, { type: "exit", label: "Exit" },
];
const triggers = [
  ["lead_created", "New inquiry"], ["stage_changed", "Stage changed"], ["tag_changed", "Tag changed"],
  ["booking", "Booking updated"], ["attendance", "Attendance updated"], ["enrollment", "Enrollment updated"],
];

export default function CRMWorkflowExperience(p: Props) {
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState("Builder");
  const [query, setQuery] = useState("");
  const [insert, setInsert] = useState<number | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [testThread, setTestThread] = useState("");
  const [testCompleted, setTestCompleted] = useState(false);
  const [waitUnits, setWaitUnits] = useState<Record<string, "minutes"|"hours"|"days">>({});
  const [logThreadFilter, setLogThreadFilter] = useState("");
  const deepLinkApplied = useRef(false);
  const onSelectRef = useRef(p.onSelect);
  onSelectRef.current = p.onSelect;
  useEffect(() => {
    if (deepLinkApplied.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const wfId = params.get("workflow_id")?.trim() || "";
    const reqTab = params.get("tab")?.trim().toLowerCase() || "";
    const threadId = params.get("thread_id")?.trim() || "";
    if (!wfId) return;
    const found = p.snapshot.workflows.find(w => w.id === wfId);
    if (!found) return;
    deepLinkApplied.current = true;
    onSelectRef.current(found.id);
    setEditing(true);
    if (reqTab === "logs" || reqTab === "execution_logs") setTab("Execution logs");
    else if (reqTab === "history") setTab("Enrollment history");
    else if (reqTab === "settings") setTab("Settings");
    if (threadId) setLogThreadFilter(threadId);
  }, [p.snapshot.workflows]);
  const workflow = p.workflow;
  const name = p.value("name", workflow?.name ?? "");
  const trigger = p.value("trigger", workflow?.trigger ?? "lead_created");
  const reentry = p.value("reentry", workflow?.reentry ?? "never");
  const tags = p.snapshot.records.filter(r => r.kind === "tag");
  const tagOptions: TagOption[] = tags.map(tag => ({ id: tag.id, name: String(tag.data.name || tag.id) }));
  const runs = p.snapshot.records.filter(r => r.kind === "run" && r.data.workflow_id === workflow?.id);
  const record = p.snapshot.records.find(r => r.id === workflow?.id);
  const history = Array.isArray(record?.data.history) ? record.data.history as Record<string, unknown>[] : [];
  const dirty = !workflow || name !== workflow.name || trigger !== workflow.trigger ||
    reentry !== workflow.reentry || JSON.stringify(p.steps) !== JSON.stringify(workflow.steps) ||
    (["source", "program", "stage", "tag"] as const).some(key => p.value(`filter_${key}`, workflow.filters?.[key] ?? "") !== (workflow.filters?.[key] ?? ""));
  const validTargets = (step: WorkflowStep) => !["branch", "reply_or_timeout"].includes(step.type) ||
    Boolean(step.yes && step.no && p.steps.some(s => s.id === step.yes) && p.steps.some(s => s.id === step.no) &&
      (!step.unknown || p.steps.some(s => s.id === step.unknown)));
  const valid = Boolean(name.trim() && p.steps.length && p.steps.every(step => validTargets(step) &&
    (!["wait", "reply_or_timeout"].includes(step.type) || Number.isInteger(step.minutes) && Number(step.minutes) > 0)));
  function getWaitUnit(stepId: string, minutes: number | undefined): "minutes"|"hours"|"days" {
    if (waitUnits[stepId]) return waitUnits[stepId];
    const m = minutes ?? 30;
    if (m >= 1440 && m % 1440 === 0) return "days";
    if (m >= 60 && m % 60 === 0) return "hours";
    return "minutes";
  }
  function getWaitDisplay(stepId: string, minutes: number | undefined): number {
    const m = minutes ?? 30;
    const unit = getWaitUnit(stepId, minutes);
    if (unit === "days") return m / 1440;
    if (unit === "hours") return m / 60;
    return m;
  }
  function setWaitValue(stepId: string, displayVal: number, unit: "minutes"|"hours"|"days") {
    const mult = unit === "days" ? 1440 : unit === "hours" ? 60 : 1;
    update(stepId, { minutes: Math.max(1, Math.round(displayVal * mult)) });
  }
  const choose = (id: string) => { p.onSelect(id); setEditing(true); setTab("Builder"); setInsert(null); setTestOpen(false); setTestCompleted(false); };
  const update = (id: string, patch: Partial<WorkflowStep>) => {
    p.onSteps(p.steps.map(step => step.id === id ? { ...step, ...patch } : step)); setTestCompleted(false);
  };
  const add = (type: WorkflowStep["type"], after: number) => {
    const step: WorkflowStep = { id: crypto.randomUUID(), type,
      ...(["wait", "reply_or_timeout"].includes(type) ? { minutes: 30 } : {}),
      ...(type === "branch" ? { field: "stage", equals: "" } : {}),
      ...(["draft", "sms", "task", "reply_or_timeout"].includes(type) ? { text: "" } : {}),
    };
    const next = [...p.steps]; next.splice(after + 1, 0, step); p.onSteps(next); setInsert(null); setTestCompleted(false);
  };
  const insertControl = (index: number) => <div className="cg-node-wrap"><div className="cg-line"/>
    <button className="cg-plus" aria-label={index < 0 ? "Add first action" : `Add action after step ${index + 1}`} disabled={p.readOnly || p.busy} onClick={() => setInsert(insert === index ? null : index)}>+</button>
    {insert === index && <div className="cg-actions" aria-label="Choose action type">{kinds.map(kind => <button className="cg-button" key={kind.type} onClick={() => add(kind.type, index)}>{kind.label}</button>)}</div>}
    <div className="cg-line"/></div>;
  const target = (step: WorkflowStep, key: "yes" | "no" | "unknown", label: string) => <label>{label}<select value={step[key] || ""} onChange={e => update(step.id, { [key]: e.target.value })} disabled={p.readOnly || p.busy}>
    <option value="">{key === "unknown" ? "Stop for human review" : "Choose action"}</option>
    {p.steps.filter(s => s.id !== step.id).map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {kinds.find(k => k.type === s.type)?.label || s.type} · {s.text || s.id.slice(0, 8)}</option>)}
  </select></label>;

  return <section className="crm-ghl-live" aria-label="Workflow workspace">
    {!editing ? <>
      <header className="cg-heading"><div><span className="cg-eyebrow">{p.state.location.name} · Automation</span><h1>Workflows</h1><p>Clear, reviewable follow-up rules for the front desk team.</p></div>
        <button className="cg-button primary" disabled={p.readOnly || p.busy} onClick={() => choose("__new__")}><Plus size={16}/> Create workflow</button></header>
      <div className="cg-toolbar"><label className="cg-search"><input aria-label="Search workflows" placeholder="Search workflows" value={query} onChange={e => setQuery(e.target.value)}/></label><span className="cg-count">{p.snapshot.workflows.length + 1} workflows</span></div>
      <div className="cg-table-wrap"><table className="cg-table"><thead><tr><th>Workflow name</th><th>Trigger</th><th>Status</th><th/></tr></thead><tbody>
        {"location inquiry follow-up".includes(query.toLowerCase()) && <tr><td><strong>Location inquiry follow-up</strong><small>Built-in sequence · v{p.state.workflow.version}</small></td><td>New inquiry</td><td>{p.state.workflow.enabled ? "Enabled" : "Paused"}</td><td><button className="cg-button" onClick={p.onOpenLocationWorkflow}>Open location workflow</button></td></tr>}
        {p.snapshot.workflows.filter(w => `${w.name} ${w.trigger} ${w.status}`.toLowerCase().includes(query.toLowerCase())).map(w => <tr key={w.id}><td><strong>{w.name}</strong><small>{w.steps.length} steps · v{w.version}</small></td><td>{triggers.find(t => t[0] === w.trigger)?.[1] || w.trigger}</td><td>{w.status}<small>{w.pause_new ? "New runs paused" : "New runs enabled"} · {w.pause_outbound ? "Outbound paused" : "Outbound enabled"}</small></td><td><button className="cg-button" onClick={() => choose(w.id)}>Open builder</button></td></tr>)}
      </tbody></table></div>
    </> : <>
      <div className="cg-builder-top"><button className="cg-button" onClick={() => { setEditing(false); setTestOpen(false); }}><ArrowLeft size={15}/> Workflows list</button>
        <input aria-label="Workflow name" value={name} placeholder="Workflow name" disabled={p.readOnly || p.busy} onChange={e => p.setValue("name", e.target.value)}/>
        <span className="cg-tag">{workflow?.status || "Unsaved draft"}{dirty ? " · Unsaved edits" : ""}</span></div>
      <div className="cg-toolbar"><span>Standard builder</span><span className="cg-count">{p.steps.length} actions</span><span style={{ flex: 1 }}/>
        <button className="cg-button" disabled={p.busy || !workflow || dirty} onClick={() => { setTestOpen(true); setTestCompleted(false); }}>Test workflow</button>
        <button className="cg-button" disabled={p.busy || p.readOnly || !valid || !dirty} onClick={() => void p.onSave()}>Save draft</button>
        <button className="cg-button primary" disabled title="Activation requires separate approval; this integration does not activate workflows.">Publish</button></div>
      <div className="cg-tabs" role="tablist">{["Builder", "Settings", "Enrollment history", "Execution logs"].map(label => <button key={label} role="tab" aria-selected={tab === label} className={tab === label ? "active" : ""} onClick={() => setTab(label)}>{label}</button>)}</div>
      {tab === "Builder" ? <div className="cg-canvas">
        <article className="cg-node"><header><strong>Trigger</strong></header><label>Starts when<select aria-label="Workflow trigger" disabled={p.readOnly || p.busy} value={trigger} onChange={e => p.setValue("trigger", e.target.value)}>{triggers.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <details className="cg-trigger-filters" open={trigger === "tag_changed" || undefined}><summary>Filter (optional)</summary><div className="cg-trigger-filter-body">
            {(["source", "program", "stage"] as const).map(key => <label key={key}>Filter by {key}<input value={p.value(`filter_${key}`, workflow?.filters?.[key] || "")} disabled={p.readOnly || p.busy} placeholder={`All ${key} values`} onChange={e => p.setValue(`filter_${key}`, e.target.value)}/></label>)}
            <WorkflowTagPicker
              label="Filter by tag"
              value={p.value("filter_tag", workflow?.filters?.tag || "")}
              valueMode="name"
              tags={tagOptions}
              disabled={p.readOnly || p.busy}
              placeholder="Search or type a new tag…"
              onSelect={next => p.setValue("filter_tag", next)}
              onCreateTag={p.onCreateTag}
            />
            <small>Leave blank to match any value. Filters apply before enrollment.</small>
          </div></details>
        </article>
        {insertControl(-1)}
        {p.steps.map((step, index) => <div key={step.id} className="cg-node-wrap">
          <article className="cg-node"><header><strong>{kinds.find(k => k.type === step.type)?.label || step.type}</strong><button className="cg-button" aria-label={`Remove step ${index + 1}`} disabled={p.busy || p.readOnly} onClick={() => { p.onSteps(p.steps.filter(s => s.id !== step.id)); setTestCompleted(false); }}><Trash2 size={15}/></button></header>
            <small>Step {index + 1} · {step.id.slice(0, 8)}</small>
            {["wait", "reply_or_timeout"].includes(step.type) && <div className="cg-wait-row"><label>Wait<input aria-label={`Step ${index + 1} wait amount`} type="number" min={1} style={{ width: 72 }} value={getWaitDisplay(step.id, step.minutes)} disabled={p.readOnly || p.busy} onChange={e => { const unit = getWaitUnit(step.id, step.minutes); setWaitValue(step.id, Number(e.target.value), unit); }}/></label><select aria-label={`Step ${index + 1} wait unit`} value={getWaitUnit(step.id, step.minutes)} disabled={p.readOnly || p.busy} onChange={e => { const unit = e.target.value as "minutes"|"hours"|"days"; setWaitUnits(u => ({ ...u, [step.id]: unit })); setWaitValue(step.id, getWaitDisplay(step.id, step.minutes), unit); }}><option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option></select></div>}
            {["task", "draft", "sms", "reply_or_timeout"].includes(step.type) && <label>{step.type === "task" ? "Task instructions" : "Message wording"}<textarea aria-label={`Step ${index + 1} wording`} value={step.text ?? ""} disabled={p.readOnly || p.busy} onChange={e => update(step.id, { text: e.target.value })}/></label>}
            {step.type === "branch" && <><label>Field<select value={step.field || "stage"} disabled={p.readOnly || p.busy} onChange={e => update(step.id, { field: e.target.value as WorkflowStep["field"] })}>{["stage", "consent", "verified", "hold"].map(field => <option key={field}>{field}</option>)}</select></label><label>Equals<input value={step.equals || ""} disabled={p.readOnly || p.busy} onChange={e => update(step.id, { equals: e.target.value })}/></label></>}
            {["branch", "reply_or_timeout"].includes(step.type) && <>{target(step, "yes", step.type === "branch" ? "If yes" : "If contact replies")}{target(step, "no", step.type === "branch" ? "If no" : "If time expires")}{target(step, "unknown", "If unknown")}</>}
            {step.type === "tag" && (
              <WorkflowTagPicker
                label="Tag"
                value={step.tag_id || ""}
                valueMode="id"
                tags={tagOptions}
                disabled={p.readOnly || p.busy}
                placeholder="Search or type a new tag…"
                onSelect={next => update(step.id, { tag_id: next })}
                onCreateTag={p.onCreateTag}
              />
            )}
            {step.type === "exit" && <p>End this workflow run.</p>}
            {step.type === "sms" && <small>Sending remains subject to saved authority, consent and location transport policy.</small>}
            {!validTargets(step) && <p role="alert">Choose valid target actions before saving.</p>}
          </article>{insertControl(index)}
        </div>)}
        {!p.steps.length && <p className="cg-empty">Add an action using + to start this draft.</p>}
      </div> : tab === "Settings" ? <div className="cg-panel"><h2>Enrollment & safety</h2><div className="cg-form">
        <label>Re-entry<select value={reentry} disabled={p.readOnly || p.busy} onChange={e => p.setValue("reentry", e.target.value)}><option value="never">Never</option><option value="after_exit">After previous run exits</option></select></label>
        {(["source", "program", "stage"] as const).map(key => <label key={key}>Filter by {key}<input value={p.value(`filter_${key}`, workflow?.filters?.[key] || "")} disabled={p.readOnly || p.busy} onChange={e => p.setValue(`filter_${key}`, e.target.value)}/><small>Leave blank for all {key} values.</small></label>)}
      </div><p className="cg-notice">Consent, STOP, staff holds, booking evidence, contact windows and location limits cannot be bypassed here. The location time zone is {p.state.location.timezone}.</p>
        <p>Saving an edited published workflow creates a draft and pauses new enrollments. It does not activate the draft or change existing outbound pause settings.</p>
      </div> : <div className="cg-panel cg-history"><h2>{tab}</h2>
        {tab === "Enrollment history" ? (runs.length ? runs.map(run => <article key={run.id}><strong>{String(run.data.status || "Unknown")}</strong><p>{String(run.data.reason || "No reason recorded")}</p><small>{new Date(run.updated_at).toLocaleString()}</small></article>) : <p>No persisted enrollments for this workflow.</p>)
          : (() => {
              const filteredRuns = logThreadFilter
                ? runs.filter(run => String(run.data.thread_id || "") === logThreadFilter)
                : runs;
              const matchedThread = logThreadFilter ? p.state.threads.find(t => t.id === logThreadFilter) : undefined;
              return <>
                {logThreadFilter && (
                  <div className="cg-notice" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <span>Showing execution logs for <strong>{matchedThread ? `${matchedThread.parent}${matchedThread.athlete ? ` · ${matchedThread.athlete}` : ""}` : `contact thread ${logThreadFilter.slice(-8)}`}</strong></span>
                    <button type="button" className="cg-button" onClick={() => setLogThreadFilter("")}>Show all logs</button>
                  </div>
                )}
                {!logThreadFilter && history.map((entry, index) => <article key={index}><strong>Published version {String(entry.version || "")}</strong><p>{String(entry.published_at || "")}</p></article>)}
                {filteredRuns.map(run => {
                  const runThread = p.state.threads.find(t => t.id === String(run.data.thread_id || ""));
                  const runHistory = Array.isArray(run.data.history) ? run.data.history as Record<string, unknown>[] : [];
                  return (
                    <article key={run.id}>
                      <strong>{String(run.data.status || "Unknown")}{runThread ? ` · ${runThread.parent}` : ""}</strong>
                      <p>{String(run.data.reason || run.data.exit_reason || "No execution detail recorded")}</p>
                      <small>{new Date(run.updated_at).toLocaleString()}{run.data.cursor ? ` · Step: ${String(run.data.cursor)}` : ""}</small>
                      {runHistory.length > 0 && (
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 11 }}>
                          {runHistory.map((step, i) => (
                            <li key={i}>{String(step.step || step.type || step.action || "Step")}: {String(step.result || step.status || "")}{step.at ? ` (${new Date(String(step.at)).toLocaleString()})` : ""}</li>
                          ))}
                        </ul>
                      )}
                    </article>
                  );
                })}
                {!filteredRuns.length && (logThreadFilter || !history.length) && (
                  <p>{logThreadFilter ? "No execution log records found for this contact in this workflow." : "No execution records have been persisted for this workflow."}</p>
                )}
                <small>This view shows persisted run summaries and publication history, not invented per-step delivery events.</small>
              </>;
            })()}
      </div>}
      <p className="cg-notice">Draft edits stay with this operator and location until saved. Save before testing. Automated owner assignment is not supported by the current builder. Publishing is outside this staging integration.</p>
    </>}
    {testOpen && <CRMExperienceDialog label="Test workflow" busy={p.busy} onClose={() => setTestOpen(false)}>
      {p.feedback}
      <h2>Test saved workflow</h2><p>The server simulates the saved draft. No contact is enrolled and no message is sent.</p>
      <label>Sample conversation <select aria-label="Test conversation" value={testThread} onChange={e => { setTestThread(e.target.value); setTestCompleted(false); }}><option value="">Choose a conversation</option>{p.state.threads.map(thread => <option key={thread.id} value={thread.id}>{thread.parent} · {thread.athlete}</option>)}</select></label>
      <div className="cg-actions"><button className="cg-button" disabled={p.busy || dirty || !testThread} onClick={async () => { setTestCompleted(false); if (await p.onTest(testThread)) setTestCompleted(true); }}>Run simulation</button><button className="cg-button" onClick={() => setTestOpen(false)}>Close test</button></div>
      {testCompleted && p.snapshot.simulation && <div className="cg-history" aria-live="polite">{p.snapshot.simulation.steps.map((step, index) => <article key={`${step.id}:${index}`}><strong>{step.type}</strong><p>{step.result}</p><small>{step.at}</small></article>)}</div>}
    </CRMExperienceDialog>}
  </section>;
}
