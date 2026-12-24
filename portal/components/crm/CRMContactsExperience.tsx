"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Activity, ArrowLeft, ArrowUpRight, Ban, Briefcase, ChevronDown, ChevronUp, FileText, History, Mail, MessageCircle, MessageSquare, Phone, Plus, Search, RefreshCw, SlidersHorizontal, Star, Tag, Trash2, UserPlus, Workflow, X } from "lucide-react";
import CRMExperienceDialog from "./CRMExperienceDialog";
import ContactFiltersDrawer, { buildActiveFilterChips } from "./ContactFiltersDrawer";
import ContactTagsEditor, { tagScopeLabel } from "./ContactTagsEditor";
import ContactWorkflowsPanel from "./ContactWorkflowsPanel";
import CRMContactWorkspace from "./CRMContactWorkspace";
import CRMNormalConversation from "./CRMNormalConversation";
import CRMContactNotes from "./CRMContactNotes";
import CRMEmailThread from "./CRMEmailThread";
import CRMCustomFields from "./CRMCustomFields";
import { CallNotesPanel } from "./CallNotesPanel";
import CRMReviewRequestModal from "./CRMReviewRequestModal";
import CRMBulkMessageModal from "./CRMBulkMessageModal";
import CRMBulkActionsDrawer from "./CRMBulkActionsDrawer";
import { advancedCount, emptyAdvanced } from "@/lib/crm/contact-rules";
import type { BulkBatchSummary, BulkChannel } from "@/lib/crm/bulk-messaging-types";
import type { PipelineSnapshot } from "@/lib/crm/pipeline-types";
import type { OpportunityPrefillContact } from "./CRMConfigurablePipeline";
import {
  CONTACT_SEGMENTS, CUSTOMER_LABELS, EMPTY_FILTERS, contactKinds, contactOwners, contactSources,
  filterContacts, inContactSegment, membershipKind,
  type CRMContact, type ContactFilters, type ContactList, type ContactsSnapshot,
} from "@/lib/crm/contacts-model";
import { readJsonResponse } from "@/lib/crm/safe-json";
import "./contacts-experience.css";
import "./ghl-experience.css";
import "./contacts-smart-lists.css";

export type OpportunityEditorRequest =
  | { mode: "edit"; id: string; contact?: OpportunityPrefillContact }
  | { mode: "create"; contact: OpportunityPrefillContact };

type Props = {
  preview: boolean;
  locationId: string; locationName: string; locationTimezone?: string; actorId?: string; refreshToken: string; busy: boolean; privateAccess: boolean; active?: boolean;
  intake: ReactNode; detail: ReactNode; feedback: ReactNode;
  onOpenThread: (id: string) => void; onEditOpportunity: (id: string) => void;
  onCreated?: () => void;
  opportunityEditor?: (req: OpportunityEditorRequest, onClose: () => void) => ReactNode;
  dndByThread?: Record<string, boolean>;
  onToggleDnd?: (threadIds: string[], enabled: boolean) => Promise<boolean>;
  selectedContactId?: string; onContactHandled?: () => void;
  CallControl: ComponentType<{ threadId: string; contactName: string; phone: string }>;
};
const unique = (items: string[]) => [...new Set(items.filter(Boolean))].sort();
const initial = (name: string) => name.split(/\s+/).map(s => s[0]).join("").slice(0, 2).toUpperCase();
const date = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleDateString(undefined, { timeZone: "UTC" }) : "Unknown";
const formatOppMoney = (value: string | null | undefined, currency = "USD") => {
  const num = value !== null && value !== undefined && value !== "" ? Number(value) : 0;
  return new Intl.NumberFormat(undefined, { style: "currency", currency: currency || "USD", maximumFractionDigits: 2 }).format(Number.isFinite(num) ? num : 0);
};

export default function CRMContactsExperience(props: Props) {
  const [snapshot, setSnapshot] = useState<ContactsSnapshot | null>(null);
  const [filters, setFilters] = useState<ContactFilters>({ ...EMPTY_FILTERS });
  const [activeList, setActiveList] = useState("");
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [directContactId, setDirectContactId] = useState("");
  const [callSelection, setCallSelection] = useState({ contactId: "", threadId: "" });
  const [addOpen, setAddOpen] = useState(false), [opportunityOpen, setOpportunityOpen] = useState(false);
  const [opportunityModal, setOpportunityModal] = useState<OpportunityEditorRequest | null>(null);
  const [pipelineSnapshot, setPipelineSnapshot] = useState<PipelineSnapshot | null>(null);
  const [intakeMode, setIntakeMode] = useState(false), [creationId, setCreationId] = useState("");
  const [newContact, setNewContact] = useState({ name: "", phone: "", email: "", source: "Manual" });
  const [listDialog, setListDialog] = useState<"new" | "update" | "delete" | null>(null);
  const [listName, setListName] = useState("");
  const [listScope, setListScope] = useState<"private" | "location">("private");
  const [newListId, setNewListId] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [contactTab, setContactTab] = useState<"overview" | "tags" | "notes" | "workflows" | "dnd">("overview");
  const [centerTab, setCenterTab] = useState<"conversations" | "activity">("conversations");
  const [rightPanelTab, setRightPanelTab] = useState<"opportunities" | "workflows" | "notes">("opportunities");
  const [convoChannel, setConvoChannel] = useState<"sms" | "email" | "note">("sms");
  const [dndCollapsed, setDndCollapsed] = useState(false);
  const [dndLocal, setDndLocal] = useState<Record<string, boolean>>({});
  const [dndBusy, setDndBusy] = useState(false);
  const [tagAthlete, setTagAthlete] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [selectAllMatching, setSelectAllMatching] = useState(false);
  const [page, setPage] = useState(0);
  const [bulkTag, setBulkTag] = useState("");
  const [bulkComposerChannel, setBulkComposerChannel] = useState<BulkChannel | null>(null);
  const loadPipelines = useCallback(async () => {
    if (props.privateAccess) return;
    try {
      const res = await fetch(
        `/api/crm/pipelines?location_id=${encodeURIComponent(props.locationId)}${props.preview ? "&preview=1" : ""}`,
        { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } }
      );
      const parsed = await readJsonResponse<{ data?: PipelineSnapshot }>(res, "Pipelines unavailable");
      if (parsed.ok && parsed.data?.data) setPipelineSnapshot(parsed.data.data);
    } catch { /* Non-fatal: pipeline cards fall back to contact opportunities */ }
  }, [props.locationId, props.preview, props.privateAccess]);

  useEffect(() => {
    if (props.active === false || props.privateAccess) return;
    void loadPipelines();
  }, [props.active, props.privateAccess, selectedId, loadPipelines]);

  const [bulkActionsOpen, setBulkActionsOpen] = useState(false);
  const [bulkActionsBatchId, setBulkActionsBatchId] = useState("");
  const [reviewRequestOpen, setReviewRequestOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<CRMContact[] | null>(null);
  const PAGE_SIZE = 50;
  const serial = useRef(0), writing = useRef(false);
  const url = `/api/crm/contacts?${props.preview ? "preview=1&" : ""}location_id=${encodeURIComponent(props.locationId)}`;
  const reload = useCallback(async () => {
    if (props.privateAccess) { setLoading(false); return; }
    const request = ++serial.current;
    setLoading(true); setError("");
    try {
      const response = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } });
      const parsed = await readJsonResponse<{ data?: ContactsSnapshot; error?: string }>(response, "Could not load Contacts");
      if (!parsed.ok || !parsed.data.data) throw new Error(parsed.error || "Could not load Contacts.");
      if (request === serial.current) setSnapshot(parsed.data.data);
    } catch (e) { if (request === serial.current) setError(e instanceof Error ? e.message : "Contacts unavailable."); }
    finally { if (request === serial.current) setLoading(false); }
  }, [url, props.privateAccess]);
  useEffect(() => {
    if (props.active === false) return;
    void reload();
    return () => { serial.current++; };
  }, [reload, props.refreshToken, props.active]);
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ locationId: string }>).detail?.locationId === props.locationId) void reload();
    };
    window.addEventListener("crm-custom-value-saved", changed);
    return () => window.removeEventListener("crm-custom-value-saved", changed);
  }, [props.locationId, reload]);
  async function commandWithSnapshot(value: Record<string, unknown>): Promise<ContactsSnapshot | null> {
    if (writing.current) return null;
    writing.current = true; setSaving(true); setError(""); setNotice("");
    const request = ++serial.current;
    try {
      const response = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ location_id: props.locationId, command: value }) });
      const parsed = await readJsonResponse<{ data?: ContactsSnapshot; error?: string }>(response, "Changes were not saved");
      if (!parsed.ok || !parsed.data.data) throw new Error(parsed.error || "Changes were not saved.");
      if (request !== serial.current) return null;
      setSnapshot(parsed.data.data);
      return parsed.data.data;
    } catch (e) { if (request === serial.current) setError(e instanceof Error ? e.message : "Changes were not saved."); return null; }
    finally { writing.current = false; setSaving(false); setLoading(false); }
  }
  async function command(value: Record<string, unknown>) {
    return Boolean(await commandWithSnapshot(value));
  }
  const contacts = snapshot?.contacts ?? [], lists = snapshot?.lists ?? [];
  const stageLabels = Object.fromEntries(contacts.flatMap(c => c.opportunities.map(o => [o.stage_id || o.stage, o.stage])));
  const tags = snapshot?.tags ?? [];
  const canBulk = snapshot?.permissions?.bulk_tags === true;
  useEffect(() => { setChecked([]); setSelectAllMatching(false); setPage(0); }, [filters, props.locationId]);
  useEffect(() => { setChecked(ids => ids.filter(id => snapshot?.contacts.some(c => c.id === id))); }, [snapshot]);
  useEffect(() => {
    const target = props.selectedContactId;
    if (!target || (!snapshot && loading)) return;
    const match = snapshot?.contacts.find(contact =>
      contact.id === target ||
      (!!contact.family_id && `family:${contact.family_id}` === target) ||
      contact.opportunities.some(opportunity => `thread:${opportunity.thread_id}` === target || opportunity.thread_id === target));
    if (match) {
      setDirectContactId("");
      setSelectedId(match.id);
      setContactTab("overview");
      setError("");
    } else {
      setSelectedId("");
      setDirectContactId(target);
    }
    props.onContactHandled?.();
  }, [props.selectedContactId, snapshot, loading]);
  // Use the server cutoff, not the workstation clock, for membership/expiry decisions.
  const now = Date.parse(snapshot?.generated_at || "") || 0;
  const isContactDnd = useCallback((c: CRMContact) => {
    const tids = c.opportunities.map(o => o.thread_id).filter(Boolean);
    if (tids.some(tid => tid in dndLocal)) {
      return tids.some(tid => (tid in dndLocal ? dndLocal[tid] : Boolean(props.dndByThread?.[tid])));
    }
    return Boolean(c.dnd) || tids.some(tid => Boolean(props.dndByThread?.[tid]));
  }, [dndLocal, props.dndByThread]);
  const enrichedContacts = useMemo(() => {
    const pOpps = pipelineSnapshot?.opportunities ?? [];
    const stageById = new Map((pipelineSnapshot?.stages ?? []).map(s => [s.id, s]));
    return contacts.map(c => {
      const dnd = isContactDnd(c);
      if (!pOpps.length) return { ...c, dnd };
      const oppIds = new Set(c.opportunities.map(o => o.id).filter(Boolean));
      const threadIds = new Set(c.opportunities.map(o => o.thread_id).filter(Boolean));
      const matched = pOpps.filter(opp =>
        opp.contact_id === c.id ||
        (c.family_id && opp.contact_id === `family:${c.family_id}`) ||
        oppIds.has(opp.id) ||
        (opp.thread_id ? threadIds.has(opp.thread_id) : false)
      );
      if (!matched.length) return { ...c, dnd };
      const byId = new Map(matched.map(o => [o.id, o]));
      const byThread = new Map(matched.filter(o => o.thread_id).map(o => [o.thread_id!, o]));
      const existingUpdated = c.opportunities.map(o => {
        const hit = (o.id ? byId.get(o.id) : undefined) || (o.thread_id ? byThread.get(o.thread_id) : undefined);
        if (!hit) return o;
        const st = stageById.get(hit.stage_id);
        return {
          ...o,
          id: o.id || hit.id,
          pipeline_id: hit.pipeline_id,
          stage_id: hit.stage_id,
          stage: st?.name || o.stage,
          stage_keys: [...new Set([...(o.stage_keys || []), hit.stage_id, st?.name || ""].filter(Boolean))],
          status: hit.status,
        };
      });
      const seenIds = new Set(existingUpdated.map(o => o.id).filter(Boolean));
      const seenThreads = new Set(existingUpdated.map(o => o.thread_id).filter(Boolean));
      const extras = matched
        .filter(hit => !seenIds.has(hit.id) && (!hit.thread_id || !seenThreads.has(hit.thread_id)))
        .map(hit => {
          const st = stageById.get(hit.stage_id);
          return {
            id: hit.id,
            name: hit.name,
            status: hit.status,
            pipeline_id: hit.pipeline_id,
            stage_id: hit.stage_id,
            stage_keys: [hit.stage_id, st?.name || ""].filter(Boolean),
            thread_id: hit.thread_id || "",
            kid_id: hit.kid_id,
            athlete: "",
            stage: st?.name || "Stage",
            owner: hit.owner_id,
            source: hit.source,
            program: "",
            next_action: hit.next_action,
            updated_at: null,
          };
        });
      return { ...c, dnd, opportunities: [...existingUpdated, ...extras] };
    });
  }, [contacts, pipelineSnapshot, isContactDnd]);
  const visible = useMemo(() => filterContacts(enrichedContacts, filters, now), [enrichedContacts, filters, now]);
  const activeFilterChips = useMemo(
    () => buildActiveFilterChips({
      filters,
      setFilters,
      tags,
      pipelines: pipelineSnapshot?.pipelines ?? [],
      stages: pipelineSnapshot?.stages ?? [],
      stageLabels,
      definitions: snapshot?.custom_definitions ?? [],
    }),
    [filters, tags, pipelineSnapshot, stageLabels, snapshot?.custom_definitions]
  );
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageContacts = useMemo(
    () => visible.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [visible, safePage],
  );
  const allPageSelected = pageContacts.length > 0 && pageContacts.every(c => checked.includes(c.id));
  const effectiveSelectedCount = selectAllMatching ? visible.length : checked.length;
  const clearSelection = () => { setChecked([]); setSelectAllMatching(false); };
  const selected = contacts.find(c => c.id === selectedId);
  const conversationOptions = selected ? [...new Map(selected.opportunities.filter(o => o.thread_id).map(o => [o.thread_id, o])).values()] : [];
  const callThread = conversationOptions.length === 1 ? conversationOptions[0].thread_id
    : selected?.id === callSelection.contactId && selected.opportunities.some(o => o.thread_id === callSelection.threadId)
      ? callSelection.threadId : "";
  const selectedList = lists.find(l => l.id === activeList);
  const modified = selectedList && JSON.stringify(selectedList.filters) !== JSON.stringify(filters);
  const busy = saving || props.busy;
  const setFilter = (key: keyof ContactFilters, value: string) => setFilters(f => ({ ...f, [key]: value }));
  const selectedThreadIds = conversationOptions.map(o => o.thread_id);
  const selectedIsDnd = selected ? isContactDnd(selected) : false;
  const handleToggleDnd = async (enabled: boolean) => {
    if (!selected || !selectedThreadIds.length || !props.onToggleDnd || dndBusy) return;
    setDndBusy(true);
    setError("");
    setNotice("");
    try {
      const ok = await props.onToggleDnd(selectedThreadIds, enabled);
      if (ok) {
        setDndLocal(prev => {
          const next = { ...prev };
          for (const tid of selectedThreadIds) next[tid] = enabled;
          return next;
        });
        setNotice(enabled ? "DND enabled — outbound SMS, email, and automated messaging are now blocked for this contact." : "DND disabled — outbound messaging is now allowed for this contact.");
      }
    } finally {
      setDndBusy(false);
    }
  };
  const open = (c: CRMContact, tab: "overview" | "tags" | "notes" | "workflows" | "dnd" = "overview", athlete = "") => { setSelectedId(c.id); setContactTab(tab); setTagAthlete(athlete); setError(""); };
  const close = () => setSelectedId("");
  const requestClose = () => close();
  const changeList = (list: ContactList) => { setFilters({ ...EMPTY_FILTERS, ...list.filters }); setActiveList(list.id); };
  const startListDialog = (mode: "new" | "update" | "delete") => {
    setListDialog(mode); setListName(mode === "new" ? "" : selectedList?.name || "");
    setListScope(mode === "new" ? "private" : selectedList?.scope || "private");
    if (mode === "new") setNewListId(crypto.randomUUID());
  };
  const feedback = <>{error && <p className="ghc-error" role="alert">{error} <button className="ghc-btn" disabled={busy} onClick={() => void reload()}>Refresh data</button></p>}
    {notice && <p className="ghc-banner" role="status">{notice}</p>}</>;
  const updateContactFromWorkspace = (updated: CRMContact) => setSnapshot(current => current ? {
    ...current, contacts: current.contacts.map(contact =>
      contact.id === updated.id || (updated.family_id && contact.family_id === updated.family_id)
        ? { ...contact, name: updated.name, email: updated.email, phone: updated.phone, timezone: updated.timezone, note: updated.note, owner: updated.owner, source: updated.source, version: updated.version, updated_at: updated.updated_at }
        : contact),
  } : current);
  if (props.privateAccess) return <section className="crm-ghl-contacts"><p className="ghc-banner">Contacts are private to the authorized location workspace. Corporate context cannot inspect household or membership records.</p></section>;
  return <section className="crm-ghl-contacts" aria-label="Contacts workspace">
    <div className="ghc-heading"><div><div className="ghc-eyebrow">CONTACTS · {props.locationName}</div><h1>Contacts</h1><p>Family contacts, linked athletes and their memberships in one place.</p></div><div className="ghc-view-actions">
      {canBulk && <button className="ghc-btn" disabled={busy} onClick={() => { setBulkActionsBatchId(""); setBulkActionsOpen(true); }}><History size={14}/>Bulk Actions</button>}
      <button className="ghc-btn" disabled={busy || loading} onClick={() => void reload()}><RefreshCw size={14}/>Refresh</button>
      <button className="ghc-btn primary" disabled={busy} onClick={() => { if (!creationId) setCreationId(crypto.randomUUID()); setAddOpen(true); }}><Plus size={15}/>Add contact</button>
    </div></div>
    {feedback}
    <div className="ghc-segmentbar" role="group" aria-label="Contact smart lists">
      {CONTACT_SEGMENTS.map(([key, label]) => <button key={key} aria-pressed={!activeList && filters.segment === key} className={!activeList && filters.segment === key ? "active" : ""} onClick={() => { setFilters({ ...EMPTY_FILTERS, segment: key }); setActiveList(""); }}>
        {label}<span>{loading && !snapshot ? "—" : contacts.filter(c => inContactSegment(c, key, now)).length}</span>
      </button>)}
    </div>
    <div className="ghc-custom-lists" role="group" aria-label="Saved Smart Lists"><span>Your Smart Lists</span>
      {lists.map(list => <button className={`ghc-btn ${activeList === list.id ? "selected" : ""}`} key={list.id} aria-pressed={activeList === list.id} onClick={() => changeList(list)}>
        {list.name}<small>{list.scope === "location" ? "Location shared" : "Private"} · {snapshot?.list_counts?.[list.id] ?? filterContacts(contacts, { ...EMPTY_FILTERS, ...list.filters }, now).length}{activeList === list.id && modified ? " · modified" : ""}</small>
      </button>)}<button className="ghc-btn" onClick={() => startListDialog("new")} disabled={busy || !snapshot}><Plus size={13}/>New Smart List</button>
    </div>
    <div className="ghc-toolbar">
      <button
        type="button"
        className={`ghc-btn ghc-filters-trigger ${activeFilterChips.length ? "has-active" : ""}`}
        aria-expanded={advancedOpen}
        onClick={() => setAdvancedOpen(true)}
      >
        <SlidersHorizontal size={14} />
        Filters
        {activeFilterChips.length > 0 && <span className="ghc-filter-badge">{activeFilterChips.length}</span>}
      </button>
      <select aria-label="Sort contacts" value={filters.sort} onChange={e => setFilter("sort", e.target.value)}>
        <option value="recent">Sort: Recently updated</option>
        <option value="created_desc">Sort: Newest created</option>
        <option value="created_asc">Sort: Oldest created</option>
        <option value="name">Sort: Name A–Z</option>
        <option value="owner">Sort: Owner</option>
      </select>
      <label className="ghc-search"><Search size={15}/><input aria-label="Search contacts" placeholder="Search name, phone, email, athlete…" value={filters.query} onChange={e => setFilter("query", e.target.value)}/></label>
      <span className="ghc-count">{visible.length} {visible.length === 1 ? "contact" : "contacts"}</span>
      <button className="ghc-btn" disabled={busy || !snapshot} onClick={() => startListDialog("new")}>Save Smart List</button>
      {selectedList && <><button className="ghc-btn" disabled={busy || selectedList.can_edit === false} onClick={() => startListDialog("update")}>Update / rename list</button><button className="ghc-btn" disabled={busy || selectedList.can_edit === false} onClick={() => startListDialog("delete")}>Delete list</button></>}
    </div>
    {activeFilterChips.length > 0 && (
      <div className="ghc-active-chips" aria-label="Active contact filters">
        {activeFilterChips.map(chip => (
          <span key={chip.id} className="gfd-chip">
            <span>{chip.label}</span>
            <button type="button" aria-label={`Remove ${chip.label}`} onClick={chip.onRemove}><X size={11} /></button>
          </span>
        ))}
        <button
          type="button"
          className="ghc-clear-chips"
          onClick={() => setFilters(f => ({ ...EMPTY_FILTERS, segment: f.segment, sort: f.sort, query: f.query }))}
        >
          Clear all
        </button>
      </div>
    )}
    {advancedOpen && (
      <ContactFiltersDrawer
        filters={filters}
        setFilters={setFilters}
        tags={tags}
        pipelines={pipelineSnapshot?.pipelines ?? []}
        stages={pipelineSnapshot?.stages ?? []}
        stageLabels={stageLabels}
        owners={unique(contacts.flatMap(contactOwners))}
        sources={unique(contacts.flatMap(contactSources))}
        plans={unique(contacts.flatMap(c => c.athletes.flatMap(a => a.memberships.map(m => m.plan))))}
        definitions={snapshot?.custom_definitions}
        now={now}
        count={visible.length}
        busy={busy}
        onSaveSmartList={() => { setAdvancedOpen(false); startListDialog("new"); }}
        onClose={() => setAdvancedOpen(false)}
      />
    )}
    {canBulk && effectiveSelectedCount > 0 && <div className="ghc-bulk-tags" aria-label="Bulk contact actions"><strong>{selectAllMatching ? `All ${visible.length} matching selected` : `${checked.length} selected`}</strong>
      <select aria-label="Choose bulk tag" disabled={busy || selectAllMatching || checked.length > 100} value={bulkTag} onChange={e => setBulkTag(e.target.value)}><option value="">Choose a tag</option>
        {tags.filter(tag => tag.entity === "adult" && checked.every(id => contacts.find(c => c.id === id)?.tag_scopes?.adult !== false) || tag.entity === "family" && checked.every(id => contacts.find(c => c.id === id)?.family_id)).map(tag => <option key={tag.id} value={tag.id}>{tag.name} · {tagScopeLabel(tag.entity)}</option>)}</select>
      {(["add", "remove"] as const).map(operation => <button className="ghc-btn" key={operation} disabled={busy || !bulkTag || selectAllMatching || checked.length > 100} onClick={() => void command({
        kind: "tag_update", key: crypto.randomUUID(), tag_id: bulkTag, operation, targets: checked.map(contact_id => ({ contact_id })),
      }).then(ok => { if (ok) { clearSelection(); setNotice("Tags updated."); } })}>{operation === "add" ? "Add tag" : "Remove tag"}</button>)}
      <span className="ghc-bulk-actions-sep" aria-hidden="true" />
      <button type="button" className="ghc-btn primary" disabled={busy} onClick={() => setBulkComposerChannel("sms")}><MessageSquare size={14}/>Send SMS</button>
      <button type="button" className="ghc-btn primary" disabled={busy} onClick={() => setBulkComposerChannel("email")}><Mail size={14}/>Send Email</button>
      <button type="button" className="ghc-btn primary" disabled={busy} onClick={() => setBulkComposerChannel("workflow_enroll")}><Workflow size={14}/>Enroll in Workflow</button>
      <button
        type="button"
        className="ghc-btn"
        disabled={busy}
        style={{ color: "#991b1b", borderColor: "rgba(153, 27, 27, 0.3)" }}
        onClick={() => {
          const targets = selectAllMatching
            ? visible.slice(0, 500)
            : contacts.filter(item => checked.includes(item.id));
          if (targets.length > 0) setDeleteConfirm(targets);
        }}
      >
        <Trash2 size={14} />Delete selected
      </button>
      <button className="ghc-btn" onClick={clearSelection}>Clear selection</button><small>{selectAllMatching ? "Bulk messaging supports all matching contacts (no 100-contact limit)." : "Bulk tagging supports up to 100 contacts; bulk messaging has no limit."}</small></div>}
    {canBulk && allPageSelected && visible.length > pageContacts.length && !selectAllMatching && <div className="ghc-select-all-banner" role="status">
      <span>All {pageContacts.length} contacts on this page are selected.</span>
      <button type="button" className="ghc-link-btn" onClick={() => setSelectAllMatching(true)}>Select all {visible.length} matching contacts</button>
    </div>}
    {canBulk && selectAllMatching && <div className="ghc-select-all-banner" role="status">
      <span>All {visible.length} matching contacts are selected for bulk messaging.</span>
      <button type="button" className="ghc-link-btn" onClick={clearSelection}>Clear selection</button>
    </div>}
    {loading && <p role="status">Refreshing Contacts…</p>}
    <div className="ghc-list"><table className="ghc-table"><thead><tr>{canBulk && <th><input type="checkbox" aria-label="Select visible contacts" disabled={busy || !pageContacts.length} checked={selectAllMatching || allPageSelected} onChange={e => { if (e.target.checked) { setChecked(ids => [...new Set([...ids, ...pageContacts.map(c => c.id)])]); } else { const pageIds = new Set(pageContacts.map(c => c.id)); setChecked(ids => ids.filter(id => !pageIds.has(id))); setSelectAllMatching(false); } }}/></th>}<th>Contact name</th><th>Phone</th><th>Linked athletes · opportunities</th><th>Customer status / plan</th><th>Tags</th><th>Source</th><th>Owner</th><th>Contact dates</th><th>Actions</th></tr></thead><tbody>
      {pageContacts.map(c => {
        const enrollContactId = c.family_id
          ? `family:${c.family_id}`
          : c.opportunities[0]?.thread_id
            ? `thread:${c.opportunities[0].thread_id}`
            : c.id;
        const enrollHref = `/owner/enroll?contact_id=${encodeURIComponent(enrollContactId)}&location_id=${encodeURIComponent(props.locationId)}`;
        return <tr key={c.id}>{canBulk && <td><input type="checkbox" aria-label={`Select ${c.name}`} disabled={busy} checked={selectAllMatching || checked.includes(c.id)} onChange={e => { if (selectAllMatching) { setSelectAllMatching(false); setChecked(pageContacts.filter(item => item.id !== c.id).map(item => item.id)); } else { setChecked(ids => e.target.checked ? [...ids, c.id] : ids.filter(id => id !== c.id)); } }}/></td>}<td><div className="ghc-contact-cell"><span className="ghc-contact-avatar">{initial(c.name)}</span><button className="ghc-name-button" onClick={() => open(c)}><span className="ghc-person-name">{c.name}{isContactDnd(c) && <span className="ghc-dnd-badge" title="Do Not Disturb enabled">DND</span>}</span><span className="ghc-subline">{c.email || (c.family_id ? "Native family linked" : "Identity link not verified")}</span></button></div></td>
        <td>{c.phone || "Not recorded"}</td><td>{c.athletes.map((a, idx) => <div className="ghc-opp-line" key={`ath:${a.id}:${idx}`}><strong>{a.name}</strong></div>)}{c.opportunities.filter(o => !o.kid_id || !c.athletes.some(a => a.id === o.kid_id)).map((o, idx) => <div key={`opp:${o.id || o.thread_id || "item"}:${idx}`}>{o.name || o.athlete || "Athlete not linked"}</div>)}</td>
        <td><div className="ghc-level-stack">{[...contactKinds(c, now)].map(kind => <span key={kind} className={`ghc-customer-tag ${kind}`}>{CUSTOMER_LABELS[kind]}</span>)}{c.athletes.flatMap((a, aIdx) => a.memberships.map((m, mIdx) => <span className="ghc-subline" key={`${a.id}:${m.id}:${aIdx}:${mIdx}`}>{a.name} · {m.plan || "Unnamed plan"}{m.type === "otc" ? ` · ${m.remaining ?? "Unknown"} sessions · ${m.expiry_known ? m.expires_at ? `expires ${date(m.expires_at)}` : "No expiry" : "Expiry unavailable"}` : ""}</span>))}</div></td>
        <td><div className="ghc-tags">{(c.tags || []).map((tag, idx) => <button key={`ctag:${tag.id}:${idx}`} className="ghc-tag" title={tagScopeLabel(tag.entity)} onClick={() => open(c, "tags")}>{tag.name}</button>)}
          {c.athletes.flatMap((a, aIdx) => (a.tags || []).map((tag, tIdx) => <button key={`atag:${a.id}:${tag.id}:${aIdx}:${tIdx}`} className="ghc-tag" title={`${a.name} · athlete tag`} onClick={() => open(c, "tags", a.id)}>{tag.name} · {a.name}</button>))}
          <button className="ghc-tag-add" aria-label={`Edit tags for ${c.name}`} onClick={() => open(c, "tags")}><Plus size={12}/></button></div></td>
        <td>{unique(contactSources(c)).join(", ") || "Unknown"}</td><td>{unique(contactOwners(c)).join(", ") || "Unassigned"}</td>
        <td><div className="ghc-contact-dates">{([["Created", c.created_at], ["Updated", c.updated_at], ["Last activity", c.last_activity_at]] as const).map(([label, value]) => <span key={label}><small>{label}</small><time dateTime={value || undefined}>{date(value)}</time></span>)}</div></td>
        <td><div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "nowrap" }}><a className="ghc-btn" href={enrollHref} aria-label={`Enroll Contact ${c.name}`}><UserPlus size={13}/> Enroll Contact</a><button type="button" className="ghc-btn" aria-label={`Delete contact ${c.name}`} title={`Delete ${c.name}`} disabled={busy} style={{ color: "#991b1b", borderColor: "rgba(153, 27, 27, 0.3)", padding: "6px 8px" }} onClick={() => setDeleteConfirm([c])}><Trash2 size={13}/></button></div></td>
      </tr>;
      })}
    </tbody></table>{!loading && !visible.length && <div className="ghc-empty"><strong>{error && !snapshot ? "Contacts unavailable" : "No matching contacts"}</strong><p>{filters.segment === "review" ? "No contacts currently need status review." : "Try another search or clear the filters. Missing membership evidence is shown under Needs review."}</p><button className="ghc-btn" onClick={() => { setFilters({ ...EMPTY_FILTERS }); setActiveList(""); }}>Clear filters</button></div>}</div>
    {totalPages > 1 && <div className="ghc-pagination" aria-label="Contacts pagination">
      <span>Showing {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, visible.length)} of {visible.length} matching contacts</span>
      <div className="ghc-view-actions">
        <button type="button" className="ghc-btn" disabled={safePage === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>Previous</button>
        <button type="button" className="ghc-btn" disabled={safePage >= totalPages - 1} onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}>Next</button>
      </div>
    </div>}
    <p className="ghc-banner">Private lists belong to your login; managers may share lists within this location. Status counts are households and may overlap. Unknown membership evidence stays under Needs review. Dates use UTC; last activity is the latest recorded conversation event or email, not attendance. Tags do not change consent; published Contact tag workflows may enroll contacts when matching tags are added or removed.</p>
    {selected && (() => {
      const activeThreadId = callThread || conversationOptions[0]?.thread_id || "";
      const leftTab: "fields" | "tags" | "dnd" = contactTab === "tags" ? "tags" : contactTab === "dnd" ? "dnd" : "fields";
      const workspaceContactId = selected.family_id
        ? `family:${selected.family_id}`
        : selected.opportunities[0]?.thread_id
          ? `thread:${selected.opportunities[0].thread_id}`
          : selected.id;
      const prefillContact: OpportunityPrefillContact = {
        contactId: selected.family_id ? `family:${selected.family_id}` : selected.id,
        name: (selected.name || "").trim(),
        email: (selected.email || "").trim(),
        phone: (selected.phone || "").trim(),
        threadId: activeThreadId,
      };
      const contactThreadIds = new Set(selected.opportunities.map(o => o.thread_id).filter(Boolean));
      const contactOppIds = new Set(selected.opportunities.map(o => o.id).filter(Boolean));
      const pipelineOpps = (pipelineSnapshot?.opportunities ?? []).filter(opp =>
        opp.contact_id === selected.id ||
        (selected.family_id && opp.contact_id === `family:${selected.family_id}`) ||
        contactOppIds.has(opp.id) ||
        (opp.thread_id ? contactThreadIds.has(opp.thread_id) : false)
      );
      const pipelineById = new Map((pipelineSnapshot?.pipelines ?? []).map(p => [p.id, p]));
      const stageById = new Map((pipelineSnapshot?.stages ?? []).map(s => [s.id, s]));
      const oppCards = pipelineOpps.length
        ? pipelineOpps.map(opp => ({
            id: opp.id,
            pipelineName: pipelineById.get(opp.pipeline_id)?.name || "Pipeline",
            stageName: stageById.get(opp.stage_id)?.name || "Stage",
            name: opp.name || selected.name || "Opportunity",
            value: formatOppMoney(opp.value, opp.currency),
            status: opp.status || "Open",
            threadId: opp.thread_id || "",
          }))
        : selected.opportunities
            .filter(o => Boolean(o.id))
            .map(o => ({
              id: o.id!,
              pipelineName: (o.pipeline_id && pipelineById.get(o.pipeline_id)?.name) || "Pipeline",
              stageName: o.stage || "Stage",
              name: o.name || selected.name || "Opportunity",
              value: formatOppMoney(null, "USD"),
              status: o.status || "Open",
              threadId: o.thread_id || "",
            }));

      const convoChannelTabs = (
        <div className="cx-modes" role="tablist" aria-label="Message channel">
          <button type="button" role="tab" aria-selected={convoChannel === "sms"} className={convoChannel === "sms" ? "active" : ""} onClick={() => setConvoChannel("sms")}>
            <MessageCircle size={13} /> SMS
          </button>
          <button type="button" role="tab" aria-selected={convoChannel === "email"} className={convoChannel === "email" ? "active" : ""} onClick={() => setConvoChannel("email")}>
            <Mail size={13} /> EMAIL
          </button>
          <button type="button" role="tab" aria-selected={convoChannel === "note"} className={convoChannel === "note" ? "active" : ""} onClick={() => setConvoChannel("note")}>
            <Tag size={13} /> Internal note
          </button>
        </div>
      );

      return (
        <div
          className="ghc-ghl-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Contact details for ${selected.name}`}
          onClick={e => { if (e.target === e.currentTarget && !busy) requestClose(); }}
        >
          <div className="ghc-ghl-shell">
            <header className="ghc-ghl-topbar">
              <div className="ghc-ghl-topbar-left">
                <button type="button" className="ghc-btn" disabled={busy} onClick={requestClose}>
                  <ArrowLeft size={14} /> Contacts
                </button>
                <span className="ghc-contact-avatar">{initial(selected.name)}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="ghc-drawer-name-row">
                    <strong style={{ fontSize: 15 }}>{selected.name}</strong>
                    {selectedIsDnd && <span className="ghc-dnd-pill"><Ban size={11} /> DND</span>}
                  </div>
                  <small style={{ color: "var(--ui-text-2)", fontSize: 11.5 }}>
                    {selected.phone || "No phone"}{selected.email ? ` · ${selected.email}` : ""}
                  </small>
                </div>
              </div>
              <div className="ghc-ghl-topbar-actions">
                <a
                  className="ghc-btn primary"
                  href={`/owner/enroll?contact_id=${encodeURIComponent(workspaceContactId)}&location_id=${encodeURIComponent(props.locationId)}`}
                >
                  <UserPlus size={13} /> Enroll Contact
                </a>
                {activeThreadId && (
                  <>
                    <props.CallControl key={activeThreadId} threadId={activeThreadId} contactName={selected.name} phone={selected.phone} />
                    <button type="button" className="ghc-btn" onClick={() => setReviewRequestOpen(true)}>
                      <Star size={13} /> Request review
                    </button>
                    <button type="button" className="ghc-btn" onClick={() => props.onOpenThread(activeThreadId)}>
                      <ArrowUpRight size={13} /> Full inbox
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="ghc-btn"
                  aria-label={`Delete contact ${selected.name}`}
                  disabled={busy}
                  style={{ color: "#991b1b", borderColor: "rgba(153, 27, 27, 0.3)" }}
                  onClick={() => setDeleteConfirm([selected])}
                >
                  <Trash2 size={13} /> Delete
                </button>
                <button type="button" className="ghc-btn" aria-label="Close contact details" disabled={busy} onClick={requestClose}>
                  <X size={15} />
                </button>
              </div>
            </header>

            {feedback && <div style={{ padding: "8px 16px 0" }}>{feedback}</div>}

            <div className="ghc-ghl-columns">
              {/* LEFT COLUMN: Contact Details, Tags, Fields, DND */}
              <aside className="ghc-ghl-col ghc-ghl-col--left" aria-label="Contact details">
                <div className="ghc-ghl-identity-card">
                  <div className="ghc-ghl-identity-top">
                    <span className="ghc-contact-avatar">{initial(selected.name)}</span>
                    <div>
                      <h2>{selected.name}</h2>
                      <small>Owner: {unique(contactOwners(selected)).join(", ") || "Unassigned"}</small>
                    </div>
                  </div>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                      <small style={{ fontWeight: 700, color: "var(--ui-text-2)", fontSize: 11 }}>
                        TAGS ({(selected.tags || []).length})
                      </small>
                      <button type="button" className="ghc-link-btn" style={{ fontSize: 11 }} onClick={() => setContactTab("tags")}>
                        Manage tags
                      </button>
                    </div>
                    <div className="ghc-tags">
                      {(selected.tags || []).map((tag, idx) => (
                        <button key={`ltag:${tag.id}:${idx}`} type="button" className="ghc-tag" title={tagScopeLabel(tag.entity)} onClick={() => setContactTab("tags")}>
                          {tag.name}
                        </button>
                      ))}
                      {selected.athletes.flatMap((a, aIdx) =>
                        (a.tags || []).map((tag, tIdx) => (
                          <button key={`latag:${a.id}:${tag.id}:${aIdx}:${tIdx}`} type="button" className="ghc-tag" onClick={() => { setTagAthlete(a.id); setContactTab("tags"); }}>
                            {tag.name} · {a.name}
                          </button>
                        ))
                      )}
                      <button type="button" className="ghc-tag-add" aria-label={`Edit tags for ${selected.name}`} onClick={() => setContactTab("tags")}>
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="ghc-ghl-subtabs" role="tablist" aria-label="Contact profile sections">
                  <button type="button" className="ghc-btn" aria-pressed={leftTab === "fields"} onClick={() => setContactTab("overview")}>
                    All fields
                  </button>
                  <button type="button" className="ghc-btn" aria-pressed={leftTab === "tags"} onClick={() => setContactTab("tags")}>
                    <Tag size={12} /> Tags
                  </button>
                  <button type="button" className="ghc-btn" aria-pressed={leftTab === "dnd"} onClick={() => setContactTab("dnd")}>
                    DND{selectedIsDnd ? " · On" : ""}
                  </button>
                </div>

                {leftTab === "fields" && (
                  <>
                    {selected.id.startsWith("sales:") ? (
                      <section className="ghc-section" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
                        <h3>Contact information</h3>
                        <p>{selected.name} · {selected.phone || "Phone not recorded"} · {selected.email || "Email not recorded"}</p>
                        <p>Contact-only sales record. No family, athlete or messaging permission is assumed.</p>
                      </section>
                    ) : (
                      <CRMContactWorkspace
                        locationId={props.locationId}
                        actorId={props.actorId}
                        preview={props.preview}
                        refreshToken={snapshot?.generated_at}
                        sections="profile"
                        hideHeader
                        compact
                        showWorkflows={false}
                        contactId={workspaceContactId}
                        locationTimezone={props.locationTimezone}
                        onOpenThread={props.onOpenThread}
                        onProfileSaved={updateContactFromWorkspace}
                      />
                    )}
                    {selected.id.startsWith("sales:") && snapshot?.custom_definitions && (
                      <CRMCustomFields locationId={props.locationId} preview={props.preview} scope="contact" subjectId={selected.id} title="Contact custom fields" />
                    )}
                    <section className="ghc-section">
                      <h3>Memberships &amp; packages</h3>
                      {selected.athletes.map(a => (
                        <div className="ghc-linked-card" key={a.id}>
                          <strong>{a.name}</strong>
                          {a.memberships.length ? a.memberships.map(m => (
                            <div key={m.id}>
                              <span className={`ghc-customer-tag ${membershipKind(m, now)}`}>{CUSTOMER_LABELS[membershipKind(m, now)]}</span>
                              <p>{m.plan} · {m.status}{m.type === "otc" ? ` · ${m.remaining ?? "Unknown"} sessions remaining · ${m.expiry_known ? m.expires_at ? `expires ${date(m.expires_at)}` : "No expiry" : "Expiry unavailable"}` : ""}</p>
                            </div>
                          )) : <p>No membership recorded for this athlete.</p>}
                        </div>
                      ))}
                      {!selected.family_id && <p style={{ fontSize: 11.5, color: "var(--ui-text-2)" }}>Native family identity is not linked.</p>}
                    </section>
                  </>
                )}

                {leftTab === "tags" && (
                  <ContactTagsEditor
                    key={`${selected.id}:${tagAthlete}`}
                    initialAthlete={tagAthlete}
                    contact={selected}
                    tags={tags}
                    busy={busy}
                    canCreate={snapshot?.permissions?.manage_tags === true}
                    onCommand={async value => {
                      const ok = await command(value);
                      if (ok) setNotice("Tags updated.");
                      return ok;
                    }}
                    onCreateAndApply={async (entity, tagName, athleteId) => {
                      const nextSnap = await commandWithSnapshot({ kind: "tag_define", key: crypto.randomUUID(), entity, name: tagName });
                      if (!nextSnap) return false;
                      const createdTag = (nextSnap.tags ?? []).find(t => t.entity === entity && t.name.trim().toLowerCase() === tagName.trim().toLowerCase());
                      if (createdTag) {
                        const applied = await command({
                          kind: "tag_update",
                          key: crypto.randomUUID(),
                          tag_id: createdTag.id,
                          operation: "add",
                          targets: [{ contact_id: selected.id, ...(entity === "athlete" && athleteId ? { athlete_id: athleteId } : {}) }],
                        });
                        if (applied) setNotice(`Created and applied tag "${createdTag.name}".`);
                        return applied;
                      }
                      setNotice(`Tag "${tagName}" created.`);
                      return true;
                    }}
                  />
                )}

                {leftTab === "dnd" && (
                  <section className="cwf-card-shell cnd-card" aria-label="Do Not Disturb settings">
                    <header className="cwf-shell-head">
                      <button
                        type="button"
                        className="cwf-shell-toggle"
                        aria-expanded={!dndCollapsed}
                        onClick={() => setDndCollapsed(v => !v)}
                      >
                        <h3>DND</h3>
                        {dndCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                      </button>
                      <span className={`cnd-status-badge ${selectedIsDnd ? "on" : "off"}`}>
                        {selectedIsDnd ? "Enabled" : "Disabled"}
                      </span>
                    </header>
                    {!dndCollapsed && (
                      <div className="cnd-body">
                        <label className={`cnd-row cnd-row--all ${!selectedThreadIds.length ? "disabled" : ""}`}>
                          <span>DND All Channels</span>
                          <input
                            type="checkbox"
                            checked={selectedIsDnd}
                            disabled={busy || dndBusy || !selectedThreadIds.length || !props.onToggleDnd}
                            onChange={e => void handleToggleDnd(e.target.checked)}
                          />
                        </label>
                        <div className="cnd-divider" aria-hidden="true"><span>OR</span></div>
                        <div className="cnd-channels">
                          <label className={`cnd-row ${!selectedThreadIds.length ? "disabled" : ""}`}>
                            <span className="cnd-channel-name"><Mail size={15} /> Email</span>
                            <input
                              type="checkbox"
                              checked={selectedIsDnd}
                              disabled={busy || dndBusy || !selectedThreadIds.length || !props.onToggleDnd}
                              onChange={e => void handleToggleDnd(e.target.checked)}
                            />
                          </label>
                          <label className={`cnd-row ${!selectedThreadIds.length ? "disabled" : ""}`}>
                            <span className="cnd-channel-name"><MessageSquare size={15} /> Text Messages</span>
                            <input
                              type="checkbox"
                              checked={selectedIsDnd}
                              disabled={busy || dndBusy || !selectedThreadIds.length || !props.onToggleDnd}
                              onChange={e => void handleToggleDnd(e.target.checked)}
                            />
                          </label>
                          <label className={`cnd-row ${!selectedThreadIds.length ? "disabled" : ""}`}>
                            <span className="cnd-channel-name"><Phone size={15} /> Calls &amp; voicemail</span>
                            <input
                              type="checkbox"
                              checked={selectedIsDnd}
                              disabled={busy || dndBusy || !selectedThreadIds.length || !props.onToggleDnd}
                              onChange={e => void handleToggleDnd(e.target.checked)}
                            />
                          </label>
                        </div>
                        <p className="cnd-note">
                          {!selectedThreadIds.length
                            ? "No conversation thread is linked yet."
                            : selectedIsDnd
                              ? "DND is active (STOP). Outbound SMS, email, review requests, and bulk sends are blocked until unchecked."
                              : "DND is off — SMS, email, and calls are allowed."}
                        </p>
                      </div>
                    )}
                  </section>
                )}
              </aside>

              {/* CENTER COLUMN: Conversations (SMS + Email) & Activity */}
              <main className="ghc-ghl-col ghc-ghl-col--center" aria-label="Contact conversations and activity">
                <div className="ghc-ghl-tabs" role="tablist" aria-label="Contact workspace tabs">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={centerTab === "conversations"}
                    className={`ghc-ghl-tab${centerTab === "conversations" ? " active" : ""}`}
                    onClick={() => setCenterTab("conversations")}
                  >
                    <MessageSquare size={14} /> Conversations
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={centerTab === "activity"}
                    className={`ghc-ghl-tab${centerTab === "activity" ? " active" : ""}`}
                    onClick={() => setCenterTab("activity")}
                  >
                    <Activity size={14} /> Activity
                  </button>
                </div>

                <div className="ghc-ghl-center-body">
                  {centerTab === "conversations" ? (
                    activeThreadId ? (
                      <>
                        {conversationOptions.length > 1 && (
                          <div className="ghc-ghl-convo-bar">
                            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, width: "100%" }}>
                              <span style={{ fontWeight: 650, whiteSpace: "nowrap" }}>Thread:</span>
                              <select
                                style={{ flex: 1, minHeight: 32 }}
                                value={activeThreadId}
                                onChange={e => setCallSelection({ contactId: selected.id, threadId: e.target.value })}
                              >
                                {conversationOptions.map(o => (
                                  <option key={o.thread_id} value={o.thread_id}>
                                    {o.athlete || "Contact only"} · {o.stage} · {o.program || o.source || "General"}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        )}
                        <div className="ghc-ghl-convo-wrap">
                          {convoChannel === "note" ? (
                            <CRMContactNotes
                              key={`contact-notes:${props.locationId}:${activeThreadId}`}
                              locationId={props.locationId}
                              threadId={activeThreadId}
                              preview={props.preview}
                              timezone={props.locationTimezone}
                              composerTabs={convoChannelTabs}
                            />
                          ) : !props.preview ? (
                            <CRMNormalConversation
                              key={`contact-convo:${props.locationId}:${activeThreadId}:${convoChannel}`}
                              locationId={props.locationId}
                              threadId={activeThreadId}
                              actorId={props.actorId || "staff"}
                              active={props.active !== false}
                              channel={convoChannel}
                              hold={selectedIsDnd ? "STOP" : null}
                              milestones={[]}
                              showActivity={false}
                              contactName={selected.name}
                              defaultTimezone={props.locationTimezone || "America/Chicago"}
                              composerTabs={convoChannelTabs}
                              onChanged={() => { void reload(); }}
                              onSettings={() => {}}
                            />
                          ) : convoChannel === "email" ? (
                            <div style={{ padding: 14, overflowY: "auto", flex: 1 }}>
                              <div style={{ marginBottom: 10 }}>{convoChannelTabs}</div>
                              <CRMEmailThread
                                locationId={props.locationId}
                                threadId={activeThreadId}
                                actorId={props.actorId || "staff"}
                                preview={props.preview}
                                onSettings={() => {}}
                              />
                            </div>
                          ) : (
                            <div style={{ padding: 18 }}>
                              <div style={{ marginBottom: 12 }}>{convoChannelTabs}</div>
                              <p style={{ color: "var(--ui-text-2)", fontSize: 13 }}>
                                Preview SMS history is available in the full Conversations inbox.
                              </p>
                              <button type="button" className="ghc-btn" onClick={() => props.onOpenThread(activeThreadId)}>
                                Open in Conversations
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <div style={{ padding: 28, textAlign: "center", color: "var(--ui-text-2)" }}>
                        <MessageSquare size={22} style={{ marginBottom: 8, opacity: 0.7 }} />
                        <p style={{ margin: "0 0 6px", fontWeight: 650, color: "var(--ui-text)" }}>No conversation thread yet</p>
                        <p style={{ margin: 0, fontSize: 12.5 }}>
                          Save a phone number or email in Contact Details to start messaging this contact.
                        </p>
                      </div>
                    )
                  ) : (
                    <div className="ghc-ghl-activity-scroll">
                      {selected.id.startsWith("sales:") ? (
                        <p style={{ color: "var(--ui-text-2)", fontSize: 13 }}>Activity history is available once this contact has a linked CRM profile.</p>
                      ) : (
                        <CRMContactWorkspace
                          key={`contact-activity:${props.locationId}:${workspaceContactId}`}
                          locationId={props.locationId}
                          actorId={props.actorId}
                          preview={props.preview}
                          refreshToken={snapshot?.generated_at}
                          sections="activity"
                          hideHeader
                          showWorkflows={false}
                          contactId={workspaceContactId}
                          locationTimezone={props.locationTimezone}
                          onOpenThread={props.onOpenThread}
                        />
                      )}
                    </div>
                  )}
                </div>
              </main>

              {/* RIGHT COLUMN: Opportunities, Workflows, Notes & Tasks */}
              <aside className="ghc-ghl-col ghc-ghl-col--right" aria-label="Opportunities, workflows, and notes">
                <div className="ghc-ghl-subtabs" role="tablist" aria-label="Related contact records">
                  <button
                    type="button"
                    className="ghc-btn"
                    aria-pressed={rightPanelTab === "opportunities"}
                    onClick={() => setRightPanelTab("opportunities")}
                  >
                    <Briefcase size={12} /> Opportunities ({oppCards.length})
                  </button>
                  <button
                    type="button"
                    className="ghc-btn"
                    aria-pressed={rightPanelTab === "workflows"}
                    onClick={() => setRightPanelTab("workflows")}
                  >
                    <Workflow size={12} /> Workflows
                  </button>
                  <button
                    type="button"
                    className="ghc-btn"
                    aria-pressed={rightPanelTab === "notes"}
                    onClick={() => setRightPanelTab("notes")}
                  >
                    <FileText size={12} /> Notes
                  </button>
                </div>

                {rightPanelTab === "opportunities" && (
                  <section className="ghc-section" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
                    <div className="ghc-opp-header">
                      <h3>Opportunities ({oppCards.length})</h3>
                      {props.opportunityEditor && (
                        <button
                          type="button"
                          className="ghc-btn ghc-opp-add-btn"
                          disabled={props.busy}
                          onClick={() => setOpportunityModal({ mode: "create", contact: prefillContact })}
                        >
                          <Plus size={13} /> Add
                        </button>
                      )}
                    </div>
                    {oppCards.length ? oppCards.map((card, index) => (
                      <div className="ghc-opp-card" key={`card:${card.id}:${index}`}>
                        <div className="ghc-opp-breadcrumb">
                          <strong>{card.pipelineName}</strong>
                          <span aria-hidden="true"> &gt; </span>
                          <span className="ghc-opp-stage">{card.stageName}</span>
                        </div>
                        <div className="ghc-opp-name">{card.name}</div>
                        <div className="ghc-opp-meta">
                          <span>{card.value}</span>
                          <span>Status: <strong>{card.status}</strong></span>
                        </div>
                        <div className="ghc-opp-footer">
                          {index === 0 ? <span className="ghc-opp-primary-pill">Primary Opportunity</span> : <span />}
                          <div className="ghc-view-actions">
                            {props.opportunityEditor && (
                              <button
                                type="button"
                                className="ghc-btn"
                                disabled={props.busy}
                                onClick={() => setOpportunityModal({ mode: "edit", id: card.id, contact: prefillContact })}
                              >
                                Edit
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )) : (
                      <p className="ghc-opp-empty">No opportunities in any pipeline yet. Click <strong>+ Add</strong> to add this contact to a pipeline and stage.</p>
                    )}
                  </section>
                )}

                {rightPanelTab === "workflows" && (
                  <ContactWorkflowsPanel
                    locationId={props.locationId}
                    preview={props.preview}
                    threadIds={conversationOptions.map(o => o.thread_id)}
                    timezone={props.locationTimezone}
                    refreshToken={snapshot?.generated_at}
                  />
                )}

                {rightPanelTab === "notes" && (
                  <CallNotesPanel contactId={selected.id} locationId={props.locationId} />
                )}
              </aside>
            </div>
          </div>
        </div>
      );
    })()}
    {directContactId && <CRMExperienceDialog label="Exact contact workspace" drawer busy={busy} onClose={() => { setDirectContactId(""); props.onContactHandled?.(); }}>
      <CRMContactWorkspace locationId={props.locationId} actorId={props.actorId} preview={props.preview} contactId={directContactId}
        refreshToken={snapshot?.generated_at}
        locationTimezone={props.locationTimezone} onOpenThread={props.onOpenThread}
        onProfileSaved={updateContactFromWorkspace}
        onClose={() => { setDirectContactId(""); props.onContactHandled?.(); }}/>
    </CRMExperienceDialog>}
    {addOpen && <CRMExperienceDialog label="Add contact" busy={busy} onClose={() => setAddOpen(false)}><h2>Add contact</h2>{feedback}
      <div className="ghc-view-actions"><button className="ghc-btn" aria-pressed={!intakeMode} onClick={() => setIntakeMode(false)}>Contact only</button><button className="ghc-btn" aria-pressed={intakeMode} onClick={() => setIntakeMode(true)}>Guardian & athlete inquiry</button></div>
      {intakeMode ? <><p>Record one guardian and athlete through the native intake. Identity links and messaging permission still require review.</p>{props.feedback}{props.intake}</> : <form onSubmit={async e => {
        e.preventDefault();
        if (await command({ kind: "contact_create", id: creationId, ...newContact })) {
          setAddOpen(false); setCreationId(""); setNewContact({ name: "", phone: "", email: "", source: "Manual" });
          setFilters({ ...EMPTY_FILTERS }); setActiveList(""); setNotice("Contact created. No message was sent and no workflow was started.");
          props.onCreated?.();
        }
      }}><fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
        <label className="ghc-field">Contact name<input required maxLength={120} value={newContact.name} onChange={e => setNewContact({ ...newContact, name: e.target.value })}/></label>
        <label className="ghc-field">Phone<input required type="tel" pattern={"\\+[1-9][0-9]{7,14}"} placeholder="+1…" value={newContact.phone} onChange={e => setNewContact({ ...newContact, phone: e.target.value })}/></label>
        <label className="ghc-field">Email<input type="email" maxLength={254} value={newContact.email} onChange={e => setNewContact({ ...newContact, email: e.target.value })}/></label>
        <label className="ghc-field">Source<input maxLength={120} value={newContact.source} onChange={e => setNewContact({ ...newContact, source: e.target.value })}/></label>
        <p>A contact does not require an athlete. Family identity, membership status and messaging consent are not assumed.</p>
        {(!newContact.name.trim() || !newContact.phone) && <p role="status">Enter a name and a phone number with country code (like +1…) to create the contact.</p>}
        <div className="ghc-drawer-actions"><button className="ghc-btn primary" disabled={busy || !newContact.name.trim() || !newContact.phone}>{saving ? "Creating…" : "Create contact"}</button></div>
      </fieldset></form>}
    </CRMExperienceDialog>}
    {opportunityOpen && <CRMExperienceDialog label="Edit contact opportunity" busy={busy} onClose={() => setOpportunityOpen(false)}>{props.feedback}{props.detail}</CRMExperienceDialog>}
    {opportunityModal && props.opportunityEditor?.(opportunityModal, () => { setOpportunityModal(null); void loadPipelines(); void reload(); props.onCreated?.(); })}
    {deleteConfirm && deleteConfirm.length > 0 && (
      <CRMExperienceDialog
        label="Delete contact permanently"
        busy={saving}
        onClose={() => setDeleteConfirm(null)}
      >
        {feedback}
        <form
          onSubmit={async e => {
            e.preventDefault();
            const targetIds = deleteConfirm.map(item => item.id);
            const targetCount = targetIds.length;
            const ok = await command({
              kind: "contact_delete",
              contact_ids: targetIds,
            });
            if (ok) {
              setDeleteConfirm(null);
              clearSelection();
              if (selectedId && targetIds.includes(selectedId)) {
                setSelectedId("");
              }
              setNotice(
                targetCount === 1
                  ? `Deleted "${deleteConfirm[0].name}" permanently.`
                  : `Deleted ${targetCount} contacts permanently.`,
              );
            }
          }}
        >
          <h2>
            {deleteConfirm.length === 1
              ? `Delete "${deleteConfirm[0].name}" permanently?`
              : `Delete ${deleteConfirm.length} contacts permanently?`}
          </h2>
          <p>
            This permanently deletes {deleteConfirm.length === 1 ? "this CRM contact" : `these ${deleteConfirm.length} CRM contacts`} along with their CRM conversation history, workflow runs, opportunities, notes, custom values, and tags. This cannot be undone.
          </p>
          {deleteConfirm.length > 1 && (
            <p style={{ fontSize: 12.5, color: "var(--ui-text-2)" }}>
              Selected: {deleteConfirm.slice(0, 5).map(c => c.name).join(", ")}
              {deleteConfirm.length > 5 ? ` and ${deleteConfirm.length - 5} more` : ""}.
            </p>
          )}
          {deleteConfirm.some(c => Boolean(c.family_id)) && (
            <p style={{ fontSize: 12.5, color: "#92400e", background: "rgba(217, 119, 6, 0.1)", padding: "8px 10px", borderRadius: 6 }}>
              Note: Linked Member/Parent accounts, kids, bookings, and Stripe billing are never deleted — only CRM lead records are removed.
            </p>
          )}
          <div className="ghc-drawer-actions">
            <button type="button" className="ghc-btn" disabled={saving} onClick={() => setDeleteConfirm(null)}>
              Cancel
            </button>
            <button
              type="submit"
              className="ghc-btn"
              disabled={saving}
              style={{ background: "#991b1b", color: "#fff", borderColor: "#991b1b" }}
            >
              {saving ? "Deleting…" : deleteConfirm.length === 1 ? "Delete permanently" : `Delete ${deleteConfirm.length} permanently`}
            </button>
          </div>
        </form>
      </CRMExperienceDialog>
    )}
    {listDialog && <CRMExperienceDialog label={listDialog === "delete" ? "Delete saved list" : "Save contact list"} busy={saving} onClose={() => setListDialog(null)}>{feedback}
      <form onSubmit={async e => {
        e.preventDefault();
        const deleting = listDialog === "delete";
        const dbSafeFilters = (() => {
          const safeSort = filters.sort === "name" || filters.sort === "owner" ? filters.sort : "recent";
          if (!filters.advanced) return { ...filters, sort: safeSort };
          const allStages = (pipelineSnapshot?.stages ?? []).filter(s => !s.archived);
          const dbFields = new Set(["status", "plan", "remaining", "expiry", "stage", "source", "owner", "name", "permission", "created", "updated", "activity"]);
          const mappedGroups = filters.advanced.groups
            .flatMap(g => {
              if (g.rules.length === 1 && g.rules[0].field === "pipeline") {
                const pStages = allStages.filter(s => s.pipeline_id === g.rules[0].value).slice(0, 8);
                if (!pStages.length) return [];
                return [{
                  id: g.id,
                  join: (g.rules[0].op === "ne" ? "AND" : "OR") as "AND" | "OR",
                  rules: pStages.map(s => ({ id: crypto.randomUUID(), field: "stage" as const, op: g.rules[0].op, value: s.id })),
                }];
              }
              const validRules = g.rules.filter(r => dbFields.has(r.field));
              return validRules.length ? [{ ...g, rules: validRules }] : [];
            })
            .slice(0, 4);
          return {
            ...filters,
            sort: safeSort,
            advanced: { ...filters.advanced, groups: mappedGroups },
          };
        })();
        const value = deleting ? { kind: "list_delete", id: selectedList?.id, version: selectedList?.version }
          : { kind: "list_save", id: listDialog === "new" ? newListId : selectedList?.id, version: listDialog === "new" ? 0 : selectedList?.version, name: listName.trim(), filters: dbSafeFilters, scope: listScope };
        if (await command(value)) { setListDialog(null); setActiveList(deleting ? "" : value.id || ""); setNotice(deleting ? "Saved list removed. No contacts were deleted." : "Smart List saved. Its rules will be re-evaluated against current contacts."); }
      }}><h2>{listDialog === "delete" ? `Delete “${selectedList?.name}”?` : listDialog === "update" ? "Update saved list" : "Save current filters"}</h2>
        {listDialog === "delete" ? <p>Only this saved filter is removed. No contact, athlete or membership is deleted.</p> : <><label className="ghc-field">List name<input required maxLength={80} value={listName} onChange={e => setListName(e.target.value)}/></label>
          <label className="ghc-field">Who can see this list<select aria-label="Smart List visibility" value={listScope} disabled={!snapshot?.permissions?.share_lists} onChange={e => setListScope(e.target.value as "private" | "location")}><option value="private">Private</option>{(snapshot?.permissions?.share_lists || listScope === "location") && <option value="location">Location shared</option>}</select></label>
          <p>The current status, search, owner, source, stage, plan, sort, tag and advanced conditions will be saved—not a frozen list of people. No messages or workflows are started.</p></>}
        <div className="ghc-drawer-actions"><button type="button" className="ghc-btn" disabled={saving} onClick={() => setListDialog(null)}>Cancel</button><button className="ghc-btn primary" disabled={saving || (listDialog !== "delete" && !listName.trim())}>{saving ? "Saving…" : listDialog === "delete" ? "Delete saved list" : "Save list"}</button></div>
      </form>
    </CRMExperienceDialog>}
    {reviewRequestOpen && selected && callThread && (
      <CRMReviewRequestModal
        locationId={props.locationId}
        locationName={props.locationName}
        preview={props.preview}
        target={{
          threadId: callThread,
          contactName: selected.name,
          phone: selected.phone || undefined,
          email: selected.email || undefined,
        }}
        onClose={() => setReviewRequestOpen(false)}
        onSent={updated => {
          setNotice(`Review request sent to ${updated.record?.contact_name || selected.name} via ${(updated.record?.channel || "sms").toUpperCase()}.`);
        }}
      />
    )}
    {bulkComposerChannel && (
      <CRMBulkMessageModal
        locationId={props.locationId}
        locationName={props.locationName}
        locationTimezone={props.locationTimezone}
        preview={props.preview}
        initialChannel={bulkComposerChannel}
        selectionMode={selectAllMatching ? "filters" : "ids"}
        contactIds={checked}
        filters={filters}
        selectionSummary={
          selectAllMatching
            ? `${selectedList ? `Smart List "${selectedList.name}" · ` : ""}${visible.length} matching contacts`
            : `${checked.length} selected contact${checked.length === 1 ? "" : "s"}`
        }
        onClose={() => setBulkComposerChannel(null)}
        onLaunched={(batch: BulkBatchSummary) => {
          setBulkComposerChannel(null);
          clearSelection();
          const actionLabel = batch.channel === "workflow_enroll" ? "Workflow enrollment" : `Bulk ${batch.channel.toUpperCase()}`;
          setNotice(`${actionLabel} "${batch.name}" queued for ${batch.eligible_count} eligible contact${batch.eligible_count === 1 ? "" : "s"}.`);
          setBulkActionsBatchId(batch.id);
          setBulkActionsOpen(true);
        }}
      />
    )}
    {bulkActionsOpen && (
      <CRMBulkActionsDrawer
        locationId={props.locationId}
        locationName={props.locationName}
        preview={props.preview}
        initialBatchId={bulkActionsBatchId}
        onClose={() => setBulkActionsOpen(false)}
        onOpenThread={props.onOpenThread}
      />
    )}
  </section>;
}
