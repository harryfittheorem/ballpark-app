"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  Clock,
  Folder,
  FolderInput,
  FolderPlus,
  FolderX,
  List,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { CRMState } from "@/lib/crm/types";
import type { SuiteSnapshot, SuiteWorkflow, WorkflowTrigger } from "@/lib/crm/suite-types";

type WorkflowFolder = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
};

type StatusFilter = "all" | "published" | "draft";

type Props = {
  state: CRMState;
  snapshot: SuiteSnapshot;
  busy: boolean;
  readOnly: boolean;
  triggerLabels: Array<[WorkflowTrigger["type"], string]>;
  onSelectWorkflow: (id: string) => void;
  onOpenLocationWorkflow: () => void;
};

function formatDateTime(iso: string | undefined, timezone: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "America/Chicago",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
}

function isPublishedWorkflow(w: SuiteWorkflow): boolean {
  return w.status === "published" && !w.pause_new;
}

export default function CRMWorkflowListView({
  state,
  snapshot,
  busy,
  readOnly,
  triggerLabels,
  onSelectWorkflow,
  onOpenLocationWorkflow,
}: Props) {
  const locationId = state.location.id;
  const timezone = state.location.timezone || snapshot.timezone || "America/Chicago";

  const [folders, setFolders] = useState<WorkflowFolder[]>([]);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState("");
  const [folderNotice, setFolderNotice] = useState("");

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [recentMode, setRecentMode] = useState(false);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [createAssignIds, setCreateAssignIds] = useState<string[]>([]);

  const [renameTarget, setRenameTarget] = useState<WorkflowFolder | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const [moveWorkflowIds, setMoveWorkflowIds] = useState<string[] | null>(null);
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>("");

  const [addToFolderOpen, setAddToFolderOpen] = useState(false);
  const [addToFolderPickedIds, setAddToFolderPickedIds] = useState<string[]>([]);

  const loadFolders = useCallback(async () => {
    if (!locationId) return;
    try {
      const res = await fetch(`/api/crm/workflow-folders?location_id=${encodeURIComponent(locationId)}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) return;
      const payload = (await res.json()) as { folders?: WorkflowFolder[]; assignments?: Record<string, string> };
      if (Array.isArray(payload.folders)) setFolders(payload.folders);
      if (payload.assignments && typeof payload.assignments === "object") setAssignments(payload.assignments);
    } catch {
      // Keep UI functional even if folder API is temporarily unreachable.
    }
  }, [locationId]);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  // Seed assignments from snapshot.records as fallback before GET finishes
  const mergedAssignments = useMemo(() => {
    const validIds = new Set(folders.map(f => f.id));
    const map: Record<string, string> = {};
    for (const rec of snapshot.records) {
      if (rec.kind !== "workflow") continue;
      const fid = typeof rec.data.folder_id === "string" ? rec.data.folder_id : "";
      if (fid && validIds.has(fid)) map[rec.id] = fid;
    }
    return { ...map, ...assignments };
  }, [snapshot.records, folders, assignments]);

  const folderById = useMemo(() => {
    const m = new Map<string, WorkflowFolder>();
    for (const f of folders) m.set(f.id, f);
    return m;
  }, [folders]);

  const activeFolder = activeFolderId ? folderById.get(activeFolderId) ?? null : null;

  useEffect(() => {
    if (activeFolderId && !folderById.has(activeFolderId)) {
      setActiveFolderId(null);
    }
  }, [activeFolderId, folderById]);

  useEffect(() => {
    if (!openMenuId) return;
    const onDocClick = () => setOpenMenuId(null);
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [openMenuId]);

  const postFolderAction = async (payload: Record<string, unknown>, successMsg: string) => {
    setFolderBusy(true);
    setFolderError("");
    setFolderNotice("");
    try {
      const res = await fetch("/api/crm/workflow-folders", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location_id: locationId, ...payload }),
      });
      const data = (await res.json()) as {
        error?: string;
        folders?: WorkflowFolder[];
        assignments?: Record<string, string>;
      };
      if (!res.ok || data.error) throw new Error(data.error || "Could not update folders.");
      if (Array.isArray(data.folders)) setFolders(data.folders);
      if (data.assignments && typeof data.assignments === "object") setAssignments(data.assignments);
      setFolderNotice(successMsg);
      return true;
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : "Could not update folders.");
      return false;
    } finally {
      setFolderBusy(false);
    }
  };

  // Enrollment stats & timestamps per workflow from snapshot.records
  const workflowMeta = useMemo(() => {
    const recordMap = new Map<string, { created_at?: string; updated_at?: string; triggers?: WorkflowTrigger[] }>();
    const totalByWf = new Map<string, number>();
    const activeByWf = new Map<string, number>();

    for (const rec of snapshot.records) {
      if (rec.kind === "workflow") {
        recordMap.set(rec.id, {
          created_at: rec.created_at,
          updated_at: rec.updated_at,
          triggers: Array.isArray(rec.data.triggers) ? (rec.data.triggers as WorkflowTrigger[]) : undefined,
        });
      } else if (rec.kind === "run") {
        const wfId = typeof rec.data.workflow_id === "string" ? rec.data.workflow_id : "";
        if (!wfId) continue;
        totalByWf.set(wfId, (totalByWf.get(wfId) || 0) + 1);
        const st = String(rec.data.status || "").toLowerCase();
        if (st === "active" || st === "waiting" || st === "pending_sms" || st === "pending_email") {
          activeByWf.set(wfId, (activeByWf.get(wfId) || 0) + 1);
        }
      }
    }

    return { recordMap, totalByWf, activeByWf };
  }, [snapshot.records]);

  // Published / Draft counts across all workflows (including built-in location workflow)
  const counts = useMemo(() => {
    let published = state.workflow.enabled ? 1 : 0;
    let draft = state.workflow.enabled ? 0 : 1;
    for (const w of snapshot.workflows) {
      if (isPublishedWorkflow(w)) published += 1;
      else draft += 1;
    }
    return {
      all: snapshot.workflows.length + 1,
      published,
      draft,
    };
  }, [snapshot.workflows, state.workflow.enabled]);

  // Workflow count per folder
  const folderWorkflowCounts = useMemo(() => {
    const map = new Map<string, { total: number; published: number; draft: number }>();
    for (const f of folders) map.set(f.id, { total: 0, published: 0, draft: 0 });
    for (const w of snapshot.workflows) {
      const fid = mergedAssignments[w.id];
      if (!fid) continue;
      const entry = map.get(fid);
      if (!entry) continue;
      entry.total += 1;
      if (isPublishedWorkflow(w)) entry.published += 1;
      else entry.draft += 1;
    }
    return map;
  }, [folders, snapshot.workflows, mergedAssignments]);

  const normalizedQuery = query.trim().toLowerCase();

  // Visible folders (only in Home view when not in Recent mode)
  const visibleFolders = useMemo(() => {
    if (recentMode || activeFolderId) return [];
    return folders.filter(f => {
      if (normalizedQuery && !f.name.toLowerCase().includes(normalizedQuery)) return false;
      if (statusFilter !== "all") {
        const c = folderWorkflowCounts.get(f.id);
        if (!c) return false;
        if (statusFilter === "published" && c.published === 0) return false;
        if (statusFilter === "draft" && c.draft === 0) return false;
      }
      return true;
    });
  }, [recentMode, activeFolderId, folders, normalizedQuery, statusFilter, folderWorkflowCounts]);

  // Visible workflows
  const visibleWorkflows = useMemo(() => {
    const filtered = snapshot.workflows.filter(w => {
      const pub = isPublishedWorkflow(w);
      if (statusFilter === "published" && !pub) return false;
      if (statusFilter === "draft" && pub) return false;

      const fid = mergedAssignments[w.id] || null;
      if (!recentMode) {
        if (activeFolderId) {
          if (fid !== activeFolderId) return false;
        } else {
          // On Home view, hide workflows that are inside a folder unless user is actively searching
          if (fid && !normalizedQuery) return false;
        }
      }

      if (normalizedQuery) {
        const folderName = fid ? folderById.get(fid)?.name || "" : "";
        const hay = `${w.name} ${w.trigger} ${w.status} ${folderName}`.toLowerCase();
        if (!hay.includes(normalizedQuery)) return false;
      }
      return true;
    });

    if (recentMode) {
      return [...filtered].sort((a, b) => {
        const aTime = Date.parse(
          workflowMeta.recordMap.get(a.id)?.updated_at || workflowMeta.recordMap.get(a.id)?.created_at || "",
        ) || 0;
        const bTime = Date.parse(
          workflowMeta.recordMap.get(b.id)?.updated_at || workflowMeta.recordMap.get(b.id)?.created_at || "",
        ) || 0;
        return bTime - aTime;
      });
    }

    return filtered;
  }, [
    snapshot.workflows,
    statusFilter,
    mergedAssignments,
    recentMode,
    activeFolderId,
    normalizedQuery,
    folderById,
    workflowMeta.recordMap,
  ]);

  const showBuiltInLocationWorkflow = useMemo(() => {
    if (activeFolderId) return false;
    if (statusFilter === "published" && !state.workflow.enabled) return false;
    if (statusFilter === "draft" && state.workflow.enabled) return false;
    if (normalizedQuery && !"location inquiry follow-up new inquiry".includes(normalizedQuery)) return false;
    return true;
  }, [activeFolderId, statusFilter, state.workflow.enabled, normalizedQuery]);

  const allVisibleSelectableIds = useMemo(() => visibleWorkflows.map(w => w.id), [visibleWorkflows]);
  const allSelected =
    allVisibleSelectableIds.length > 0 && allVisibleSelectableIds.every(id => selectedIds.includes(id));

  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(allVisibleSelectableIds);
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    const ok = await postFolderAction(
      { action: "create", name: trimmed, workflow_ids: createAssignIds },
      `Created folder "${trimmed}"${createAssignIds.length ? ` with ${createAssignIds.length} workflow(s)` : ""}.`,
    );
    if (ok) {
      setCreateOpen(false);
      setNewFolderName("");
      setCreateAssignIds([]);
    }
  };

  const handleRenameFolder = async () => {
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    const ok = await postFolderAction(
      { action: "rename", folder_id: renameTarget.id, name: trimmed },
      `Renamed folder to "${trimmed}".`,
    );
    if (ok) {
      setRenameTarget(null);
      setRenameValue("");
    }
  };

  const handleClearFolder = async (folder: WorkflowFolder) => {
    setOpenMenuId(null);
    await postFolderAction(
      { action: "clear", folder_id: folder.id },
      `Cleared all workflows from "${folder.name}" (moved back to Home).`,
    );
  };

  const handleDeleteFolder = async (folder: WorkflowFolder) => {
    setOpenMenuId(null);
    const ok = await postFolderAction(
      { action: "delete", folder_id: folder.id },
      `Deleted folder "${folder.name}" (any workflows inside were moved back to Home).`,
    );
    if (ok && activeFolderId === folder.id) {
      setActiveFolderId(null);
    }
  };

  const handleMoveWorkflows = async () => {
    if (!moveWorkflowIds || moveWorkflowIds.length === 0) return;
    const targetId = moveTargetFolderId === "__home__" ? null : moveTargetFolderId || null;
    const targetLabel = targetId ? folderById.get(targetId)?.name || "folder" : "Home";
    const ok = await postFolderAction(
      { action: "assign", folder_id: targetId, workflow_ids: moveWorkflowIds },
      `Moved ${moveWorkflowIds.length} workflow(s) to ${targetLabel}.`,
    );
    if (ok) {
      setMoveWorkflowIds(null);
      setMoveTargetFolderId("");
      setSelectedIds([]);
    }
  };

  const handleAddWorkflowsToActiveFolder = async () => {
    if (!activeFolder || addToFolderPickedIds.length === 0) return;
    const ok = await postFolderAction(
      { action: "assign", folder_id: activeFolder.id, workflow_ids: addToFolderPickedIds },
      `Added ${addToFolderPickedIds.length} workflow(s) to "${activeFolder.name}".`,
    );
    if (ok) {
      setAddToFolderOpen(false);
      setAddToFolderPickedIds([]);
    }
  };

  const disabled = readOnly || busy || folderBusy;

  return (
    <>
      {/* Header matching GoHighLevel Workflows list */}
      <header className="cg-heading" style={{ alignItems: "center" }}>
        <div>
          <span className="cg-eyebrow">{state.location.name} · Automation</span>
          <h1>Workflows list</h1>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="cg-button"
            disabled={disabled}
            onClick={() => {
              setNewFolderName("");
              setCreateAssignIds([]);
              setCreateOpen(true);
            }}
          >
            <FolderPlus size={15} /> Create folder
          </button>
          <button
            type="button"
            className="cg-button primary"
            disabled={readOnly || busy}
            onClick={() => onSelectWorkflow("__new__")}
          >
            <Plus size={16} /> Create workflow
          </button>
        </div>
      </header>

      {/* Status filter tabs with live Published & Draft counts */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          borderBottom: "1px solid var(--cg-line, rgba(255,255,255,0.08))",
          marginBottom: 14,
          paddingBottom: 0,
        }}
      >
        <div role="tablist" aria-label="Workflow status filter" style={{ display: "flex", gap: 4 }}>
          {(
            [
              { id: "all", label: "All workflows", count: counts.all, dot: null },
              { id: "published", label: "Published", count: counts.published, dot: "#22c55e" },
              { id: "draft", label: "Draft", count: counts.draft, dot: "#f59e0b" },
            ] as const
          ).map(tabItem => {
            const active = statusFilter === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tabItem.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "9px 14px",
                  fontSize: 13,
                  fontWeight: active ? 600 : 500,
                  background: "transparent",
                  border: "none",
                  borderBottom: active ? "2px solid var(--cg-accent, #2563eb)" : "2px solid transparent",
                  color: active ? "var(--cg-ink, #111827)" : "var(--cg-muted, #6b7280)",
                  cursor: "pointer",
                }}
              >
                {tabItem.dot && (
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      background: tabItem.dot,
                      display: "inline-block",
                    }}
                  />
                )}
                <span>{tabItem.label}</span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: "1px 7px",
                    borderRadius: 999,
                    background: active ? "rgba(37, 99, 235, 0.12)" : "rgba(148, 163, 184, 0.16)",
                    color: active ? "var(--cg-accent, #2563eb)" : "var(--cg-muted, #6b7280)",
                  }}
                >
                  {tabItem.count}
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 8 }}>
          <span className="cg-count" style={{ fontSize: 12 }}>
            {folders.length} {folders.length === 1 ? "folder" : "folders"} · {counts.published} published · {counts.draft} draft
          </span>
        </div>
      </div>

      {folderError && (
        <div className="cg-notice" role="alert" style={{ marginBottom: 10, borderColor: "#ef4444" }}>
          <span>{folderError}</span>
        </div>
      )}
      {folderNotice && (
        <div
          className="cg-notice"
          role="status"
          style={{ marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
        >
          <span>{folderNotice}</span>
          <button
            type="button"
            className="cg-button"
            style={{ minHeight: 24, padding: "2px 8px", fontSize: 12 }}
            onClick={() => setFolderNotice("")}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Toolbar: Breadcrumb + Recent / Folders toggle + Search (matching GHL) */}
      <div
        className="cg-toolbar"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {recentMode ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
              <Clock size={14} /> Recent workflows (newest first)
            </span>
          ) : (
            <nav aria-label="Folder breadcrumb" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13 }}>
              <button
                type="button"
                onClick={() => {
                  setActiveFolderId(null);
                  setSelectedIds([]);
                }}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: "2px 4px",
                  cursor: activeFolder ? "pointer" : "default",
                  fontWeight: activeFolder ? 500 : 600,
                  color: activeFolder ? "var(--cg-muted)" : "var(--cg-ink)",
                }}
              >
                Home
              </button>
              {activeFolder && (
                <>
                  <ChevronRight size={14} style={{ color: "var(--cg-muted)" }} />
                  <span style={{ fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <Folder size={14} /> {activeFolder.name}
                  </span>
                </>
              )}
            </nav>
          )}

          {activeFolder && !recentMode && !readOnly && (
            <div style={{ display: "inline-flex", gap: 6, marginLeft: 8 }}>
              <button
                type="button"
                className="cg-button"
                style={{ minHeight: 28, padding: "3px 10px", fontSize: 12 }}
                disabled={disabled}
                onClick={() => {
                  setAddToFolderPickedIds([]);
                  setAddToFolderOpen(true);
                }}
              >
                <FolderInput size={13} /> Add workflows
              </button>
              <button
                type="button"
                className="cg-button"
                style={{ minHeight: 28, padding: "3px 10px", fontSize: 12 }}
                disabled={disabled || (folderWorkflowCounts.get(activeFolder.id)?.total ?? 0) === 0}
                onClick={() => void handleClearFolder(activeFolder)}
              >
                <FolderX size={13} /> Clear folder
              </button>
            </div>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div
            role="group"
            aria-label="Workflow list mode"
            style={{
              display: "inline-flex",
              border: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              title="Show recent workflows across all folders"
              aria-pressed={recentMode}
              onClick={() => {
                setRecentMode(true);
                setSelectedIds([]);
              }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "6px 10px",
                fontSize: 12,
                fontWeight: 600,
                border: "none",
                cursor: "pointer",
                background: recentMode ? "var(--cg-accent, #2563eb)" : "transparent",
                color: recentMode ? "#ffffff" : "var(--cg-ink)",
              }}
            >
              <Clock size={14} /> Recent
            </button>
            <button
              type="button"
              title="Folder & list view"
              aria-pressed={!recentMode}
              onClick={() => {
                setRecentMode(false);
                setSelectedIds([]);
              }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "6px 10px",
                fontSize: 12,
                fontWeight: 600,
                border: "none",
                borderLeft: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
                cursor: "pointer",
                background: !recentMode ? "var(--cg-accent, #2563eb)" : "transparent",
                color: !recentMode ? "#ffffff" : "var(--cg-ink)",
              }}
            >
              <List size={14} /> Folders
            </button>
          </div>

          <label className="cg-search" style={{ minWidth: 220, position: "relative" }}>
            <Search
              size={14}
              style={{
                position: "absolute",
                left: 10,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--cg-muted)",
                pointerEvents: "none",
              }}
            />
            <input
              aria-label="Search workflows and folders"
              placeholder="Search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              style={{ paddingLeft: 30 }}
            />
          </label>
        </div>
      </div>

      {/* Bulk selection bar when 1+ workflows are checked */}
      {selectedIds.length > 0 && !readOnly && (
        <div
          className="cg-notice"
          style={{
            marginBottom: 10,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <strong>{selectedIds.length} workflow{selectedIds.length === 1 ? "" : "s"} selected</strong>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="cg-button primary"
              style={{ minHeight: 28, padding: "4px 10px", fontSize: 12 }}
              disabled={disabled}
              onClick={() => {
                setMoveWorkflowIds(selectedIds);
                setMoveTargetFolderId(folders[0]?.id || "__home__");
              }}
            >
              <FolderInput size={13} /> Move to folder
            </button>
            {selectedIds.some(id => Boolean(mergedAssignments[id])) && (
              <button
                type="button"
                className="cg-button"
                style={{ minHeight: 28, padding: "4px 10px", fontSize: 12 }}
                disabled={disabled}
                onClick={async () => {
                  const ok = await postFolderAction(
                    { action: "assign", folder_id: null, workflow_ids: selectedIds },
                    `Removed ${selectedIds.length} workflow(s) from folder.`,
                  );
                  if (ok) setSelectedIds([]);
                }}
              >
                <FolderX size={13} /> Remove from folder
              </button>
            )}
            <button
              type="button"
              className="cg-button"
              style={{ minHeight: 28, padding: "4px 10px", fontSize: 12 }}
              onClick={() => setSelectedIds([])}
            >
              Clear selection
            </button>
          </div>
        </div>
      )}

      {/* Workflows & Folders Table */}
      <div className="cg-table-wrap">
        <table className="cg-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input
                  type="checkbox"
                  aria-label="Select all visible workflows"
                  checked={allSelected}
                  disabled={allVisibleSelectableIds.length === 0}
                  onChange={toggleSelectAll}
                  style={{ width: "auto" }}
                />
              </th>
              <th>Name</th>
              <th>Status</th>
              <th>Total enrolled</th>
              <th>Active enrolled</th>
              <th>Last updated</th>
              <th>Created on</th>
              <th style={{ width: 120 }} />
            </tr>
          </thead>
          <tbody>
            {/* Folder rows */}
            {visibleFolders.map(folder => {
              const fCount = folderWorkflowCounts.get(folder.id) || { total: 0, published: 0, draft: 0 };
              const menuKey = `folder:${folder.id}`;
              return (
                <tr key={menuKey}>
                  <td />
                  <td>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveFolderId(folder.id);
                        setSelectedIds([]);
                      }}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        cursor: "pointer",
                        color: "inherit",
                        textAlign: "left",
                      }}
                    >
                      <Folder size={16} style={{ color: "var(--cg-accent, #2563eb)", flexShrink: 0 }} />
                      <span>
                        <strong>{folder.name}</strong>
                        <small style={{ display: "block", color: "var(--cg-muted)" }}>
                          {fCount.total} {fCount.total === 1 ? "workflow" : "workflows"}
                          {fCount.total > 0 ? ` · ${fCount.published} published · ${fCount.draft} draft` : ""}
                        </small>
                      </span>
                    </button>
                  </td>
                  <td>—</td>
                  <td>—</td>
                  <td>—</td>
                  <td style={{ fontSize: 12, color: "var(--cg-muted)" }}>{formatDateTime(folder.updated_at, timezone)}</td>
                  <td style={{ fontSize: 12, color: "var(--cg-muted)" }}>{formatDateTime(folder.created_at, timezone)}</td>
                  <td style={{ position: "relative", textAlign: "right" }}>
                    <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      <button
                        type="button"
                        className="cg-button"
                        style={{ minHeight: 28, padding: "4px 10px", fontSize: 12 }}
                        onClick={() => {
                          setActiveFolderId(folder.id);
                          setSelectedIds([]);
                        }}
                      >
                        Open
                      </button>
                      {!readOnly && (
                        <button
                          type="button"
                          className="cg-button"
                          aria-label={`Folder options for ${folder.name}`}
                          style={{ minHeight: 28, padding: "4px 6px" }}
                          onClick={e => {
                            e.stopPropagation();
                            setOpenMenuId(openMenuId === menuKey ? null : menuKey);
                          }}
                        >
                          <MoreVertical size={14} />
                        </button>
                      )}
                    </div>
                    {openMenuId === menuKey && (
                      <div
                        onClick={e => e.stopPropagation()}
                        style={{
                          position: "absolute",
                          right: 8,
                          top: "calc(100% - 4px)",
                          zIndex: 30,
                          minWidth: 170,
                          background: "var(--cg-panel, #ffffff)",
                          border: "1px solid var(--cg-line, rgba(148,163,184,0.3))",
                          borderRadius: 8,
                          boxShadow: "0 10px 28px rgba(0,0,0,0.16)",
                          padding: 4,
                          display: "grid",
                          gap: 2,
                          textAlign: "left",
                        }}
                      >
                        <button
                          type="button"
                          className="cg-button"
                          style={{ justifyContent: "flex-start", border: "none", fontSize: 12 }}
                          onClick={() => {
                            setOpenMenuId(null);
                            setRenameTarget(folder);
                            setRenameValue(folder.name);
                          }}
                        >
                          <Pencil size={13} /> Rename folder
                        </button>
                        <button
                          type="button"
                          className="cg-button"
                          disabled={fCount.total === 0}
                          style={{ justifyContent: "flex-start", border: "none", fontSize: 12 }}
                          onClick={() => void handleClearFolder(folder)}
                        >
                          <FolderX size={13} /> Clear folder
                        </button>
                        <button
                          type="button"
                          className="cg-button"
                          style={{ justifyContent: "flex-start", border: "none", fontSize: 12, color: "#dc2626" }}
                          onClick={() => void handleDeleteFolder(folder)}
                        >
                          <Trash2 size={13} /> Delete folder
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}

            {/* Built-in location inquiry follow-up */}
            {showBuiltInLocationWorkflow && (
              <tr>
                <td />
                <td>
                  <strong>Location inquiry follow-up</strong>
                  <small style={{ display: "block", color: "var(--cg-muted)" }}>
                    Built-in sequence · New inquiry · v{state.workflow.version}
                  </small>
                </td>
                <td>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "2px 9px",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 600,
                      background: state.workflow.enabled ? "rgba(34, 197, 94, 0.14)" : "rgba(148, 163, 184, 0.18)",
                      color: state.workflow.enabled ? "#15803d" : "var(--cg-muted)",
                    }}
                  >
                    {state.workflow.enabled ? "Published" : "Draft"}
                  </span>
                </td>
                <td>—</td>
                <td>—</td>
                <td style={{ fontSize: 12, color: "var(--cg-muted)" }}>—</td>
                <td style={{ fontSize: 12, color: "var(--cg-muted)" }}>—</td>
                <td style={{ textAlign: "right" }}>
                  <button
                    type="button"
                    className="cg-button"
                    style={{ minHeight: 28, padding: "4px 10px", fontSize: 12 }}
                    onClick={onOpenLocationWorkflow}
                  >
                    Open
                  </button>
                </td>
              </tr>
            )}

            {/* Workflow rows */}
            {visibleWorkflows.map(w => {
              const recMeta = workflowMeta.recordMap.get(w.id);
              const primaryType = w.triggers?.[0]?.type || recMeta?.triggers?.[0]?.type || w.trigger;
              const triggerLabel = triggerLabels.find(t => t[0] === primaryType)?.[1] || primaryType;
              const pub = isPublishedWorkflow(w);
              const totalEnrolled = workflowMeta.totalByWf.get(w.id) || 0;
              const activeEnrolled = workflowMeta.activeByWf.get(w.id) || 0;
              const assignedFolderId = mergedAssignments[w.id] || null;
              const assignedFolder = assignedFolderId ? folderById.get(assignedFolderId) || null : null;
              const menuKey = `wf:${w.id}`;

              return (
                <tr key={w.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${w.name}`}
                      checked={selectedIds.includes(w.id)}
                      onChange={() => toggleSelectOne(w.id)}
                      style={{ width: "auto" }}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => onSelectWorkflow(w.id)}
                      style={{
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        cursor: "pointer",
                        color: "inherit",
                        textAlign: "left",
                      }}
                    >
                      <strong>{w.name}</strong>
                      <small style={{ display: "block", color: "var(--cg-muted)" }}>
                        {triggerLabel} · {w.steps.length} steps · v{w.version}
                        {assignedFolder && (recentMode || normalizedQuery) && (
                          <span
                            style={{
                              marginLeft: 6,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                              padding: "0 6px",
                              borderRadius: 999,
                              background: "rgba(37, 99, 235, 0.1)",
                              color: "var(--cg-accent, #2563eb)",
                              fontSize: 11,
                            }}
                          >
                            <Folder size={10} /> {assignedFolder.name}
                          </span>
                        )}
                      </small>
                    </button>
                  </td>
                  <td>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "2px 9px",
                        borderRadius: 999,
                        fontSize: 12,
                        fontWeight: 600,
                        background: pub ? "rgba(34, 197, 94, 0.14)" : "rgba(245, 158, 11, 0.14)",
                        color: pub ? "#15803d" : "#b45309",
                      }}
                    >
                      {pub ? "Published" : "Draft"}
                    </span>
                  </td>
                  <td>{totalEnrolled}</td>
                  <td>{activeEnrolled}</td>
                  <td style={{ fontSize: 12, color: "var(--cg-muted)" }}>
                    {formatDateTime(recMeta?.updated_at || recMeta?.created_at, timezone)}
                  </td>
                  <td style={{ fontSize: 12, color: "var(--cg-muted)" }}>
                    {formatDateTime(recMeta?.created_at, timezone)}
                  </td>
                  <td style={{ position: "relative", textAlign: "right" }}>
                    <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      <button
                        type="button"
                        className="cg-button"
                        style={{ minHeight: 28, padding: "4px 10px", fontSize: 12 }}
                        onClick={() => onSelectWorkflow(w.id)}
                      >
                        Open
                      </button>
                      {!readOnly && (
                        <button
                          type="button"
                          className="cg-button"
                          aria-label={`Options for ${w.name}`}
                          style={{ minHeight: 28, padding: "4px 6px" }}
                          onClick={e => {
                            e.stopPropagation();
                            setOpenMenuId(openMenuId === menuKey ? null : menuKey);
                          }}
                        >
                          <MoreVertical size={14} />
                        </button>
                      )}
                    </div>
                    {openMenuId === menuKey && (
                      <div
                        onClick={e => e.stopPropagation()}
                        style={{
                          position: "absolute",
                          right: 8,
                          top: "calc(100% - 4px)",
                          zIndex: 30,
                          minWidth: 175,
                          background: "var(--cg-panel, #ffffff)",
                          border: "1px solid var(--cg-line, rgba(148,163,184,0.3))",
                          borderRadius: 8,
                          boxShadow: "0 10px 28px rgba(0,0,0,0.16)",
                          padding: 4,
                          display: "grid",
                          gap: 2,
                          textAlign: "left",
                        }}
                      >
                        <button
                          type="button"
                          className="cg-button"
                          style={{ justifyContent: "flex-start", border: "none", fontSize: 12 }}
                          onClick={() => {
                            setOpenMenuId(null);
                            setMoveWorkflowIds([w.id]);
                            setMoveTargetFolderId(assignedFolderId || folders[0]?.id || "__home__");
                          }}
                        >
                          <FolderInput size={13} /> Move to folder…
                        </button>
                        {assignedFolderId && (
                          <button
                            type="button"
                            className="cg-button"
                            style={{ justifyContent: "flex-start", border: "none", fontSize: 12 }}
                            onClick={() => {
                              setOpenMenuId(null);
                              void postFolderAction(
                                { action: "assign", folder_id: null, workflow_ids: [w.id] },
                                `Removed "${w.name}" from folder.`,
                              );
                            }}
                          >
                            <FolderX size={13} /> Remove from folder
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}

            {visibleFolders.length === 0 && visibleWorkflows.length === 0 && !showBuiltInLocationWorkflow && (
              <tr>
                <td colSpan={8} style={{ textAlign: "center", padding: "32px 16px", color: "var(--cg-muted)" }}>
                  {activeFolder
                    ? `No workflows in "${activeFolder.name}" yet. Click "Add workflows" above to assign workflows here.`
                    : "No matching workflows or folders."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Create Folder Modal (with optional multi-workflow assignment) */}
      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create workflow folder"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgba(15, 23, 42, 0.45)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
          onClick={() => setCreateOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 460,
              background: "var(--cg-panel, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
              padding: 20,
              display: "grid",
              gap: 14,
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <h3 style={{ margin: 0 }}>Create folder</h3>
              <button type="button" className="cg-button" style={{ padding: 4 }} onClick={() => setCreateOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
              <span>Folder name</span>
              <input
                autoFocus
                placeholder="e.g. 1. FB Lead Generation"
                value={newFolderName}
                onChange={e => setNewFolderName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && newFolderName.trim()) void handleCreateFolder();
                }}
              />
            </label>
            {snapshot.workflows.length > 0 && (
              <div style={{ display: "grid", gap: 6 }}>
                <span style={{ fontSize: 12, color: "var(--cg-muted)" }}>
                  Assign workflows now (optional)
                </span>
                <div
                  style={{
                    maxHeight: 190,
                    overflowY: "auto",
                    border: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
                    borderRadius: 8,
                    padding: 8,
                    display: "grid",
                    gap: 6,
                  }}
                >
                  {snapshot.workflows.map(w => (
                    <label
                      key={w.id}
                      style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}
                    >
                      <input
                        type="checkbox"
                        checked={createAssignIds.includes(w.id)}
                        onChange={e => {
                          setCreateAssignIds(prev =>
                            e.target.checked ? [...prev, w.id] : prev.filter(id => id !== w.id),
                          );
                        }}
                        style={{ width: "auto" }}
                      />
                      <span>{w.name}</span>
                      <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--cg-muted)" }}>
                        {isPublishedWorkflow(w) ? "Published" : "Draft"}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="cg-button" onClick={() => setCreateOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="cg-button primary"
                disabled={folderBusy || !newFolderName.trim()}
                onClick={() => void handleCreateFolder()}
              >
                {folderBusy ? "Creating…" : "Create folder"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Folder Modal */}
      {renameTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rename folder"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgba(15, 23, 42, 0.45)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
          onClick={() => setRenameTarget(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 400,
              background: "var(--cg-panel, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
              padding: 20,
              display: "grid",
              gap: 14,
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
            }}
          >
            <h3 style={{ margin: 0 }}>Rename folder</h3>
            <input
              autoFocus
              value={renameValue}
              onChange={e => setRenameValue(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && renameValue.trim()) void handleRenameFolder();
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="cg-button" onClick={() => setRenameTarget(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="cg-button primary"
                disabled={folderBusy || !renameValue.trim()}
                onClick={() => void handleRenameFolder()}
              >
                Save name
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move to Folder Modal (supports 1 or multiple workflows) */}
      {moveWorkflowIds && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Move workflows to folder"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgba(15, 23, 42, 0.45)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
          onClick={() => setMoveWorkflowIds(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 420,
              background: "var(--cg-panel, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
              padding: 20,
              display: "grid",
              gap: 14,
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
            }}
          >
            <h3 style={{ margin: 0 }}>
              Move {moveWorkflowIds.length} workflow{moveWorkflowIds.length === 1 ? "" : "s"} to folder
            </h3>
            <label style={{ display: "grid", gap: 6, fontSize: 13 }}>
              <span>Destination folder</span>
              <select
                value={moveTargetFolderId}
                onChange={e => setMoveTargetFolderId(e.target.value)}
              >
                <option value="__home__">Home (no folder)</option>
                {folders.map(f => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="cg-button" onClick={() => setMoveWorkflowIds(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="cg-button primary"
                disabled={folderBusy}
                onClick={() => void handleMoveWorkflows()}
              >
                {folderBusy ? "Moving…" : "Move"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add workflows to current folder modal */}
      {addToFolderOpen && activeFolder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Add workflows to ${activeFolder.name}`}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 60,
            background: "rgba(15, 23, 42, 0.45)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
          onClick={() => setAddToFolderOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 460,
              background: "var(--cg-panel, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
              padding: 20,
              display: "grid",
              gap: 14,
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
            }}
          >
            <h3 style={{ margin: 0 }}>Add workflows to &ldquo;{activeFolder.name}&rdquo;</h3>
            <div
              style={{
                maxHeight: 240,
                overflowY: "auto",
                border: "1px solid var(--cg-line, rgba(148,163,184,0.28))",
                borderRadius: 8,
                padding: 8,
                display: "grid",
                gap: 6,
              }}
            >
              {snapshot.workflows.filter(w => mergedAssignments[w.id] !== activeFolder.id).length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: "var(--cg-muted)" }}>
                  All workflows are already in this folder.
                </p>
              ) : (
                snapshot.workflows
                  .filter(w => mergedAssignments[w.id] !== activeFolder.id)
                  .map(w => (
                    <label
                      key={w.id}
                      style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}
                    >
                      <input
                        type="checkbox"
                        checked={addToFolderPickedIds.includes(w.id)}
                        onChange={e => {
                          setAddToFolderPickedIds(prev =>
                            e.target.checked ? [...prev, w.id] : prev.filter(id => id !== w.id),
                          );
                        }}
                        style={{ width: "auto" }}
                      />
                      <span>{w.name}</span>
                      <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--cg-muted)" }}>
                        {isPublishedWorkflow(w) ? "Published" : "Draft"}
                      </span>
                    </label>
                  ))
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="cg-button" onClick={() => setAddToFolderOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="cg-button primary"
                disabled={folderBusy || addToFolderPickedIds.length === 0}
                onClick={() => void handleAddWorkflowsToActiveFolder()}
              >
                Add selected ({addToFolderPickedIds.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
