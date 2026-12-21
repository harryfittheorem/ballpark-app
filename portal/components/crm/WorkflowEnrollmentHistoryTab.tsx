"use client";

import { useMemo, useState } from "react";
import {
  Bell,
  Briefcase,
  CheckSquare,
  Clock,
  ExternalLink,
  FileText,
  GitBranch,
  ListFilter,
  LogOut,
  Mail,
  MessageSquare,
  RefreshCw,
  Search,
  StopCircle,
  Tag,
  Workflow,
  X,
} from "lucide-react";
import {
  ENROLLMENT_HISTORY_STATUSES,
  filterEnrollmentHistoryRows,
  formatPathwayDateTime,
  paginateRows,
  type EnrollmentHistoryRow,
  type EnrollmentHistoryStatus,
} from "@/lib/crm/workflow-pathway-logs";

type Props = {
  rows: EnrollmentHistoryRow[];
  timezone: string;
  busy: boolean;
  readOnly: boolean;
  autoRefreshing?: boolean;
  onRefresh?: () => Promise<void> | void;
  onOpenContactLogs: (threadId: string) => void;
  onJumpToStep: (stepId: string) => void;
  onCancelRun?: (runId: string, contactName: string) => Promise<boolean>;
};

export function PathwayStepIcon({ type }: { type: string }) {
  switch (type) {
    case "wait":
    case "reply_or_timeout":
      return <Clock size={14} />;
    case "sms":
    case "test_sms":
    case "customer_replied_skipped":
      return <MessageSquare size={14} />;
    case "email":
      return <Mail size={14} />;
    case "internal_notification":
      return <Bell size={14} />;
    case "branch":
      return <GitBranch size={14} />;
    case "tag":
    case "remove_tag":
      return <Tag size={14} />;
    case "find_opportunity":
    case "upsert_opportunity":
      return <Briefcase size={14} />;
    case "task":
      return <CheckSquare size={14} />;
    case "draft":
      return <FileText size={14} />;
    case "exit":
      return <LogOut size={14} />;
    case "add_to_workflow":
    case "add_to_workflow_entry":
    case "remove_from_workflow":
    default:
      return <Workflow size={14} />;
  }
}

function statusTone(status: EnrollmentHistoryStatus): string {
  switch (status) {
    case "Waiting For Time":
      return "waiting";
    case "Active":
      return "active";
    case "Finished":
      return "finished";
    case "Failed":
      return "failed";
    case "Held":
      return "held";
    case "Removed":
      return "removed";
  }
}

export default function WorkflowEnrollmentHistoryTab({
  rows,
  timezone,
  busy,
  readOnly,
  autoRefreshing,
  onRefresh,
  onOpenContactLogs,
  onJumpToStep,
  onCancelRun,
}: Props) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      filterEnrollmentHistoryRows(rows, {
        dateFrom,
        dateTo,
        status: statusFilter,
        search,
      }),
    [rows, dateFrom, dateTo, statusFilter, search],
  );

  const paged = useMemo(() => paginateRows(filtered, page, 20), [filtered, page]);
  const hasFilters = Boolean(dateFrom || dateTo || statusFilter !== "all" || search.trim());

  const clearFilters = () => {
    setDateFrom("");
    setDateTo("");
    setStatusFilter("all");
    setSearch("");
    setPage(1);
  };

  const handleStop = async (row: EnrollmentHistoryRow) => {
    if (!onCancelRun || readOnly || cancellingId) return;
    setCancellingId(row.runId);
    try {
      await onCancelRun(row.runId, row.contactName);
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="cg-panel cg-pathway-panel" data-testid="workflow-enrollment-history">
      <div className="cg-pathway-head">
        <div>
          <h2>Enrollment history</h2>
          <p className="cg-pathway-sub">
            Contacts enrolled in this workflow, how they entered, their current step, and scheduled next execution.
          </p>
        </div>
        <div className="cg-pathway-head-actions">
          {autoRefreshing && (
            <span className="cg-pathway-live-pill" title="Active or waiting runs are updating automatically every 10 seconds">
              <span className="cg-pathway-live-dot" aria-hidden="true" /> Live · auto-updating
            </span>
          )}
          <span className="cg-pathway-count">
            {filtered.length} {filtered.length === 1 ? "enrollment" : "enrollments"}
          </span>
          {onRefresh && (
            <button
              type="button"
              className="cg-button"
              disabled={busy}
              onClick={() => void onRefresh()}
              title="Refresh enrollment history"
            >
              <RefreshCw size={14} /> Refresh
            </button>
          )}
        </div>
      </div>

      <div className="cg-pathway-filters" role="region" aria-label="Enrollment history filters">
        <label className="cg-pathway-filter-field">
          <span>From</span>
          <input
            type="date"
            value={dateFrom}
            aria-label="Enrolled from date"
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
            aria-label="Enrolled to date"
            onChange={e => {
              setDateTo(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <label className="cg-pathway-filter-field">
          <span>Status</span>
          <select
            value={statusFilter}
            aria-label="Filter by enrollment status"
            onChange={e => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All statuses</option>
            {ENROLLMENT_HISTORY_STATUSES.map(status => (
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
            placeholder="Search contact, reason, or step..."
            aria-label="Search enrollment history"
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
              ? "No contacts have been enrolled in this workflow yet."
              : "No enrollments match the current filters."}
          </p>
          {hasFilters && (
            <button type="button" className="cg-button" onClick={clearFilters}>
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="cg-pathway-table-wrap">
            <table className="cg-pathway-table">
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Enrollment reason</th>
                  <th>Date enrolled</th>
                  <th>Current action</th>
                  <th>Current status</th>
                  <th>Next execution on</th>
                  <th className="cg-pathway-col-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map(row => (
                  <tr key={row.runId}>
                    <td>
                      <div className="cg-pathway-contact">
                        <strong>{row.contactName}</strong>
                        {row.contactSubtext && <small>{row.contactSubtext}</small>}
                      </div>
                    </td>
                    <td>
                      <span className="cg-pathway-reason">{row.enrollmentReason}</span>
                    </td>
                    <td className="cg-pathway-date">
                      {formatPathwayDateTime(row.dateEnrolled, timezone)}
                    </td>
                    <td>
                      <span className="cg-pathway-action-cell">
                        <span className="cg-pathway-action-icon">
                          <PathwayStepIcon type={row.currentActionType} />
                        </span>
                        <span>{row.currentActionLabel}</span>
                      </span>
                    </td>
                    <td>
                      <span className={`cg-pathway-badge cg-pathway-badge--${statusTone(row.currentStatus)}`}>
                        {row.currentStatus}
                      </span>
                    </td>
                    <td className="cg-pathway-date">
                      {row.nextExecutionOn
                        ? formatPathwayDateTime(row.nextExecutionOn, timezone)
                        : "Not available"}
                    </td>
                    <td className="cg-pathway-col-actions">
                      <div className="cg-pathway-row-actions">
                        <button
                          type="button"
                          className="cg-button cg-pathway-mini-btn"
                          title={`View full contact pathway and execution logs for ${row.contactName}`}
                          onClick={() => onOpenContactLogs(row.threadId)}
                        >
                          Pathway
                        </button>
                        {row.canJumpToStep && row.currentStepId && (
                          <button
                            type="button"
                            className="cg-button cg-pathway-mini-btn"
                            title={`Jump to "${row.currentActionLabel}" in Builder`}
                            onClick={() => onJumpToStep(row.currentStepId!)}
                          >
                            <ExternalLink size={12} /> Step
                          </button>
                        )}
                        {row.isActive && !readOnly && onCancelRun && (
                          <button
                            type="button"
                            className="cg-button cg-pathway-mini-btn cg-pathway-mini-btn--danger"
                            disabled={busy || cancellingId === row.runId}
                            title={`Remove ${row.contactName} from this workflow`}
                            onClick={() => void handleStop(row)}
                          >
                            <StopCircle size={12} /> {cancellingId === row.runId ? "Stopping..." : "Remove"}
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
    </div>
  );
}
