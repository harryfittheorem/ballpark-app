"use client";

import { visiblePoll } from '@/lib/visiblePoll';
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Mail,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Workflow,
} from "lucide-react";
import CRMExperienceDialog from "./CRMExperienceDialog";
import { readJsonResponse } from "@/lib/crm/safe-json";
import type { BulkBatchSummary, BulkRecipientRecord } from "@/lib/crm/bulk-messaging-types";
import "./bulk-messaging.css";

type Props = {
  locationId: string;
  locationName: string;
  preview: boolean;
  initialBatchId?: string;
  onClose: () => void;
  onOpenThread: (threadId: string) => void;
};

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(d);
}

function statusBadgeClass(status: string): string {
  if (status === "paused" || status.startsWith("skipped")) return "bm-badge paused";
  if (status === "failed" || status === "cancelled") return "bm-badge failed";
  return "bm-badge";
}

function formatRecipientStatus(status: BulkRecipientRecord["status"]): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "claiming":
      return "Sending";
    case "sent":
      return "Sent / Enrolled";
    case "skipped":
      return "Skipped (Rule)";
    case "skipped_dnd":
      return "Skipped (DND)";
    case "skipped_missing_endpoint":
      return "Skipped (Missing)";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

export default function CRMBulkActionsDrawer({
  locationId,
  locationName,
  preview,
  initialBatchId = "",
  onClose,
  onOpenThread,
}: Props) {
  const baseEndpoint = useMemo(
    () => `/api/crm/bulk-messaging?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`,
    [locationId, preview],
  );

  const [batches, setBatches] = useState<BulkBatchSummary[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState(initialBatchId);
  const [selectedBatch, setSelectedBatch] = useState<BulkBatchSummary | null>(null);
  const [recipients, setRecipients] = useState<BulkRecipientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyBatchId, setBusyBatchId] = useState("");
  const [error, setError] = useState("");

  const loadList = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(baseEndpoint, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const parsed = await readJsonResponse<{ batches?: BulkBatchSummary[]; error?: string }>(
        response,
        "Could not load Bulk Actions",
      );
      if (!parsed.ok) throw new Error(parsed.error || "Could not load Bulk Actions.");
      setBatches(parsed.data.batches || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Bulk Actions.");
    } finally {
      setLoading(false);
    }
  }, [baseEndpoint]);

  const loadDetail = useCallback(
    async (batchId: string) => {
      setError("");
      try {
        const response = await fetch(`${baseEndpoint}&batch_id=${encodeURIComponent(batchId)}`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const parsed = await readJsonResponse<{
          batch?: BulkBatchSummary;
          recipients?: BulkRecipientRecord[];
          error?: string;
        }>(response, "Could not load batch details");
        if (!parsed.ok || !parsed.data.batch) {
          throw new Error(parsed.error || "Could not load batch details.");
        }
        setSelectedBatch(parsed.data.batch);
        setRecipients(parsed.data.recipients || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load batch details.");
      } finally {
        setLoading(false);
      }
    },
    [baseEndpoint],
  );

  useEffect(() => {
    setLoading(true);
    if (selectedBatchId) {
      void loadDetail(selectedBatchId);
    } else {
      void loadList();
    }
  }, [selectedBatchId, loadDetail, loadList]);

  const hasInFlight = useMemo(
    () =>
      batches.some(b => b.status === "queued" || b.status === "sending") ||
      selectedBatch?.status === "queued" ||
      selectedBatch?.status === "sending",
    [batches, selectedBatch],
  );

  useEffect(() => {
    if (!hasInFlight) return;
    const timer = visiblePoll(() => {
      if (selectedBatchId) void loadDetail(selectedBatchId);
      else void loadList();
    }, 5000);
    return () => timer();
  }, [hasInFlight, selectedBatchId, loadDetail, loadList]);

  async function controlBatch(batchId: string, action: "pause" | "resume" | "cancel") {
    setBusyBatchId(batchId);
    setError("");
    try {
      const response = await fetch(baseEndpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ action, batch_id: batchId }),
      });
      const parsed = await readJsonResponse<{ batch?: BulkBatchSummary; error?: string }>(
        response,
        "Could not update bulk action",
      );
      if (!parsed.ok || !parsed.data.batch) {
        throw new Error(parsed.error || "Could not update bulk action.");
      }
      const updated = parsed.data.batch;
      setBatches(prev => prev.map(b => (b.id === updated.id ? updated : b)));
      if (selectedBatch?.id === updated.id) {
        setSelectedBatch(updated);
        await loadDetail(updated.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update bulk action.");
    } finally {
      setBusyBatchId("");
    }
  }

  return (
    <CRMExperienceDialog label="Bulk Actions" drawer busy={Boolean(busyBatchId)} onClose={onClose}>
      <header className="ghc-drawer-head">
        <div>
          <div className="ghc-eyebrow">BULK ACTIONS · {locationName}</div>
          <h2>{selectedBatch ? selectedBatch.name : "Bulk Messaging History"}</h2>
          <p>
            {selectedBatch
              ? `${selectedBatch.channel === "workflow_enroll" ? "WORKFLOW DRIP" : selectedBatch.channel.toUpperCase()} · ${selectedBatch.delivery_mode} · Created ${formatDateTime(selectedBatch.created_at)}`
              : "Monitor live progress, inspect per-recipient results, and pause or cancel active sends."}
          </p>
        </div>
        <div className="ghc-view-actions">
          {selectedBatchId && (
            <button
              type="button"
              className="ghc-btn"
              onClick={() => {
                setSelectedBatchId("");
                setSelectedBatch(null);
                setRecipients([]);
              }}
            >
              <ArrowLeft size={13} /> All batches
            </button>
          )}
          <button
            type="button"
            className="ghc-btn"
            disabled={loading}
            onClick={() => {
              setLoading(true);
              if (selectedBatchId) void loadDetail(selectedBatchId);
              else void loadList();
            }}
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </header>

      {error && (
        <div className="bm-alert" role="alert" style={{ marginBottom: 12 }}>
          <AlertTriangle size={15} />
          <span>{error}</span>
        </div>
      )}

      {loading && !selectedBatch && batches.length === 0 ? (
        <p role="status">Loading Bulk Actions…</p>
      ) : selectedBatch ? (
        <div className="bm-modal">
          <div className="bm-breakdown-grid">
            <div className="bm-stat-card eligible">
              <span>Sent</span>
              <strong>{selectedBatch.sent_count}</strong>
            </div>
            <div className="bm-stat-card">
              <span>Queued</span>
              <strong>{selectedBatch.queued_count}</strong>
            </div>
            <div className="bm-stat-card warn">
              <span>Skipped</span>
              <strong>
                {selectedBatch.skipped_dnd_count + selectedBatch.skipped_missing_endpoint_count}
              </strong>
            </div>
            <div className="bm-stat-card warn">
              <span>Failed</span>
              <strong>{selectedBatch.failed_count}</strong>
            </div>
          </div>

          {selectedBatch.pause_reason && (
            <div className="bm-warn-banner" role="status">
              <AlertTriangle size={14} />
              <span>Paused: {selectedBatch.pause_reason}</span>
            </div>
          )}

          <div className="ghc-view-actions">
            <span className={statusBadgeClass(selectedBatch.status)}>{selectedBatch.status}</span>
            {(selectedBatch.status === "queued" || selectedBatch.status === "sending") && (
              <button
                type="button"
                className="ghc-btn"
                disabled={busyBatchId === selectedBatch.id}
                onClick={() => void controlBatch(selectedBatch.id, "pause")}
              >
                <Pause size={13} /> Pause
              </button>
            )}
            {selectedBatch.status === "paused" && (
              <button
                type="button"
                className="ghc-btn primary"
                disabled={busyBatchId === selectedBatch.id}
                onClick={() => void controlBatch(selectedBatch.id, "resume")}
              >
                <Play size={13} /> Resume
              </button>
            )}
            {(selectedBatch.status === "queued" ||
              selectedBatch.status === "sending" ||
              selectedBatch.status === "paused") && (
              <button
                type="button"
                className="ghc-btn"
                disabled={busyBatchId === selectedBatch.id}
                onClick={() => void controlBatch(selectedBatch.id, "cancel")}
              >
                <Ban size={13} /> Cancel remaining
              </button>
            )}
          </div>

          <section className="ghc-section">
            <h3>Recipients ({recipients.length})</h3>
            <div className="bm-recipient-list">
              {recipients.map(r => (
                <div key={r.id} className="bm-recipient-row">
                  <div>
                    <strong>{r.contact_name}</strong>
                    <div className="ghc-subline">
                      {r.endpoint || "No destination"}
                      {r.skip_or_error_reason ? ` · ${r.skip_or_error_reason}` : ""}
                      {r.sent_at
                        ? ` · Sent ${formatDateTime(r.sent_at)}`
                        : r.status === "queued"
                          ? ` · Scheduled ${formatDateTime(r.scheduled_for)}`
                          : ""}
                    </div>
                  </div>
                  <div className="ghc-view-actions">
                    <span className={statusBadgeClass(r.status)}>
                      {formatRecipientStatus(r.status)}
                    </span>
                    {r.thread_id && (
                      <button
                        type="button"
                        className="ghc-btn"
                        onClick={() => {
                          onClose();
                          onOpenThread(r.thread_id!);
                        }}
                      >
                        Open thread
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : batches.length === 0 ? (
        <div className="ghc-empty">
          <strong>No bulk sends yet</strong>
          <p>Select contacts in Contacts and click Send SMS or Send Email to launch a bulk action.</p>
        </div>
      ) : (
        <div className="bm-batch-list">
          {batches.map(batch => {
            const skipped = batch.skipped_dnd_count + batch.skipped_missing_endpoint_count;
            const inFlight =
              batch.status === "queued" || batch.status === "sending" || batch.status === "paused";
            return (
              <div key={batch.id} className="bm-batch-card">
                <div className="bm-batch-top">
                  <div>
                    <strong>
                      {batch.channel === "sms" ? (
                        <MessageSquare size={13} style={{ display: "inline", marginRight: 5 }} />
                      ) : batch.channel === "workflow_enroll" ? (
                        <Workflow size={13} style={{ display: "inline", marginRight: 5 }} />
                      ) : (
                        <Mail size={13} style={{ display: "inline", marginRight: 5 }} />
                      )}
                      {batch.name}
                    </strong>
                    <div className="ghc-subline">
                      {batch.selection_summary || `${batch.total_selected} contacts`} ·{" "}
                      {batch.delivery_mode} · {formatDateTime(batch.created_at)}
                    </div>
                  </div>
                  <span className={statusBadgeClass(batch.status)}>{batch.status}</span>
                </div>

                {batch.pause_reason && (
                  <div className="ghc-subline">Pause reason: {batch.pause_reason}</div>
                )}

                <div className="bm-batch-counts">
                  <span>
                    Sent: <strong>{batch.sent_count}</strong>
                  </span>
                  <span>
                    Queued: <strong>{batch.queued_count}</strong>
                  </span>
                  <span>
                    Skipped: <strong>{skipped}</strong>
                  </span>
                  <span>
                    Failed: <strong>{batch.failed_count}</strong>
                  </span>
                </div>

                <div className="ghc-view-actions">
                  <button
                    type="button"
                    className="ghc-btn"
                    onClick={() => setSelectedBatchId(batch.id)}
                  >
                    View recipients
                  </button>
                  {(batch.status === "queued" || batch.status === "sending") && (
                    <button
                      type="button"
                      className="ghc-btn"
                      disabled={busyBatchId === batch.id}
                      onClick={() => void controlBatch(batch.id, "pause")}
                    >
                      <Pause size={13} /> Pause
                    </button>
                  )}
                  {batch.status === "paused" && (
                    <button
                      type="button"
                      className="ghc-btn primary"
                      disabled={busyBatchId === batch.id}
                      onClick={() => void controlBatch(batch.id, "resume")}
                    >
                      <Play size={13} /> Resume
                    </button>
                  )}
                  {inFlight && (
                    <button
                      type="button"
                      className="ghc-btn"
                      disabled={busyBatchId === batch.id}
                      onClick={() => void controlBatch(batch.id, "cancel")}
                    >
                      <Ban size={13} /> Cancel
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </CRMExperienceDialog>
  );
}
