"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Workflow } from "lucide-react";
import type { SuiteSnapshot } from "@/lib/crm/suite-types";
import {
  groupContactWorkflowRuns,
  workflowRunStatusLabel,
  workflowTriggerLabel,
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

function formatTimestamp(value: string | null, timezone?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
  }
}

function WorkflowRunCard({ run, timezone }: { run: ContactWorkflowRun; timezone?: string }) {
  const triggerText = workflowTriggerLabel(run.trigger);
  const enteredText = formatTimestamp(run.entered_at, timezone);
  const updatedText = formatTimestamp(run.updated_at, timezone);
  const nextText = run.category === "active" ? formatTimestamp(run.next_at, timezone) : "";

  return (
    <article className="cwf-card">
      <div className="cwf-card-head">
        <div className="cwf-card-title">
          <strong>{run.workflow_name}</strong>
          {run.version !== null && <span className="cwf-version">v{run.version}</span>}
        </div>
        <span className={`cwf-status cwf-status--${run.status}`}>{workflowRunStatusLabel(run.status)}</span>
      </div>
      {(triggerText || run.reason) && (
        <div className="cwf-details">
          {triggerText && <p><span>Trigger:</span> {triggerText}</p>}
          {run.reason && <p><span>{run.category === "active" ? "Status note:" : "Exit reason:"}</span> {run.reason}</p>}
        </div>
      )}
      <div className="cwf-dates">
        {enteredText && <span>Entered {enteredText}</span>}
        {updatedText && updatedText !== enteredText && <span>{run.category === "active" ? "Updated" : "Ended"} {updatedText}</span>}
        {nextText && <span>Next step {nextText}</span>}
      </div>
    </article>
  );
}

export default function ContactWorkflowsPanel({ locationId, preview, threadIds, timezone, refreshToken }: Props) {
  const suiteUrl = `/api/crm/suite?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`;
  const [snapshot, setSnapshot] = useState<SuiteSnapshot | null>(() => {
    const cached = peekCachedSuite(suiteUrl);
    return cached?.ok ? ((cached.payload as SuitePayload | null)?.suite ?? null) : null;
  });
  const [loading, setLoading] = useState(!snapshot);
  const [error, setError] = useState("");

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

  const effectiveTimezone = timezone || snapshot?.timezone;
  const groups = useMemo(
    () => groupContactWorkflowRuns(snapshot, threadIds),
    [snapshot, threadIds],
  );

  return (
    <section className="cwf-panel" aria-label="Contact workflows">
      <div className="cwf-head">
        <div className="cwf-title">
          <Workflow size={14} />
          <h3>Workflows</h3>
        </div>
        <button type="button" className="cw-quiet" disabled={loading} onClick={() => void load(true)}>
          <RefreshCw size={12} /> {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && (
        <div className="cw-alert" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void load(true)}>Retry</button>
        </div>
      )}

      {!threadIds.length && (
        <p className="cw-subtle">No conversation threads are linked to this contact yet.</p>
      )}

      {loading && !snapshot ? (
        <p className="cw-subtle" role="status">Loading workflow enrollments…</p>
      ) : (
        <div className="cwf-groups">
          <div className="cwf-group">
            <h4>Active workflows <span>{groups.active.length}</span></h4>
            {groups.active.length ? (
              <div className="cwf-list">
                {groups.active.map(run => (
                  <WorkflowRunCard key={run.id} run={run} timezone={effectiveTimezone} />
                ))}
              </div>
            ) : (
              <div className="cwf-empty">
                <strong>No active workflows</strong>
                <p>This contact is not currently enrolled in any active, waiting, or held workflows.</p>
              </div>
            )}
          </div>

          <div className="cwf-group">
            <h4>Past workflows <span>{groups.past.length}</span></h4>
            {groups.past.length ? (
              <div className="cwf-list">
                {groups.past.map(run => (
                  <WorkflowRunCard key={run.id} run={run} timezone={effectiveTimezone} />
                ))}
              </div>
            ) : (
              <div className="cwf-empty">
                <strong>No past workflows</strong>
                <p>Exited, completed, or stopped workflow enrollments will appear here.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
