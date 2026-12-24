"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Layers,
  Mail,
  MessageSquare,
  Send,
  Workflow,
  Zap,
} from "lucide-react";
import CRMExperienceDialog from "./CRMExperienceDialog";
import type { ContactFilters } from "@/lib/crm/contacts-model";
import { readJsonResponse } from "@/lib/crm/safe-json";
import {
  BULK_EMAIL_MAX_LENGTH,
  BULK_SMS_MAX_LENGTH,
  BULK_SUBJECT_MAX_LENGTH,
  BUILTIN_MERGE_FIELDS,
  calculateSmsSegments,
  localDateTimeToUtcIso,
  resolveBulkMergeText,
  type BulkBatchSummary,
  type BulkChannel,
  type BulkDeliveryMode,
  type BulkPreviewResponse,
} from "@/lib/crm/bulk-messaging-types";
import "./bulk-messaging.css";

type Props = {
  locationId: string;
  locationName: string;
  locationTimezone?: string;
  preview: boolean;
  initialChannel: BulkChannel;
  selectionMode: "ids" | "filters";
  contactIds: string[];
  filters: ContactFilters;
  selectionSummary: string;
  onClose: () => void;
  onLaunched: (batch: BulkBatchSummary) => void;
  /** A prepared draft. Everything stays editable and still needs the send confirmation. */
  draft?: { name: string; subject: string; body: string };
};

function defaultDateInTimezone(timeZone: string): { date: string; time: string } {
  const future = new Date(Date.now() + 60 * 60 * 1000);
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
        .formatToParts(future)
        .map(p => [p.type, p.value]),
    );
    const hour = parts.hour === "24" ? "00" : parts.hour;
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${hour}:${parts.minute}` };
  } catch {
    return {
      date: future.toISOString().slice(0, 10),
      time: future.toISOString().slice(11, 16),
    };
  }
}

function defaultActionName(channel: BulkChannel): string {
  const label = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date());
  if (channel === "workflow_enroll") return `Workflow Drip · ${label}`;
  return `Bulk ${channel === "sms" ? "SMS" : "Email"} · ${label}`;
}

const BULK_WEEKDAYS: Array<{ day: number; short: string; label: string }> = [
  { day: 0, short: "Sun", label: "Sunday" },
  { day: 1, short: "Mon", label: "Monday" },
  { day: 2, short: "Tue", label: "Tuesday" },
  { day: 3, short: "Wed", label: "Wednesday" },
  { day: 4, short: "Thu", label: "Thursday" },
  { day: 5, short: "Fri", label: "Friday" },
  { day: 6, short: "Sat", label: "Saturday" },
];

export default function CRMBulkMessageModal({
  locationId,
  locationName,
  locationTimezone = "UTC",
  preview,
  initialChannel,
  selectionMode,
  contactIds,
  filters,
  selectionSummary,
  onClose,
  onLaunched,
  draft,
}: Props) {
  const endpoint = useMemo(
    () => `/api/crm/bulk-messaging?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`,
    [locationId, preview],
  );

  const [channel, setChannel] = useState<BulkChannel>(initialChannel);
  const [previewData, setPreviewData] = useState<BulkPreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [actionName, setActionName] = useState(() => draft?.name ?? defaultActionName(initialChannel));
  const [subject, setSubject] = useState(draft?.subject ?? "");
  const [body, setBody] = useState(draft?.body ?? "");
  const [selectedCustomField, setSelectedCustomField] = useState("");
  const [previewContactId, setPreviewContactId] = useState("");
  const [skippedExpanded, setSkippedExpanded] = useState(false);

  const [deliveryMode, setDeliveryMode] = useState<BulkDeliveryMode>("immediate");
  const [deliveryTouched, setDeliveryTouched] = useState(false);
  const effectiveTz = previewData?.location_timezone || locationTimezone || "UTC";
  const initialSchedule = useMemo(() => defaultDateInTimezone(effectiveTz), [effectiveTz]);
  const [scheduleDate, setScheduleDate] = useState(initialSchedule.date);
  const [scheduleTime, setScheduleTime] = useState(initialSchedule.time);
  const [dripBatchSize, setDripBatchSize] = useState(25);
  const [dripIntervalValue, setDripIntervalValue] = useState(15);
  const [dripIntervalUnit, setDripIntervalUnit] = useState<"minutes" | "hours" | "days">("minutes");
  const [dripStartLater, setDripStartLater] = useState(false);
  const [allowedDays, setAllowedDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [publishedWorkflows, setPublishedWorkflows] = useState<Array<{ id: string; name: string; version: number }>>([]);
  const [targetWorkflowId, setTargetWorkflowId] = useState("");
  const [loadingWorkflows, setLoadingWorkflows] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const actionKeyRef = useRef(crypto.randomUUID());
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const activeFieldRef = useRef<"body" | "subject">("body");

  const loadPreview = useCallback(
    async (targetChannel: BulkChannel) => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            action: "preview",
            channel: targetChannel,
            selection_mode: selectionMode,
            contact_ids: selectionMode === "ids" ? contactIds : undefined,
            filters: selectionMode === "filters" ? filters : undefined,
          }),
        });
        const parsed = await readJsonResponse<BulkPreviewResponse & { error?: string }>(
          response,
          "Could not load bulk message preview",
        );
        if (!parsed.ok) throw new Error(parsed.error || "Could not load bulk message preview.");
        setPreviewData(parsed.data);
        if (parsed.data.sample_contacts.length > 0) {
          setPreviewContactId(prev =>
            parsed.data.sample_contacts.some(c => c.id === prev)
              ? prev
              : parsed.data.sample_contacts[0].id,
          );
        } else {
          setPreviewContactId("");
        }
        if (parsed.data.drip_recommended && !deliveryTouched) {
          setDeliveryMode("drip");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load bulk message preview.");
      } finally {
        setLoading(false);
      }
    },
    [endpoint, selectionMode, contactIds, filters, deliveryTouched],
  );

  useEffect(() => {
    void loadPreview(channel);
  }, [channel, loadPreview]);

  useEffect(() => {
    if (channel !== "workflow_enroll") return;
    let active = true;
    setLoadingWorkflows(true);
    const suiteUrl = `/api/crm/suite?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}&part=no-runs`;
    fetch(suiteUrl, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } })
      .then(res => readJsonResponse<{ suite?: { workflows?: Array<{ id: string; name: string; status: string; version: number }> } }>(res, "Could not load published workflows"))
      .then(parsed => {
        if (!active) return;
        const list = (parsed.ok ? parsed.data.suite?.workflows || [] : [])
          .filter(w => w.status === "published")
          .map(w => ({ id: w.id, name: w.name, version: w.version }));
        setPublishedWorkflows(list);
        setTargetWorkflowId(prev => (list.some(w => w.id === prev) ? prev : (list[0]?.id || "")));
      })
      .catch(() => {
        if (active) setPublishedWorkflows([]);
      })
      .finally(() => {
        if (active) setLoadingWorkflows(false);
      });
    return () => { active = false; };
  }, [channel, locationId, preview]);

  const smsInfo = useMemo(() => calculateSmsSegments(body), [body]);
  const maxBodyLength = channel === "sms" ? BULK_SMS_MAX_LENGTH : BULK_EMAIL_MAX_LENGTH;

  const activePreviewContact = useMemo(() => {
    if (!previewData?.sample_contacts.length) return null;
    return (
      previewData.sample_contacts.find(c => c.id === previewContactId) ||
      previewData.sample_contacts[0]
    );
  }, [previewData, previewContactId]);

  const liveRendered = useMemo(() => {
    if (!activePreviewContact) return null;
    const allValues = [
      ...(previewData?.location_custom_values || []),
      ...(activePreviewContact.custom_values || []),
    ];
    const ctx = {
      contactName: activePreviewContact.name,
      locationName: previewData?.location_name || locationName,
      locationId,
      contactId: activePreviewContact.id,
      definitions: previewData?.custom_definitions || [],
      values: allValues,
    };
    const bodyRes = resolveBulkMergeText(body, ctx);
    const subjectRes =
      channel === "email"
        ? resolveBulkMergeText(subject, ctx)
        : { text: "", errors: [] as string[] };
    return {
      subject: subjectRes.text,
      body: bodyRes.text,
      errors: [...subjectRes.errors, ...bodyRes.errors],
    };
  }, [activePreviewContact, previewData, locationName, locationId, body, subject, channel]);

  function insertMergeToken(token: string) {
    if (channel === "email" && activeFieldRef.current === "subject" && subjectRef.current) {
      const el = subjectRef.current;
      const start = el.selectionStart ?? subject.length;
      const end = el.selectionEnd ?? subject.length;
      const next = `${subject.slice(0, start)}${token}${subject.slice(end)}`;
      setSubject(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
      return;
    }
    const el = bodyRef.current;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    const next = `${body.slice(0, start)}${token}${body.slice(end)}`;
    setBody(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  const eligibleCount = previewData?.counts.eligible ?? 0;
  const skippedTotal =
    (previewData?.counts.skipped_dnd ?? 0) + (previewData?.counts.skipped_missing_endpoint ?? 0);
  const channelBlocked =
    Boolean(previewData?.channel_status) &&
    !previewData?.channel_status.ready &&
    previewData?.channel_status.reason !== "Location channel daily limit reached";

  const canSubmit =
    !loading &&
    !submitting &&
    eligibleCount > 0 &&
    !channelBlocked &&
    Boolean(actionName.trim()) &&
    (channel === "workflow_enroll"
      ? Boolean(targetWorkflowId) && (deliveryMode !== "drip" || allowedDays.length > 0)
      : Boolean(body.trim()) &&
        body.length <= maxBodyLength &&
        (channel === "sms" || (Boolean(subject.trim()) && subject.length <= BULK_SUBJECT_MAX_LENGTH)) &&
        (!liveRendered || liveRendered.errors.length === 0)) &&
    confirmed;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError("");
    try {
      let scheduledAtIso: string | undefined;
      if (deliveryMode === "scheduled" || (deliveryMode === "drip" && dripStartLater)) {
        scheduledAtIso = localDateTimeToUtcIso(scheduleDate, scheduleTime, effectiveTz);
      }
      const dripIntervalMinutes =
        deliveryMode === "drip"
          ? dripIntervalUnit === "days"
            ? dripIntervalValue * 1440
            : dripIntervalUnit === "hours"
              ? dripIntervalValue * 60
              : dripIntervalValue
          : undefined;

      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          action: "create",
          confirm_send: true,
          action_key: actionKeyRef.current,
          channel,
          name: actionName.trim(),
          subject_template: channel === "email" ? subject.trim() : undefined,
          body_template: channel === "workflow_enroll" ? undefined : body.trim(),
          target_workflow_id: channel === "workflow_enroll" ? targetWorkflowId : undefined,
          allowed_days: deliveryMode === "drip" && allowedDays.length > 0 ? allowedDays : undefined,
          delivery_mode: deliveryMode,
          scheduled_at: scheduledAtIso,
          drip_batch_size: deliveryMode === "drip" ? dripBatchSize : undefined,
          drip_interval_minutes: dripIntervalMinutes,
          selection_mode: selectionMode,
          contact_ids: selectionMode === "ids" ? contactIds : undefined,
          filters: selectionMode === "filters" ? filters : undefined,
          selection_summary: selectionSummary,
        }),
      });
      const parsed = await readJsonResponse<{ batch?: BulkBatchSummary; error?: string }>(
        response,
        "Bulk message could not be queued",
      );
      if (!parsed.ok || !parsed.data.batch) {
        throw new Error(parsed.error || "Bulk message could not be queued.");
      }
      onLaunched(parsed.data.batch);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk message could not be queued.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <CRMExperienceDialog
      label={channel === "workflow_enroll" ? "Bulk workflow enrollment" : `Bulk ${channel === "sms" ? "SMS" : "Email"} composer`}
      busy={submitting}
      onClose={onClose}
    >
      <form className="bm-modal" onSubmit={handleSubmit}>
        <div className="bm-head">
          <div>
            <div className="ghc-eyebrow">BULK ACTIONS · {locationName}</div>
            <h2>{channel === "workflow_enroll" ? "Enroll in Workflow" : `Send Bulk ${channel === "sms" ? "SMS" : "Email"}`}</h2>
            <p>{selectionSummary} · DND (STOP) and missing destinations are auto-skipped.</p>
          </div>
          <div className="bm-channel-tabs" role="group" aria-label="Bulk action mode">
            <button
              type="button"
              className={`ghc-btn ${channel === "sms" ? "selected" : ""}`}
              aria-pressed={channel === "sms"}
              disabled={submitting}
              onClick={() => {
                setChannel("sms");
                setActionName(defaultActionName("sms"));
                setConfirmed(false);
                actionKeyRef.current = crypto.randomUUID();
              }}
            >
              <MessageSquare size={14} />
              SMS
            </button>
            <button
              type="button"
              className={`ghc-btn ${channel === "email" ? "selected" : ""}`}
              aria-pressed={channel === "email"}
              disabled={submitting}
              onClick={() => {
                setChannel("email");
                setActionName(defaultActionName("email"));
                setConfirmed(false);
                actionKeyRef.current = crypto.randomUUID();
              }}
            >
              <Mail size={14} />
              Email
            </button>
            <button
              type="button"
              className={`ghc-btn ${channel === "workflow_enroll" ? "selected" : ""}`}
              aria-pressed={channel === "workflow_enroll"}
              disabled={submitting}
              onClick={() => {
                setChannel("workflow_enroll");
                setActionName(defaultActionName("workflow_enroll"));
                setDeliveryMode("drip");
                setDeliveryTouched(true);
                setDripBatchSize(100);
                setDripIntervalValue(1);
                setDripIntervalUnit("days");
                setConfirmed(false);
                actionKeyRef.current = crypto.randomUUID();
              }}
            >
              <Workflow size={14} />
              Enroll in Workflow
            </button>
          </div>
        </div>

        {error && (
          <div className="bm-alert" role="alert">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        )}

        {loading && !previewData ? (
          <p role="status">Calculating recipient eligibility…</p>
        ) : (
          previewData && (
            <>
              <div className="bm-breakdown-grid" aria-label="Recipient breakdown">
                <div className="bm-stat-card">
                  <span>Selected</span>
                  <strong>{previewData.counts.selected}</strong>
                </div>
                <div className="bm-stat-card eligible">
                  <span>Eligible</span>
                  <strong>{previewData.counts.eligible}</strong>
                </div>
                <div className="bm-stat-card warn">
                  <span>Skipped (DND)</span>
                  <strong>{previewData.counts.skipped_dnd}</strong>
                </div>
                <div className="bm-stat-card warn">
                  <span>Missing {channel === "sms" ? "phone" : channel === "email" ? "email" : "contact info"}</span>
                  <strong>{previewData.counts.skipped_missing_endpoint}</strong>
                </div>
              </div>

              {skippedTotal > 0 && (
                <div className="bm-skipped-box">
                  <button
                    type="button"
                    className="ghc-link-btn"
                    aria-expanded={skippedExpanded}
                    onClick={() => setSkippedExpanded(v => !v)}
                  >
                    {skippedExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{" "}
                    {skippedExpanded ? "Hide" : "Show"} {skippedTotal} auto-skipped contact
                    {skippedTotal === 1 ? "" : "s"}
                  </button>
                  {skippedExpanded && (
                    <ul className="bm-skipped-list">
                      {previewData.skipped.map(item => (
                        <li key={item.contact_id}>
                          <strong>{item.name}</strong>
                          <span>{item.reason}</span>
                        </li>
                      ))}
                      {previewData.skipped_truncated && (
                        <li>
                          <span>Showing first {previewData.skipped.length} skipped contacts.</span>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}

              <div className="bm-cap-bar">
                <span>
                  Channel:{" "}
                  <strong>
                    {channel === "sms" ? "Twilio SMS" : channel === "email" ? "Gmail" : "Workflow Drip"}{" "}
                    {previewData.channel_status.sender ? `(${previewData.channel_status.sender})` : ""}
                  </strong>
                </span>
                <span>
                  Daily cap:{" "}
                  <strong>
                    {previewData.channel_status.remaining_today} of{" "}
                    {previewData.channel_status.daily_cap} remaining today
                  </strong>
                </span>
              </div>

              {channelBlocked && (
                <div className="bm-alert" role="alert">
                  <AlertTriangle size={15} />
                  <span>
                    {previewData.channel_status.reason ||
                      `Enable ${channel === "sms" ? "Twilio SMS" : "Gmail"} in CRM Settings before sending.`}
                  </span>
                </div>
              )}

              {!channelBlocked &&
                eligibleCount > previewData.channel_status.remaining_today && (
                  <div className="bm-warn-banner" role="status">
                    <AlertTriangle size={14} />
                    <span>
                      This batch ({eligibleCount} eligible) exceeds today&apos;s remaining daily cap (
                      {previewData.channel_status.remaining_today}). The dispatcher will pause cleanly
                      when the daily cap is reached so you can resume once it resets.
                    </span>
                  </div>
                )}
            </>
          )
        )}

        <label className="ghc-field">
          Action name (for Bulk Actions tracking)
          <input
            type="text"
            required
            maxLength={120}
            value={actionName}
            onChange={e => setActionName(e.target.value)}
            placeholder="e.g. Spring evaluation reminder"
          />
        </label>

        {channel === "workflow_enroll" ? (
          <label className="ghc-field">
            Target Published Workflow
            {loadingWorkflows ? (
              <p style={{ margin: "4px 0 0", fontSize: 12 }}>Loading published workflows…</p>
            ) : publishedWorkflows.length > 0 ? (
              <select
                aria-label="Target Published Workflow"
                required
                value={targetWorkflowId}
                onChange={e => setTargetWorkflowId(e.target.value)}
              >
                {publishedWorkflows.map(w => (
                  <option key={w.id} value={w.id}>
                    {w.name} (v{w.version})
                  </option>
                ))}
              </select>
            ) : (
              <div className="bm-alert" role="alert">
                <AlertTriangle size={14} />
                <span>No published workflows found in this location. Publish a workflow first before launching a workflow drip.</span>
              </div>
            )}
          </label>
        ) : (
          <>
            {channel === "email" && (
              <label className="ghc-field">
                Email subject
                <input
                  ref={subjectRef}
                  type="text"
                  required
                  maxLength={BULK_SUBJECT_MAX_LENGTH}
                  value={subject}
                  onFocus={() => {
                    activeFieldRef.current = "subject";
                  }}
                  onChange={e => setSubject(e.target.value)}
                  placeholder="Write a clear subject line…"
                />
              </label>
            )}

            <div className="ghc-field">
              <span>Insert merge field</span>
              <div className="bm-merge-bar">
                {BUILTIN_MERGE_FIELDS.map(field => (
                  <button
                    key={field.token}
                    type="button"
                    className="bm-merge-chip"
                    onClick={() => insertMergeToken(field.token)}
                  >
                    + {field.label}
                  </button>
                ))}
                {(previewData?.custom_definitions.length ?? 0) > 0 && (
                  <>
                    <select
                      aria-label="Choose custom merge field"
                      value={selectedCustomField}
                      onChange={e => setSelectedCustomField(e.target.value)}
                      style={{ width: "auto", minWidth: 160 }}
                    >
                      <option value="">Custom field…</option>
                      {previewData?.custom_definitions.map(def => (
                        <option key={def.id} value={def.id}>
                          {def.label} · {def.scope}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="ghc-btn"
                      disabled={!selectedCustomField}
                      onClick={() => {
                        if (selectedCustomField) {
                          insertMergeToken(`{{custom.${selectedCustomField}}}`);
                        }
                      }}
                    >
                      Insert
                    </button>
                  </>
                )}
              </div>
            </div>

            <label className="ghc-field">
              Message ({channel === "sms" ? "Plain-text SMS" : "Plain-text Email"})
              <textarea
                ref={bodyRef}
                required
                rows={5}
                maxLength={maxBodyLength}
                value={body}
                onFocus={() => {
                  activeFieldRef.current = "body";
                }}
                onChange={e => setBody(e.target.value)}
                placeholder={
                  channel === "sms"
                    ? "Hi {{contact.first_name}}, quick update from {{location.name}}…"
                    : "Hi {{contact.first_name}},\n\nSharing an update from {{location.name}}…"
                }
              />
              <div className="bm-counter-row">
                {channel === "sms" ? (
                  <span>
                    {smsInfo.characters} / {BULK_SMS_MAX_LENGTH} chars · {smsInfo.segments} segment
                    {smsInfo.segments === 1 ? "" : "s"} ({smsInfo.encoding})
                  </span>
                ) : (
                  <span>
                    {body.length} / {BULK_EMAIL_MAX_LENGTH} chars
                  </span>
                )}
                <span>Plain text · replies return to Conversations</span>
              </div>
            </label>

            {activePreviewContact && (body.trim() || subject.trim()) && (
              <div className="bm-preview-box" aria-label="Live message preview">
                <div className="bm-preview-head">
                  <strong>Live preview</strong>
                  <select
                    aria-label="Preview contact"
                    value={activePreviewContact.id}
                    onChange={e => setPreviewContactId(e.target.value)}
                  >
                    {previewData?.sample_contacts.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({channel === "sms" ? c.phone : c.email})
                      </option>
                    ))}
                  </select>
                </div>
                {liveRendered && liveRendered.errors.length > 0 && (
                  <div className="bm-alert" role="alert">
                    <AlertTriangle size={14} />
                    <span>Unresolved merge fields: {liveRendered.errors.join("; ")}</span>
                  </div>
                )}
                {channel === "email" && liveRendered?.subject && (
                  <div>
                    <small>Subject: </small>
                    <strong>{liveRendered.subject}</strong>
                  </div>
                )}
                <div className="bm-preview-bubble">{liveRendered?.body || "(empty message)"}</div>
              </div>
            )}
          </>
        )}

        <div className="ghc-field">
          <span>Delivery mode</span>
          <div className="bm-delivery-modes" role="radiogroup" aria-label="Delivery mode">
            <button
              type="button"
              className={`bm-mode-card ${deliveryMode === "immediate" ? "active" : ""}`}
              aria-pressed={deliveryMode === "immediate"}
              onClick={() => {
                setDeliveryMode("immediate");
                setDeliveryTouched(true);
              }}
            >
              <strong>
                <Zap size={13} /> Send all at once
              </strong>
              <small>Queues immediately and sends with safe background pacing.</small>
            </button>
            <button
              type="button"
              className={`bm-mode-card ${deliveryMode === "scheduled" ? "active" : ""}`}
              aria-pressed={deliveryMode === "scheduled"}
              onClick={() => {
                setDeliveryMode("scheduled");
                setDeliveryTouched(true);
              }}
            >
              <strong>
                <CalendarClock size={13} /> Schedule for later
              </strong>
              <small>Send at a specific date &amp; time in {effectiveTz}.</small>
            </button>
            <button
              type="button"
              className={`bm-mode-card ${deliveryMode === "drip" ? "active" : ""}`}
              aria-pressed={deliveryMode === "drip"}
              onClick={() => {
                setDeliveryMode("drip");
                setDeliveryTouched(true);
              }}
            >
              <strong>
                <Layers size={13} /> Drip mode
                {previewData?.drip_recommended && <span className="bm-badge">Recommended</span>}
              </strong>
              <small>Send a fixed batch size every N minutes or hours.</small>
            </button>
          </div>
        </div>

        {deliveryMode === "scheduled" && (
          <div className="bm-schedule-grid">
            <label className="ghc-field">
              Date ({effectiveTz})
              <input
                type="date"
                required
                value={scheduleDate}
                onChange={e => setScheduleDate(e.target.value)}
              />
            </label>
            <label className="ghc-field">
              Time ({effectiveTz})
              <input
                type="time"
                required
                value={scheduleTime}
                onChange={e => setScheduleTime(e.target.value)}
              />
            </label>
          </div>
        )}

        {deliveryMode === "drip" && (
          <div className="bm-schedule-grid">
            <label className="ghc-field">
              Batch quantity
              <input
                type="number"
                min={1}
                max={500}
                value={dripBatchSize}
                onChange={e => setDripBatchSize(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
              />
            </label>
            <label className="ghc-field">
              Repeat every
              <input
                type="number"
                min={1}
                max={dripIntervalUnit === "days" ? 7 : dripIntervalUnit === "hours" ? 168 : 10080}
                value={dripIntervalValue}
                onChange={e => setDripIntervalValue(Math.max(1, Number(e.target.value) || 1))}
              />
            </label>
            <label className="ghc-field">
              Unit
              <select
                aria-label="Drip interval unit"
                value={dripIntervalUnit}
                onChange={e => setDripIntervalUnit(e.target.value as "minutes" | "hours" | "days")}
              >
                <option value="minutes">Minutes</option>
                <option value="hours">Hours</option>
                <option value="days">Days</option>
              </select>
            </label>
            <div className="ghc-field" style={{ gridColumn: "1 / -1" }}>
              <span>Allowed days ({effectiveTz})</span>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                {BULK_WEEKDAYS.map(({ day, short, label }) => {
                  const active = allowedDays.includes(day);
                  return (
                    <label key={day} style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer", fontSize: 12.5 }}>
                      <input
                        type="checkbox"
                        aria-label={`Allow ${label}`}
                        checked={active}
                        style={{ width: "auto" }}
                        onChange={() => {
                          setAllowedDays(prev =>
                            active ? prev.filter(d => d !== day) : [...prev, day].sort((a, b) => a - b),
                          );
                        }}
                      />
                      <span>{short}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <label className="ghc-field">
              Start time
              <select
                aria-label="Drip start time"
                value={dripStartLater ? "later" : "now"}
                onChange={e => setDripStartLater(e.target.value === "later")}
              >
                <option value="now">Start immediately</option>
                <option value="later">Schedule start ({effectiveTz})</option>
              </select>
            </label>
            {dripStartLater && (
              <>
                <label className="ghc-field">
                  Start date ({effectiveTz})
                  <input
                    type="date"
                    required
                    value={scheduleDate}
                    onChange={e => setScheduleDate(e.target.value)}
                  />
                </label>
                <label className="ghc-field">
                  Start time ({effectiveTz})
                  <input
                    type="time"
                    required
                    value={scheduleTime}
                    onChange={e => setScheduleTime(e.target.value)}
                  />
                </label>
              </>
            )}
          </div>
        )}

        <label className="bm-confirm-row">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={submitting || eligibleCount === 0}
            onChange={e => setConfirmed(e.target.checked)}
          />
          <span>
            Confirm queueing this{" "}
            {channel === "workflow_enroll" ? "workflow enrollment drip" : `bulk ${channel === "sms" ? "SMS" : "Email"}`} to{" "}
            <strong>{eligibleCount}</strong> eligible contact{eligibleCount === 1 ? "" : "s"}.
          </span>
        </label>

        <div className="ghc-drawer-actions">
          <button type="button" className="ghc-btn" disabled={submitting} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ghc-btn primary" disabled={!canSubmit}>
            <Send size={14} />
            {submitting
              ? "Queueing…"
              : channel === "workflow_enroll"
                ? `Enroll in Workflow (${eligibleCount})`
                : deliveryMode === "scheduled"
                  ? `Schedule ${channel.toUpperCase()} (${eligibleCount})`
                  : deliveryMode === "drip"
                    ? `Start Drip ${channel.toUpperCase()} (${eligibleCount})`
                    : `Send ${channel.toUpperCase()} (${eligibleCount})`}
          </button>
        </div>
      </form>
    </CRMExperienceDialog>
  );
}
