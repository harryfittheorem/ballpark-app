"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Eye,
  Filter,
  GitBranch,
  List,
  ListFilter,
  RefreshCw,
  Route,
  Search,
  X,
} from "lucide-react";
import CRMExperienceDialog from "./CRMExperienceDialog";
import { PathwayStepIcon } from "./WorkflowEnrollmentHistoryTab";
import {
  buildExecutionLogsCsv,
  EXECUTION_LOG_STATUSES,
  filterExecutionLogRows,
  formatPathwayDateTime,
  friendlyStepTypeLabel,
  getExecutionLogActionOptions,
  paginateRows,
  type EnrollmentHistoryRow,
  type ExecutionLogRow,
  type ExecutionLogStatus,
} from "@/lib/crm/workflow-pathway-logs";

type Props = {
  rows: ExecutionLogRow[];
  enrollmentRows?: EnrollmentHistoryRow[];
  workflowName: string;
  timezone: string;
  busy: boolean;
  autoRefreshing?: boolean;
  threadFilter: string;
  threadFilterLabel: string;
  onClearThreadFilter: () => void;
  onFilterByThread: (threadId: string) => void;
  onJumpToStep: (stepId: string) => void;
  onRefresh?: () => Promise<void> | void;
};

function logStatusTone(status: ExecutionLogStatus): string {
  switch (status) {
    case "Added To Workflow":
      return "added";
    case "Waiting":
      return "waiting";
    case "Wait Finished":
    case "Executed":
    case "Finished":
      return "finished";
    case "Skipped":
      return "skipped";
    case "Failed":
      return "failed";
    case "Held":
      return "held";
    case "Removed":
      return "removed";
  }
}

function renderDetailValue(value: unknown, timezone: string): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    return value.length > 0 ? value.map(v => String(v)).join(", ") : "None";
  }
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
    return formatPathwayDateTime(value, timezone);
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

const DETAIL_LABELS: Record<string, string> = {
  source: "Enrollment source",
  trigger_type: "Trigger type",
  trigger_label: "Trigger",
  source_workflow_name: "Source workflow",
  target_workflow_name: "Target workflow",
  branch_name: "Branch path taken",
  outcome: "Branch outcome",
  step_id: "Step ID",
  evaluation_summary: "Condition evaluation",
  contact_tags: "Contact tags evaluated",
  expected_tags: "Expected tags",
  target_step_id: "Next step ID",
  minutes: "Wait duration (minutes)",
  resume_at: "Scheduled resume",
  deferred_by_window: "Deferred to advance window",
  rendered_subject: "Email subject",
  rendered_body: "Message content",
  recipient_phone: "Recipient number",
  matched_contact: "Matched contact",
  contact_fallback: 'Used "there" fallback',
  delivery_status: "Delivery status",
  provider_sid: "Provider SID",
  warnings: "Warnings",
  blocked_reasons: "Blocked reason(s)",
  media_count: "Attachments",
  inbound_body: "Inbound reply",
  replied_to_workflow_id: "Replied-to workflow ID",
  skip_reason: "Skip / block reason",
  attempt_id: "Delivery attempt ID",
  channel: "Notification channel",
  notify_user_type: "Recipients",
  title: "Title",
  subject: "Subject",
  scope: "Removal scope",
  tags: "Tags",
  hold: "Contact hold",
  action: "Action",
  status: "Outcome status",
  found: "Opportunity found",
};

export default function WorkflowExecutionLogsTab({
  rows,
  enrollmentRows = [],
  workflowName,
  timezone,
  busy,
  autoRefreshing,
  threadFilter,
  threadFilterLabel,
  onClearThreadFilter,
  onFilterByThread,
  onJumpToStep,
  onRefresh,
}: Props) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [actionFilter, setActionFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [viewMode, setViewMode] = useState<"pathway" | "table">(threadFilter ? "pathway" : "table");
  const [selectedRow, setSelectedRow] = useState<ExecutionLogRow | null>(null);

  useEffect(() => {
    setViewMode(threadFilter ? "pathway" : "table");
  }, [threadFilter]);

  const enrollmentByRunId = useMemo(() => {
    const map = new Map<string, EnrollmentHistoryRow>();
    for (const r of enrollmentRows) map.set(r.runId, r);
    return map;
  }, [enrollmentRows]);

  const actionOptions = useMemo(() => getExecutionLogActionOptions(rows), [rows]);

  const filtered = useMemo(
    () =>
      filterExecutionLogRows(rows, {
        dateFrom,
        dateTo,
        action: actionFilter,
        status: statusFilter,
        search,
        threadId: threadFilter,
      }),
    [rows, dateFrom, dateTo, actionFilter, statusFilter, search, threadFilter],
  );

  const pathwayRuns = useMemo(() => {
    const grouped = new Map<string, ExecutionLogRow[]>();
    for (const row of filtered) {
      const list = grouped.get(row.runId) || [];
      list.push(row);
      grouped.set(row.runId, list);
    }
    const runs = Array.from(grouped.entries()).map(([runId, events]) => {
      const chronological = [...events].sort((a, b) => {
        const ta = Date.parse(a.executedOn) || 0;
        const tb = Date.parse(b.executedOn) || 0;
        if (ta !== tb) return ta - tb;
        return a.orderIndex - b.orderIndex;
      });
      const latestTs = chronological.reduce((max, e) => Math.max(max, Date.parse(e.executedOn) || 0), 0);
      const enrollment = enrollmentByRunId.get(runId);
      const first = chronological[0];
      const alerts = chronological.filter(e => e.status === "Skipped" || e.status === "Failed" || e.status === "Held");
      return {
        runId,
        threadId: first?.threadId || enrollment?.threadId || "",
        contactName: enrollment?.contactName || first?.contactName || "Contact",
        contactSubtext: enrollment?.contactSubtext || first?.contactSubtext || "",
        enrollmentReason: enrollment?.enrollmentReason || first?.enrollmentReason || "Workflow run",
        dateEnrolled: enrollment?.dateEnrolled || first?.executedOn || "",
        currentStatus: enrollment?.currentStatus || (chronological[chronological.length - 1]?.status ?? "Executed"),
        nextExecutionOn: enrollment?.nextExecutionOn || null,
        isActive: enrollment?.isActive ?? false,
        latestTs,
        steps: chronological,
        alerts,
      };
    });
    runs.sort((a, b) => b.latestTs - a.latestTs);
    return runs;
  }, [filtered, enrollmentByRunId]);

  const paged = useMemo(() => paginateRows(filtered, page, 25), [filtered, page]);
  const hasFilters = Boolean(
    dateFrom || dateTo || actionFilter !== "all" || statusFilter !== "all" || search.trim(),
  );

  const clearFilters = () => {
    setDateFrom("");
    setDateTo("");
    setActionFilter("all");
    setStatusFilter("all");
    setSearch("");
    setPage(1);
  };

  const handleExportCsv = () => {
    const csv = buildExecutionLogsCsv(filtered, timezone);
    const slug = (workflowName || "workflow")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "workflow";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug}-execution-logs.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const detailEntries = useMemo(() => {
    if (!selectedRow) return [];
    const entries: Array<{ key: string; label: string; value: string }> = [];
    const raw = selectedRow.details || {};
    const hiddenKeys = new Set([
      "legacy_synthesized",
      "event_key",
      "branch_id",
      "trigger_id",
      "source_workflow_id",
      "target_workflow_id",
      "source_run_id",
      "actor",
      "advance_window",
      "time_window",
      "trigger_payload",
      "matched_thread_id",
    ]);
    for (const [k, v] of Object.entries(raw)) {
      if (hiddenKeys.has(k) || v === null || v === undefined || v === "") continue;
      if (Array.isArray(v) && v.length === 0 && k !== "contact_tags") continue;
      entries.push({
        key: k,
        label: DETAIL_LABELS[k] || k.replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase()),
        value: renderDetailValue(v, timezone),
      });
    }
    return entries;
  }, [selectedRow, timezone]);

  return (
    <div className="cg-panel cg-pathway-panel" data-testid="workflow-execution-logs">
      <div className="cg-pathway-head">
        <div>
          <h2>Execution logs</h2>
          <p className="cg-pathway-sub">
            Step-by-step contact pathway executions, waits, branch decisions, and workflow outcomes.
          </p>
        </div>
        <div className="cg-pathway-head-actions">
          {autoRefreshing && (
            <span className="cg-pathway-live-pill" title="Active or waiting runs are updating automatically every 10 seconds">
              <span className="cg-pathway-live-dot" aria-hidden="true" /> Live · auto-updating
            </span>
          )}
          <div className="cg-pathway-view-toggle" role="group" aria-label="Execution logs view">
            <button
              type="button"
              className={viewMode === "pathway" ? "active" : ""}
              aria-pressed={viewMode === "pathway"}
              onClick={() => setViewMode("pathway")}
            >
              <Route size={13} /> Pathway
            </button>
            <button
              type="button"
              className={viewMode === "table" ? "active" : ""}
              aria-pressed={viewMode === "table"}
              onClick={() => setViewMode("table")}
            >
              <List size={13} /> Table
            </button>
          </div>
          <span className="cg-pathway-count">
            {filtered.length} {filtered.length === 1 ? "event" : "events"}
          </span>
          {onRefresh && (
            <button
              type="button"
              className="cg-button"
              disabled={busy}
              onClick={() => void onRefresh()}
              title="Refresh execution logs"
            >
              <RefreshCw size={14} /> Refresh
            </button>
          )}
          <button
            type="button"
            className="cg-button"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            title="Export filtered execution logs as CSV"
          >
            <Download size={14} /> Export
          </button>
        </div>
      </div>

      {threadFilter && (
        <div className="cg-pathway-contact-banner" role="status">
          <span>
            Showing execution logs for <strong>{threadFilterLabel}</strong>
          </span>
          <button
            type="button"
            className="cg-button"
            onClick={() => {
              onClearThreadFilter();
              setPage(1);
            }}
          >
            Show all contacts
          </button>
        </div>
      )}

      <div className="cg-pathway-filters" role="region" aria-label="Execution log filters">
        <label className="cg-pathway-filter-field">
          <span>From</span>
          <input
            type="date"
            value={dateFrom}
            aria-label="Executed from date"
            onChange={e => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="cg-pathway-filter-field">
          <span>To</span>
          <input
            type="date"
            value={dateTo}
            aria-label="Executed to date"
            onChange={e => {
              setDateTo(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="cg-pathway-filter-field">
          <span>Action</span>
          <select
            value={actionFilter}
            aria-label="Filter by action"
            onChange={e => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All actions</option>
            {actionOptions.map(action => (
              <option key={action} value={action}>
                {action}
              </option>
            ))}
          </select>
        </label>
        <label className="cg-pathway-filter-field">
          <span>Status</span>
          <select
            value={statusFilter}
            aria-label="Filter by execution status"
            onChange={e => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All statuses</option>
            {EXECUTION_LOG_STATUSES.map(status => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </label>
        <div className="cg-pathway-search-wrap">
          <Search size={14} />
          <input
            type="search"
            placeholder="Search contact, step, branch, or outcome..."
            aria-label="Search execution logs"
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {search && (
            <button
              type="button"
              className="cg-pathway-clear-x"
              aria-label="Clear search"
              onClick={() => {
                setSearch("");
                setPage(1);
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
        {hasFilters && (
          <button type="button" className="cg-button" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </div>

      {paged.items.length === 0 ? (
        <div className="cg-pathway-empty">
          <ListFilter size={20} />
          <p>
            {rows.length === 0
              ? "No contact execution events have been recorded for this workflow yet."
              : threadFilter
                ? "No execution log records found for this contact with the current filters."
                : "No execution logs match the current filters."}
          </p>
          {hasFilters && (
            <button type="button" className="cg-button" onClick={clearFilters}>
              Reset filters
            </button>
          )}
        </div>
      ) : viewMode === "pathway" ? (
        <div className="cg-pathway-runs" data-testid="workflow-pathway-timeline">
          {pathwayRuns.map(run => (
            <article key={run.runId} className="cg-pathway-run-card">
              <header className="cg-pathway-run-head">
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong style={{ fontSize: 14 }}>{run.contactName}</strong>
                    {run.contactSubtext && (
                      <span style={{ fontSize: 12, color: "var(--cg-muted)" }}>{run.contactSubtext}</span>
                    )}
                    <span className={`cg-pathway-badge cg-pathway-badge--${run.currentStatus === "Waiting For Time" ? "waiting" : run.currentStatus === "Finished" ? "finished" : run.currentStatus === "Failed" ? "failed" : run.currentStatus === "Held" ? "held" : run.currentStatus === "Removed" ? "removed" : "active"}`}>
                      {run.currentStatus}
                    </span>
                  </div>
                  <div className="cg-pathway-run-meta">
                    <span>{run.enrollmentReason}</span>
                    <span>·</span>
                    <span>{run.steps.length} {run.steps.length === 1 ? "step" : "steps"}</span>
                    {run.dateEnrolled && (
                      <>
                        <span>·</span>
                        <span>Started {formatPathwayDateTime(run.dateEnrolled, timezone)}</span>
                      </>
                    )}
                    {run.isActive && run.nextExecutionOn && (
                      <>
                        <span>·</span>
                        <strong>Next step scheduled {formatPathwayDateTime(run.nextExecutionOn, timezone)}</strong>
                      </>
                    )}
                  </div>
                </div>
                {!threadFilter && run.threadId && (
                  <button
                    type="button"
                    className="cg-button cg-pathway-mini-btn"
                    onClick={() => {
                      onFilterByThread(run.threadId);
                      setPage(1);
                    }}
                  >
                    <Filter size={12} /> Focus contact
                  </button>
                )}
              </header>

              {run.alerts.length > 0 && (
                <div className="cg-pathway-alert" role="status">
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700 }}>
                    <AlertTriangle size={14} />
                    <span>
                      {run.alerts.length === 1
                        ? "1 step needs attention:"
                        : `${run.alerts.length} steps need attention:`}
                    </span>
                  </div>
                  {run.alerts.map(alertRow => (
                    <div key={alertRow.id} style={{ fontSize: 12 }}>
                      <strong>{alertRow.actionLabel}</strong> ({alertRow.status}): {alertRow.result || "No reason recorded"}
                    </div>
                  ))}
                </div>
              )}

              <ol className="cg-pathway-timeline">
                {run.steps.map((step, idx) => (
                  <li
                    key={step.id}
                    className={`cg-pathway-step cg-pathway-step--${logStatusTone(step.status)}`}
                  >
                    <span className="cg-pathway-step-num" aria-hidden="true">
                      {idx + 1}
                    </span>
                    <div className="cg-pathway-step-body">
                      <div className="cg-pathway-step-top">
                        <span className="cg-pathway-action-cell">
                          <span className="cg-pathway-action-icon">
                            <PathwayStepIcon type={step.actionType} />
                          </span>
                          <span>{step.actionLabel}</span>
                          {step.branchName && (
                            <span className="cg-pathway-branch-pill">
                              <GitBranch size={11} /> {step.branchName}
                            </span>
                          )}
                        </span>
                        <span className={`cg-pathway-badge cg-pathway-badge--${logStatusTone(step.status)}`}>
                          {step.status}
                        </span>
                      </div>
                      {step.result && (
                        <p className="cg-pathway-step-outcome">{step.result}</p>
                      )}
                      <div className="cg-pathway-step-foot">
                        <span className="cg-pathway-date">
                          {formatPathwayDateTime(step.executedOn, timezone)}
                          {step.stepId && (
                            <span className="cg-pathway-step-id" style={{ marginLeft: 8, opacity: 0.7, fontFamily: "monospace", fontSize: 11 }}>
                              ID: {step.stepId}
                            </span>
                          )}
                        </span>
                        <div className="cg-pathway-row-actions">
                          <button
                            type="button"
                            className="cg-button cg-pathway-mini-btn"
                            onClick={() => setSelectedRow(step)}
                          >
                            <Eye size={12} /> Details
                          </button>
                          {step.canJumpToStep && step.stepId && (
                            <button
                              type="button"
                              className="cg-button cg-pathway-mini-btn"
                              title={`Jump to "${step.actionLabel}" in Builder`}
                              onClick={() => onJumpToStep(step.stepId!)}
                            >
                              <ExternalLink size={12} /> Step
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </article>
          ))}
        </div>
      ) : (
        <>
          <div className="cg-pathway-table-wrap">
            <table className="cg-pathway-table">
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Action</th>
                  <th>Status</th>
                  <th>Executed on</th>
                  <th className="cg-pathway-col-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map(row => (
                  <tr key={row.id}>
                    <td>
                      <div className="cg-pathway-contact">
                        <strong>{row.contactName}</strong>
                        {row.contactSubtext && <small>{row.contactSubtext}</small>}
                      </div>
                    </td>
                    <td>
                      <div className="cg-pathway-action-stack">
                        <span className="cg-pathway-action-cell">
                          <span className="cg-pathway-action-icon">
                            <PathwayStepIcon type={row.actionType} />
                          </span>
                          <span>{row.actionLabel}</span>
                          {row.branchName && (
                            <span className="cg-pathway-branch-pill">
                              <GitBranch size={11} /> {row.branchName}
                            </span>
                          )}
                        </span>
                        {row.result && row.result !== row.status && (
                          <small className="cg-pathway-outcome-hint">{row.result}</small>
                        )}
                        {row.stepId && (
                          <small className="cg-pathway-step-id" style={{ opacity: 0.7, fontFamily: "monospace", fontSize: 11 }}>
                            Step ID: {row.stepId}
                          </small>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className={`cg-pathway-badge cg-pathway-badge--${logStatusTone(row.status)}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="cg-pathway-date">
                      {formatPathwayDateTime(row.executedOn, timezone)}
                    </td>
                    <td className="cg-pathway-col-actions">
                      <div className="cg-pathway-row-actions">
                        <button
                          type="button"
                          className="cg-button cg-pathway-mini-btn"
                          onClick={() => setSelectedRow(row)}
                        >
                          <Eye size={12} /> View details
                        </button>
                        {!threadFilter && row.threadId && (
                          <button
                            type="button"
                            className="cg-button cg-pathway-mini-btn"
                            title={`Filter execution logs to ${row.contactName}`}
                            onClick={() => {
                              onFilterByThread(row.threadId);
                              setPage(1);
                            }}
                          >
                            <Filter size={12} /> Contact
                          </button>
                        )}
                        {row.canJumpToStep && row.stepId && (
                          <button
                            type="button"
                            className="cg-button cg-pathway-mini-btn"
                            title={`Jump to "${row.actionLabel}" in Builder`}
                            onClick={() => onJumpToStep(row.stepId!)}
                          >
                            <ExternalLink size={12} /> Step
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="cg-pathway-pagination">
            <span>
              Showing {paged.startIndex + 1}–{paged.endIndex} of {paged.total}
            </span>
            <div className="cg-pathway-page-controls">
              <button
                type="button"
                className="cg-button"
                disabled={paged.page <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <span className="cg-pathway-page-num">
                Page {paged.page} of {paged.totalPages}
              </span>
              <button
                type="button"
                className="cg-button"
                disabled={paged.page >= paged.totalPages}
                onClick={() => setPage(p => Math.min(paged.totalPages, p + 1))}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}

      {selectedRow && (
        <CRMExperienceDialog
          label="Execution details"
          busy={busy}
          onClose={() => setSelectedRow(null)}
        >
          <div className="cg-pathway-detail-body">
            <div>
              <h2 style={{ margin: 0 }}>Execution details</h2>
              <p className="cg-pathway-sub" style={{ marginTop: 4 }}>
                {selectedRow.contactName} · {selectedRow.actionLabel}
              </p>
            </div>

            <dl className="cg-pathway-detail-grid">
              <div>
                <dt>Contact</dt>
                <dd>
                  <strong>{selectedRow.contactName}</strong>
                  {selectedRow.contactSubtext && (
                    <span className="cg-pathway-detail-muted"> · {selectedRow.contactSubtext}</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <span className={`cg-pathway-badge cg-pathway-badge--${logStatusTone(selectedRow.status)}`}>
                    {selectedRow.status}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Action</dt>
                <dd>
                  <span className="cg-pathway-action-cell">
                    <span className="cg-pathway-action-icon">
                      <PathwayStepIcon type={selectedRow.actionType} />
                    </span>
                    <span>{selectedRow.actionLabel}</span>
                    {selectedRow.branchName && (
                      <span className="cg-pathway-branch-pill">
                        <GitBranch size={11} /> {selectedRow.branchName}
                      </span>
                    )}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Step type</dt>
                <dd>{friendlyStepTypeLabel(selectedRow.actionType)}</dd>
              </div>
              {selectedRow.stepId && (
                <div>
                  <dt>Step ID</dt>
                  <dd style={{ fontFamily: "monospace", fontSize: 12 }}>{selectedRow.stepId}</dd>
                </div>
              )}
              <div>
                <dt>Executed on</dt>
                <dd>{formatPathwayDateTime(selectedRow.executedOn, timezone)}</dd>
              </div>
              <div>
                <dt>Enrollment reason</dt>
                <dd>{selectedRow.enrollmentReason}</dd>
              </div>
            </dl>

            <div className="cg-pathway-detail-outcome">
              <h4>Outcome</h4>
              <p>{selectedRow.result || "No additional outcome recorded."}</p>
            </div>

            {detailEntries.length > 0 && (
              <div className="cg-pathway-detail-extra">
                <h4>Step details</h4>
                <dl className="cg-pathway-detail-kv">
                  {detailEntries.map(item => (
                    <div key={item.key}>
                      <dt>{item.label}</dt>
                      <dd>{item.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            {selectedRow.isLegacyFallback && (
              <p className="cg-pathway-legacy-note">
                This event was recorded before structured pathway logging was enabled and is displayed using snapshot fallback metadata.
              </p>
            )}

            <div className="cg-actions" style={{ justifyContent: "space-between", width: "100%", paddingTop: 4 }}>
              <div className="cg-actions">
                {selectedRow.threadId && threadFilter !== selectedRow.threadId && (
                  <button
                    type="button"
                    className="cg-button"
                    onClick={() => {
                      onFilterByThread(selectedRow.threadId);
                      setSelectedRow(null);
                      setPage(1);
                    }}
                  >
                    <Filter size={13} /> Filter to this contact
                  </button>
                )}
                {selectedRow.canJumpToStep && selectedRow.stepId && (
                  <button
                    type="button"
                    className="cg-button"
                    onClick={() => {
                      onJumpToStep(selectedRow.stepId!);
                      setSelectedRow(null);
                    }}
                  >
                    <ExternalLink size={13} /> Open step in Builder
                  </button>
                )}
              </div>
              <button type="button" className="cg-button cg-primary" onClick={() => setSelectedRow(null)}>
                Close
              </button>
            </div>
          </div>
        </CRMExperienceDialog>
      )}
    </div>
  );
}
