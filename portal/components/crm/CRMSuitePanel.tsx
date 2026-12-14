"use client";

import { Loader, Skeleton } from "@/components/ui/Loader";
import { useCallback, useEffect, useRef, useState } from "react";
import { peekCachedSuite, setCachedSuite, takeSharedSuite } from "./suitePrefetch";
import type { AudienceRow, SuiteOpportunity, SuiteRecord, SuiteReport, SuiteSnapshot, SuiteView, SuiteWorkflow, WorkflowStep } from "@/lib/crm/suite-types";
import type { CRMState } from "@/lib/crm/types";
import "./suite.css";
import CRMBulkTags from "./CRMBulkTags";
import CRMTestMailbox from "./CRMTestMailbox";
import CRMConfigurablePipeline from "./CRMConfigurablePipeline";
import CRMWorkflowExperience from "./CRMWorkflowExperience";
import CRMContactsExperience from "./CRMContactsExperience";
import { CRMContactCalling } from "./CRMContactCalling";
import CRMCustomFields from "./CRMCustomFields";
import CRMCustomMerge from "./CRMCustomMerge";

type GrantedLocation = { id: string; name: string };
type Props = { view: SuiteView; locationId: string; actorId: string; grantedLocations?: GrantedLocation[]; preview: boolean; state: CRMState; onOpenThread: (id: string) => void; onRefresh: () => void; experience?: "pipeline" | "workflows" | "contacts"; onOpenLocationWorkflow?: () => void; portal?: boolean; selectedContactId?: string; onContactHandled?: () => void; contactsActive?: boolean };
type ApiSuite = SuiteSnapshot & { affected_records?: unknown; mapping?: unknown; preview?: boolean; preview_reason?: string };
type ApiPayload = { suite?: ApiSuite; error?: string };
type Drafts = Record<string, string>;
type StagePreview = { actorId: string; stages: string[]; reason: string; affectedRecords: unknown; mapping: unknown; previewReason: string; createdAt: number };
type WorkflowFilters = { source?: string; program?: string; stage?: string };
type WorkflowWithFilters = SuiteWorkflow & { filters?: WorkflowFilters };
const DEFAULT_STAGES = ["New inquiry", "In follow-up", "Evaluation booked", "Evaluated", "Decision pending", "Enrolled", "Lost"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRIGGERS = ["lead_created", "stage_changed", "tag_changed", "booking", "appointment_status", "facebook_lead_form_submitted", "attendance", "enrollment", "customer_replied"];
const STEP_TYPES: WorkflowStep["type"][] = ["wait", "branch", "reply_or_timeout", "task", "tag", "remove_tag", "draft", "sms", "email", "internal_notification", "add_to_workflow", "remove_from_workflow", "find_opportunity", "upsert_opportunity", "exit"];
const recordValue = (record: SuiteRecord, key: string) => record.data[key];
const stringValue = (value: unknown, fallback = "") => typeof value === "string" || typeof value === "number" ? String(value) : fallback;
const dataString = (record: SuiteRecord, key: string, fallback = "") => stringValue(recordValue(record, key), fallback);
const importCount = (record: SuiteRecord, key: string) => {
  const summary = recordValue(record, "summary");
  const nested = summary && typeof summary === "object" ? (summary as Record<string, unknown>)[key] : undefined;
  return stringValue(recordValue(record, key), stringValue(nested, "0"));
};
const templateVersions = (record: SuiteRecord) => {
  const value = record.data.history ?? record.data.versions;
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item)) : [];
};
const safeJson = (value: unknown) => { try { return JSON.stringify(value, null, 2); } catch { return String(value); } };
const commandFingerprint = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
const dateLabel = (value?: string | null, zone?: string) => {
  if (!value) return "Not set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", ...(zone ? { timeZone: zone } : {}) }).format(date); }
  catch { return date.toLocaleString(); }
};
const facilityDateInput = (value?: string | null, zone?: string) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
  } catch { return date.toISOString().slice(0, 16); }
};
const facilityDateISO = (value: string, zone?: string) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return "";
  const [, year, month, day, hour, minute] = match;
  const desired = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  let guess = desired;
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
      const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
      const wallAsUTC = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
      guess += desired - wallAsUTC;
    }
    return new Date(guess).toISOString();
  } catch { return ""; }
};
const isKind = (record: SuiteRecord, ...kinds: string[]) => kinds.includes(record.kind.toLowerCase());
const stepsFrom = (value: string, fallback: WorkflowStep[]) => {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is WorkflowStep => !!item && typeof item === "object" && typeof (item as WorkflowStep).id === "string" && STEP_TYPES.includes((item as WorkflowStep).type)) : fallback;
  } catch { return fallback; }
};
const newStep = (type: WorkflowStep["type"]): WorkflowStep => ({ id: crypto.randomUUID(), type, ...(type === "wait" || type === "reply_or_timeout" ? { minutes: 30 } : {}), ...(type === "draft" || type === "sms" || type === "task" || type === "reply_or_timeout" ? { text: "" } : {}) });

export default function CRMSuitePanel({ view, locationId, actorId, grantedLocations = [], preview, state, onOpenThread, onRefresh, experience, onOpenLocationWorkflow, portal = false, selectedContactId, onContactHandled, contactsActive = true }: Props) {
  const scope = `${actorId}:${locationId}:${state.location.id}:${preview ? "preview" : "live"}`;
  const [drafts, setDrafts] = useState<Drafts>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const [draftsReady, setDraftsReady] = useState(false);
  const [draftsScope, setDraftsScope] = useState(scope);
  const hydratedScope = useRef("");
  const [snapshot, setSnapshot] = useState<SuiteSnapshot | null>(null);
  const [snapshotScope, setSnapshotScope] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [listMode, setListMode] = useState<"board" | "list">("board");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState("");
  const [selectedOpportunityId, setSelectedOpportunityId] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [selectedImportId, setSelectedImportId] = useState("");
  const [drillReport, setDrillReport] = useState<SuiteReport | null>(null);
  const [stagePreview, setStagePreview] = useState<StagePreview | null>(null);
  const pendingCommand = useRef<{ signature: string; key: string } | null>(null);
  const lastSavedWorkflowId = useRef<string>("");
  const firstLoad = useRef(true);
  const pendingScope = useRef(scope);

  const val = (key: string, fallback = "") => drafts[key] ?? fallback;
  const setVal = (key: string, value: string) => setDrafts((current) => ({ ...current, [key]: value }));
  const persistVal = (key: string, value: string) => {
    const next = { ...draftsRef.current, [key]: value };
    draftsRef.current = next;
    setDrafts(next);
    try { sessionStorage.setItem(`ih-suite-drafts:${actorId}:${scope}`, JSON.stringify(next)); } catch { /* Keep the value in component state if storage is unavailable. */ }
  };
  useEffect(() => {
    setDraftsReady(false);
    hydratedScope.current = "";
    try {
      const saved = sessionStorage.getItem(`ih-suite-drafts:${actorId}:${scope}`);
      setDrafts(saved ? JSON.parse(saved) as Drafts : {});
    } catch { setDrafts({}); }
    setDraftsScope(scope);
    setDraftsReady(true);
    hydratedScope.current = scope;
  }, [actorId, scope]);
  useEffect(() => {
    if (draftsReady && hydratedScope.current === scope) {
      try { sessionStorage.setItem(`ih-suite-drafts:${actorId}:${scope}`, JSON.stringify(drafts)); } catch { /* Session storage may be unavailable; in-memory drafts remain. */ }
    }
  }, [actorId, drafts, draftsReady, scope]);

  const queryUrl = useCallback(() => {
    const query = new URLSearchParams({ location_id: locationId });
    if (preview) query.set("preview", "1");
    if (view === "reports") {
      if (draftsRef.current.date_from) query.set("date_from", draftsRef.current.date_from);
      if (draftsRef.current.date_to) query.set("date_to", draftsRef.current.date_to);
      if (draftsRef.current.report_source) query.set("source", draftsRef.current.report_source);
    }
    return `/api/crm/suite?${query.toString()}`;
  }, [locationId, preview, view]);

  const reload = useCallback(async (force = false) => {
    const url = queryUrl();
    if (!force) {
      const cached = peekCachedSuite(url);
      const cachedSuite = cached?.ok ? (cached.payload as ApiPayload | null)?.suite ?? null : null;
      if (cachedSuite) {
        setSnapshot(cachedSuite);
        setSnapshotScope(scope);
        setLoading(false);
      } else {
        setLoading(true);
      }
    }
    setError(""); setDenied(false);
    try {
      // First load reuses the request the workspace started in parallel with /api/crm.
      const shared = !force && firstLoad.current ? takeSharedSuite(url) : null;
      firstLoad.current = false;
      let response: { ok: boolean; status: number }, payload: ApiPayload;
      if (shared) {
        const result = await shared;
        response = result;
        payload = (result.payload ?? {}) as ApiPayload;
      } else {
        const live = await fetch(url, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
        response = live;
        payload = await live.json() as ApiPayload;
      }
      if (!response.ok || payload.error || !payload.suite) throw Object.assign(new Error(payload.error || `Could not load the CRM suite (${response.status}).`), { status: response.status });
      setCachedSuite(url, { ok: true, status: response.status, payload });
      setSnapshot(payload.suite);
      setSnapshotScope(scope);
      setError("");
    } catch (caught) {
      const status = caught && typeof caught === "object" && "status" in caught ? Number((caught as { status: unknown }).status) : 0;
      setDenied(status === 401 || status === 403);
      setError(caught instanceof Error ? caught.message : "The CRM suite could not be reached.");
    } finally { setLoading(false); }
  }, [queryUrl, scope]);
  useEffect(() => {
    const cached = peekCachedSuite(queryUrl());
    const cachedSuite = cached?.ok ? (cached.payload as ApiPayload | null)?.suite ?? null : null;
    if (cachedSuite) {
      setSnapshot(cachedSuite);
      setSnapshotScope(scope);
      setLoading(false);
    } else {
      setSnapshot(null);
      setSnapshotScope("");
      setLoading(true);
    }
    setStagePreview(null);
  }, [scope, queryUrl]);
  useEffect(() => {
    if (!stagePreview) return;
    const remaining = Math.max(0, 5 * 60 * 1000 - (Date.now() - stagePreview.createdAt));
    const timer = window.setTimeout(() => setStagePreview(null), remaining);
    return () => window.clearTimeout(timer);
  }, [stagePreview]);
  useEffect(() => { void reload(); }, [reload]);

  const send = async (kind: string, fields: Record<string, unknown> = {}) => {
    setBusy(true); setNotice(""); setError("");
    try {
      const signature = await commandFingerprint(JSON.stringify({ kind, fields }));
      const pendingStorageKey = `ih-suite-pending:${actorId}:${scope}`;
      if (pendingScope.current !== scope) {
        pendingCommand.current = null;
        pendingScope.current = scope;
      }
      if (!pendingCommand.current) {
        try {
          const savedAttempt = sessionStorage.getItem(pendingStorageKey);
          pendingCommand.current = savedAttempt ? JSON.parse(savedAttempt) as { signature: string; key: string } : null;
        } catch { pendingCommand.current = null; }
      }
      if (!pendingCommand.current || pendingCommand.current.signature !== signature) pendingCommand.current = { signature, key: crypto.randomUUID() };
      try { sessionStorage.setItem(pendingStorageKey, JSON.stringify(pendingCommand.current)); } catch { /* Same-page retries still reuse the in-memory command key. */ }
      const command = { kind, key: pendingCommand.current.key, ...fields };
      const response = await fetch(queryUrl(), {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId, command }),
      });
      const payload = await response.json() as ApiPayload;
      if (!response.ok || payload.error || !payload.suite) throw Object.assign(new Error(payload.error || `Action was not confirmed (${response.status}).`), { status: response.status });
      if (kind === "stage_config" && fields.preview === true && payload.suite.preview !== true) throw new Error("The server did not confirm a stage preview. Apply remains disabled.");
      setSnapshot(payload.suite);
      setSnapshotScope(scope);
      setCachedSuite(queryUrl(), { ok: true, status: response.status, payload });
      if (kind === "stage_config" && fields.preview === true && payload.suite.preview === true) {
        setStagePreview({
          actorId,
          stages: Array.isArray(fields.stages) ? fields.stages.filter((stage): stage is string => typeof stage === "string") : [],
          reason: stringValue(fields.reason),
          affectedRecords: payload.suite.affected_records,
          mapping: payload.suite.mapping,
          previewReason: stringValue(payload.suite.preview_reason),
          createdAt: Date.now(),
        });
      } else if (kind === "stage_config" && fields.preview === false) setStagePreview(null);
      if (pendingCommand.current?.signature === signature) {
        pendingCommand.current = null;
        try { sessionStorage.removeItem(pendingStorageKey); } catch { /* Ignore unavailable session storage. */ }
      }
      if (kind === "workflow_save" && !fields.id) {
        const priorIds = new Set(snapshot?.workflows.map(workflow => workflow.id));
        const created = payload.suite.workflows.find(workflow => !priorIds.has(workflow.id) && workflow.name === fields.name)
          || payload.suite.workflows.find(workflow => !priorIds.has(workflow.id))
          || payload.suite.workflows.find(workflow => workflow.name === fields.name);
        if (created) {
          lastSavedWorkflowId.current = created.id;
          setSelectedWorkflowId(created.id);
          setDrafts(current => Object.fromEntries(
            Object.entries(current).filter(([key]) => !key.startsWith("workflow:__new__:") && !key.startsWith(`workflow:${created.id}:`)),
          ));
        }
      } else if ((kind === "workflow_save" || kind === "workflow_publish") && typeof fields.id === "string") {
        lastSavedWorkflowId.current = fields.id;
        setDrafts(current => Object.fromEntries(
          Object.entries(current).filter(([key]) => !key.startsWith(`workflow:${fields.id}:`)),
        ));
      }
      setNotice(kind === "workflow_simulate" ? "Simulation completed. No actions were executed." : "Saved successfully.");
      onRefresh();
      return true;
    } catch (caught) {
      const status = caught && typeof caught === "object" && "status" in caught ? Number((caught as { status: unknown }).status) : 0;
      setDenied(status === 401 || status === 403);
      setError(caught instanceof Error ? caught.message : "Action was not confirmed. Your draft is still available.");
      return false;
    } finally { setBusy(false); }
  };

  const createWorkflowTag = async (rawName: string): Promise<{ id: string; name: string } | null> => {
    const trimmed = rawName.trim();
    if (!trimmed) return null;
    const existingTag = (snapshot?.records || []).find(
      r => r.kind === "tag" && r.data.archived !== true && String(r.data.name || "").trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (existingTag) {
      return { id: existingTag.id, name: String(existingTag.data.name || trimmed).trim() };
    }
    setBusy(true); setNotice(""); setError("");
    try {
      const command = { kind: "tag_define", key: crypto.randomUUID(), name: trimmed, entity: "adult" };
      const response = await fetch(queryUrl(), {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId, command }),
      });
      const payload = await response.json() as ApiPayload;
      if (!response.ok || payload.error || !payload.suite) {
        throw Object.assign(new Error(payload.error || `Could not create tag (${response.status}).`), { status: response.status });
      }
      setSnapshot(payload.suite);
      setSnapshotScope(scope);
      const created = payload.suite.records.find(
        r => r.kind === "tag" && String(r.data.name || "").trim().toLowerCase() === trimmed.toLowerCase()
      );
      setNotice(`Created tag "${trimmed}".`);
      onRefresh();
      return created ? { id: created.id, name: String(created.data.name || trimmed) } : null;
    } catch (caught) {
      const status = caught && typeof caught === "object" && "status" in caught ? Number((caught as { status: unknown }).status) : 0;
      setDenied(status === 401 || status === 403);
      setError(caught instanceof Error ? caught.message : "Could not create tag.");
      return null;
    } finally { setBusy(false); }
  };

  const corporatePrivate = Boolean(snapshot?.capabilities.corporate);
  const opportunities = corporatePrivate ? [] : snapshot?.opportunities ?? [];
  const workflows = snapshot?.workflows ?? [];
  const records = snapshot?.records ?? [];
  const stages = snapshot?.stages?.length ? snapshot.stages : DEFAULT_STAGES;
  const stageConfigLabels = val("stages_text", DEFAULT_STAGES.join("\n")).split("\n").map((label) => label.trim());
  const canonicalStageLabels = stageConfigLabels.length === DEFAULT_STAGES.length && stageConfigLabels.every((label,index)=>label.length>0&&label.length<=80&&(!DEFAULT_STAGES.includes(label)||label===DEFAULT_STAGES[index])) && new Set(stageConfigLabels).size === DEFAULT_STAGES.length;
  const stagePreviewMatches = Boolean(stagePreview && stagePreview.actorId === actorId && canonicalStageLabels && stagePreview.reason === val("stage_reason") && stagePreview.stages.length === stageConfigLabels.length && stagePreview.stages.every((label, index) => label === stageConfigLabels[index]) && Date.now() - stagePreview.createdAt < 5 * 60 * 1000);
  const threads = corporatePrivate ? [] : state.threads;
  const mergeContactOptions = Array.from(new Map(threads.map((thread) => {
    const id = thread.family_id ? `family:${thread.family_id}` : `thread:${thread.id}`;
    return [id, { id, label: `${thread.parent || "Contact"}${thread.athlete ? ` · ${thread.athlete}` : ""}` }] as const;
  })).values());
  const mergeOpportunityOptions = opportunities.map((opportunity) => ({
    id: opportunity.id,
    label: `${opportunity.athlete} · ${opportunity.adult}`,
  }));
  const tags = records.filter((record) => isKind(record, "tag"));
  const templates = records.filter((record) => isKind(record, "template"));
  const proposals = records.filter((record) => isKind(record, "proposal"));
  const runs = corporatePrivate ? [] : records.filter((record) => isKind(record, "run"));
  const sources = records.filter((record) => isKind(record, "source"));
  const imports = corporatePrivate ? [] : records.filter((record) => isKind(record, "import"));
  const mailboxes = records.filter((record) => isKind(record, "mailbox"));
  const recoveryKinds = ["run", "import", "import_task", "source", "mailbox", "email", "match", "audit", "assistant_draft", "policy"];
  const recoveryRecords = corporatePrivate ? [] : records.filter((record) => recoveryKinds.includes(record.kind.toLowerCase()) && (["import", "run"].includes(record.kind.toLowerCase()) || (record.kind.toLowerCase() === "import_task" && dataString(record, "status").toLowerCase() === "open") || /fail|error|unknown|unmapped|quarantin|conflict|disconnect|pending|retry|blocked/i.test(`${record.kind} ${dataString(record, "status")} ${dataString(record, "reason")} ${dataString(record, "error")}`)));
  const activeWorkflow = selectedWorkflowId === "__new__" ? null : workflows.find((workflow) => workflow.id === selectedWorkflowId) ?? workflows[0] ?? null;
  const activeFilters = (activeWorkflow as WorkflowWithFilters | null)?.filters ?? {};
  const workflowDraftId = selectedWorkflowId === "__new__" ? "__new__" : activeWorkflow?.id ?? "__new__";
  const workflowDraftKey = (key: string) => `workflow:${workflowDraftId}:${key}`;
  const workflowVal = (key: string, fallback = "") => val(workflowDraftKey(key), fallback);
  const setWorkflowVal = (key: string, value: string) => setVal(workflowDraftKey(key), value);
  const editorSteps = stepsFrom(workflowVal("steps", safeJson(activeWorkflow?.steps ?? [])), activeWorkflow?.steps ?? []);
  const workflowStepsValid = editorSteps.every((step) => step.type !== "reply_or_timeout" || (typeof step.minutes === "number" && step.minutes > 0 && !!step.yes && !!step.no && editorSteps.some((target) => target.id === step.yes) && editorSteps.some((target) => target.id === step.no)));
  const workflowSourceValues = Array.from(new Set([...opportunities.map((item) => item.source).filter(Boolean), ...sources.map((record) => record.id)]));
  const workflowProgramValues = Array.from(new Set(opportunities.map((item) => item.program).filter(Boolean)));
  const currentOpportunity = opportunities.find((item) => item.id === selectedOpportunityId) ?? opportunities[0] ?? null;
  const currentSource = sources.find((item) => item.id === selectedSourceId) ?? null;
  const activeImport = imports.find((item) => item.id === selectedImportId) ?? imports[0] ?? null;
  const proposalTargets = Array.from(new Set([
    ...(locationId && UUID_RE.test(locationId) ? [locationId] : []),
    ...grantedLocations.filter((location) => UUID_RE.test(location.id)).map((location) => location.id),
  ]));
  const proposalTargetName = (id: string) => id === locationId ? state.location.name : grantedLocations.find((location) => location.id === id)?.name ?? "Granted location";
  const readOnly = !snapshot?.capabilities.manage;
  const filteredOpportunities = (() => {
    const term = val("contact_search").trim().toLowerCase();
    return opportunities.filter((item) => !term || `${item.adult} ${item.athlete} ${item.phone} ${item.program} ${item.source} ${item.owner ?? ""}`.toLowerCase().includes(term));
  })();
  const openOpp = (item: SuiteOpportunity) => { setSelectedOpportunityId(item.id); onOpenThread(item.thread_id); };
  const control = (label: string, key: string, options?: string[], type = "text", placeholder = "", required = false) => <label className="suite-field"><span>{label}</span>{options ? <select aria-label={label} required={required} value={val(key, options[0])} onChange={(event) => setVal(key, event.target.value)}>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select> : <input aria-label={label} type={type} required={required} placeholder={placeholder} value={val(key)} onChange={(event) => setVal(key, event.target.value)} />}</label>;
  const headingText: Record<SuiteView, [string, string]> = {
    contacts: ["Contacts & opportunities", "Capture a walk-in, then keep the guardian, athlete and next action together from first contact to evaluation."],
    journeys: ["Journeys", "Build explainable, versioned follow-up. Preview is side-effect free; published and draft states remain distinct."],
    audiences: ["Audiences", "Define entity-scoped tags, inspect inclusion and exclusion reasons, and apply only after a deliberate preview."],
    reports: ["Reports", "Use location-time definitions and permission-filtered source records. Unavailable data is called out, never inferred."],
    recovery: ["Recovery desk", "Every exception needs its last evidence, accountable owner and one safe next action."],
    rollout: ["Rollout controls", "Mapping, test mailbox and reversible import tools for a controlled location transition. No live provider is implied."],
  };
  const [title, subtitle] = headingText[view];
  const fmtError = error ? <div className="suite-banner error" role="alert"><strong>{denied ? "Access not permitted." : "Not confirmed."}</strong> {error} <button type="button" className="suite-btn quiet" onClick={() => void reload()}>Retry</button></div> : null;
  const empty = (titleText: string, detail: string) => <div className="suite-empty"><strong>{titleText}</strong>{detail}</div>;
  const status = (value: string) => <span className={`suite-status ${/fail|error|unknown|blocked|suppressed|unmapped|quarantin/i.test(value) ? "alert" : /draft|paused|disconnected/i.test(value) ? "muted" : ""}`}>{value || "Unknown"}</span>;
  const affectedCountRows = (() => {
    const value = stagePreview?.affectedRecords;
    if (typeof value === "number") return [["Affected records", String(value)]];
    if (Array.isArray(value)) return [["Affected records", String(value.length)]];
    if (value && typeof value === "object") {
      const rows = Object.entries(value as Record<string, unknown>).filter(([, count]) => typeof count === "number" || typeof count === "string").map(([label, count]) => [label, String(count)]);
      return rows.length ? rows : [["Affected records", safeJson(value)]];
    }
    return [["Affected records", "No count returned"]];
  })();
  const contactRow = (item: SuiteOpportunity) => <tr key={item.id}>
    <td><button className="suite-btn quiet" onClick={() => openOpp(item)}><strong>{item.athlete}</strong><span>{item.program || "Program not set"}</span></button></td>
    <td>{item.adult}<span className="suite-small" style={{ display: "block" }}>{item.phone}</span></td>
    <td>{status(item.stage)}<span className="suite-small" style={{ display: "block" }}>{item.reconciliation || "Reconciled"}</span></td>
    <td>{item.source || "Unknown"}<span className="suite-small" style={{ display: "block" }}>{item.owner || "Unassigned"}</span></td>
    <td>{item.next_action || "No next action"}<span className="suite-small" style={{ display: "block" }}>{dateLabel(item.due_at, snapshot?.timezone)}</span></td>
    <td><button className="suite-btn" onClick={() => { setSelectedOpportunityId(item.id); setVal("move_stage", item.stage); setVal("move_reason", ""); setVal("move_next", item.next_action); setVal("move_due", facilityDateInput(item.due_at, snapshot?.timezone ?? state.location.timezone)); }}>Move stage</button></td>
  </tr>;
  const stageForm = currentOpportunity ? <><form className="suite-panel" onSubmit={(event) => {
    event.preventDefault();
    const due = facilityDateISO(val("move_due"), snapshot?.timezone ?? state.location.timezone);
    void send("move_stage", { thread_id: currentOpportunity.thread_id, stage: val("move_stage", currentOpportunity.stage), reason: val("move_reason"), next_action: val("move_next"), due_at: due, ...(val("move_owner") ? { owner: val("move_owner") } : {}) });
  }}>
    <div className="suite-record-head"><div><span className="suite-kicker">Move opportunity</span><h3>{currentOpportunity.athlete} · {currentOpportunity.adult}</h3></div><button className="suite-btn quiet" type="button" onClick={() => onOpenThread(currentOpportunity.thread_id)}>Open thread</button></div>
    <p className="suite-small">Evidence remains authoritative. Enrolled and Evaluated transitions may be rejected until canonical evidence is present.</p>
    <div className="suite-grid-2">
      {control("Stage", "move_stage", stages)}
      {control("Owner (optional)", "move_owner", undefined, "text", "Staff owner")}
      {control("Next action", "move_next", undefined, "text", "Call guardian about evaluation", true)}
      {control(`Due at (${snapshot?.timezone ?? state.location.timezone})`, "move_due", undefined, "datetime-local", "", true)}
      <label className="suite-field" style={{ gridColumn: "1 / -1" }}><span>Reason for stage change</span><textarea aria-label="Reason for stage change" value={val("move_reason")} onChange={(event) => setVal("move_reason", event.target.value)} required /></label>
    </div>
    <div className="suite-actions" style={{ marginTop: 10 }}><button className="suite-btn primary" disabled={busy || !val("move_next").trim() || !val("move_due") || !val("move_reason").trim()}>Save stage & next action</button></div>
  </form><CRMCustomFields key={`custom-opportunity:${locationId}:${preview}:${currentOpportunity.id}`} locationId={locationId} preview={preview} scope="opportunity" subjectId={currentOpportunity.id} title={`Opportunity custom fields · ${currentOpportunity.athlete}`} /></> : null;

  const intakeForm = <section className="suite-panel">
      <div className="suite-record-head"><div><span className="suite-kicker">New opportunity</span><h3>Walk-in or native inquiry</h3></div><span className="suite-status muted">One athlete · staff entered</span></div>
      <p className="suite-small">A saved intake creates the guardian, athlete opportunity, source and follow-up in one server-validated operation. Similar phone matches remain a staff review.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        const sourceId = val("intake_source_id").trim() || crypto.randomUUID();
        if (!val("intake_source_id").trim()) persistVal("intake_source_id", sourceId);
        void send("intake", { adult_name: val("intake_adult").trim(), athlete_name: val("intake_athlete").trim(), age: Number(val("intake_age")), phone: val("intake_phone").trim(), program: val("intake_program").trim(), source: val("intake_source", "walk-in"), source_id: sourceId, recipient_timezone: val("intake_timezone", state.location.timezone) }).then((saved) => { if (saved) persistVal("intake_source_id", ""); });
      }}>
        <div className="suite-grid-2">
          {control("Guardian name", "intake_adult", undefined, "text", "Adult / guardian")}
          {control("Athlete name", "intake_athlete", undefined, "text", "One athlete")}
          {control("Athlete age", "intake_age", undefined, "number", "Age")}
          {control("Guardian phone", "intake_phone", undefined, "tel", "+1")}
          {control("Program", "intake_program", undefined, "text", "Hitting evaluation")}
          {control("Source", "intake_source", ["walk-in", "phone", "native form", "referral", "other"])}
          {control("Source ID · required, generated once on submit", "intake_source_id", undefined, "text", "Generated and retained for retry if blank")}
          {control("Recipient timezone", "intake_timezone", undefined, "text", state.location.timezone)}
        </div>
        <div className="suite-actions" style={{ marginTop: 10 }}><button className="suite-btn primary" disabled={busy || corporatePrivate || !val("intake_adult").trim() || !val("intake_athlete").trim() || !val("intake_phone").trim() || !Number(val("intake_age"))}>Save inquiry</button>{corporatePrivate && <span className="suite-note">Corporate access does not expose private family intake.</span>}</div>
      </form>
    </section>;
  const renderContacts = (adminOnly = false) => <div className="suite-wrap">
    {!adminOnly && <>
    {intakeForm}
    <section className="suite-panel">
      <div className="suite-record-head"><div><span className="suite-kicker">Opportunity queue</span><h3>{filteredOpportunities.length} records · {listMode === "board" ? "Board" : "List"}</h3></div><div className="suite-actions"><button className={`suite-btn ${listMode === "board" ? "primary" : ""}`} onClick={() => setListMode("board")} aria-pressed={listMode === "board"}>Board</button><button className={`suite-btn ${listMode === "list" ? "primary" : ""}`} onClick={() => setListMode("list")} aria-pressed={listMode === "list"}>List</button></div></div>
      <div className="suite-toolbar" style={{ margin: "12px 0" }}><input className="suite-search" aria-label="Search opportunities" placeholder="Search guardian, athlete, phone, source…" value={val("contact_search")} onChange={(event) => setVal("contact_search", event.target.value)} /></div>
      {listMode === "board" ? <div className="suite-board">{stages.map((stage) => {
        const rows = filteredOpportunities.filter((item) => item.stage === stage);
        return <section key={stage} className="suite-column"><div className="suite-column-head"><strong>{stage}</strong><span className="suite-status muted">{rows.length}</span></div>{rows.length ? rows.map((item) => <article className="suite-opportunity" key={item.id}><button className="suite-btn quiet" onClick={() => openOpp(item)}><strong>{item.athlete}</strong><span> · {item.program || "Program not set"}</span></button><p>{item.adult} · {item.phone}</p><p>{item.source || "Source unknown"} · {item.owner || "Unassigned"}</p><p><b>Next:</b> {item.next_action || "Not set"} · {dateLabel(item.due_at, snapshot?.timezone)}</p><div className="suite-actions"><button className="suite-btn" onClick={() => { setSelectedOpportunityId(item.id); setVal("move_stage", item.stage); setVal("move_reason", ""); setVal("move_next", item.next_action); setVal("move_due", facilityDateInput(item.due_at, snapshot?.timezone ?? state.location.timezone)); }}>Move stage</button><button className="suite-btn quiet" onClick={() => onOpenThread(item.thread_id)}>Thread</button></div></article>) : <p className="suite-note">No opportunities in this stage.</p>}</section>;
      })}</div> : <div className="suite-table-wrap"><table className="suite-table"><thead><tr><th>Athlete / program</th><th>Guardian</th><th>Stage</th><th>Source / owner</th><th>Next action / due</th><th>Keyboard action</th></tr></thead><tbody>{filteredOpportunities.map(contactRow)}</tbody></table></div>}
      {!filteredOpportunities.length && empty("No matching opportunities", opportunities.length ? "Change the search to see other contacts." : "Saved inquiries and native opportunities will appear here.")}
    </section>
    {corporatePrivate && <div className="suite-banner">Private opportunities are not available in corporate context. Open a specifically authorized location workspace to work with family records.</div>}
    {stageForm}
    </>}
    {snapshot?.capabilities.manage && <section className="suite-panel"><details><summary className="suite-selectable" style={{ cursor: "pointer", minHeight: 44, paddingTop: 10 }}>Configure canonical stages · preview before applying</summary><p className="suite-small">Exactly seven distinct labels, in canonical order, preserve stage meaning and history. Evaluation and enrollment evidence remain authoritative.</p><label className="suite-field"><span>Canonical display labels · one per line</span><textarea value={val("stages_text", DEFAULT_STAGES.join("\n"))} onChange={(event) => setVal("stages_text", event.target.value)} /></label>{!canonicalStageLabels && <div className="suite-banner error" role="alert">Use all seven canonical labels in their required order: {DEFAULT_STAGES.join(" → ")}.</div>}<label className="suite-field" style={{ marginTop: 9 }}><span>Reason</span><input value={val("stage_reason")} onChange={(event) => setVal("stage_reason", event.target.value)} /></label><div className="suite-actions" style={{ marginTop: 9 }}><button className="suite-btn" disabled={busy || !canonicalStageLabels || !val("stage_reason").trim()} onClick={() => void send("stage_config", { stages: stageConfigLabels, reason: val("stage_reason"), preview: true })}>Preview affected records</button><button className="suite-btn primary" disabled={busy || !stagePreviewMatches} onClick={() => void send("stage_config", { stages: stageConfigLabels, reason: val("stage_reason"), preview: false })}>Apply reviewed configuration</button></div>{stagePreview && <div className={`suite-banner ${stagePreviewMatches ? "" : "error"}`} role="status" style={{ marginTop: 10 }}><strong>{stagePreviewMatches ? "Server preview ready" : "Preview no longer matches or has expired"}</strong><p>{stagePreview.previewReason || "The server returned no preview explanation."}</p><div className="suite-grid-2">{affectedCountRows.map(([label, count]) => <div className="suite-record" key={label}><strong>{label}</strong><p>{count}</p></div>)}</div><strong style={{ display: "block", marginTop: 10 }}>Stage mapping</strong><pre className="suite-inline-code">{safeJson(stagePreview.mapping)}</pre><p>Applying the reviewed mapping preserves existing stage history. A stage label cannot create attendance or enrollment evidence.</p></div>}{records.filter((record) => isKind(record, "audit") && /stage_config/i.test(`${dataString(record, "kind")} ${dataString(record, "action")} ${dataString(record, "command")} ${dataString(record, "event")}`)).slice(0, 1).map((record) => <div className="suite-banner" key={record.id} style={{ marginTop: 10 }}><strong>Latest stage configuration evidence</strong><pre className="suite-inline-code">{safeJson(record.data)}</pre></div>)}</details></section>}
  </div>;

  const renderJourneys = () => <div className="suite-wrap">
    <div className="suite-run-layout">
      <section className="suite-panel">
        <div className="suite-record-head"><div><span className="suite-kicker">Workflow library</span><h3>{workflows.length} journeys</h3></div><button className="suite-btn" disabled={readOnly} onClick={() => { setSelectedWorkflowId("__new__"); setVal("workflow:__new__:name", "New inquiry follow-up"); setVal("workflow:__new__:trigger", "lead_created"); setVal("workflow:__new__:reentry", "never"); setVal("workflow:__new__:authority", "draft"); setVal("workflow:__new__:approved_sms", "false"); setVal("workflow:__new__:steps", safeJson([{ id: crypto.randomUUID(), type: "task", text: "Review new inquiry and contact guardian" }, { id: crypto.randomUUID(), type: "exit" }])); }}>New draft</button></div>
        <div className="suite-list" style={{ marginTop: 12 }}>{workflows.length ? workflows.map((workflow) => <button key={workflow.id} className={`suite-record suite-selectable ${activeWorkflow?.id === workflow.id ? "selected" : ""}`} style={{ color: "inherit", textAlign: "left", cursor: "pointer" }} onClick={() => setSelectedWorkflowId(workflow.id)}><span className="suite-record-head"><strong>{workflow.name}</strong>{status(`${workflow.status} · v${workflow.version}`)}</span><span className="suite-small">{workflow.trigger} · {workflow.pause_new ? "New runs paused" : "New runs allowed"}</span></button>) : empty("No journeys yet", "Create a draft to define trigger, steps and re-entry.")}
        </div>
      </section>
      <section className="suite-panel">
        <div className="suite-record-head"><div><span className="suite-kicker">{activeWorkflow ? `Journey · version ${activeWorkflow.version}` : "Draft editor"}</span><h3>{activeWorkflow?.name ?? "New workflow"}</h3></div>{activeWorkflow && status(activeWorkflow.status)}</div>
        <div className="suite-grid-2" style={{ marginTop: 12 }}>
          <label className="suite-field"><span>Workflow name</span><input aria-label="Workflow name" value={workflowVal("name", activeWorkflow?.name ?? "")} onChange={(event) => setWorkflowVal("name", event.target.value)} placeholder="Name" /></label>
          <label className="suite-field"><span>Trigger</span><select aria-label="Trigger" value={workflowVal("trigger", activeWorkflow?.trigger ?? TRIGGERS[0])} onChange={(event) => setWorkflowVal("trigger", event.target.value)}>{TRIGGERS.filter((trigger) => !["booking", "attendance", "enrollment"].includes(trigger) || workflowVal("trigger", activeWorkflow?.trigger ?? TRIGGERS[0]) === trigger).map((trigger) => <option key={trigger} value={trigger}>{trigger}</option>)}</select></label>
          <label className="suite-field"><span>Re-entry</span><select aria-label="Re-entry" value={workflowVal("reentry", activeWorkflow?.reentry ?? "never")} onChange={(event) => setWorkflowVal("reentry", event.target.value)}><option value="never">never</option><option value="after_exit">after_exit</option></select></label>
          <label className="suite-field"><span>Source filter · optional</span><select aria-label="Workflow source filter" value={workflowVal("filter_source", activeFilters.source ?? "")} onChange={(event) => setWorkflowVal("filter_source", event.target.value)}><option value="">Any source</option>{activeFilters.source && !workflowSourceValues.includes(activeFilters.source) && <option value={activeFilters.source}>{activeFilters.source}</option>}{workflowSourceValues.map((source) => <option key={source} value={source}>{sources.find((record) => record.id === source) ? dataString(sources.find((record) => record.id === source)!, "name", source) : source}</option>)}</select></label>
          <label className="suite-field"><span>Program filter · optional</span><select aria-label="Workflow program filter" value={workflowVal("filter_program", activeFilters.program ?? "")} onChange={(event) => setWorkflowVal("filter_program", event.target.value)}><option value="">Any program</option>{activeFilters.program && !workflowProgramValues.includes(activeFilters.program) && <option value={activeFilters.program}>{activeFilters.program}</option>}{workflowProgramValues.map((program) => <option key={program} value={program}>{program}</option>)}</select></label>
          <label className="suite-field"><span>Canonical stage filter · optional</span><select aria-label="Workflow canonical stage filter" value={workflowVal("filter_stage", activeFilters.stage ?? "")} onChange={(event) => setWorkflowVal("filter_stage", event.target.value)}><option value="">Any stage</option>{activeFilters.stage && !DEFAULT_STAGES.includes(activeFilters.stage) && <option value={activeFilters.stage}>{activeFilters.stage}</option>}{DEFAULT_STAGES.map((stage) => <option key={stage} value={stage}>{stage}</option>)}</select></label>
          <label className="suite-field"><span>Authority</span><select aria-label="Workflow authority" value={workflowVal("authority", "draft")} onChange={(event) => setWorkflowVal("authority", event.target.value)}><option value="draft">Draft · staff review required</option><option value="delegated">Delegated · gated by approved policy</option></select></label>
          <label className="suite-field suite-field-check"><span>Approved SMS action</span><input aria-label="Approved SMS action" type="checkbox" checked={workflowVal("approved_sms", "false") === "true"} onChange={(event) => setWorkflowVal("approved_sms", String(event.target.checked))} /></label>
        </div>
        <div className="suite-banner" style={{ marginTop: 10 }}>Only source, program and canonical-stage filters are supported. Delegated authority and approved SMS do not bypass consent, holds, quiet hours, policy checks or provider readiness. Unsupported channels and live provider delivery remain unavailable here; preview/simulation never sends.</div>
        {activeWorkflow && <details className="suite-record" style={{ marginTop: 9 }}><summary className="suite-selectable" style={{ cursor: "pointer", minHeight: 36 }}>Review version changes · active runs stay pinned</summary><div className="suite-grid-2" style={{ marginTop: 8 }}><div><strong>Published version · {activeWorkflow.version}</strong><pre className="suite-inline-code">{safeJson(activeWorkflow.published_steps)}</pre></div><div><strong>Current editor draft</strong><pre className="suite-inline-code">{safeJson(editorSteps)}</pre></div></div></details>}
        <h4 style={{ marginTop: 15 }}>Step list</h4>
        {editorSteps.map((step, index) => <div className="suite-step" key={step.id}>
          <span className="suite-step-index">{String(index + 1).padStart(2, "0")}</span>
          <label className="suite-field"><span>Step type</span><select aria-label={`Step ${index + 1} type`} value={step.type} onChange={(event) => {
            const next = editorSteps.map((item) => item.id === step.id ? { ...item, type: event.target.value as WorkflowStep["type"] } : item);
            setWorkflowVal("steps", safeJson(next));
          }}>{STEP_TYPES.map((type) => <option key={type} value={type}>{type.replaceAll("_", " / ")}</option>)}</select></label>
          <div className="suite-field">
            {step.type === "wait" || step.type === "reply_or_timeout" ? <><span>{step.type === "wait" ? "Relative wait · minutes" : "Reply timeout · minutes"}</span><input aria-label={`Step ${index + 1} minutes`} type="number" min={step.type === "reply_or_timeout" ? "1" : "0"} required={step.type === "reply_or_timeout"} value={step.minutes ?? (step.type === "wait" ? 0 : "")} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, minutes: event.target.value === "" ? undefined : Number(event.target.value) } : item)))} />{step.type === "reply_or_timeout" && <><span>Reply / timeout wording</span><textarea aria-label={`Step ${index + 1} wording`} value={step.text ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, text: event.target.value } : item)))} /><span>Reply yes · continue to step</span><select aria-label={`Step ${index + 1} yes target`} value={step.yes ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, yes: event.target.value } : item)))}><option value="">Choose step target</option>{editorSteps.filter((target) => target.id !== step.id).map((target) => <option key={target.id} value={target.id}>{target.id.slice(0, 8)} · {target.type}</option>)}</select><span>Timeout no · continue to step</span><select aria-label={`Step ${index + 1} no target`} value={step.no ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, no: event.target.value } : item)))}><option value="">Choose step target</option>{editorSteps.filter((target) => target.id !== step.id).map((target) => <option key={target.id} value={target.id}>{target.id.slice(0, 8)} · {target.type}</option>)}</select></>}</> :
              step.type === "branch" ? <><span>Branch field / expected value</span><select aria-label={`Step ${index + 1} branch field`} value={step.field ?? "stage"} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, field: event.target.value as WorkflowStep["field"] } : item)))}>{["stage", "consent", "verified", "hold"].map((field) => <option key={field}>{field}</option>)}</select><input aria-label={`Step ${index + 1} equals`} placeholder="Equals" value={step.equals ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, equals: event.target.value } : item)))} /><input aria-label={`Step ${index + 1} yes path`} placeholder="Yes path" value={step.yes ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, yes: event.target.value } : item)))} /><input aria-label={`Step ${index + 1} no path`} placeholder="No path" value={step.no ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, no: event.target.value } : item)))} /><input aria-label={`Step ${index + 1} unknown path`} placeholder="Unknown path / reason" value={step.unknown ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, unknown: event.target.value } : item)))} /></> :
              step.type === "tag" ? <><span>Approved tag ID</span><select aria-label={`Step ${index + 1} tag`} value={step.tag_id ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, tag_id: event.target.value } : item)))}><option value="">Select tag</option>{tags.map((tag) => <option key={tag.id} value={tag.id}>{dataString(tag, "name", tag.id)}</option>)}</select></> :
              step.type !== "exit" ? <><span>Staff task or draft wording</span><textarea aria-label={`Step ${index + 1} wording`} value={step.text ?? ""} onChange={(event) => setWorkflowVal("steps", safeJson(editorSteps.map((item) => item.id === step.id ? { ...item, text: event.target.value } : item)))} /></> : <span className="suite-small">End journey / goal exit.</span>}
          </div>
          <button className="suite-btn danger" aria-label={`Remove step ${index + 1}`} onClick={() => setWorkflowVal("steps", safeJson(editorSteps.filter((item) => item.id !== step.id)))}>Remove</button>
        </div>)}
        <div className="suite-actions" style={{ marginTop: 9 }}>{STEP_TYPES.map((type) => <button key={type} className="suite-btn quiet" onClick={() => setWorkflowVal("steps", safeJson([...editorSteps, newStep(type)]))}>+ {type.replaceAll("_", " / ")}</button>)}</div>
        <div className="suite-actions" style={{ marginTop: 13 }}>
          <button className="suite-btn primary" disabled={busy || readOnly || !workflowVal("name", activeWorkflow?.name ?? "").trim() || !workflowStepsValid} onClick={() => void send("workflow_save", { ...(activeWorkflow ? { id: activeWorkflow.id } : {}), name: workflowVal("name", activeWorkflow?.name ?? "").trim(), trigger: workflowVal("trigger", activeWorkflow?.trigger ?? TRIGGERS[0]), steps: editorSteps, reentry: workflowVal("reentry", activeWorkflow?.reentry ?? "never"), filters: { ...(workflowVal("filter_source", activeFilters.source ?? "") ? { source: workflowVal("filter_source", activeFilters.source ?? "") } : {}), ...(workflowVal("filter_program", activeFilters.program ?? "") ? { program: workflowVal("filter_program", activeFilters.program ?? "") } : {}), ...(workflowVal("filter_stage", activeFilters.stage ?? "") ? { stage: workflowVal("filter_stage", activeFilters.stage ?? "") } : {}) }, authority: workflowVal("authority", "draft"), approved_sms: workflowVal("approved_sms", "false") === "true" })}>Save draft</button>
          {activeWorkflow && <><button className="suite-btn" disabled={busy || !val("simulate_thread", threads[0]?.id ?? "")} onClick={() => void send("workflow_simulate", { id: activeWorkflow.id, thread_id: val("simulate_thread", threads[0]?.id ?? "") })}>Preview / simulate</button><button className="suite-btn" disabled={busy || readOnly} onClick={() => void send("workflow_publish", { id: activeWorkflow.id })}>Review & publish</button><button className="suite-btn" disabled={busy || readOnly} onClick={() => void send("workflow_pause", { id: activeWorkflow.id, pause_new: !activeWorkflow.pause_new, pause_outbound: activeWorkflow.pause_outbound })}>{activeWorkflow.pause_new ? "Resume new runs" : "Pause new runs"}</button><button className="suite-btn" disabled={busy || readOnly} onClick={() => void send("workflow_pause", { id: activeWorkflow.id, pause_new: activeWorkflow.pause_new, pause_outbound: !activeWorkflow.pause_outbound })}>{activeWorkflow.pause_outbound ? "Resume queued outreach" : "Pause queued outreach"}</button></>}
        </div>
        {activeWorkflow && <label className="suite-field" style={{ marginTop: 10, maxWidth: 420 }}><span>Simulation recipient thread</span><select aria-label="Simulation recipient thread" value={val("simulate_thread", threads[0]?.id ?? "")} onChange={(event) => setVal("simulate_thread", event.target.value)}><option value="">Choose a thread</option>{threads.map((thread) => <option key={thread.id} value={thread.id}>{thread.parent} · {thread.athlete}</option>)}</select></label>}
        {snapshot?.simulation && <div className="suite-banner" role="status" style={{ marginTop: 12 }}><strong>Simulation · no side effects</strong><br />Sample recipient: {snapshot.simulation.recipient} · Facility: {snapshot.simulation.facility_time} · Recipient: {snapshot.simulation.recipient_time}<div className="suite-list" style={{ marginTop: 8 }}>{snapshot.simulation.steps.map((step) => <div className="suite-record" key={step.id}><strong>{step.type}</strong><p>{step.result} · {dateLabel(step.at, snapshot.timezone)}</p></div>)}</div></div>}
        {activeWorkflow && <div className="suite-actions" style={{ marginTop: 10 }}><label className="suite-field"><span>Enroll an existing thread</span><select aria-label="Enrollment thread" value={val("enroll_thread", threads[0]?.id ?? "")} onChange={(event) => setVal("enroll_thread", event.target.value)}><option value="">Choose thread</option>{threads.map((thread) => <option key={thread.id} value={thread.id}>{thread.parent} · {thread.athlete}</option>)}</select></label><button className="suite-btn" disabled={busy || readOnly || !val("enroll_thread", threads[0]?.id ?? "")} onClick={() => void send("workflow_enroll", { id: activeWorkflow.id, thread_id: val("enroll_thread", threads[0]?.id ?? "") })}>Enroll</button></div>}
      </section>
    </div>
    <section className="suite-panel"><div className="suite-record-head"><div><span className="suite-kicker">Pinned runs</span><h3>Run inspection</h3></div></div><p className="suite-note">Resume and cancel always require a reason. The server preserves STOP and human holds; these controls cannot clear them without eligible explicit resolution.</p>{runs.length ? <div className="suite-table-wrap"><table className="suite-table"><thead><tr><th>Run</th><th>Workflow / version</th><th>Thread</th><th>Status / cursor</th><th>Next at</th><th>Snapshot / history</th><th>Run action</th></tr></thead><tbody>{runs.map((run) => { const runStatus = dataString(run, "status").toLowerCase(); const canResume = runStatus === "held"; const canCancel = ["active", "waiting", "held"].includes(runStatus); const reasonKey = `run_reason_${run.id}`; return <tr key={run.id}><td>{run.id}</td><td>{dataString(run, "workflow_id")} · v{dataString(run, "version", "?")}</td><td><button className="suite-btn quiet" onClick={() => dataString(run, "thread_id") && onOpenThread(dataString(run, "thread_id"))}>{dataString(run, "thread_id", "No thread")}</button></td><td>{status(dataString(run, "status"))}<div>{dataString(run, "cursor")}</div></td><td>{dateLabel(dataString(run, "next_at"), snapshot?.timezone)}</td><td className="suite-small">{safeJson({ snapshot: recordValue(run, "snapshot"), history: recordValue(run, "history") })}</td><td><label className="suite-field"><span>Reason</span><input aria-label={`Reason for run ${run.id}`} required value={val(reasonKey)} onChange={(event) => setVal(reasonKey, event.target.value)} /></label><div className="suite-actions"><button className="suite-btn" disabled={busy || readOnly || !canResume || !val(reasonKey).trim()} onClick={() => void send("run_resume", { id: run.id, reason: val(reasonKey) })}>Resume</button><button className="suite-btn danger" disabled={busy || readOnly || !canCancel || !val(reasonKey).trim()} onClick={() => void send("run_cancel", { id: run.id, reason: val(reasonKey) })}>Cancel</button></div></td></tr>; })}</tbody></table></div> : empty("No workflow runs", "Pinned run history appears after a journey is enrolled or triggered.")}</section>
    <section className="suite-panel"><span className="suite-kicker">Draft template wording</span><h3>Template library</h3><p className="suite-small">Templates are editable drafts. No wording is sent by saving or proposing.</p>
      {snapshot?.capabilities.corporate && <label className="suite-field" style={{ marginTop: 9, maxWidth: 480 }}><span>Proposal target · explicitly granted location</span><select aria-label="Template proposal target location" value={val("template_target_location", proposalTargets[0] ?? "")} onChange={(event) => setVal("template_target_location", event.target.value)}><option value="">No granted target available</option>{proposalTargets.map((id) => <option key={id} value={id}>{proposalTargetName(id)} · {id}</option>)}</select><small className="suite-note">Only the current authorized location and IDs supplied in the granted-locations list are selectable; arbitrary UUIDs are not accepted here.</small></label>}
      <div className="suite-grid-2" style={{ marginTop: 10 }}>{control("Template name", "template_name", undefined, "text", "New inquiry")}</div><CRMCustomMerge locationId={locationId} preview={preview} text={val("template_wording")} onChange={value=>setVal("template_wording",value)} contactOptions={mergeContactOptions} opportunityOptions={mergeOpportunityOptions} /><div className="suite-actions" style={{ marginTop: 8 }}><button className="suite-btn primary" disabled={busy || (!snapshot?.capabilities.manage&&!snapshot?.capabilities.corporate) || !val("template_name").trim()} onClick={() => void send("template_save", { ...(val("template_id")?{id:val("template_id")}:{}),name: val("template_name"), wording: val("template_wording") })}>Save template draft</button><button className="suite-btn quiet" onClick={()=>{setVal("template_id","");setVal("template_name","");setVal("template_wording","");}}>New template</button></div>
      {templates.map((template) => {
        const versions = templateVersions(template);
        const priorVersions = versions.filter((version) => stringValue(version.version) !== dataString(template, "version"));
        const wording = dataString(template, "wording");
        const priorWording = priorVersions.length ? stringValue(priorVersions[priorVersions.length - 1].wording) : "";
        const currentLines = wording.split("\n");
        const priorLines = priorWording.split("\n");
        const added = priorWording ? currentLines.filter((line) => !priorLines.includes(line)) : [];
        const removed = priorWording ? priorLines.filter((line) => !currentLines.includes(line)) : [];
        return <div key={template.id} className="suite-record" style={{ marginTop: 8 }}>
          <div className="suite-record-head"><strong>{dataString(template, "name", template.id)} · v{dataString(template, "version", "?")}</strong>{status(dataString(template, "status"))}</div>
          <p>{wording}</p>
          <details className="suite-record"><summary className="suite-selectable" style={{ cursor: "pointer", minHeight: 36 }}>Inline history & version diff · {versions.length} prior entries</summary>
            {versions.length ? versions.map((version, index) => <article key={stringValue(version.id, `${index}`)} className="suite-record"><strong>Version {stringValue(version.version, `${index + 1}`)} · {stringValue(version.status, "history")}</strong><p>{stringValue(version.created_at, stringValue(version.at))} · {stringValue(version.actor, "Actor not returned")}</p><p>{stringValue(version.wording, "Wording not returned")}</p></article>) : <p className="suite-note">No prior template history was returned.</p>}
            <div className="suite-grid-2" style={{ marginTop: 8 }}><div className="suite-record"><strong>Added in current wording</strong><pre className="suite-inline-code">{added.length ? added.map((line) => `+ ${line}`).join("\n") : priorWording ? "No added lines" : "No prior wording available"}</pre></div><div className="suite-record"><strong>Removed from prior wording</strong><pre className="suite-inline-code">{removed.length ? removed.map((line) => `− ${line}`).join("\n") : priorWording ? "No removed lines" : "No prior wording available"}</pre></div></div>
          </details>
          <div className="suite-actions"><button className="suite-btn" onClick={()=>{setVal("template_id",template.id);setVal("template_name",dataString(template,"name"));setVal("template_wording",wording);}}>Edit next version</button><button className="suite-btn" disabled={busy || !snapshot?.capabilities.corporate || !proposalTargets.includes(val("template_target_location", proposalTargets[0] ?? ""))} onClick={() => void send("template_propose", { id: template.id, target_location: val("template_target_location", proposalTargets[0] ?? "") })}>Propose to location</button></div>
        </div>;
      })}
      {proposals.map((proposal) => <div key={proposal.id} className="suite-record" style={{ marginTop: 8 }}><div className="suite-record-head"><strong>Proposal · {dataString(proposal, "name", dataString(proposal, "template_id", proposal.id))}</strong>{status(dataString(proposal, "status", "pending review"))}</div><p>{dataString(proposal, "wording", "Draft wording is not included in this proposal record.")}</p><div className="suite-actions"><button className="suite-btn" disabled={busy || readOnly} onClick={() => void send("template_adopt", { id: proposal.id, decision: "accept" })}>Accept proposal</button><button className="suite-btn quiet" disabled={busy || readOnly} onClick={() => void send("template_adopt", { id: proposal.id, decision: "decline" })}>Decline</button></div></div>)}
    </section>
  </div>;

  const renderAudiences = () => {
    if (corporatePrivate) return <div className="suite-banner">Corporate context cannot inspect family audiences or private tag applications. Open an explicitly authorized location workspace for household records.</div>;
    const audience = corporatePrivate ? undefined : snapshot?.audience;
    const included: AudienceRow[] = audience?.included ?? [];
    const excluded: AudienceRow[] = audience?.excluded ?? [];
    const applyEntity = val("apply_entity", "adult");
    const nativeChoices = applyEntity === "opportunity"
      ? opportunities.map((item) => ({ id: item.id, label: `${item.athlete} · ${item.adult}` }))
      : applyEntity === "family"
        ? threads.filter((thread) => thread.family_id).map((thread) => ({ id: thread.family_id as string, label: `${thread.parent} · ${thread.athlete}` }))
        : applyEntity === "athlete"
          ? threads.filter((thread) => thread.kid_id).map((thread) => ({ id: thread.kid_id as string, label: thread.athlete }))
          : [];
    const uniqueNativeChoices = Array.from(new Map(nativeChoices.map((choice) => [choice.id, choice])).values());
    return <div className="suite-wrap">
      <div className="suite-split">
        <section className="suite-panel"><span className="suite-kicker">Tag definitions</span><h3>Entity-scoped tags</h3><form onSubmit={(event) => { event.preventDefault(); void send("tag_define", { name: val("tag_name").trim(), entity: val("tag_entity", "adult") }); }}><div className="suite-grid-2" style={{ marginTop: 12 }}>{control("Tag name", "tag_name", undefined, "text", "Evaluation follow-up")}{control("Entity", "tag_entity", ["adult", "athlete", "family", "opportunity"])}</div><button className="suite-btn primary" style={{ marginTop: 9 }} disabled={busy || readOnly || !val("tag_name").trim()}>Define tag</button></form>
          <hr className="suite-divider" />{tags.length ? <div className="suite-list">{tags.map((tag) => <div className="suite-record" key={tag.id}><div className="suite-record-head"><strong>{dataString(tag, "name", tag.id)}</strong>{status(dataString(tag, "status", "active"))}</div><p>{dataString(tag, "entity", "scope unspecified")} · {dataString(tag, "description")}</p><div className="suite-actions" style={{ marginTop: 7 }}><button className="suite-btn danger" disabled={busy || readOnly || /archiv/i.test(dataString(tag, "status"))} onClick={() => void send("tag_archive", { id: tag.id })}>Archive tag</button></div></div>)}</div> : empty("No tag definitions", "Create a scoped label before applying it to a person or opportunity.")}</section>
        <section className="suite-panel"><span className="suite-kicker">Manual application</span><h3>Apply tag to a record</h3><p className="suite-small">Use a known entity ID; application writes an audit reason. Consent and membership remain authoritative separate fields.</p><form onSubmit={(event) => { event.preventDefault(); void send("tag_apply", { tag_id: val("apply_tag"), entity_type: val("apply_entity", "adult"), entity_id: val("apply_entity_id"), reason: val("apply_reason") }); }}>
          <div className="suite-grid-2" style={{ marginTop: 12 }}><label className="suite-field"><span>Tag</span><select aria-label="Tag to apply" value={val("apply_tag")} onChange={(event) => setVal("apply_tag", event.target.value)}><option value="">Choose tag</option>{tags.filter((tag) => !/archiv/i.test(dataString(tag, "status"))).map((tag) => <option key={tag.id} value={tag.id}>{dataString(tag, "name", tag.id)}</option>)}</select></label><label className="suite-field"><span>Entity type</span><select aria-label="Entity type" value={applyEntity} onChange={(event) => { setVal("apply_entity", event.target.value); setVal("apply_native_select", ""); setVal("apply_entity_id", ""); }}><option value="adult">adult</option><option value="athlete">athlete</option><option value="family">family</option><option value="opportunity">opportunity</option></select></label><label className="suite-field"><span>Choose native record</span><select aria-label="Choose native record" value={val("apply_native_select")} onChange={(event) => { setVal("apply_native_select", event.target.value); setVal("apply_entity_id", event.target.value); }}><option value="">{uniqueNativeChoices.length ? "Select from this location" : "No native selection available"}</option>{uniqueNativeChoices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}</select></label>{control("Entity ID (manual fallback)", "apply_entity_id", undefined, "text", "Record ID")}{control("Reason", "apply_reason", undefined, "text", "Why this tag applies")}</div><button className="suite-btn primary" style={{ marginTop: 9 }} disabled={busy || !val("apply_tag") || !val("apply_entity_id").trim() || !val("apply_reason").trim()}>Apply tag</button></form>
          <hr className="suite-divider" /><span className="suite-kicker">Audience preview</span><h3>Include / exclude</h3><div className="suite-grid-2" style={{ marginTop: 10 }}><label className="suite-field"><span>Include tag</span><select aria-label="Include tag" value={val("audience_include")} onChange={(event) => setVal("audience_include", event.target.value)}><option value="">Any / no include tag</option>{tags.map((tag) => <option key={tag.id} value={tag.id}>{dataString(tag, "name", tag.id)}</option>)}</select></label><label className="suite-field"><span>Exclude tag</span><select aria-label="Exclude tag" value={val("audience_exclude")} onChange={(event) => setVal("audience_exclude", event.target.value)}><option value="">No exclude tag</option>{tags.map((tag) => <option key={tag.id} value={tag.id}>{dataString(tag, "name", tag.id)}</option>)}</select></label>{control("Stage filter", "audience_stage", ["", ...stages])}{control("Source filter", "audience_source", ["", ...Array.from(new Set(opportunities.map((row) => row.source).filter(Boolean)))])}</div><button className="suite-btn primary" style={{ marginTop: 9 }} disabled={busy} onClick={() => void send("audience_preview", { include_tag: val("audience_include") || undefined, exclude_tag: val("audience_exclude") || undefined, stage: val("audience_stage") || undefined, source: val("audience_source") || undefined })}>Preview audience</button>
        </section>
      </div>
      {audience ? <div className="suite-grid-2"><section className="suite-panel"><div className="suite-record-head"><h3>Included · {included.length}</h3><span className="suite-status">Qualifies</span></div>{included.length ? included.map((row) => <div className="suite-record" key={row.thread_id}><strong>{row.adult} · {row.athlete}</strong><p>{row.reason}</p><button className="suite-btn quiet" onClick={() => onOpenThread(row.thread_id)}>Open thread</button></div>) : empty("No qualifying records", "Adjust include/exclude filters and preview again.")}</section><section className="suite-panel"><div className="suite-record-head"><h3>Excluded · {excluded.length}</h3><span className="suite-status alert">Reason shown</span></div>{excluded.length ? excluded.map((row) => <div className="suite-record" key={row.thread_id}><strong>{row.adult} · {row.athlete}</strong><p>Excluded: {row.reason}</p><button className="suite-btn quiet" onClick={() => onOpenThread(row.thread_id)}>Inspect thread</button></div>) : empty("No exclusions returned", "The server will return exclusion reasons for records evaluated by this preview.")}</section></div> : empty("Audience not previewed", "Select conditions and preview to see qualifying records and exclusions with reasons.")}
      {snapshot?.capabilities.manage&&<CRMBulkTags tags={tags} threads={threads} endpoint={queryUrl()} onSaved={()=>void reload()}/>}
      {control("Tag removal reason","tag_removal_reason")}
      {records.filter((record) => isKind(record, "tagging")).map((tagging) => <div className="suite-record" key={tagging.id}><strong>Tag application · {tagging.data.removed?"removed":"recorded"}</strong><p>{safeJson(tagging.data)}</p><button className="suite-btn" disabled={busy||!!tagging.data.removed||!val("tag_removal_reason").trim()} onClick={()=>void send("tag_remove",{id:tagging.id,reason:val("tag_removal_reason")})}>Remove tag with reason</button></div>)}
    </div>;
  };

  const renderReports = () => {
    const reports = snapshot?.reports ?? [];
    return <div className="suite-wrap">
      <section className="suite-panel"><div className="suite-record-head"><div><span className="suite-kicker">Location time · {snapshot?.timezone || state.location.timezone}</span><h3>Filter the cohort</h3></div><button className="suite-btn primary" onClick={() => void reload()} disabled={loading}>Apply filters</button></div><div className="suite-grid-2" style={{ marginTop: 10 }}>{control("From (inclusive facility date)", "date_from", undefined, "date")}{control("Through (inclusive facility date)", "date_to", undefined, "date")}{control("Source", "report_source", ["", ...Array.from(new Set(opportunities.map((item) => item.source).filter(Boolean)))])}</div><p className="suite-note">Filters are sent as date_from, date_to and source using inclusive facility-calendar dates. Generated {dateLabel(snapshot?.generated_at, snapshot?.timezone)}.</p></section>
      {drillReport && <section className="suite-panel"><div className="suite-record-head"><div><span className="suite-kicker">Source-list drilldown</span><h3>{drillReport.label}</h3></div><button className="suite-btn quiet" onClick={() => setDrillReport(null)}>Close drilldown</button></div><p className="suite-small">{drillReport.definition} · {drillReport.exclusions}</p>{corporatePrivate ? <div className="suite-banner">Source records are private to the authorized location workspace; only the aggregate measure is available here.</div> : drillReport.rows.length ? <div className="suite-list">{drillReport.rows.map((id) => { const opportunity = opportunities.find((item) => item.thread_id === id || item.id === id); const thread = threads.find((item) => item.id === id); return <div className="suite-record" key={id}><div className="suite-record-head"><strong>{opportunity ? `${opportunity.adult} · ${opportunity.athlete}` : thread ? `${thread.parent} · ${thread.athlete}` : "Permission-filtered source record"}</strong><button className="suite-btn" onClick={() => onOpenThread(opportunity?.thread_id ?? id)}>Open record</button></div><p>{opportunity ? `${opportunity.stage} · ${opportunity.source} · ${opportunity.next_action}` : `Record ${id}`}</p></div>; })}</div> : empty("No source rows available", "The measure has no permission-filtered drilldown rows.")}</section>}
      <div className="suite-grid-2">{reports.map((report) => <article className="suite-panel" key={report.key}><div className="suite-record-head"><h3>{report.label}</h3>{report.value === null ? status("Unavailable") : <span className="suite-status">{report.value}{report.unit ? ` ${report.unit}` : ""}</span>}</div><p className="suite-small">{report.definition}</p><div className="suite-record"><strong>Denominator: {report.denominator === null ? "Unavailable" : report.denominator}</strong><p>Exclusions: {report.exclusions || "None specified"} · Source rows: {report.rows.length}</p></div>{report.value !== null && <button className="suite-btn" style={{ marginTop: 9 }} onClick={() => setDrillReport(report)}>Open source list</button>}</article>)}</div>
      {!reports.length && empty("No report data available", "Metrics remain unavailable until the service returns a defined measure and denominator.")}
      {snapshot?.capabilities.export && <section className="suite-panel"><div className="suite-record-head"><div><span className="suite-kicker">Separate export capability</span><h3>Export filtered opportunities</h3></div><button className="suite-btn" onClick={() => {
        void (async()=>{try{const response=await fetch(`${queryUrl()}&export=1`,{credentials:"include"});if(!response.ok)throw new Error("Export permission or report unavailable");const blob=await response.blob();const link=document.createElement("a");link.href=URL.createObjectURL(blob);link.download="clubhouse-cohort-report.json";link.click();URL.revokeObjectURL(link.href);}catch(e){setError(e instanceof Error?e.message:"Export failed");}})();
      }}>Download filtered report</button></div><p className="suite-note">Export permission is checked again on the server. Includes the current source/date cohort and definitions.</p></section>}
    </div>;
  };

  const renderRecovery = () => <div className="suite-wrap">
    <section className="suite-panel"><div className="suite-record-head"><div><span className="suite-kicker">Operational exceptions</span><h3>{recoveryRecords.length} needing attention</h3></div><button className="suite-btn" disabled={busy} onClick={() => void send("suite_tick")}>Check due work</button></div><p className="suite-small">The server owns recovery policy. This check does not silently retry uncertain sends or clear holds.</p>
      {recoveryRecords.length ? <div className="suite-list">{recoveryRecords.map((record) => {
        const evidence = dataString(record, "last_evidence", dataString(record, "error", dataString(record, "reason", safeJson(record.data))));
        const owner = dataString(record, "owner", "Unassigned");
        const next = dataString(record, "next_action", dataString(record, "safe_action", "Review the evidence and assign a staff owner."));
        const threadId = dataString(record, "thread_id");
        const options = record.kind.toLowerCase() === "import_task" && dataString(record, "status").toLowerCase() === "open" ? <div className="suite-actions" style={{ marginTop: 8 }}><label className="suite-field"><span>Completion reason</span><input aria-label={`Completion reason for import task ${record.id}`} required value={val(`task_reason_${record.id}`)} onChange={(event) => setVal(`task_reason_${record.id}`, event.target.value)} /></label><button className="suite-btn primary" disabled={busy || readOnly || !val(`task_reason_${record.id}`).trim()} onClick={() => void send("task_resolve", { id: record.id, reason: val(`task_reason_${record.id}`) })}>Complete task</button></div> : record.kind.toLowerCase() === "import" ? <div className="suite-actions" style={{ marginTop: 8 }}><button className="suite-btn" onClick={() => { setSelectedImportId(record.id); setVal("import_selected", record.id); }}>Inspect batch</button><button className="suite-btn" disabled={busy || !snapshot?.capabilities.manage} onClick={() => void send("import_rollback", { id: record.id })}>Rollback batch</button></div> : threadId ? <button className="suite-btn" style={{ marginTop: 8 }} onClick={() => onOpenThread(threadId)}>Open thread</button> : null;
        return <article className="suite-record" key={record.id}><div className="suite-record-head"><strong>{record.kind} · {dataString(record, "status", "needs review")}</strong>{status(dataString(record, "status", "Review"))}</div><p><b>Last evidence:</b> {evidence}</p><p><b>Owner:</b> {owner} · <b>Next action:</b> {next}</p><p><b>Last checked:</b> {dateLabel(dataString(record, "last_checked_at", record.updated_at), snapshot?.timezone)}</p>{options}</article>;
      })}</div> : empty("No known exceptions", "Unmapped sources, failed imports, uncertain email receipts and blocked runs will appear here with evidence and a safe next action.")}
    </section>
    {!corporatePrivate && <section className="suite-panel"><span className="suite-kicker">Assistant drafts</span><h3>Human review only</h3><p className="suite-small">These drafts never replace a staff message automatically. Select and copy text manually; no template, inbox or outbound message is changed.</p>{records.filter((record) => isKind(record, "assistant_draft")).map((record) => <article className="suite-record" key={record.id}><div className="suite-record-head"><strong>{dataString(record, "title", "Assistant draft")}</strong>{status(dataString(record, "status", "Draft"))}</div><div className="suite-grid-2"><p><b>Actor:</b> {dataString(record, "actor", "Not recorded")}</p><p><b>Version:</b> {dataString(record, "version", "Not recorded")}</p><p><b>Generated:</b> {dateLabel(dataString(record, "generated_at"), snapshot?.timezone)}</p><p><b>Source:</b> {stringValue(recordValue(record, "source"), safeJson(recordValue(record, "source"))) || "Not recorded"}</p></div><label className="suite-field"><span>Draft text · manual copy only</span><textarea readOnly rows={4} value={dataString(record, "text", dataString(record, "draft", dataString(record, "wording")))} /></label></article>)}</section>}
    {!corporatePrivate && <section className="suite-panel"><span className="suite-kicker">Recent evidence</span><h3>Latest operational records</h3>{records.filter((record) => recoveryKinds.includes(record.kind.toLowerCase())).slice(0, 12).map((record) => <details className="suite-record" key={record.id} style={{ marginTop: 7 }}><summary className="suite-selectable" style={{ cursor: "pointer", minHeight: 32 }}>{record.kind} · {dataString(record, "status", "recorded")} · {record.id}</summary>{isKind(record, "policy") && <p className="suite-note">Immutable policy snapshot; this is not evidence of business approval.</p>}<pre className="suite-inline-code">{safeJson(record.data)}</pre></details>)}</section>}
  </div>;

  const renderRollout = () => {
    const sourceStatus = (record: SuiteRecord) => dataString(record, "status", "unknown");
    const importRows = (() => { try { const parsed = JSON.parse(val("import_rows", "[]")) as unknown; return Array.isArray(parsed) ? parsed : []; } catch { return null; } })();
    return <div className="suite-wrap">
      <div className="suite-banner" role="status"><strong>No live integration is claimed.</strong> Provider setup, mailbox authorization, source routing and GHL ownership require explicit per-location verification. No real-family campaign or route switch is performed by these controls.</div>
      {preview && <CRMTestMailbox records={records} threads={threads} endpoint={queryUrl()} onSaved={()=>void reload()}/>}
      <div className="suite-split">
        <section className="suite-panel"><span className="suite-kicker">Source mapping</span><h3>{sources.length} configured sources</h3><p className="suite-small">Manual, native and Meta sources only. Meta page/form mapping must be authorized server-side. Source states are disconnected, unmapped, test-adapter or ready.</p>
          <div className="suite-grid-2" style={{ marginTop: 10 }}>{control("Name", "source_name", undefined, "text", "Frisco inquiry form")}{control("Kind", "source_kind", ["manual", "native", "meta"])}{control("Page ID (Meta)", "source_page")}{control("Form ID", "source_form")}<label className="suite-field"><span>Enabled</span><select aria-label="Source enabled" value={val("source_enabled", "true")} onChange={(event) => setVal("source_enabled", event.target.value)}><option value="true">Enabled</option><option value="false">Disabled</option></select></label></div>
          <div className="suite-actions" style={{ marginTop: 9 }}><button className="suite-btn primary" disabled={busy || readOnly || !val("source_name").trim()} onClick={() => void send("source_save", { ...(currentSource ? { id: currentSource.id } : {}), name: val("source_name"), source_kind: val("source_kind", "manual"), ...(val("source_page") ? { page_id: val("source_page") } : {}), ...(val("source_form") ? { form_id: val("source_form") } : {}), enabled: val("source_enabled", "true") === "true" })}>Save source mapping</button><label className="suite-field"><span>Load source</span><select aria-label="Load source mapping" value={selectedSourceId} onChange={(event) => { setSelectedSourceId(event.target.value); const source = sources.find((item) => item.id === event.target.value); if (source) { setVal("source_name", dataString(source, "name")); setVal("source_kind", dataString(source, "source_kind", dataString(source, "kind", "manual"))); setVal("source_page", dataString(source, "page_id")); setVal("source_form", dataString(source, "form_id")); setVal("source_enabled", String(recordValue(source, "enabled") ?? true)); } }}><option value="">New mapping</option>{sources.map((source) => <option key={source.id} value={source.id}>{dataString(source, "name", source.id)}</option>)}</select></label></div>
          <div className="suite-list" style={{ marginTop: 10 }}>{sources.map((source) => <div className="suite-record" key={source.id}><div className="suite-record-head"><strong>{dataString(source, "name", source.id)} · {dataString(source, "kind")}</strong>{status(sourceStatus(source))}</div><p>Page {dataString(source, "page_id", "—")} · Form {dataString(source, "form_id", "—")} · {recordValue(source, "enabled") === false ? "Disabled" : "Enabled"}</p>{dataString(source,"kind")==="native"&&source.data.enabled===true&&<a className="suite-btn" href={`/inquire/${source.id}${preview?"?preview=1":""}`} target="_blank" rel="noreferrer">Open inquiry form</a>}</div>)}</div>
        </section>
        <section className="suite-panel"><span className="suite-kicker">Mailbox test adapter</span><h3>Email readiness</h3><p className="suite-small">Bounded, single-message test ingestion only. Do not paste credentials. No live Gmail, mailbox sync or production delivery is available.</p>
          <div className="suite-banner">No Gmail or production mailbox connection is implied. Test messages use provider IDs for deduplication and remain location-scoped.</div>
          <label className="suite-field" style={{ marginTop: 10 }}><span>Test mailbox state</span><select aria-label="Enable test mailbox" value={val("mail_enabled", "false")} onChange={(event) => setVal("mail_enabled", event.target.value)}><option value="false">Disabled</option><option value="true">Enabled for test adapter</option></select></label>
          <button className="suite-btn" style={{ marginTop: 8 }} disabled={busy || readOnly} onClick={() => void send("mail_test", { enabled: val("mail_enabled", "false") === "true" })}>Save test mailbox state</button>
          {mailboxes.map((mail) => <div className="suite-record" key={mail.id} style={{ marginTop: 8 }}><div className="suite-record-head"><strong>{dataString(mail, "name", "Mailbox adapter")}</strong>{status(dataString(mail, "status"))}</div><p>{dataString(mail, "last_checked_at") ? `Checked ${dateLabel(dataString(mail, "last_checked_at"), snapshot?.timezone)}` : "No provider authorization evidence."}</p></div>)}
          <hr className="suite-divider" /><h4>Record a test message</h4><p className="suite-note">Only use an approved nonproduction thread and provider message ID.</p>
          <div className="suite-grid-2" style={{ marginTop: 9 }}>{control("Thread ID", "mail_thread", undefined, "text", "Test thread ID")}{control("Provider message ID", "mail_provider_id", undefined, "text", "Unique test message ID")}{control("Subject", "mail_subject", undefined, "text", "Test subject")}{control("Reply-to (optional)", "mail_reply_to", undefined, "email", "test address")}</div>
          <label className="suite-field" style={{ marginTop: 8 }}><span>Message text</span><textarea value={val("mail_text")} onChange={(event) => setVal("mail_text", event.target.value)} /></label><button className="suite-btn" style={{ marginTop: 8 }} disabled={busy || readOnly || !val("mail_thread").trim() || !val("mail_provider_id").trim() || !val("mail_subject").trim()} onClick={() => void send("mail_ingest", { thread_id: val("mail_thread"), provider_message_id: val("mail_provider_id"), subject: val("mail_subject"), text: val("mail_text"), ...(val("mail_reply_to") ? { reply_to: val("mail_reply_to") } : {}) })}>Ingest test message</button>
        </section>
      </div>
      <section className="suite-panel"><span className="suite-kicker">Reversible import</span><h3>GoHighLevel JSON batch</h3><p className="suite-small">Dry-run preview first. Existing canonical bookings and memberships win; ambiguous matches are quarantined and uncertain consent stays suppressed. Re-running the same batch must reconcile without duplicates. Import never starts a campaign.</p>
        <div className="suite-grid-2" style={{ marginTop: 10 }}>{control("Batch key", "import_batch", undefined, "text", "Stable idempotency key")}</div>
        <label className="suite-field" style={{ marginTop: 9 }}><span>Authorized export rows · JSON array</span><textarea aria-label="GHL import rows JSON" rows={7} value={val("import_rows", "[]")} onChange={(event) => setVal("import_rows", event.target.value)} /></label>
        {importRows === null && <div className="suite-banner error" role="alert">Rows must be valid JSON containing an array. Your text remains available to correct.</div>}
        <div className="suite-actions" style={{ marginTop: 9 }}><button className="suite-btn primary" disabled={busy || readOnly || !val("import_batch").trim() || importRows === null} onClick={() => void send("import_preview", { batch_key: val("import_batch"), rows: importRows })}>Preview import mapping</button>
          <label className="suite-field"><span>Batch to apply / rollback</span><select aria-label="Import batch" value={selectedImportId || activeImport?.id || ""} onChange={(event) => { setSelectedImportId(event.target.value); setVal("import_selected", event.target.value); }}><option value="">Choose a batch</option>{imports.map((item) => <option key={item.id} value={item.id}>{dataString(item, "batch_key", item.id)} · {dataString(item, "status", "preview")}</option>)}</select></label>
          {activeImport && <><button className="suite-btn" disabled={busy || readOnly} onClick={() => void send("import_apply", { id: val("import_selected", selectedImportId || activeImport.id) })}>Apply reviewed import</button><button className="suite-btn danger" disabled={busy || readOnly} onClick={() => void send("import_rollback", { id: val("import_selected", selectedImportId || activeImport.id) })}>Rollback import</button></>}
        </div>
        {imports.map((item) => <div className="suite-record" key={item.id} style={{ marginTop: 9 }}><div className="suite-record-head"><strong>Batch {dataString(item, "batch_key", item.id)}</strong>{status(dataString(item, "status", "Preview"))}</div><p>Imported {importCount(item, "imported")} · Duplicate {importCount(item, "duplicate")} · Quarantined {importCount(item, "quarantined")}</p><details><summary className="suite-selectable" style={{ cursor: "pointer", minHeight: 36 }}>Mappings, conflicts & reconciliation</summary><pre className="suite-inline-code">{safeJson({ rows: recordValue(item, "rows"), reconciliation: recordValue(item, "reconciliation"), summary: recordValue(item, "summary") })}</pre></details></div>)}
      </section>
      <section className="suite-panel"><span className="suite-kicker">Location readiness</span><h3>Cutover conditions</h3><ul className="suite-small"><li>Inventory inbound routes and confirm one owner per route.</li><li>Reconcile snapshot plus delta, quarantines, opt-outs, appointments and message receipts.</li><li>Pause legacy outbound only after staff acceptance and a verified rollback plan.</li><li>No route switch or production activation is performed in this panel.</li></ul><p className="suite-note">Mailbox records: {mailboxes.length} · Source records: {sources.length} · Imported batches: {imports.length}</p></section>
    </div>;
  };

  if (experience === "pipeline") return <CRMConfigurablePipeline key={`${locationId}:${preview}`} locationId={locationId} preview={preview} locationName={state.location.name} onOpenThread={onOpenThread} selectedOpportunityId={selectedOpportunityId || undefined} />;
  if (draftsScope !== scope) return <section className="suite-wrap" aria-label="Loading location-scoped drafts"><div className="suite-skeleton crm-legacy-only" /><Skeleton className="crm-approved-only" h={140} /></section>;
  if (snapshotScope !== scope && loading) return <section className="suite-wrap" aria-label="Loading CRM suite"><div className="suite-skeleton crm-legacy-only" /><div className="suite-skeleton crm-legacy-only" /><div className="crm-approved-only"><Loader label="Loading CRM" /></div></section>;
  if (snapshotScope !== scope && error) return <section className="suite-wrap"><div className="suite-banner error" role="alert"><strong>{denied ? "This location is not available to your role." : "CRM suite unavailable."}</strong><p>{error}</p><button className="suite-btn" onClick={() => void reload()}>Retry</button></div></section>;
  if (loading && !snapshot) return <section className="suite-wrap" aria-label="Loading CRM suite"><div className="suite-skeleton crm-legacy-only" /><div className="suite-skeleton crm-legacy-only" /><div className="crm-approved-only"><Loader label="Loading CRM" /></div></section>;
  if (error && !snapshot) return <section className="suite-wrap"><div className="suite-banner error" role="alert"><strong>{denied ? "This location is not available to your role." : "CRM suite unavailable."}</strong><p>{error}</p><button className="suite-btn" onClick={() => void reload()}>Retry</button></div></section>;
  if (!snapshot) return <section className="suite-wrap">{empty("No suite data", "The endpoint returned no snapshot.")}</section>;

  const dndByThread = Object.fromEntries(state.threads.map(t => [t.id, t.hold === "STOP"]));

  const toggleContactDnd = async (threadIds: string[], enabled: boolean): Promise<boolean> => {
    const ids = [...new Set(threadIds.map(id => id.trim()).filter(Boolean))];
    if (!ids.length) return false;
    setBusy(true); setError(""); setNotice("");
    try {
      const crmUrl = `/api/crm?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`;
      for (const threadId of ids) {
        const res = await fetch(crmUrl, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            location_id: locationId,
            command: { kind: "set_dnd", key: crypto.randomUUID(), thread_id: threadId, enabled },
          }),
        });
        const payload = await res.json().catch(() => null) as { error?: string } | null;
        if (!res.ok || payload?.error) {
          throw new Error(payload?.error || `Could not update DND (${res.status}).`);
        }
      }
      onRefresh();
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update DND.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const renderContactExperience = () => <CRMContactsExperience key={`${preview}:${actorId}:${locationId}`} preview={preview} locationId={locationId} actorId={actorId} locationName={state.location.name} locationTimezone={state.location.timezone}
    dndByThread={dndByThread}
    onToggleDnd={toggleContactDnd}
    opportunityEditor={(req, close) => (
      <CRMConfigurablePipeline
        key={req.mode === "edit" ? `edit:${req.id}` : `create:${req.contact.contactId}:${req.contact.threadId || ""}`}
        locationId={locationId}
        preview={preview}
        locationName={state.location.name}
        onOpenThread={onOpenThread}
        selectedOpportunityId={req.mode === "edit" ? req.id : undefined}
        createNew={req.mode === "create"}
        prefillContact={req.contact}
        editorOnly
        onEditorClose={close}
      />
    )}
    refreshToken={snapshot.generated_at} privateAccess={corporatePrivate} busy={busy} active={contactsActive}
    onCreated={() => { void reload(); onRefresh(); }} selectedContactId={selectedContactId} onContactHandled={onContactHandled}
    intake={intakeForm} detail={stageForm} feedback={<>{fmtError}{notice && <p className="cg-notice" role="status">{notice}</p>}</>}
    onOpenThread={onOpenThread} CallControl={CRMContactCalling} onEditOpportunity={id => {
      const item = opportunities.find(o => o.thread_id === id);
      if (!item) return;
      setSelectedOpportunityId(item.id); setVal("move_stage", item.stage); setVal("move_reason", "");
      setVal("move_next", item.next_action); setVal("move_owner", ""); setVal("move_due", facilityDateInput(item.due_at, snapshot.timezone));
    }}/>;
  if (experience === "contacts") return <section className="clubhouse-suite crm-ghl-live">
    {renderContactExperience()}
    {snapshot.capabilities.manage && <div className="cg-location-workflow">{fmtError}{notice && <p className="cg-notice" role="status">{notice}</p>}{renderContacts(true)}</div>}
  </section>;
  if (experience) return <section className="clubhouse-suite crm-ghl-live" aria-label={`${experience} workspace`}>
    <div className="cg-actions" style={{ justifyContent: "flex-end", marginBottom: 8 }}><button className="cg-button" disabled={loading || busy} onClick={() => void reload()}>Refresh</button></div>
    {fmtError}
    {notice && <p className="cg-notice" role="status">{notice}</p>}
    {onOpenLocationWorkflow ? <CRMWorkflowExperience snapshot={snapshot} state={state} workflow={activeWorkflow}
      steps={editorSteps} selectedId={selectedWorkflowId} busy={busy || loading} readOnly={readOnly}
      locationId={locationId} preview={preview}
      value={workflowVal} setValue={setWorkflowVal} onOpenLocationWorkflow={onOpenLocationWorkflow}
      onCreateTag={readOnly ? undefined : createWorkflowTag}
      feedback={<>{fmtError}{notice && <p className="cg-notice" role="status">{notice}</p>}</>}
      onSelect={id => {
        setSelectedWorkflowId(id);
        if (id === "__new__" && !val("workflow:__new__:name", "").trim()) {
          setVal("workflow:__new__:name", "Untitled workflow");
        }
      }}
      onSteps={steps => setWorkflowVal("steps", safeJson(steps))}
      onSave={(stepsOverride, triggersOverride) => {
        const existing = records.find(record => record.id === activeWorkflow?.id);
        const savedAuthority = activeWorkflow?.authority ?? (typeof existing?.data.authority === "string" ? existing.data.authority : "draft");
        const rawWindow = workflowVal("time_window", "");
        let timeWindow: unknown = activeWorkflow?.time_window ?? (existing?.data.time_window ?? null);
        if (rawWindow) {
          try { timeWindow = JSON.parse(rawWindow); } catch { /* keep fallback */ }
        }
        const rawStop = workflowVal("stop_on_response", "");
        const stopOnResponse = rawStop
          ? rawStop === "true"
          : Boolean(activeWorkflow?.stop_on_response ?? existing?.data.stop_on_response ?? false);
        const rawTriggers = workflowVal("triggers", "");
        let parsedTriggers: unknown = triggersOverride ?? activeWorkflow?.triggers ?? (Array.isArray(existing?.data.triggers) ? existing?.data.triggers : undefined);
        if (!triggersOverride && rawTriggers) {
          try { parsedTriggers = JSON.parse(rawTriggers); } catch { /* keep fallback */ }
        }
        const primaryTrigger = Array.isArray(parsedTriggers) && parsedTriggers[0]?.type
          ? String(parsedTriggers[0].type)
          : workflowVal("trigger", activeWorkflow?.trigger ?? "lead_created");
        const primaryFilters = Array.isArray(parsedTriggers) && parsedTriggers[0]?.filters && typeof parsedTriggers[0].filters === "object"
          ? Object.fromEntries(
              (["source", "program", "stage", "tag"] as const)
                .map(key => [key, String((parsedTriggers[0].filters as Record<string, unknown>)[key] || "").trim()])
                .filter(([, value]) => value),
            )
          : Object.fromEntries((["source", "program", "stage", "tag"] as const).map(key => [key, workflowVal(`filter_${key}`, activeFilters[key] ?? "")]).filter(([, value]) => value));
        return send("workflow_save", {
          ...(activeWorkflow ? { id: activeWorkflow.id } : {}),
          name: workflowVal("name", activeWorkflow?.name ?? "Untitled workflow"),
          trigger: primaryTrigger,
          steps: stepsOverride ?? editorSteps,
          reentry: workflowVal("reentry", activeWorkflow?.reentry ?? "never"),
          filters: primaryFilters,
          authority: savedAuthority, approved_sms: activeWorkflow?.approved_sms ?? existing?.data.approved_sms === true,
          intent: activeWorkflow?.intent ?? (typeof existing?.data.intent === "string" ? existing.data.intent : "campaign"),
          time_window: timeWindow,
          stop_on_response: stopOnResponse,
          ...(Array.isArray(parsedTriggers) ? { triggers: parsedTriggers } : {}),
        });
      }}
      onPublish={async () => {
        const targetId = activeWorkflow?.id || lastSavedWorkflowId.current;
        return targetId ? send("workflow_publish", { id: targetId }) : false;
      }}
      onTogglePause={(pauseNew, pauseOutbound) => activeWorkflow ? send("workflow_pause", { id: activeWorkflow.id, pause_new: pauseNew, pause_outbound: pauseOutbound }) : Promise.resolve(false)}
      onTest={threadId => activeWorkflow ? send("workflow_simulate", { id: activeWorkflow.id, thread_id: threadId }) : Promise.resolve(false)}
      onTestEnroll={threadId => activeWorkflow ? send("workflow_test_enroll", { id: activeWorkflow.id, thread_id: threadId }) : Promise.resolve(false)}
      onEnroll={threadId => activeWorkflow ? send("workflow_enroll", { id: activeWorkflow.id, thread_id: threadId }) : Promise.resolve(false)}
      onRefresh={() => reload(true)}
      onCancelRun={(runId, contactName) => send("run_cancel", { id: runId, reason: `Removed ${contactName} from workflow enrollment history` })}
    /> : <p role="alert">The location workflow navigation is unavailable.</p>}
    <p className="cg-notice">Stage changes save to this location.</p>
  </section>;

  return <section className="clubhouse-suite" aria-label={`${title} workspace`}>
    <div className="suite-wrap">
      <header className="suite-head"><div>{!portal && <span className="suite-kicker">Infinite Hitting · {state.location.name}</span>}{portal ? <h1>{view === "reports" ? "Lead Conversion" : title}</h1> : <h2>{title}</h2>}<p>{subtitle}</p></div><div className="suite-actions"><span className="suite-status muted">{preview ? "Isolated preview" : "Location workspace"}</span><button className="suite-btn" disabled={loading || busy} onClick={() => void reload()}>Refresh</button></div></header>
      {preview && <div className="suite-banner">Isolated rehearsal · no family contacted · no production records changed by preview actions.</div>}
      {fmtError}
      {notice && <div className="suite-banner success" role="status">{notice}</div>}
      {loading && snapshot && <><div className="suite-skeleton crm-legacy-only" aria-label="Refreshing data" /><div className="crm-approved-only" aria-label="Refreshing data"><Skeleton h={6} /></div></>}
      {view === "contacts" && renderContacts()}
      {view === "journeys" && renderJourneys()}
      {view === "audiences" && renderAudiences()}
      {view === "reports" && renderReports()}
      {view === "recovery" && renderRecovery()}
      {view === "rollout" && renderRollout()}
      <footer className="suite-note">Last snapshot {dateLabel(snapshot.generated_at, snapshot.timezone)} · {snapshot.timezone} · All actions are location-scoped; private record fields are rendered as text.</footer>
    </div>
  </section>;
}
