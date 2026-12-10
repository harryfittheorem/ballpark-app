"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, Plus, RefreshCw, X } from "lucide-react";
import type { SuiteSnapshot } from "@/lib/crm/suite-types";
import {
  groupContactWorkflowRuns,
  workflowRunStatusLabel,
  type ContactWorkflowRun,
} from "@/lib/crm/contact-workflows";
import { peekCachedSuite, shareSuite } from "./suitePrefetch";
import "./contact-workspace.css";

type Props = {
  locationId: string;
  preview: boolean;
  threadIds: string[];
  timezone?: string;
  refreshToken?: string;
};

type SuitePayload = { suite?: SuiteSnapshot; error?: string };

function buildWorkflowLogsHref({
  locationId,
  preview,
  workflowId,
  threadId,
}: {
  locationId: string;
  preview: boolean;
  workflowId: string;
  threadId: string;
}): string {
  const params = new URLSearchParams();
  params.set("view", "workflows");
  if (locationId) params.set("location_id", locationId);
  if (preview) params.set("preview", "1");
  if (workflowId) params.set("workflow_id", workflowId);
  params.set("tab", "logs");
  if (threadId) params.set("thread_id", threadId);
  return `/owner/crm?${params.toString()}`;
}

export default function ContactWorkflowsPanel({ locationId, preview, threadIds, timezone, refreshToken }: Props) {
  const suiteUrl = `/api/crm/suite?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`;
  const [snapshot, setSnapshot] = useState<SuiteSnapshot | null>(() => {
    const cached = peekCachedSuite(suiteUrl);
    return cached?.ok ? ((cached.payload as SuitePayload | null)?.suite ?? null) : null;
  });
  const [loading, setLoading] = useState(!snapshot);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState("");
  const [selectedThreadId, setSelectedThreadId] = useState("");

  const load = useCallback(async (force = false) => {
    const cached = !force ? peekCachedSuite(suiteUrl) : null;
    if (cached?.ok && (cached.payload as SuitePayload | null)?.suite) {
      setSnapshot((cached.payload as SuitePayload).suite!);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError("");
    try {
      const res = force
        ? await fetch(suiteUrl, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } })
            .then(async r => ({ ok: r.ok, status: r.status, payload: await r.json().catch(() => null) }))
        : await shareSuite(suiteUrl);
      const payload = res.payload as SuitePayload | null;
      if (!res.ok || !payload?.suite) {
        throw new Error(payload?.error || "Could not load workflows.");
      }
      setSnapshot(payload.suite);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load workflows.");
    } finally {
      setLoading(false);
    }
  }, [suiteUrl]);

  useEffect(() => {
    void load(false);
  }, [load, refreshToken]);

  const effectiveThreadId = selectedThreadId && threadIds.includes(selectedThreadId)
    ? selectedThreadId
    : (threadIds[0] || "");

  const sendCommand = async (kind: string, fields: Record<string, unknown>): Promise<boolean> => {
    setError("");
    setNotice("");
    try {
      const res = await fetch(suiteUrl, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          location_id: locationId,
          command: { kind, key: crypto.randomUUID(), ...fields },
        }),
      });
      const payload = await res.json().catch(() => null) as SuitePayload | null;
      if (!res.ok || payload?.error || !payload?.suite) {
        throw new Error(payload?.error || `Action failed (${res.status}).`);
      }
      setSnapshot(payload.suite);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update workflow.");
      return false;
    }
  };

  const handleEnroll = async () => {
    if (!selectedWorkflowId || !effectiveThreadId || busy) return;
    setBusy(true);
    try {
      const ok = await sendCommand("workflow_enroll", {
        id: selectedWorkflowId,
        thread_id: effectiveThreadId,
      });
      if (ok) {
        const wfName = snapshot?.workflows.find(w => w.id === selectedWorkflowId)?.name || "workflow";
        setNotice(`Added contact to "${wfName}".`);
        setSelectedWorkflowId("");
        setAddOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveRun = async (run: ContactWorkflowRun) => {
    if (busy) return;
    setBusy(true);
    try {
      const ok = await sendCommand("run_cancel", {
        id: run.id,
        reason: "Removed from contact profile",
      });
      if (ok) {
        setNotice(`Removed contact from "${run.workflow_name}".`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAll = async () => {
    if (busy || !groups.active.length) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let removed = 0;
      for (const run of groups.active) {
        const ok = await sendCommand("run_cancel", {
          id: run.id,
          reason: "Removed all active workflows from contact profile",
        });
        if (ok) removed++;
      }
      if (removed > 0) {
        setNotice(`Removed contact from ${removed} active ${removed === 1 ? "workflow" : "workflows"}.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const groups = useMemo(
    () => groupContactWorkflowRuns(snapshot, threadIds),
    [snapshot, threadIds],
  );
  const workflows = snapshot?.workflows ?? [];
  const activeWorkflowIds = useMemo(
    () => new Set(groups.active.map(r => r.workflow_id).filter(Boolean)),
    [groups.active],
  );
  const canManage = snapshot ? snapshot.capabilities.corporate !== true : true;

  return (
    <section className="cwf-card-shell" aria-label="Contact workflows" data-timezone={timezone || ""}>
      <header className="cwf-shell-head">
        <button
          type="button"
          className="cwf-shell-toggle"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(v => !v)}
        >
          <h3>Workflows</h3>
          {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
        <button
          type="button"
          className="cwf-icon-refresh"
          title="Refresh workflows"
          aria-label="Refresh workflows"
          disabled={loading || busy}
          onClick={() => void load(true)}
        >
          <RefreshCw size={12} />
        </button>
      </header>

      {!collapsed && (
        <div className="cwf-shell-body">
          {error && (
            <div className="cw-alert" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => void load(true)}>Retry</button>
            </div>
          )}
          {notice && <p className="cwf-notice" role="status">{notice}</p>}

          {loading && !snapshot ? (
            <p className="cw-subtle" role="status">Loading workflows…</p>
          ) : (
            <div className="cwf-ghl-groups">
              <div className="cwf-ghl-section">
                <div className="cwf-ghl-row-head">
                  <h4>Active workflows</h4>
                  {canManage && threadIds.length > 0 && (
                    <button
                      type="button"
                      className="cwf-plus-circle"
                      title="Add contact to a workflow"
                      aria-label="Add contact to a workflow"
                      aria-expanded={addOpen}
                      disabled={busy}
                      onClick={() => { setAddOpen(v => !v); setError(""); }}
                    >
                      <Plus size={13} />
                    </button>
                  )}
                  {canManage && groups.active.length > 1 && (
                    <button
                      type="button"
                      className="cwf-remove-all"
                      disabled={busy}
                      onClick={() => void handleRemoveAll()}
                    >
                      Remove all
                    </button>
                  )}
                </div>

                {addOpen && (
                  <div className="cwf-add-box">
                    <label>
                      <span>Select workflow</span>
                      <select
                        aria-label="Choose workflow to add"
                        value={selectedWorkflowId}
                        disabled={busy}
                        onChange={e => setSelectedWorkflowId(e.target.value)}
                      >
                        <option value="">Choose a workflow…</option>
                        {workflows.map(wf => (
                          <option key={wf.id} value={wf.id}>
                            {wf.name}{activeWorkflowIds.has(wf.id) ? " (active)" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    {threadIds.length > 1 && (
                      <label>
                        <span>Conversation thread</span>
                        <select
                          aria-label="Choose conversation thread"
                          value={effectiveThreadId}
                          disabled={busy}
                          onChange={e => setSelectedThreadId(e.target.value)}
                        >
                          {threadIds.map((tid, idx) => (
                            <option key={tid} value={tid}>Conversation #{idx + 1} · {tid.slice(-8)}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    {!workflows.length && <p className="cw-subtle">No workflows created for this location yet.</p>}
                    <div className="cwf-add-actions">
                      <button type="button" className="cw-quiet" disabled={busy} onClick={() => setAddOpen(false)}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="cw-primary-btn"
                        disabled={busy || !selectedWorkflowId || !effectiveThreadId}
                        onClick={() => void handleEnroll()}
                      >
                        {busy ? "Adding…" : "Add to workflow"}
                      </button>
                    </div>
                  </div>
                )}

                {!threadIds.length ? (
                  <p className="cw-subtle">Start or link a conversation first to enroll this contact in workflows.</p>
                ) : groups.active.length ? (
                  <div className="cwf-chip-list">
                    {groups.active.map(run => (
                      <div className="cwf-wf-chip cwf-wf-chip--active" key={run.id}>
                        <a
                          href={buildWorkflowLogsHref({
                            locationId,
                            preview,
                            workflowId: run.workflow_id,
                            threadId: run.thread_id,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="cwf-wf-link"
                          title={`Open ${run.workflow_name} execution logs (${workflowRunStatusLabel(run.status)})`}
                        >
                          <span className="cwf-wf-name">{run.workflow_name}</span>
                          <ExternalLink size={12} className="cwf-wf-ext" />
                        </a>
                        {canManage && (
                          <button
                            type="button"
                            className="cwf-wf-remove"
                            aria-label={`Remove from ${run.workflow_name}`}
                            title={`Remove from ${run.workflow_name}`}
                            disabled={busy}
                            onClick={() => void handleRemoveRun(run)}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="cw-subtle">No active workflows.</p>
                )}
              </div>

              <div className="cwf-ghl-section">
                <div className="cwf-ghl-row-head">
                  <h4>Past workflows</h4>
                </div>
                {groups.past.length ? (
                  <div className="cwf-chip-list">
                    {groups.past.map(run => (
                      <div className="cwf-wf-chip" key={run.id}>
                        <a
                          href={buildWorkflowLogsHref({
                            locationId,
                            preview,
                            workflowId: run.workflow_id,
                            threadId: run.thread_id,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="cwf-wf-link"
                          title={`Open ${run.workflow_name} execution logs (${workflowRunStatusLabel(run.status)})`}
                        >
                          <span className="cwf-wf-name">{run.workflow_name}</span>
                          <ExternalLink size={12} className="cwf-wf-ext" />
                        </a>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="cw-subtle">No past workflows.</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
