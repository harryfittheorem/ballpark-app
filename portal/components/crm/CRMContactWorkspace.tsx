"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Clock3, MessageCircle, RefreshCw, Save } from "lucide-react";
import type { CRMContact } from "@/lib/crm/contacts-model";
import type { ContactAttributionSummary, ContactSubmissionTouch } from "@/lib/crm/contact-attribution";
import { readJsonResponse } from "@/lib/crm/safe-json";
import "./contact-workspace.css";
import ContactWorkflowsPanel from "./ContactWorkflowsPanel";
import { ContactAppointmentsPanel } from "./ContactAppointmentsPanel";
import CRMCustomFields from "./CRMCustomFields";

type Thread = { id: string; parent: string; athlete: string; stage: string; phone: string; preview?: string; created_at?: string | null };
type ActivityItem = { id: string; type: string; at: string; actor: string | null; actor_label?: string | null; source: string; outcome: string; summary: string };
type Workspace = { contact: CRMContact; threads: Thread[]; activity: { items: ActivityItem[]; next_cursor: string | null }; attribution?: ContactAttributionSummary; version: 1; recipient_review_required?: boolean; can_review_recipient?: boolean; destination_sync_required?: boolean };
type Payload = { workspace?: Workspace; thread_id?: string; error?: string; code?: string };
type Draft = { name: string; email: string; phone: string; timezone: string; note: string; source: string; owner: string };

function isVersionConflictError(payload?: Payload): boolean {
  return payload?.code === "version_conflict" || /contact changed/i.test(payload?.error || "");
}

function formatWorkspaceError(raw?: string, code?: string): string {
  const msg = (raw || "").trim();
  if (code === "duplicate_recipient" || /shared or duplicate recipient/i.test(msg)) {
    return "Duplicate phone number or email: another contact in this location already uses this phone number or email. Each contact must have a unique phone number.";
  }
  if (code === "validation_error" || /valid name, crm email, e\.164 phone/i.test(msg)) {
    return "Please check the required fields: Name, valid email, phone number in +1XXXXXXXXXX format, and a valid timezone (e.g. America/Chicago).";
  }
  return msg || "Contact changes were not saved.";
}
type Props = {
  locationId: string; actorId?: string; preview: boolean; contactId?: string; threadId?: string; locationTimezone?: string;
  refreshToken?: string;
  sections?: "all" | "profile" | "activity"; hideHeader?: boolean; compact?: boolean; showWorkflows?: boolean;
  onOpenThread?: (id: string) => void; onOpenContact?: (id: string) => void; onClose?: () => void; onProfileSaved?: (contact: CRMContact) => void;
};
const asDraft = (c: CRMContact, fallbackTimezone = "America/Chicago"): Draft => ({
  name: c.name || "", email: c.email || "", phone: c.phone || "", timezone: c.timezone || fallbackTimezone || "America/Chicago",
  note: c.note || "", source: c.source || "", owner: c.owner || "",
});
const fmt = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIVITY_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "communication", label: "Messages" },
  { value: "call", label: "Calls" },
  { value: "booking", label: "Appointments" },
  { value: "opportunity", label: "Pipeline & stages" },
  { value: "workflow", label: "Workflows" },
  { value: "membership", label: "Membership" },
  { value: "payment", label: "Payments" },
  { value: "note", label: "Notes" },
  { value: "tag", label: "Tags" },
  { value: "task", label: "Tasks" },
  { value: "profile", label: "Profile" },
  { value: "conversation", label: "Conversation" },
];
const ACTIVITY_LABELS: Record<string, string> = {
  contact_create: "Contact created",
  profile_save: "Profile updated",
  conversation_start: "Conversation started",
  recipient_review: "Destination verified",
};
const formatSummary = (summary: string, type: string) => {
  const raw = (summary || type || "Activity").trim();
  if (ACTIVITY_LABELS[raw]) return ACTIVITY_LABELS[raw];
  return /^[a-z]+_[a-z_]+$/.test(raw) ? raw.replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase()) : raw;
};
const formatActor = (item: ActivityItem) => {
  if (item.actor_label) return item.actor_label;
  if (!item.actor || item.actor === "unknown") return "";
  return UUID_RE.test(item.actor) ? "Staff" : item.actor;
};

function TouchDetails({ touch, isOriginal = false }: { touch: ContactSubmissionTouch; isOriginal?: boolean }) {
  return (
    <div style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--crm-border, rgba(255,255,255,0.12))", background: "var(--crm-surface-2, rgba(255,255,255,0.03))", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 13 }}>{touch.source_label}</strong>
          {isOriginal && <span style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", padding: "2px 6px", borderRadius: 999, background: "rgba(212,175,55,0.18)", color: "#d4af37" }}>Original acquisition</span>}
          {touch.is_test && <span style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", padding: "2px 6px", borderRadius: 999, background: "rgba(240,184,108,0.18)", color: "#f0b86c" }}>Test · Excluded from ROAS</span>}
          {touch.is_organic && <span style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", padding: "2px 6px", borderRadius: 999, background: "rgba(148,163,184,0.18)", color: "#94a3b8" }}>Organic</span>}
        </div>
        <small style={{ opacity: 0.75 }}>{fmt(touch.submitted_at)}</small>
      </div>
      <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "6px 12px", margin: 0, fontSize: 12 }}>
        {touch.form_name && <div><dt style={{ opacity: 0.65, fontSize: 11 }}>Form</dt><dd style={{ margin: 0 }}>{touch.form_name}</dd></div>}
        {(touch.campaign_name || touch.campaign_id) && (
          <div>
            <dt style={{ opacity: 0.65, fontSize: 11 }}>Campaign</dt>
            <dd style={{ margin: 0 }}>{touch.campaign_name || "Unnamed"}{touch.campaign_id ? <span style={{ opacity: 0.65, fontFamily: "monospace", fontSize: 11 }}> ({touch.campaign_id})</span> : null}</dd>
          </div>
        )}
        {(touch.adset_name || touch.adset_id) && (
          <div>
            <dt style={{ opacity: 0.65, fontSize: 11 }}>Ad set</dt>
            <dd style={{ margin: 0 }}>{touch.adset_name || "Unnamed"}{touch.adset_id ? <span style={{ opacity: 0.65, fontFamily: "monospace", fontSize: 11 }}> ({touch.adset_id})</span> : null}</dd>
          </div>
        )}
        {(touch.ad_name || touch.ad_id) && (
          <div>
            <dt style={{ opacity: 0.65, fontSize: 11 }}>Ad</dt>
            <dd style={{ margin: 0 }}>
              {touch.ad_name || "Unnamed"}
              {touch.ad_id ? <span style={{ opacity: 0.65, fontFamily: "monospace", fontSize: 11 }}> ({touch.ad_id})</span> : null}
            </dd>
          </div>
        )}
        {touch.utm_source && <div><dt style={{ opacity: 0.65, fontSize: 11 }}>UTM source / medium</dt><dd style={{ margin: 0 }}>{touch.utm_source}{touch.utm_medium ? ` / ${touch.utm_medium}` : ""}</dd></div>}
        {touch.landing_page && <div><dt style={{ opacity: 0.65, fontSize: 11 }}>Landing page</dt><dd style={{ margin: 0, wordBreak: "break-all" }}>{touch.landing_page}</dd></div>}
        {touch.referrer && <div><dt style={{ opacity: 0.65, fontSize: 11 }}>Referrer</dt><dd style={{ margin: 0, wordBreak: "break-all" }}>{touch.referrer}</dd></div>}
        {touch.fb_leadgen_id && <div><dt style={{ opacity: 0.65, fontSize: 11 }}>Meta lead ID</dt><dd style={{ margin: 0, fontFamily: "monospace", fontSize: 11 }}>{touch.fb_leadgen_id}</dd></div>}
      </dl>
      {touch.missing_reason && (
        <div style={{ fontSize: 11, color: "#f0b86c", lineHeight: 1.4 }}>{touch.missing_reason}</div>
      )}
      {touch.saved_ad_href && (
        <div>
          <a href={touch.saved_ad_href} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 600, color: "#d4af37", textDecoration: "underline" }}>
            View saved ad details <ArrowUpRight size={13} />
          </a>
        </div>
      )}
    </div>
  );
}

export default function CRMContactWorkspace({ locationId, actorId = "staff", preview, contactId, threadId, locationTimezone, refreshToken, sections = "all", hideHeader = false, compact = false, showWorkflows = true, onOpenThread, onOpenContact, onClose, onProfileSaved }: Props) {
  const defaultTimezone = locationTimezone || "America/Chicago";
  const locator = contactId ? `contact_id=${encodeURIComponent(contactId)}` : threadId ? `thread_id=${encodeURIComponent(threadId)}` : "";
  const draftStorageKey = `crm-contact-draft:${actorId}:${locationId}:${preview ? "preview" : "live"}:${contactId || threadId || "missing"}`;
  const url = `/api/crm/contact-workspace?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}&${locator}`;
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const editVersion = useRef<number | null>(null);
  const scope = `${actorId}:${locationId}:${preview}:${locator}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const hydratedScope = useRef("");
  const currentProfile = useRef({ draft, workspace });
  currentProfile.current = { draft, workspace };
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [acknowledge, setAcknowledge] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<Workspace | null>(null);
  const [filter, setFilter] = useState({ type: "", date_from: "", date_to: "", actor: "" });
  const [moreItems, setMoreItems] = useState<ActivityItem[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reviewReason, setReviewReason] = useState("");
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [reviewSaving, setReviewSaving] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const request = useRef(0);
  const filterReady = useRef(false);
  const destinationChanged = !!workspace && !!draft &&
    (workspace.destination_sync_required || draft.email.trim() !== (workspace.contact.email || "").trim() || draft.phone.trim() !== (workspace.contact.phone || "").trim());
  const queryUrl = useMemo(() => {
    const params = new URLSearchParams({ location_id: locationId, ...(preview ? { preview: "1" } : {}), ...(contactId ? { contact_id: contactId } : {}), ...(threadId ? { thread_id: threadId } : {}) });
    if (filter.type) params.set("type", filter.type);
    if (filter.date_from) params.set("date_from", filter.date_from);
    if (filter.date_to) params.set("date_to", filter.date_to);
    if (filter.actor) params.set("actor", filter.actor);
    return `/api/crm/contact-workspace?${params.toString()}`;
  }, [locationId, preview, contactId, threadId, filter]);
  const load = useCallback(async (preserveDraft = false) => {
    if (!locator) { setError("A contact or conversation ID is required."); setLoading(false); return null; }
    const id = ++request.current;
    setLoading(true); setError("");
    try {
      const response = await fetch(queryUrl, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const parsed = await readJsonResponse<Payload>(response, "Contact workspace unavailable");
      if (!parsed.ok || !parsed.data.workspace) throw new Error(parsed.error || `Contact workspace unavailable (HTTP ${response.status}).`);
      const workspaceData = parsed.data.workspace;
      const payload = { ...parsed.data, workspace: workspaceData };
      if (id !== request.current) return null;
      let cached: { draft?: Draft; version?: number } | null = null;
      try { const raw = sessionStorage.getItem(`crm-contact-draft:${actorId}:${locationId}:${preview ? "preview" : "live"}:${payload.workspace.contact.id}`); if (raw) cached = JSON.parse(raw) as { draft?: Draft; version?: number }; } catch { /* Keep the page draft if storage is unavailable. */ }
      const cachedDraft = cached?.draft && typeof cached.draft.name === "string"
        ? { ...cached.draft, timezone: cached.draft.timezone?.trim() || defaultTimezone }
        : null;
      const prior = currentProfile.current;
      const keepEdits = preserveDraft && !!prior.draft && !!prior.workspace &&
        JSON.stringify(prior.draft) !== JSON.stringify(asDraft(prior.workspace.contact, defaultTimezone));
      const baseline = keepEdits && editVersion.current !== null ? editVersion.current
        : cachedDraft ? cached?.version ?? payload.workspace.contact.version : payload.workspace.contact.version;
      const freshConflict = baseline !== payload.workspace.contact.version;
      editVersion.current = baseline;
      hydratedScope.current = scope;
      setWorkspace(payload.workspace);
      setDraft(current => keepEdits && current ? current : cachedDraft || asDraft(payload.workspace!.contact, defaultTimezone));
      setConflict(freshConflict); setLatest(freshConflict ? payload.workspace : null); setAcknowledge(false);
      if (freshConflict) setError("An unsaved draft was restored, but this contact changed since it was last loaded. Compare the latest values before saving.");
      if (!preserveDraft) setMoreItems([]);
      return payload.workspace;
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : "Contact workspace unavailable.");
      return null;
    } finally { if (id === request.current) setLoading(false); }
  }, [locator, queryUrl, draftStorageKey, actorId, locationId, preview, scope, defaultTimezone]);
  useEffect(() => {
    setWorkspace(null); setDraft(null); setLatest(null); setConflict(false); setError(""); setSaveError("");
    setFilter({ type: "", date_from: "", date_to: "", actor: "" }); setMoreItems([]);
    setReviewReason(""); setReviewConfirmed(false);
    editVersion.current = null;
    hydratedScope.current = "";
    filterReady.current = false;
    void load();
    return () => { request.current++; };
  // Identity/scope changes clear the workspace; activity filters do not clear profile drafts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locator, locationId, preview, actorId]);
  useEffect(() => {
    if (currentProfile.current.workspace && hydratedScope.current === scope) void load(true);
    // A parent refresh must not silently replace unsaved edits or their revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);
  useEffect(() => {
    if (!filterReady.current) { filterReady.current = true; return; }
    if (workspace) void load(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter.type, filter.date_from, filter.date_to, filter.actor]);
  useEffect(() => {
    if (!draft || !workspace || hydratedScope.current !== scope) return;
    try {
      const key = `crm-contact-draft:${actorId}:${locationId}:${preview ? "preview" : "live"}:${workspace.contact.id}`;
      if (JSON.stringify(draft) === JSON.stringify(asDraft(workspace.contact, defaultTimezone))) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({ draft, version: editVersion.current }));
    }
    catch { setError("Your draft remains available while this workspace is open, but browser draft storage is unavailable."); }
  }, [draft, workspace, draftStorageKey, actorId, locationId, preview, scope, defaultTimezone]);
  const profileChanged = !!workspace && !!draft && (workspace.destination_sync_required || !workspace.contact.timezone?.trim() || JSON.stringify(draft) !== JSON.stringify(asDraft(workspace.contact, defaultTimezone)));
  async function save() {
    if (!workspace || !draft || saving || conflict) return;
    setSaving(true); setError(""); setSaveError("");
    const targetScope = scope;
    const baseSnapshot = JSON.stringify(asDraft(workspace.contact, defaultTimezone));
    const postSave = (version: number | null) => fetch(url, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ location_id: locationId, command: { kind: "profile_save", contact_id: workspace.contact.id, version, data: draft, ...(destinationChanged ? { acknowledge_destination_change: true } : {}) } }),
    });
    try {
      let response = await postSave(editVersion.current);
      let payload = await response.json() as Payload;
      if (currentScope.current !== targetScope) return;
      if (response.status === 409 && isVersionConflictError(payload)) {
        const fresh = await load(true);
        if (currentScope.current !== targetScope) return;
        if (fresh && JSON.stringify(asDraft(fresh.contact, defaultTimezone)) === baseSnapshot && fresh.contact.version !== editVersion.current) {
          editVersion.current = fresh.contact.version;
          response = await postSave(fresh.contact.version);
          payload = await response.json() as Payload;
          if (currentScope.current !== targetScope) return;
        }
      }
      if (response.status === 409 && isVersionConflictError(payload)) {
        setConflict(true);
        setError(payload.error || "This contact changed elsewhere. Your draft is still here; load the latest version, then reapply your draft.");
        return;
      }
      if (!response.ok || !payload.workspace) {
        const friendly = formatWorkspaceError(payload.error, payload.code);
        setSaveError(friendly);
        setError(friendly);
        return;
      }
      editVersion.current = payload.workspace.contact.version;
      setWorkspace(payload.workspace); setDraft(asDraft(payload.workspace.contact, defaultTimezone)); setAcknowledge(false); setConflict(false);
      onProfileSaved?.(payload.workspace.contact);
      try { sessionStorage.removeItem(`crm-contact-draft:${actorId}:${locationId}:${preview ? "preview" : "live"}:${workspace.contact.id}`); } catch { /* Saved profile remains confirmed by the server response. */ }
      setError(""); setSaveError("");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Contact changes were not saved.";
      setSaveError(msg);
      setError(msg);
    }
    finally { setSaving(false); }
  }
  const noteChanged = !!workspace && !!draft && draft.note !== (workspace.contact.note || "");
  async function saveNote() {
    if (!workspace || !draft || noteSaving) return;
    setNoteSaving(true); setError(""); setSaveError("");
    const targetScope = scope;
    const noteData: Draft = { ...asDraft(workspace.contact, defaultTimezone), note: draft.note };
    try {
      const response = await fetch(url, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId, command: { kind: "profile_save", contact_id: workspace.contact.id, version: editVersion.current, data: noteData } }),
      });
      const payload = await response.json() as Payload;
      if (currentScope.current !== targetScope) return;
      if (!response.ok || !payload.workspace) {
        const friendly = formatWorkspaceError(payload.error, payload.code);
        setSaveError(friendly);
        setError(friendly);
        return;
      }
      editVersion.current = payload.workspace.contact.version;
      setWorkspace(payload.workspace);
      setDraft(current => current ? { ...current, note: payload.workspace!.contact.note || "" } : current);
      onProfileSaved?.(payload.workspace.contact);
      setError(""); setSaveError("");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Note could not be saved.";
      setSaveError(msg);
      setError(msg);
    }
    finally { setNoteSaving(false); }
  }
  async function loadLatestAndReapply() {
    const preserved = draft;
    const fresh = await load(true);
    if (!fresh || !preserved) return;
    setLatest(fresh);
    setDraft(preserved);
    setConflict(true);
    setError("Latest contact values loaded. Compare them below, then choose Reapply my draft.");
  }
  async function loadLatestValues() {
    const fresh = await load(true);
    if (!fresh) return;
    editVersion.current = fresh.contact.version;
    setWorkspace(fresh); setDraft(asDraft(fresh.contact, defaultTimezone)); setConflict(false); setLatest(null); setAcknowledge(false); setError("");
  }
  function applyLatest() {
    if (!latest) { void loadLatestValues(); return; }
    editVersion.current = latest.contact.version;
    setDraft(asDraft(latest.contact, defaultTimezone)); setWorkspace(latest); setConflict(false); setLatest(null); setAcknowledge(false); setError("");
  }
  async function loadMore() {
    if (!workspace?.activity.next_cursor || loadingMore) return;
    setLoadingMore(true);
    const targetScope = scope, targetRequest = request.current;
    try {
      const params = new URLSearchParams({ location_id: locationId, ...(preview ? { preview: "1" } : {}), ...(contactId ? { contact_id: contactId } : {}), ...(threadId ? { thread_id: threadId } : {}), cursor: workspace.activity.next_cursor });
      Object.entries(filter).forEach(([key, value]) => { if (value) params.set(key, value); });
      const response = await fetch(`/api/crm/contact-workspace?${params}`, { credentials: "include", cache: "no-store" });
      const payload = await response.json() as Payload;
      if (currentScope.current !== targetScope || targetRequest !== request.current) return;
      if (!response.ok || !payload.workspace) throw new Error(payload.error || "More activity could not be loaded.");
      setWorkspace(current => current ? { ...current, activity: { ...current.activity, next_cursor: payload.workspace!.activity.next_cursor } } : current);
      setMoreItems(items => [...items, ...payload.workspace!.activity.items]);
    } catch (e) { setError(e instanceof Error ? e.message : "More activity could not be loaded."); }
    finally { setLoadingMore(false); }
  }
  async function startConversation() {
    if (!workspace || saving) return;
    setSaving(true); setError("");
    const targetScope = scope;
    try {
      const response = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId, command: { kind: "conversation_start", contact_id: workspace.contact.id, version: workspace.contact.version } }) });
      const payload = await response.json() as Payload;
      if (currentScope.current !== targetScope) return;
      if (!response.ok || !payload.workspace || !payload.thread_id) throw new Error(payload.error || `Conversation could not be started (${response.status}).`);
      setWorkspace(payload.workspace);
      onOpenThread?.(payload.thread_id);
    } catch (e) { setError(e instanceof Error ? e.message : "Conversation could not be started."); }
    finally { setSaving(false); }
  }
  async function reviewRecipient() {
    if (!workspace || !reviewReason.trim() || !reviewConfirmed || reviewSaving) return;
    setReviewSaving(true); setError("");
    const targetScope = scope;
    try {
      const response = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId, command: { kind: "recipient_review", contact_id: workspace.contact.id, version: workspace.contact.version, reason: reviewReason.trim(), confirmed: true } }) });
      const payload = await response.json() as Payload;
      if (currentScope.current !== targetScope) return;
      if (!response.ok || !payload.workspace) throw new Error(payload.error || `Destination review was not confirmed (${response.status}).`);
      if (!profileChanged) {
        editVersion.current = payload.workspace.contact.version;
        setDraft(asDraft(payload.workspace.contact, defaultTimezone));
      } else {
        setLatest(payload.workspace); setConflict(true);
      }
      setWorkspace(payload.workspace); setReviewReason(""); setReviewConfirmed(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Destination review was not confirmed."); }
    finally { setReviewSaving(false); }
  }
  const items = [...(workspace?.activity.items || []), ...moreItems];
  const actors = [...new Set([...items.map(item => item.actor), filter.actor].filter((actor): actor is string => !!actor))];
  const showProfile = sections === "all" || sections === "profile";
  const showActivity = sections === "all" || sections === "activity";
  if (loading && !workspace) return <div className="contact-workspace-loading" role="status"><div/><strong>Loading exact contact record…</strong><span>Resolving by server-issued ID within this location.</span></div>;
  return <div className={`contact-workspace${compact ? " cw-compact" : ""}`}>
    {error && <div className="cw-alert" role="alert"><span>{error}</span><button type="button" onClick={() => void load(!!draft)}>Retry</button></div>}
    {loading && workspace && <p className="cw-subtle" role="status">Refreshing contact details…</p>}
    {workspace && draft && <>
      {!hideHeader && <header className="cw-head">
        <div>
          <span className="cw-kicker">CONTACT</span>
          <h2>{workspace.contact.name || "Contact record"}</h2>
        </div>
        <div className="cw-head-actions">
          {workspace.threads.length === 1 && <button type="button" className="cw-primary-btn" onClick={() => onOpenThread?.(workspace.threads[0].id)}><MessageCircle size={14}/> Open conversation</button>}
          {!workspace.threads.length && <button type="button" className="cw-primary-btn" disabled={saving} onClick={() => void startConversation()}><MessageCircle size={14}/> Start conversation</button>}
          {workspace.threads.length > 1 && <select className="cw-thread-select" aria-label="Open a conversation" defaultValue="" onChange={e => { if (e.target.value) onOpenThread?.(e.target.value); }}><option value="">Open conversation ({workspace.threads.length})…</option>{workspace.threads.map(t => <option key={t.id} value={t.id}>{t.athlete || "Contact only"} · {t.stage}</option>)}</select>}
          {onOpenContact && <button type="button" className="cw-quiet" onClick={() => onOpenContact(workspace.contact.id)}><ArrowUpRight size={14}/> Contacts</button>}
          {onClose && <button type="button" className="cw-quiet" onClick={onClose}>Close</button>}
        </div>
      </header>}
      {showProfile && <><form onSubmit={e => { e.preventDefault(); void save(); }}>
        {workspace.threads.length > 1 && <p className="cw-subtle">This exact contact has {workspace.threads.length} linked conversations. Saved CRM destinations apply to all of them; each conversation keeps its original communication history.</p>}
        {workspace.destination_sync_required && <p className="cw-destination-note">An older display profile differs from the conversation destinations. Review and save these CRM destinations before sending; this is not a login or billing update.</p>}
        <div className="cw-form-grid">
          <label>Name<input required maxLength={120} value={draft.name} onChange={e => { setSaveError(""); setDraft({ ...draft, name: e.target.value }); }}/></label>
          <label>CRM email<input type="email" maxLength={254} value={draft.email} onChange={e => { setSaveError(""); setDraft({ ...draft, email: e.target.value }); }}/></label>
          <label>CRM phone<input type="tel" maxLength={40} value={draft.phone} onChange={e => { setSaveError(""); setDraft({ ...draft, phone: e.target.value }); }}/></label>
          <label>Timezone<input required maxLength={80} placeholder={locationTimezone || "America/Chicago"} value={draft.timezone} onChange={e => { setSaveError(""); setDraft({ ...draft, timezone: e.target.value }); }}/></label>
          <label>Source<input maxLength={120} value={draft.source} onChange={e => { setSaveError(""); setDraft({ ...draft, source: e.target.value }); }}/></label>
          <label>Owner label<input maxLength={120} value={draft.owner} onChange={e => { setSaveError(""); setDraft({ ...draft, owner: e.target.value }); }}/></label>
          <label className="cw-wide">Private CRM notes<textarea maxLength={2000} value={draft.note} onChange={e => { setSaveError(""); setDraft({ ...draft, note: e.target.value }); }}/></label>
          <div className="cw-note-save"><button type="button" disabled={noteSaving || !noteChanged || conflict} onClick={() => void saveNote()}><Save size={14}/>{noteSaving ? "Saving…" : "Save note"}</button></div>
        </div>
        {saveError && !conflict && <div className="cw-alert" role="alert"><span>{saveError}</span></div>}
        {conflict &&<div className="cw-conflict"><strong>Draft retained · latest version available</strong><p>Review the latest server values, then explicitly reapply your draft before saving again.</p>
          {latest && <dl>{(["name", "email", "phone", "timezone", "source", "owner", "note"] as const).map(field => <div key={field}><dt>Latest {field}</dt><dd>{latest.contact[field] || "Not recorded"}</dd></div>)}</dl>}
          <button type="button" className="cw-quiet" onClick={applyLatest}>Load latest values</button>
          <button type="button" className="cw-quiet" onClick={() => void loadLatestAndReapply()}>Load latest, keep my draft</button>
          {latest && <button type="button" className="cw-quiet" onClick={() => { editVersion.current = latest.contact.version; setConflict(false); setLatest(null); setAcknowledge(false); setError(""); }}>Reapply my draft</button>}
        </div>}
        <div className="cw-actions"><span>Changes save directly to this contact.</span><button type="submit" disabled={saving || conflict || !profileChanged || !draft.name.trim()}><Save size={14}/>{saving ? "Saving…" : "Save profile"}</button></div>
      </form>
      <CRMCustomFields key={`custom-contact:${locationId}:${preview}:${workspace.contact.id}`} locationId={locationId} preview={preview} scope="contact" subjectId={workspace.contact.id} title="Custom fields" />
      {workspace.attribution && (workspace.attribution.original_acquisition || workspace.attribution.later_submissions.length > 0) && (
        <section className="cw-activity" aria-label="Acquisition and submission history" style={{ marginTop: 14 }}>
          <div className="cw-activity-head">
            <div className="cw-activity-title"><h3>Acquisition &amp; Submissions</h3></div>
            {workspace.attribution.test_submissions_count > 0 && (
              <small style={{ opacity: 0.75 }}>{workspace.attribution.test_submissions_count} test excluded from ROAS</small>
            )}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {workspace.attribution.original_acquisition ? (
              <TouchDetails touch={workspace.attribution.original_acquisition} isOriginal />
            ) : (
              <p className="cw-subtle" style={{ margin: 0 }}>Only test submissions recorded so far; no billable original acquisition.</p>
            )}
            {workspace.attribution.later_submissions.length > 0 && (
              <details>
                <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 600, opacity: 0.85 }}>
                  Later submissions ({workspace.attribution.later_submissions.length})
                </summary>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                  {workspace.attribution.later_submissions.map((touch) => (
                    <TouchDetails key={touch.id} touch={touch} />
                  ))}
                </div>
              </details>
            )}
          </div>
        </section>
      )}
      </>}
      {sections === "all" && (
        <section className="cw-activity">
          <ContactAppointmentsPanel
            locationId={locationId}
            preview={preview}
            threadIds={workspace.threads.map(t => t.id)}
            timezone={locationTimezone}
            refreshToken={refreshToken}
            onStatusChanged={() => { void load(); }}
          />
        </section>
      )}
      {sections === "all" && showWorkflows && (
        <ContactWorkflowsPanel
          locationId={locationId}
          preview={preview}
          threadIds={workspace.threads.map(t => t.id)}
          timezone={locationTimezone}
          refreshToken={refreshToken}
        />
      )}
      {showActivity && <section className="cw-activity">
        <div className="cw-activity-head">
          <div className="cw-activity-title"><Clock3 size={14}/><h3>Activity</h3></div>
          <select className="cw-type-filter" aria-label="Filter activity type" value={filter.type} onChange={e => { setFilter({ ...filter, type: e.target.value }); setMoreItems([]); }}><option value="">All activity</option>{ACTIVITY_TYPE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}</select>
        </div>
        <details className="cw-more-filters">
          <summary>More filters{filter.date_from || filter.date_to || filter.actor ? " (active)" : ""}</summary>
          <div className="cw-filters">
            <input aria-label="Activity from date" type="date" value={filter.date_from} onChange={e => { setFilter({ ...filter, date_from: e.target.value }); setMoreItems([]); }}/>
            <input aria-label="Activity through date" type="date" value={filter.date_to} onChange={e => { setFilter({ ...filter, date_to: e.target.value }); setMoreItems([]); }}/>
            <select className="cw-wide" aria-label="Filter activity actor" value={filter.actor} onChange={e => { setFilter({ ...filter, actor: e.target.value }); setMoreItems([]); }}><option value="">All actors</option><option value="unknown">Unknown actor</option>{actors.filter(actor => actor !== "unknown").map(actor => <option key={actor} value={actor}>{items.find(item => item.actor === actor)?.actor_label || (UUID_RE.test(actor) ? "Staff" : actor)}</option>)}</select>
          </div>
        </details>
        {items.length ? <ol className="cw-timeline">{items.map(item => { const actor = formatActor(item); return <li key={item.id}><span className="cw-dot"/><div><strong>{formatSummary(item.summary, item.type)}</strong><small>{fmt(item.at)}{actor ? ` · ${actor}` : ""}</small></div></li>; })}</ol>
          : <div className="cw-empty"><strong>No activity yet</strong><p>Updates, notes, and messages for this contact will appear here.</p></div>}
        {workspace.activity.next_cursor && <button type="button" className="cw-load-more" disabled={loadingMore} onClick={() => void loadMore()}><RefreshCw size={14}/>{loadingMore ? "Loading…" : "Load earlier activity"}</button>}
      </section>}
    </>}
  </div>;
}
