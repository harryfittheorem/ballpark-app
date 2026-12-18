"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, LayoutGrid, List, Plus, Search, Settings2 } from "lucide-react";
import type { PipelineSnapshot, SalesOpportunity, SalesStage } from "@/lib/crm/pipeline-types";
import {
  computePipelineMetrics,
  getReferenceDate,
  matchesDateRange,
  matchesTimeframe,
  type ActivityTimeframe,
  type DateFilterField,
} from "@/lib/crm/pipeline-metrics";
import CRMExperienceDialog from "./CRMExperienceDialog";
import CRMCustomFields from "./CRMCustomFields";
import "./CRMConfigurablePipeline.css";

export type OpportunityPrefillContact = {
  contactId: string;
  name: string;
  email?: string;
  phone?: string;
  threadId?: string;
};

type Props = {
  locationId: string;
  preview: boolean;
  locationName: string;
  refreshToken?: string;
  onOpenThread: (id: string) => void;
  selectedOpportunityId?: string;
  createNew?: boolean;
  prefillContact?: OpportunityPrefillContact | null;
  editorOnly?: boolean;
  onEditorClose?: () => void;
  onOpportunityHandled?: () => void;
};
type Payload = { data?: PipelineSnapshot & { preview_key?: string }; error?: string; preview_key?: string };
type Draft = {
  name: string; contact_id: string; new_contact_name: string; new_contact_phone: string; new_contact_email: string;
  kid_id: string; thread_id: string; pipeline_id: string; stage_id: string; status: SalesOpportunity["status"];
  owner_id: string; source: string; value: string; currency: string; expected_close: string;
  next_action: string; due_at: string; loss_reason: string; contact_mode: "existing" | "new";
};
const emptyDraft = (pipelineId = "", stageId = ""): Draft => ({
  name: "", contact_id: "", new_contact_name: "", new_contact_phone: "", new_contact_email: "", kid_id: "",
  thread_id: "", pipeline_id: pipelineId, stage_id: stageId, status: "Open", owner_id: "", source: "",
  value: "", currency: "USD", expected_close: "", next_action: "", due_at: "", loss_reason: "", contact_mode: "existing",
});
const toLocalInput = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const inputToISO = (value: string) => value ? new Date(value).toISOString() : null;
const money = (value: number, currency: string) => new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(value);

export default function CRMConfigurablePipeline({ locationId, preview, locationName, onOpenThread, selectedOpportunityId, createNew, prefillContact, onOpportunityHandled, editorOnly, onEditorClose, refreshToken }: Props) {
  const [snapshot, setSnapshot] = useState<PipelineSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [view, setView] = useState<"board" | "list">("board");
  const [pipelineId, setPipelineId] = useState("");
  const [query, setQuery] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sort, setSort] = useState("name");
  const [timeframe, setTimeframe] = useState<ActivityTimeframe>("all");
  const [dateField, setDateField] = useState<DateFilterField>("expected_close");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dragId, setDragId] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SalesOpportunity | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [managerOpen, setManagerOpen] = useState(false);
  const [managerPipeline, setManagerPipeline] = useState("");
  const [pipelineName, setPipelineName] = useState("");
  const [newStageName, setNewStageName] = useState("");
  const [stageNames, setStageNames] = useState<Record<string, string>>({});
  const [archiveTarget, setArchiveTarget] = useState<{ entity: "pipeline" | "stage"; id: string; previewKey: string } | null>(null);
  const [archiveDestination, setArchiveDestination] = useState("");
  const url = useMemo(() => `/api/crm/pipelines?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`, [locationId, preview]);
  const attempt = useRef<{ scope: string; signature: string; key: string } | null>(null);
  const sequence = useRef(0);
  const currentUrl = useRef(url);
  const handledSelection = useRef("");
  const onHandledRef = useRef(onOpportunityHandled);
  currentUrl.current = url;
  onHandledRef.current = onOpportunityHandled;

  const load = useCallback(async () => {
    const requestUrl = url;
    const request = ++sequence.current;
    setLoading(true); setError("");
    try {
      const response = await fetch(requestUrl, { credentials: "include", headers: { Accept: "application/json" } });
      const payload = await response.json() as Payload;
      if (!response.ok || payload.error || !payload.data) throw new Error(payload.error || `Could not load pipelines (${response.status}).`);
      if (request !== sequence.current || requestUrl !== currentUrl.current) return;
      setSnapshot(payload.data);
      setPipelineId(current => payload.data?.pipelines.some(p => p.id === current && !p.archived) ? current : payload.data?.pipelines.find(p => p.is_default && !p.archived)?.id ?? payload.data?.pipelines.find(p => !p.archived)?.id ?? "");
    } catch (cause) { if (request === sequence.current && requestUrl === currentUrl.current) setError(cause instanceof Error ? cause.message : "Pipeline data could not be reached."); }
    finally { if (request === sequence.current && requestUrl === currentUrl.current) setLoading(false); }
  }, [url]);
  useEffect(() => {
    attempt.current = null;
    setSnapshot(null);
    setLoading(true);
    setSaving(false);
    void load();
  }, [load, refreshToken]);

  const send = useCallback(async (kind: string, fields: Record<string, unknown>) => {
    if (loading || saving) return null;
    const requestUrl = url;
    const request = ++sequence.current;
    setSaving(true); setError(""); setNotice("");
    const signature = JSON.stringify({ kind, fields });
    if (!attempt.current || attempt.current.scope !== requestUrl || attempt.current.signature !== signature) attempt.current = { scope: requestUrl, signature, key: crypto.randomUUID() };
    const key = attempt.current.key;
    try {
      const response = await fetch(requestUrl, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId, command: { kind, key, ...fields } }),
      });
      const payload = await response.json() as Payload;
      if (!response.ok || payload.error || !payload.data) throw new Error(payload.error || `The change was not confirmed (${response.status}).`);
      if (request !== sequence.current || requestUrl !== currentUrl.current) return null;
      setSnapshot(payload.data);
      attempt.current = null;
      setNotice("Saved. Opportunity estimates remain separate from memberships and payments.");
      return payload;
    } catch (cause) {
      if (request === sequence.current && requestUrl === currentUrl.current) setError(cause instanceof Error ? cause.message : "The change was not confirmed. Retry to reuse the same command key.");
      return null;
    } finally { if (request === sequence.current && requestUrl === currentUrl.current) setSaving(false); }
  }, [locationId, loading, saving, url]);

  const pipelines = useMemo(() => snapshot?.pipelines.filter(item => !item.archived) ?? [], [snapshot]);
  const canManage = Boolean(snapshot?.manage);
  const stages = useMemo(() => (snapshot?.stages ?? []).filter(stage => stage.pipeline_id === pipelineId && !stage.archived).sort((a, b) => a.position - b.position), [pipelineId, snapshot]);
  const contacts = useMemo(() => snapshot?.contacts ?? [], [snapshot]);
  const owners = useMemo(() => snapshot?.owners ?? [], [snapshot]);
  const contactFor = (id: string) => contacts.find(contact => contact.id === id);
  const active = useMemo(() => snapshot?.opportunities.filter(item => item.pipeline_id === pipelineId) ?? [], [pipelineId, snapshot]);
  const referenceDate = useMemo(() => getReferenceDate(snapshot?.generated_at), [snapshot?.generated_at]);
  const timeframeMode = dateField === "created_at" ? "created" : "activity";
  const scopedWithoutTimeframe = useMemo(() => active.filter(item => {
    const contact = contacts.find(c => c.id === item.contact_id);
    const owner = owners.find(o => o.id === item.owner_id)?.name ?? "Unassigned";
    return (!ownerFilter || owner === ownerFilter) && (!sourceFilter || item.source === sourceFilter) &&
      (!statusFilter || item.status === statusFilter) && matchesDateRange(item, dateField, dateFrom, dateTo) &&
      `${item.name} ${contact?.name ?? ""} ${contact?.phone ?? ""} ${item.source} ${item.next_action} ${owner}`.toLowerCase().includes(query.trim().toLowerCase());
  }), [active, contacts, dateField, dateFrom, dateTo, owners, ownerFilter, query, sourceFilter, statusFilter]);
  const visible = useMemo(() => scopedWithoutTimeframe.filter(item =>
    matchesTimeframe(item, timeframe, referenceDate, timeframeMode)
  ).sort((a, b) => {
    if (sort === "due") return (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity);
    if (sort === "value") return a.currency.localeCompare(b.currency) || Number(b.value ?? 0) - Number(a.value ?? 0);
    return a.name.localeCompare(b.name);
  }), [referenceDate, scopedWithoutTimeframe, sort, timeframe, timeframeMode]);
  const metrics = useMemo(
    () => computePipelineMetrics(scopedWithoutTimeframe, visible, timeframe, referenceDate),
    [referenceDate, scopedWithoutTimeframe, timeframe, visible]
  );
  const sources = [...new Set(active.map(item => item.source).filter(Boolean))].sort();
  const totalByCurrency = useMemo(() => visible.reduce<Record<string, number>>((totals, item) => {
    if (item.value !== null && Number.isFinite(Number(item.value))) totals[item.currency] = (totals[item.currency] ?? 0) + Number(item.value);
    return totals;
  }, {}), [visible]);
  const archiveDestinations = archiveTarget ? (snapshot?.stages ?? []).filter(stage =>
    !stage.archived && stage.semantic === null &&
    Boolean(snapshot?.pipelines.some(pipeline => pipeline.id === stage.pipeline_id && !pipeline.archived)) &&
    (archiveTarget.entity === "stage" ? stage.id !== archiveTarget.id : stage.pipeline_id !== archiveTarget.id)
  ) : [];

  const startNew = (stageId = stages[0]?.id ?? "") => { setEditing(null); setDraft(emptyDraft(pipelineId, stageId)); setEditorOpen(true); };
  const editOpportunity = (item: SalesOpportunity) => {
    setEditing(item);
    setEditorOpen(true);
    setDraft({
      ...emptyDraft(item.pipeline_id, item.stage_id),
      name: item.name, contact_id: item.contact_id, kid_id: item.kid_id ?? "", thread_id: item.thread_id ?? "",
      status: item.status, owner_id: item.owner_id ?? "", source: item.source, value: item.value ?? "", currency: item.currency,
      expected_close: item.expected_close ?? "", next_action: item.next_action, due_at: toLocalInput(item.due_at),
      loss_reason: item.loss_reason ?? "", contact_mode: "existing",
    });
  };
  const editOpportunityRef = useRef(editOpportunity);
  editOpportunityRef.current = editOpportunity;
  useEffect(() => {
    if (!snapshot) return;
    if (selectedOpportunityId) {
      const key = `${url}:edit:${selectedOpportunityId}`;
      if (handledSelection.current === key) return;
      const selected = snapshot.opportunities.find(item => item.id === selectedOpportunityId || item.thread_id === selectedOpportunityId);
      if (!selected) return;
      handledSelection.current = key;
      editOpportunityRef.current(selected);
      onHandledRef.current?.();
      return;
    }
    if (createNew && prefillContact) {
      const key = `${url}:create:${prefillContact.contactId}:${prefillContact.threadId || ""}`;
      if (handledSelection.current === key) return;
      handledSelection.current = key;
      const activePipelines = snapshot.pipelines.filter(p => !p.archived).sort((a, b) => a.position - b.position);
      const defaultPipeline = activePipelines.find(p => p.is_default) ?? activePipelines[0];
      const defaultPipelineId = defaultPipeline?.id ?? "";
      const defaultStageId = defaultPipelineId ? (stagesFor(snapshot.stages, defaultPipelineId)[0]?.id ?? "") : "";
      const matchedContact = snapshot.contacts.find(
        c => c.id === prefillContact.contactId || (prefillContact.threadId ? c.threads.some(t => t.id === prefillContact.threadId) : false)
      );
      setEditing(null);
      setDraft({
        ...emptyDraft(defaultPipelineId, defaultStageId),
        name: (prefillContact.name || matchedContact?.name || "").trim(),
        contact_mode: matchedContact ? "existing" : "new",
        contact_id: matchedContact?.id ?? "",
        new_contact_name: matchedContact ? "" : (prefillContact.name || "").trim(),
        new_contact_phone: matchedContact ? "" : (prefillContact.phone || "").trim(),
        new_contact_email: matchedContact ? "" : (prefillContact.email || "").trim(),
        thread_id: prefillContact.threadId || matchedContact?.threads[0]?.id || "",
        status: "Open",
      });
      setEditorOpen(true);
    }
  }, [snapshot, selectedOpportunityId, createNew, prefillContact, url]);
  const saveOpportunity = async (event: FormEvent) => {
    event.preventDefault();
    const fields: Record<string, unknown> = {
      ...(editing ? { id: editing.id, version: editing.version } : {}),
      name: draft.name.trim(), ...(draft.contact_mode === "new" && !editing
        ? { new_contact: { name: draft.new_contact_name.trim(), phone: draft.new_contact_phone.trim(), email: draft.new_contact_email.trim() } }
        : { contact_id: draft.contact_id }),
      kid_id: draft.kid_id || null, thread_id: draft.thread_id || null, pipeline_id: draft.pipeline_id, stage_id: draft.stage_id,
      status: draft.status, owner_id: draft.owner_id || null, source: draft.source.trim(), value: draft.value.trim() || null,
      currency: draft.currency.toUpperCase(), expected_close: draft.expected_close || null, next_action: draft.next_action.trim(),
      due_at: inputToISO(draft.due_at), loss_reason: draft.loss_reason.trim(),
    };
    const result = await send("opportunity_save", fields);
    if (result) { setEditing(null); setEditorOpen(false); if (editorOnly) onEditorClose?.(); }
  };
  const move = (item: SalesOpportunity, nextStage: string) => {
    if (nextStage === item.stage_id || saving) return;
    if (snapshot?.stages.find(s => s.id === nextStage)?.semantic === "Lost" && !item.loss_reason.trim()) {
      editOpportunity(item); setDraft(current => ({ ...current, stage_id: nextStage })); return;
    }
    void send("opportunity_move", { id: item.id, version: item.version, stage_id: nextStage });
  };
  const openThread = (item: SalesOpportunity) => item.thread_id && contacts.some(c => c.id === item.contact_id && c.threads.some(t => t.id === item.thread_id))
    ? onOpenThread(item.thread_id) : setNotice("No saved conversation is linked to this opportunity.");
  const savePipeline = async () => {
    if (!pipelineName.trim()) return;
    const existing = snapshot?.pipelines.find(item => item.id === managerPipeline);
    const result = await send("pipeline_save", { ...(existing ? { id: existing.id, version: existing.version } : {}), name: pipelineName.trim(), position: existing?.position ?? pipelines.length });
    if (result) {
      const saved = result.data?.pipelines.find(item => item.id === existing?.id) ?? result.data?.pipelines.find(item => item.name === pipelineName.trim());
      if (saved) { setPipelineId(saved.id); setManagerPipeline(saved.id); setPipelineName(saved.name); }
    }
  };
  const previewArchive = async (entity: "pipeline" | "stage", id: string) => {
    const result = await send("archive_preview", { entity, id });
    if (result) { setArchiveDestination(""); setArchiveTarget({ entity, id, previewKey: result.preview_key ?? result.data?.preview_key ?? "" }); }
  };
  const applyArchive = async (destination?: string) => {
    if (!archiveTarget?.previewKey) return;
    if ((snapshot?.impact?.opportunities ?? 0) > 0 && !destination) return;
    const entity = archiveTarget.entity, id = archiveTarget.id;
    const object = entity === "pipeline" ? snapshot?.pipelines.find(item => item.id === id) : snapshot?.stages.find(item => item.id === id);
    const result = await send("archive_apply", { entity, id, version: object?.version, preview_key: archiveTarget.previewKey, ...(destination ? { destination_stage_id: destination } : {}) });
    if (result) setArchiveTarget(null);
  };

  if (loading && !snapshot) return <section className="crm-ghl-live cpipe" aria-label="Loading opportunity pipelines"><header className="cp-head"><div className="cp-skeleton cp-skeleton-title"/><div className="cp-skeleton"/></header><div className="cp-skeleton-board">{[1, 2, 3].map(n => <div key={n} className="cp-skeleton cp-skeleton-card"/>)}</div></section>;
  if (!snapshot && error) return <section className="crm-ghl-live cpipe"><div className="cp-error" role="alert"><strong>Pipeline unavailable</strong><p>{error}</p><button className="cg-button" onClick={() => void load()}>Retry</button></div></section>;

  return <section className="crm-ghl-live cpipe" aria-label="Configurable opportunity pipeline">
    <div hidden={editorOnly}><header className="cp-head">
      <div><span className="cg-eyebrow">{locationName} · Sales workspace</span><h1>Opportunities</h1><p>Track the conversation and estimate. Memberships and payments live elsewhere.</p></div>
      <div className="cp-head-actions"><button className="cg-button" disabled={saving || loading} onClick={() => void load()}>Refresh</button>{canManage && <button className="cg-button" disabled={saving || loading} onClick={() => { setManagerOpen(true); setManagerPipeline(pipelineId); setPipelineName(snapshot?.pipelines.find(p => p.id === pipelineId)?.name ?? ""); }}> <Settings2 size={15}/> Manage pipeline</button>}<button className="cg-button primary" disabled={!pipelineId || saving || loading} onClick={() => startNew()}><Plus size={16}/> Add opportunity</button></div>
    </header>
    {preview && <p className="cp-preview">Preview workspace · changes are scoped to this location.</p>}
    {error && <div className="cp-error" role="alert">{error}<button className="cg-button" onClick={() => void load()}>Retry load</button></div>}
    {notice && <p className="cg-notice" role="status">{notice}</p>}
    {!pipelines.length ? <div className="cp-empty"><strong>No active pipelines yet</strong><p>Create a pipeline to begin organizing sales opportunities.</p>{canManage && <button className="cg-button primary" onClick={() => { setManagerOpen(true); setManagerPipeline(""); setPipelineName(""); }}>Create pipeline</button>}</div> : <>
      <div className="cp-toolbar">
        <label className="cp-select-label">Pipeline<select aria-label="Select pipeline" value={pipelineId} onChange={e => setPipelineId(e.target.value)}>{pipelines.map(p => <option key={p.id} value={p.id}>{p.name}{p.is_default ? " · Default" : ""}</option>)}</select></label>
        <span className="cg-count">{visible.length} opportunities</span>
        <label className="cg-search"><Search size={15}/><input aria-label="Search opportunities" placeholder="Search name, contact, source…" value={query} onChange={e => setQuery(e.target.value)}/></label>
        <select aria-label="Filter by owner" value={ownerFilter} onChange={e => setOwnerFilter(e.target.value)}><option value="">All owners</option>{owners.map(owner => <option key={owner.id}>{owner.name}</option>)}<option>Unassigned</option></select>
        <select aria-label="Filter by source" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}><option value="">All sources</option>{sources.map(source => <option key={source}>{source}</option>)}</select>
        <select aria-label="Filter by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">All statuses</option>{(["Open", "Won", "Lost", "Abandoned"] as const).map(status => <option key={status}>{status}</option>)}</select>
        <select aria-label="Sort opportunities" value={sort} onChange={e => setSort(e.target.value)}><option value="name">Sort: name</option><option value="due">Sort: next due</option><option value="value">Sort: estimate</option></select>
        <div className="cg-toggle"><button aria-label="Board view" aria-pressed={view === "board"} className={view === "board" ? "active" : ""} onClick={() => setView("board")}><LayoutGrid size={16}/></button><button aria-label="List view" aria-pressed={view === "list"} className={view === "list" ? "active" : ""} onClick={() => setView("list")}><List size={16}/></button></div>
      </div>
      <div className="cp-date-filter">
        <div className="cp-timeframe-pills" role="group" aria-label="Activity timeframe">
          {([
            { value: "all", label: "All time" },
            { value: "today", label: "Today" },
            { value: "week", label: "This week" },
            { value: "month", label: "This month" },
          ] as const).map(opt => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={timeframe === opt.value}
              className={`cp-pill ${timeframe === opt.value ? "active" : ""}`}
              onClick={() => setTimeframe(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="cp-date-controls">
          <select aria-label="Date field to filter" value={dateField} onChange={e => setDateField(e.target.value as DateFilterField)}>
            <option value="created_at">Created (new leads)</option>
            <option value="updated_at">Last activity</option>
            <option value="expected_close">Expected close date</option>
            <option value="due_at">Next action due</option>
          </select>
          <label>From<input type="date" aria-label="Date from" value={dateFrom} onChange={e => setDateFrom(e.target.value)}/></label>
          <label>To<input type="date" aria-label="Date to" value={dateTo} onChange={e => setDateTo(e.target.value)}/></label>
          {(dateFrom || dateTo) && <button type="button" className="cg-button" onClick={() => { setDateFrom(""); setDateTo(""); }}>Clear dates</button>}
        </div>
      </div>
      <div className="cp-summary-grid" aria-label="Pipeline summary metrics">
        <section className="cp-summary-card" aria-label="Leads summary">
          <small className="cp-summary-label">Leads</small>
          <div className="cp-summary-main">
            <strong>{metrics.leads.total}</strong>
            <span>{metrics.leads.newInPeriod} {metrics.leads.periodLabel}</span>
          </div>
        </section>
        <section className="cp-summary-card" aria-label="Status breakdown">
          <small className="cp-summary-label">Status</small>
          <div className="cp-status-chips">
            {(["Open", "Won", "Lost", "Abandoned"] as const).map(st => (
              <button
                key={st}
                type="button"
                aria-pressed={statusFilter === st}
                className={`cp-stat-chip cp-stat-chip--${st.toLowerCase()} ${statusFilter === st ? "active" : ""}`}
                onClick={() => setStatusFilter(current => current === st ? "" : st)}
              >
                <span>{st}</span>
                <strong>{metrics.status[st]}</strong>
              </button>
            ))}
          </div>
        </section>
        <section className="cp-summary-card" aria-label="Pipeline activity">
          <small className="cp-summary-label">Pipeline activity</small>
          <div className="cp-activity-chips">
            {([
              { key: "today", label: "Today", count: metrics.activity.today },
              { key: "week", label: "This week", count: metrics.activity.week },
              { key: "month", label: "This month", count: metrics.activity.month },
            ] as const).map(item => (
              <button
                key={item.key}
                type="button"
                aria-pressed={timeframe === item.key}
                className={`cp-activity-chip ${timeframe === item.key ? "active" : ""}`}
                onClick={() => setTimeframe(current => current === item.key ? "all" : item.key)}
              >
                <span>{item.label}</span>
                <strong>{item.count}</strong>
              </button>
            ))}
          </div>
        </section>
        <section className="cp-summary-card cp-totals" aria-label="Estimated opportunity values">
          <div className="cp-totals-values">
            {Object.entries(totalByCurrency).length ? Object.entries(totalByCurrency).map(([currency, total]) => (
              <span key={currency}><small>{currency} estimated pipeline</small><strong>{money(total, currency)}</strong></span>
            )) : <span><small>Estimated pipeline</small><strong>Not set</strong></span>}
          </div>
          <em>Estimates only · not revenue collected</em>
        </section>
      </div>
      {view === "board" ? <div className="cg-board cp-board">{stages.map(stage => {
        const rows = visible.filter(item => item.stage_id === stage.id);
        return <section className={`cg-stage cp-stage ${dragId ? "drop-ready" : ""}`} key={stage.id} aria-label={`${stage.name} stage`}
          onDragOver={e => { if (dragId && !saving && !loading) e.preventDefault(); }} onDrop={e => { e.preventDefault(); const item = visible.find(row => row.id === e.dataTransfer.getData("text/opportunity")); if (item) move(item, stage.id); setDragId(""); }}>
          <header className="cp-stage-head"><div><h2>{stage.name}</h2><span>{rows.length} {rows.length === 1 ? "opportunity" : "opportunities"}</span></div><button className="cp-add-stage" aria-label={`Add opportunity in ${stage.name}`} disabled={saving || loading} onClick={() => startNew(stage.id)}><Plus size={15}/></button></header>
          <div className="cp-stage-list" role="region" aria-label={`${stage.name} opportunities`}>
            {rows.map(item => <article key={item.id} className={`cg-opportunity cp-card ${selectedOpportunityId === item.id ? "is-selected" : ""}`} draggable={!saving && !loading}
              onDragStart={e => { setDragId(item.id); e.dataTransfer.setData("text/opportunity", item.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => setDragId("")}>
              <button className="cg-person" disabled={saving || loading} onClick={() => editOpportunity(item)}>{item.name}</button>
              <p>{contactFor(item.contact_id)?.name ?? "Contact not recorded"}{item.kid_id ? ` · ${contactFor(item.contact_id)?.athletes.find(a => a.id === item.kid_id)?.name ?? "Athlete"}` : ""}</p>
              <div className="cp-card-meta"><span>{item.status}</span><span>{item.source || "Source not set"}</span></div>
              {item.value !== null && <strong className="cp-estimate">{money(Number(item.value), item.currency)} <small>estimate</small></strong>}
              <div className="cg-next">{item.next_action || "No next action set"}</div>
              {item.due_at && <time dateTime={item.due_at}>{new Date(item.due_at).toLocaleString()}</time>}
              <footer><span>{owners.find(o => o.id === item.owner_id)?.name ?? "Unassigned"}</span><button className="cg-button cp-thread" onClick={() => openThread(item)}>Conversation</button><select aria-label={`Move ${item.name} to stage`} disabled={saving || loading} value={item.stage_id} onChange={e => move(item, e.target.value)}>{stages.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></footer>
            </article>)}
            {!rows.length && <p className="cg-empty">{visible.length ? "Drop an opportunity here or add one." : "No opportunities match these filters."}</p>}
          </div>
        </section>;
      })}</div> : <div className="cg-table-wrap"><table className="cg-table cp-table"><thead><tr><th>Opportunity</th><th>Contact</th><th>Stage</th><th>Status</th><th>Owner</th><th>Estimate</th><th>Next action</th><th>Conversation</th></tr></thead><tbody>{visible.map(item => <tr key={item.id}>
        <td><button className="cg-person" disabled={saving || loading} onClick={() => editOpportunity(item)}>{item.name}</button></td><td>{contactFor(item.contact_id)?.name ?? "Not recorded"}</td>
        <td><select aria-label={`Move ${item.name} to stage`} disabled={saving || loading} value={item.stage_id} onChange={e => move(item, e.target.value)}>{stages.map(stage => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select></td>
        <td>{item.status}</td><td>{owners.find(o => o.id === item.owner_id)?.name ?? "Unassigned"}</td><td>{item.value === null ? "Not set" : `${money(Number(item.value), item.currency)} estimate`}</td>
        <td>{item.next_action || "Not set"}</td><td><button className="cg-button" onClick={() => openThread(item)}>Open conversation</button></td></tr>)}</tbody></table>{!visible.length && <p className="cg-empty">No opportunities match these filters.</p>}</div>}
      {!stages.length && <div className="cp-empty"><strong>No active stages</strong><p>Add or restore a stage in pipeline settings.</p>{canManage && <button className="cg-button" onClick={() => { setManagerOpen(true); setManagerPipeline(pipelineId); }}>Manage stages</button>}</div>}
    </>}
    <p className="cg-notice">Stage labels organize sales only. Booking, attendance, enrollment, memberships and payments require their own verified records.</p></div>

    {editorOnly && !editorOpen && !loading && <button className="cg-button" onClick={onEditorClose}>Return to Contacts</button>}
    {editorOpen && <CRMExperienceDialog label={editing ? "Edit opportunity" : "Add new opportunity"} busy={saving} onClose={() => { setEditorOpen(false); setEditing(null); if (editorOnly) onEditorClose?.(); }} drawer>
      <div className="cp-dialog">
        <header><div><span className="cg-eyebrow">{editing ? "Edit opportunity" : "Add new opportunity"}</span><h2 id="cp-form-title">{editing?.name ?? "Add new opportunity"}</h2></div></header>
        {error && <div className="cp-error" role="alert">{error} <button className="cg-button" type="button" onClick={() => setError("")}>Dismiss</button></div>}
        {notice && <p className="cg-notice" role="status">{notice}</p>}
        <form onSubmit={saveOpportunity} className="cp-form">
          {(() => {
            const matched = contactFor(draft.contact_id);
            const isPrefilledContact = Boolean(
              prefillContact && (
                draft.contact_id === prefillContact.contactId ||
                (prefillContact.threadId && matched?.threads.some(t => t.id === prefillContact.threadId))
              )
            );
            const displayPhone = matched?.phone || (isPrefilledContact ? (prefillContact?.phone || "") : "");
            const displayEmail = (matched as { email?: string } | undefined)?.email || (isPrefilledContact ? (prefillContact?.email || "") : "");
            return (
              <div className="cp-section-block">
                <h3 className="cp-section-title">Contact details</h3>
                <div className="cp-grid">
                  {draft.contact_mode === "existing" ? (
                    <>
                      <label>Primary contact name *
                        <select
                          required
                          disabled={!!editing}
                          aria-label="Primary contact name"
                          value={draft.contact_id}
                          onChange={e => {
                            const nextId = e.target.value;
                            const nextContact = contactFor(nextId);
                            setDraft(current => ({
                              ...current,
                              contact_id: nextId,
                              kid_id: "",
                              thread_id: nextContact?.threads[0]?.id ?? "",
                              name: current.name.trim() ? current.name : (nextContact?.name ?? ""),
                            }));
                          }}
                        >
                          <option value="">Select a contact</option>
                          {contacts.map(contact => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
                        </select>
                      </label>
                      <label>Primary email
                        <input
                          type="email"
                          readOnly
                          value={displayEmail}
                          placeholder="Enter email"
                          aria-label="Primary email"
                        />
                      </label>
                      <label>Primary phone
                        <input
                          type="tel"
                          readOnly
                          value={displayPhone}
                          placeholder="Enter phone"
                          aria-label="Primary phone"
                        />
                      </label>
                      {!editing && !prefillContact && (
                        <label>Contact mode
                          <select aria-label="Choose existing or new contact" value={draft.contact_mode} onChange={e => setDraft({ ...draft, contact_mode: e.target.value as Draft["contact_mode"], contact_id: "", kid_id: "", thread_id: "" })}>
                            <option value="existing">Existing contact</option>
                            <option value="new">Create new contact</option>
                          </select>
                        </label>
                      )}
                    </>
                  ) : (
                    <>
                      <label>Primary contact name *
                        <input required maxLength={120} value={draft.new_contact_name} placeholder="Enter contact name" onChange={e => setDraft({ ...draft, new_contact_name: e.target.value })}/>
                      </label>
                      <label>Primary email
                        <input type="email" value={draft.new_contact_email} placeholder="Enter email" onChange={e => setDraft({ ...draft, new_contact_email: e.target.value })}/>
                      </label>
                      <label>Primary phone
                        <input type="tel" value={draft.new_contact_phone} placeholder="Enter phone" onChange={e => setDraft({ ...draft, new_contact_phone: e.target.value })}/>
                      </label>
                      {!editing && !prefillContact && (
                        <label>Contact mode
                          <select aria-label="Choose existing or new contact" value={draft.contact_mode} onChange={e => setDraft({ ...draft, contact_mode: e.target.value as Draft["contact_mode"], contact_id: "", kid_id: "", thread_id: "" })}>
                            <option value="existing">Existing contact</option>
                            <option value="new">Create new contact</option>
                          </select>
                        </label>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })()}
          <div className="cp-section-block">
            <h3 className="cp-section-title">Opportunity details</h3>
            <label>Opportunity name *<input required maxLength={160} value={draft.name} placeholder="Enter opportunity name" onChange={e => setDraft({ ...draft, name: e.target.value })}/></label>
            <div className="cp-grid">
              <label>Pipeline<select value={draft.pipeline_id} onChange={e => { const next = stagesFor(snapshot?.stages ?? [], e.target.value); setDraft({ ...draft, pipeline_id: e.target.value, stage_id: next[0]?.id ?? "" }); }}>{pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label>Stage<select required value={draft.stage_id} onChange={e => setDraft({ ...draft, stage_id: e.target.value })}>{(snapshot?.stages ?? []).filter(s => s.pipeline_id === draft.pipeline_id && !s.archived).sort((a,b) => a.position-b.position).map(stage => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select></label>
              <label>Status<select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as Draft["status"] })}>{(["Open", "Won", "Lost", "Abandoned"] as const).map(status => <option key={status}>{status}</option>)}</select></label>
              <label>Value<input inputMode="decimal" pattern="^[0-9]+(\.[0-9]{1,2})?$" placeholder="$ 0.00" value={draft.value} onChange={e => setDraft({ ...draft, value: e.target.value })}/></label>
              <label>Owner<select value={draft.owner_id} onChange={e => setDraft({ ...draft, owner_id: e.target.value })}><option value="">Unassigned</option>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}</select></label>
              <label>Source<input value={draft.source} placeholder="Enter source" onChange={e => setDraft({ ...draft, source: e.target.value })}/></label>
              <label>Expected close date<input type="date" value={draft.expected_close} onChange={e => setDraft({ ...draft, expected_close: e.target.value })}/></label>
              <label>Currency<input required pattern="^[A-Za-z]{3}$" maxLength={3} value={draft.currency} onChange={e => setDraft({ ...draft, currency: e.target.value.toUpperCase() })}/></label>
              <label>Athlete / child<select value={draft.kid_id} disabled={!draft.contact_id} onChange={e => setDraft({ ...draft, kid_id: e.target.value })}><option value="">None selected</option>{(contactFor(draft.contact_id)?.athletes ?? []).map(athlete => <option key={athlete.id} value={athlete.id}>{athlete.name}</option>)}</select></label>
              <label>Conversation<select value={draft.thread_id} disabled={!draft.contact_id} onChange={e => setDraft({ ...draft, thread_id: e.target.value })}><option value="">No conversation linked</option>{(contactFor(draft.contact_id)?.threads ?? []).map(thread => <option key={thread.id} value={thread.id}>{thread.label}</option>)}</select></label>
              <label>Next action<input value={draft.next_action} placeholder="Optional next step" onChange={e => setDraft({ ...draft, next_action: e.target.value })}/></label>
              <label>Action due<input type="datetime-local" value={draft.due_at} onChange={e => setDraft({ ...draft, due_at: e.target.value })}/></label>
              <label className="cp-full">Loss reason{draft.status === "Lost" && <span className="cp-required">Required for Lost</span>}<textarea required={draft.status === "Lost"} value={draft.loss_reason} onChange={e => setDraft({ ...draft, loss_reason: e.target.value })}/></label>
            </div>
          </div>
          <footer><button type="button" className="cg-button" onClick={() => { setEditing(null); setEditorOpen(false); if (editorOnly) onEditorClose?.(); }}>Cancel</button><button className="cg-button primary" disabled={saving || loading || !draft.name.trim() || (draft.contact_mode === "existing" && !draft.contact_id) || !draft.stage_id || (draft.status === "Lost" && !draft.loss_reason.trim())}>{saving ? "Saving…" : editing ? "Save opportunity" : "Create"}</button></footer>
        </form>
        {editing && snapshot?.custom_fields_ready && <CRMCustomFields locationId={locationId} preview={preview} scope="opportunity" subjectId={editing.id} title="Opportunity custom fields"/>}
      </div>
    </CRMExperienceDialog>}
    {managerOpen && canManage && <CRMExperienceDialog label="Pipeline and stage settings" busy={saving} onClose={() => setManagerOpen(false)} drawer><div className="cp-dialog cp-manager">
      <header><div><span className="cg-eyebrow">Location configuration</span><h2 id="cp-manager-title">Pipelines & stages</h2></div></header>
      {error && <div className="cp-error" role="alert">{error} <button className="cg-button" type="button" onClick={() => setError("")}>Dismiss</button></div>}
      {notice && <p className="cg-notice" role="status">{notice}</p>}
      <p className="cp-manager-note">Rename and reorder the sales structure. Operational stage semantics are controlled by the server; a label change never books, enrolls, or records attendance.</p>
      <div className="cp-manager-block"><h3>Pipeline</h3><div className="cp-inline"><select aria-label="Pipeline to manage" value={managerPipeline} onChange={e => { const selected = e.target.value; setManagerPipeline(selected); setPipelineName(snapshot?.pipelines.find(p => p.id === selected)?.name ?? ""); }}><option value="">New pipeline</option>{pipelines.map(p => <option key={p.id} value={p.id}>{p.name}{p.is_default ? " · Default" : ""}</option>)}</select><input aria-label="Pipeline name" placeholder="Pipeline name" value={pipelineName} onChange={e => setPipelineName(e.target.value)}/><button className="cg-button primary" disabled={saving || loading || !pipelineName.trim()} onClick={() => void savePipeline()}>{managerPipeline ? "Rename" : "Create"}</button></div>{managerPipeline && <div className="cp-actions"><button className="cg-button" aria-label="Move pipeline earlier" disabled={saving || loading} onClick={() => { const current = snapshot?.pipelines.find(p => p.id === managerPipeline); const before = pipelines.filter(p => p.position < (current?.position ?? 0)).sort((a,b) => b.position-a.position)[0]; if (current && before) void send("pipeline_save", { id: current.id, version: current.version, name: current.name, position: before.position }); }}><ArrowUp size={14}/> Earlier</button><button className="cg-button" aria-label="Move pipeline later" disabled={saving || loading} onClick={() => { const current = snapshot?.pipelines.find(p => p.id === managerPipeline); const after = pipelines.filter(p => p.position > (current?.position ?? 0)).sort((a,b) => a.position-b.position)[0]; if (current && after) void send("pipeline_save", { id: current.id, version: current.version, name: current.name, position: after.position }); }}><ArrowDown size={14}/> Later</button><button className="cg-button danger" disabled={saving || loading} onClick={() => void previewArchive("pipeline", managerPipeline)}>Archive pipeline</button></div>}</div>
      {managerPipeline && <div className="cp-manager-block"><h3>Stages</h3>{(snapshot?.stages ?? []).filter(s => s.pipeline_id === managerPipeline && !s.archived).sort((a,b) => a.position-b.position).map(stage => <div className="cp-stage-row" key={stage.id}><div><strong>{stage.name}</strong><small>{stage.semantic ? `Operational meaning: ${stage.semantic}` : "Custom sales stage"}</small></div><div className="cp-actions"><button className="cg-button" aria-label={`Move ${stage.name} earlier`} disabled={stage.position === 0 || saving || loading} onClick={() => void send("stage_save", { id: stage.id, version: stage.version, pipeline_id: stage.pipeline_id, name: stage.name, position: Math.max(0, stage.position - 1) })}><ArrowUp size={14}/></button><button className="cg-button" aria-label={`Move ${stage.name} later`} disabled={saving || loading} onClick={() => void send("stage_save", { id: stage.id, version: stage.version, pipeline_id: stage.pipeline_id, name: stage.name, position: stage.position + 1 })}><ArrowDown size={14}/></button><button className="cg-button danger" disabled={saving || loading} onClick={() => void previewArchive("stage", stage.id)}>Archive</button></div></div>)}
        <div className="cp-inline"><input aria-label="New stage name" placeholder="Add stage name" value={newStageName} onChange={e => setNewStageName(e.target.value)}/><button className="cg-button primary" disabled={saving || loading || !newStageName.trim()} onClick={() => { const name = newStageName.trim(); void send("stage_save", { pipeline_id: managerPipeline, name, position: stages.length }).then(result => { if (result) setNewStageName(""); }); }}>Add stage</button></div>
        {(snapshot?.stages ?? []).filter(s => s.pipeline_id === managerPipeline && !s.archived).map(stage => <div className="cp-rename-row" key={`${stage.id}-rename`}><input aria-label={`Rename ${stage.name}`} value={stageNames[stage.id] ?? ""} placeholder={`Rename ${stage.name}`} onFocus={() => { if (stageNames[stage.id] === undefined) setStageNames(current => ({ ...current, [stage.id]: stage.name })); }} onChange={e => setStageNames(current => ({ ...current, [stage.id]: e.target.value }))}/><button className="cg-button" disabled={saving || loading || !stageNames[stage.id]?.trim()} onClick={() => { const name = stageNames[stage.id]?.trim(); if (name) void send("stage_save", { id: stage.id, version: stage.version, pipeline_id: stage.pipeline_id, name, position: stage.position }).then(result => { if (result) setStageNames(current => ({ ...current, [stage.id]: "" })); }); }}>Save rename</button></div>)}
      </div>}
      <footer><button className="cg-button" onClick={() => setManagerOpen(false)}>Done</button></footer>
    </div></CRMExperienceDialog>}
    {archiveTarget && <CRMExperienceDialog label={`Archive ${archiveTarget.entity}`} busy={saving} onClose={() => setArchiveTarget(null)}>
      <div className="cp-dialog cp-confirm">
      <header><div><span className="cg-eyebrow">Dependency preview</span><h2 id="cp-archive-title">Archive this {archiveTarget.entity}?</h2></div></header>
      {error && <div className="cp-error" role="alert">{error} <button className="cg-button" type="button" onClick={() => setError("")}>Dismiss</button></div>}
      {notice && <p className="cg-notice" role="status">{notice}</p>}
      <p>Preview the server impact before applying. Nothing is deleted.</p>{snapshot?.impact && <div className="cp-impact"><span><strong>{snapshot.impact.opportunities}</strong> opportunities</span><span><strong>{snapshot.impact.rules}</strong> rules</span><span><strong>{snapshot.impact.reports}</strong> reports</span></div>}
      {snapshot?.impact?.blocked && <p className="cp-blocked">Blocked by operational semantics, rules, or reports. Resolve dependencies before archiving.</p>}
      {!!snapshot?.impact?.records?.length && <div><h3>Affected opportunities</h3><ul>{snapshot.impact.records.map(record => <li key={record.id}>{record.name} · Ref {record.id.slice(-8)}</li>)}</ul><small>Showing up to 20 records. Counts above include every affected record.</small></div>}
      {!!snapshot?.impact?.dependencies?.length && <div><h3>Referenced by</h3><ul>{snapshot.impact.dependencies.map(record => <li key={record.id}>{record.name} · {record.kind}</li>)}</ul><small>Showing up to 20 dependencies. All references must be resolved before archiving.</small></div>}
      {snapshot?.impact && snapshot.impact.opportunities > 0 && <label>Move opportunities to<select value={archiveDestination} onChange={e => setArchiveDestination(e.target.value)}><option value="">Choose destination stage</option>{archiveDestinations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      <footer><button className="cg-button" onClick={() => setArchiveTarget(null)}>Cancel</button><button className="cg-button primary" disabled={saving || !snapshot?.impact || snapshot.impact.blocked || (snapshot.impact.opportunities > 0 && (!archiveDestination || !archiveDestinations.some(stage => stage.id === archiveDestination)))} onClick={() => void applyArchive(archiveDestination)}>Confirm archive</button></footer>
      </div>
    </CRMExperienceDialog>}
  </section>;
}

function stagesFor(stages: SalesStage[], pipelineId: string) {
  return stages.filter(stage => stage.pipeline_id === pipelineId && !stage.archived).sort((a, b) => a.position - b.position);
}
