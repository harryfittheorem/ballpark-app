"use client";

import { Loader } from "@/components/ui/Loader";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { GmailAttempt, GmailLink, GmailMessage, GmailStatus } from "../../lib/crm/gmail-types";
import "./gmail.css";
import CRMCustomerGmail from "./CRMCustomerGmail";

type Props = { locationId: string; preview: boolean; customer?: boolean };
type ActionError = { error?: string };
type Mapping = { email: string; thread_id: string };
type ReplyReview = { message: GmailMessage; text: string };
type Action = "connect" | "sync" | "reply" | "reconcile" | "disconnect" | "revoke";
type GmailPolicy = { start_hour: number; end_hour: number; daily_cap: number; approval: string };
type GmailStatusWithPolicy = GmailStatus & { policy?: GmailPolicy };

const clean = (value: unknown, fallback = "Not reported") =>
  typeof value === "string" && value.trim() ? value : fallback;
const statusKey = (value: string) => value.trim().toLowerCase().replace(/[\s-]+/g, "_");

function outcome(status: string): "accepted" | "unknown" | "rejected" | "other" {
  const normalized = statusKey(status);
  if (["accepted", "queued", "submitted"].includes(normalized)) return "accepted";
  if (["unknown", "attempting", "pending", "in_progress", "sending"].includes(normalized)) return "unknown";
  if (["rejected", "failed", "declined"].includes(normalized)) return "rejected";
  return "other";
}

function attemptBlocks(attempt: GmailAttempt) {
  return outcome(attempt.status) === "unknown";
}

function formatTime(value: number | string) {
  const date = typeof value === "number" ? new Date(value < 1e12 ? value * 1000 : value) : new Date(value);
  return Number.isNaN(date.getTime()) ? "Time not reported" : date.toLocaleString();
}

export default function CRMGmailPanel({ locationId, preview, customer = false }: Props) {
  if (customer) return <CRMCustomerGmail locationId={locationId} preview={preview} />;
  return <CRMEngineeringGmail locationId={locationId} preview={preview} />;
}

function CRMEngineeringGmail({locationId,preview}:Props) {
  const [data, setData] = useState<GmailStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyAction, setBusyAction] = useState<Action | null>(null);
  const [managerOnly, setManagerOnly] = useState(false);
  const [mailboxEmail, setMailboxEmail] = useState("");
  const [mappings, setMappings] = useState<Mapping[]>([{ email: "", thread_id: "" }]);
  const [staffOnlyConsent, setStaffOnlyConsent] = useState(false);
  const [approval, setApproval] = useState("");
  const [startHour, setStartHour] = useState("9");
  const [endHour, setEndHour] = useState("18");
  const [dailyCap, setDailyCap] = useState("3");
  const [disconnectConsent, setDisconnectConsent] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [attemptKeys, setAttemptKeys] = useState<Record<string, string>>({});
  const [replyReview, setReplyReview] = useState<ReplyReview | null>(null);
  const [replyConsent, setReplyConsent] = useState(false);

  const endpoint = useMemo(
    () => `/api/crm/gmail?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`,
    [locationId, preview],
  );

  const reload = useCallback(async () => {
    if (!locationId || !preview) return;
    setLoading(true);
    setLoadError("");
    setManagerOnly(false);
    try {
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store" });
      const result = await response.json() as GmailStatusWithPolicy | ActionError;
      if (!response.ok) {
        if (response.status === 403) {
          setManagerOnly(true);
          setData(null);
          return;
        }
        throw new Error(clean((result as ActionError).error, "Gmail rehearsal status is unavailable"));
      }
      const status = result as GmailStatusWithPolicy;
      setData(status);
      if (new URLSearchParams(window.location.search).get("gmail") === "authorization_failed") {
        setActionError(clean(status.error, "Google authorization could not be matched to this staff session. Start a fresh authorization from this page; no email was read or sent."));
      }
      if (status.policy) {
        setStartHour(String(status.policy.start_hour));
        setEndHour(String(status.policy.end_hour));
        setDailyCap(String(status.policy.daily_cap));
        setApproval(status.policy.approval);
      }
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "Gmail rehearsal status is unavailable");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [endpoint, locationId, preview]);

  useEffect(() => {
    setData(null);
    setLoadError("");
    setActionError("");
    setMailboxEmail("");
    setMappings([{ email: "", thread_id: "" }]);
    setStaffOnlyConsent(false);
    setApproval("");
    setStartHour("9");
    setEndHour("18");
    setDailyCap("3");
    setDisconnectConsent(false);
    setDrafts({});
    setAttemptKeys({});
    setReplyReview(null);
    setReplyConsent(false);
    if (preview) void reload();
    else setLoading(false);
  }, [reload, preview]);

  const canManage = !!data?.can_manage;
  const isConnected = ["connected", "authorized", "active"].includes(statusKey(data?.state || ""));
  const unresolvedAttempts = (data?.attempts || []).filter(attemptBlocks);
  const unresolvedMessages = (data?.messages || []).filter(message => outcome(message.status) === "unknown");
  const hasUnresolved = unresolvedAttempts.length > 0 || unresolvedMessages.length > 0;
  const canReply = preview && !!data && isConnected && !hasUnresolved;
  const safeThreads = useMemo(() => (data?.threads || []).slice(0, 12), [data?.threads]);
  const threadById = useMemo(() => new Map((data?.threads || []).map(thread => [thread.id, thread.label])), [data?.threads]);
  const links = useMemo(() => (data?.links || []), [data?.links]);
  useEffect(() => {
    if (!data) return;
    setMailboxEmail(current => current || data.mailbox || "");
    setMappings(current => current.length === 1 && !current[0].email && !current[0].thread_id && data.links.length
      ? data.links.map(link => ({ email: link.email, thread_id: link.thread_id }))
      : current);
  }, [data]);
  const messagesByThread = useMemo(() => {
    const grouped = new Map<string, GmailMessage[]>();
    for (const message of data?.messages || []) {
      if (!threadById.has(message.thread_id)) continue;
      const list = grouped.get(message.thread_id) || [];
      if (list.length < 18) list.push(message);
      grouped.set(message.thread_id, list);
    }
    grouped.forEach(messages => messages.sort((a, b) => a.received_at - b.received_at));
    return grouped;
  }, [data?.messages, threadById]);
  const mappingValid = mappings.length > 0 &&
    mappings.every(item => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email.trim()) && !!item.thread_id) &&
    new Set(mappings.map(item => item.email.trim().toLowerCase())).size === mappings.length &&
    new Set(mappings.map(item => item.thread_id)).size === mappings.length;
  const policyStart = Number(startHour);
  const policyEnd = Number(endHour);
  const policyCap = Number(dailyCap);
  const policyValid = Number.isInteger(policyStart) && policyStart >= 0 && policyStart <= 23 &&
    Number.isInteger(policyEnd) && policyEnd >= 1 && policyEnd <= 24 && policyEnd > policyStart &&
    Number.isInteger(policyCap) && policyCap >= 1 && policyCap <= 100 &&
    !!approval.trim() && approval.trim().length <= 1000;
  const connectReady = canManage && !!data?.platform_ready && !!mailboxEmail.trim() &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailboxEmail.trim()) && mappingValid &&
    staffOnlyConsent && policyValid;

  function updateMapping(index: number, field: keyof Mapping, value: string) {
    setMappings(current => current.map((item, row) => row === index ? { ...item, [field]: value } : item));
  }

  async function postAction(action: Action, extra: Record<string, unknown> = {}) {
    if (!data) return null;
    setBusyAction(action);
    setActionError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const result = await response.json() as GmailStatus | ActionError | { authorization_url?: string; error?: string };
      if (!response.ok) throw new Error(clean((result as ActionError).error, "Gmail action was not completed"));
      if (action === "connect") {
        const authorizationUrl = (result as { authorization_url?: string }).authorization_url;
        let parsed: URL | null = null;
        try { parsed = new URL(authorizationUrl || ""); } catch { /* Invalid server URL; do not redirect. */ }
        if (!parsed || parsed.protocol !== "https:" || parsed.hostname !== "accounts.google.com") {
          throw new Error("The server returned an invalid Google authorization URL. No redirect was made.");
        }
        window.location.assign(parsed.toString());
        return null;
      }
      const updated = result as GmailStatus;
      setData(updated);
      if (action === "disconnect") setDisconnectConsent(false);
      return updated;
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Gmail action was not completed");
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  function connect() {
    if (!data || !connectReady) return;
    const approvedLinks: GmailLink[] = mappings.map(item => ({
      email: item.email.trim(),
      thread_id: item.thread_id,
    }));
    void postAction("connect", {
      revision: data.revision,
      mailbox_email: mailboxEmail.trim(),
      links: approvedLinks,
      approval: approval.trim(),
      confirm_staff_only: true,
      policy: {
        start_hour: policyStart,
        end_hour: policyEnd,
        daily_cap: policyCap,
        approval: approval.trim(),
      },
    });
  }

  function startReplyReview(message: GmailMessage) {
    if (!canReply || !drafts[message.id]?.trim()) return;
    setReplyReview({ message, text: drafts[message.id] });
    setReplyConsent(false);
  }

  async function submitReviewedReply() {
    if (!replyReview || !replyConsent || !data || busyAction) return;
    const { message, text } = replyReview;
    let key = attemptKeys[message.id];
    if (!key) {
      if (!globalThis.crypto?.randomUUID) {
        setActionError("A secure attempt key could not be created in this browser. The reply was not sent.");
        return;
      }
      key = globalThis.crypto.randomUUID();
      setAttemptKeys(current => ({ ...current, [message.id]: key! }));
    }
    const updated = await postAction("reply", {
      message_id: message.id,
      text,
      key,
      confirm_send: true,
    });
    if (updated) {
      const matching = updated.attempts
        .filter(attempt => attempt.message_id === message.id)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
      const messageOutcome = outcome(matching?.status || "");
      if (messageOutcome === "accepted" || messageOutcome === "rejected") {
        setDrafts(current => ({ ...current, [message.id]: "" }));
        setAttemptKeys(current => {
          const next = { ...current };
          delete next[message.id];
          return next;
        });
      }
      setReplyReview(null);
      setReplyConsent(false);
    }
  }

  async function reconcile(attempt: GmailAttempt) {
    if (!data || busyAction || !attemptBlocks(attempt)) return;
    await postAction("reconcile", { attempt_id: attempt.id });
  }

  if (!preview) {
    return <section className="crm-gmail-panel crm-card" aria-labelledby="crm-gmail-title">
      <header className="crm-gmail-head">
        <div><span className="crm-eyebrow">Gmail · location workspace</span><h2 id="crm-gmail-title">Staff rehearsal</h2></div>
        <span className="crm-gmail-pill blocked">Blocked</span>
      </header>
      <div className="crm-gmail-body">
        <div className="crm-gmail-privacy"><strong>Customer email is not available here.</strong><p>This panel is restricted to isolated staff-only staging. Live Gmail access is blocked.</p></div>
      </div>
    </section>;
  }

  if (loading && !data && !loadError && !managerOnly) {
    return <section className="crm-gmail-panel crm-card" aria-label="Loading Gmail rehearsal">
      <div className="crm-gmail-skeleton crm-legacy-only"><i /><i /><i /></div>
      <div className="crm-gmail-body crm-approved-only"><Loader label="Loading Gmail" /></div>
    </section>;
  }

  if (managerOnly) {
    return <section className="crm-gmail-panel crm-card" aria-labelledby="crm-gmail-title">
      <header className="crm-gmail-head">
        <div><span className="crm-eyebrow">Gmail · location workspace</span><h2 id="crm-gmail-title">Staff rehearsal</h2></div>
        <span className="crm-gmail-pill">Manager access</span>
      </header>
      <div className="crm-gmail-body"><p className="crm-gmail-note">Only an authorized location manager can configure the mailbox or staff-to-thread mappings.</p></div>
    </section>;
  }

  return <section className="crm-gmail-panel crm-card" aria-labelledby="crm-gmail-title">
    <header className="crm-gmail-head">
      <div>
        <span className="crm-eyebrow">Isolated staging · location-scoped</span>
        <h2 id="crm-gmail-title">Gmail staff rehearsal</h2>
        <p>Review only the approved synthetic threads for this location. No campaigns, family inboxes, or guardian correspondence.</p>
      </div>
      <div className="crm-gmail-head-actions">
        {data && <span className={`crm-gmail-pill ${isConnected ? "connected" : ""}`}>{clean(data.state)}</span>}
        <button className="crm-btn quiet" type="button" disabled={loading || !!busyAction} onClick={() => void reload()}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </header>
    <div className="crm-gmail-body">
      {(loadError || actionError) && <p className="crm-gmail-error" role="alert">{loadError || actionError}</p>}
      {data && <>
        {!data.platform_ready && <div className="crm-gmail-note warning" role="status">
          <strong>Google authorization is not ready.</strong>
          <p>Platform setup is required before OAuth can begin. This is not a per-location configuration issue; no location SQL or environment changes are needed here.</p>
        </div>}

        <div className="crm-gmail-overview">
          <div><span className="crm-gmail-label">Mailbox</span><strong>{clean(data.mailbox, "Not connected")}</strong></div>
          <div><span className="crm-gmail-label">Mapped staff addresses</span><strong>{links.length}</strong></div>
          <div><span className="crm-gmail-label">Exact threads</span><strong>{safeThreads.length}</strong></div>
          <div><span className="crm-gmail-label">Connection state</span><strong>{clean(data.state)}</strong></div>
        </div>
        <div className="crm-gmail-diagnostics">
          <div><span className="crm-gmail-label">Callback URL</span><code>{clean(data.callback_url)}</code></div>
          {data.error && <p role="alert"><strong>Connection state error</strong>{data.error}</p>}
        </div>

        {canManage && <section className="crm-gmail-section" aria-labelledby="crm-gmail-config-title">
          <div className="crm-gmail-section-title">
            <div><span className="crm-gmail-step">MANAGER SETUP</span><h3 id="crm-gmail-config-title">{isConnected ? "Mailbox and staff links" : "Prepare the staff mailbox"}</h3></div>
            {isConnected && <span className="crm-gmail-label">Manager only</span>}
          </div>
          <p className="crm-gmail-subcopy">Use an expected staff mailbox and map each approved staff address to one exact synthetic CRM thread. Choose the readable thread label; no broad mailbox search is offered.</p>
          <div className="crm-gmail-form">
            <label htmlFor="crm-gmail-mailbox">Expected staff mailbox
              <input id="crm-gmail-mailbox" type="email" autoComplete="email" value={mailboxEmail || data.mailbox || ""} onChange={event => setMailboxEmail(event.target.value)} placeholder="staff@clubhouse.example" />
            </label>
            <div className="crm-gmail-map-list">
              {mappings.map((mapping, index) => <div className="crm-gmail-map-row" key={`map-${index}`}>
                <label htmlFor={`gmail-staff-${index}`}>Approved staff email
                  <input id={`gmail-staff-${index}`} type="email" autoComplete="off" value={mapping.email} onChange={event => updateMapping(index, "email", event.target.value)} placeholder="name@clubhouse.example" />
                </label>
                <label htmlFor={`gmail-thread-${index}`}>Exact synthetic thread
                  <select id={`gmail-thread-${index}`} value={mapping.thread_id} onChange={event => updateMapping(index, "thread_id", event.target.value)}>
                    <option value="">Choose a thread</option>
                    {safeThreads.map(thread => <option key={thread.id} value={thread.id}>{thread.label}</option>)}
                  </select>
                </label>
                <button className="crm-gmail-remove" type="button" aria-label={`Remove staff mapping ${index + 1}`} disabled={mappings.length <= 1 || !!busyAction} onClick={() => setMappings(current => current.filter((_, row) => row !== index))}>Remove</button>
              </div>)}
              <button className="crm-gmail-add" type="button" disabled={safeThreads.length === 0 || !!busyAction} onClick={() => setMappings(current => [...current, { email: "", thread_id: "" }])}>＋ Add staff mapping</button>
            </div>
            <label htmlFor="crm-gmail-approval">Manager approval reference
              <textarea id="crm-gmail-approval" maxLength={1000} value={approval} onChange={event => setApproval(event.target.value)} placeholder="Approver and approved staff contact policy" />
              <span className="crm-gmail-character-count">{approval.length}/1000 characters · required</span>
            </label>
            <div className="crm-gmail-policy-grid">
              <label htmlFor="crm-gmail-start-hour">Contact window starts · local hour (0–23)
                <input id="crm-gmail-start-hour" type="number" min="0" max="23" step="1" value={startHour} onChange={event => setStartHour(event.target.value)} />
              </label>
              <label htmlFor="crm-gmail-end-hour">Contact window ends · local hour (1–24)
                <input id="crm-gmail-end-hour" type="number" min="1" max="24" step="1" value={endHour} onChange={event => setEndHour(event.target.value)} />
              </label>
              <label htmlFor="crm-gmail-daily-cap">Daily shared staff contact-attempt cap (1–100)
                <input id="crm-gmail-daily-cap" type="number" min="1" max="100" step="1" value={dailyCap} onChange={event => setDailyCap(event.target.value)} />
              </label>
            </div>
            <p className="crm-gmail-policy-note">The contact window is enforced in both the facility’s local timezone and each recipient’s local timezone. The daily cap applies to shared staff contact attempts, not separately per sender or manager.</p>
          </div>
          <label className="crm-gmail-check"><input type="checkbox" checked={staffOnlyConsent} onChange={event => setStaffOnlyConsent(event.target.checked)} />
            I confirm every mapped address is an approved staff identity, each selection is the intended exact synthetic thread, and no family or guardian recipient is included.</label>
          <div className="crm-gmail-actions">
            <button className="crm-btn gold" type="button" disabled={!connectReady || !!busyAction} onClick={connect}>
              {busyAction === "connect" ? "Preparing authorization…" : "Authorize with Google"}
            </button>
            {!data.platform_ready && <span className="crm-gmail-inline-help">Disabled until platform OAuth setup is ready.</span>}
          </div>
        </section>}

        {!canManage && !isConnected && <p className="crm-gmail-note">Mailbox setup is awaiting an authorized location manager. Staff can review or reply only after the manager completes the staff-only connection.</p>}

        {isConnected && <div className="crm-gmail-toolbar">
          <div><strong>Bounded correspondence</strong><span> {data.messages.length} messages · {safeThreads.length} threads shown</span></div>
          <button className="crm-btn" type="button" disabled={!!busyAction} onClick={() => void postAction("sync", { revision: data.revision })}>
            {busyAction === "sync" ? "Syncing…" : "Sync mailbox"}
          </button>
        </div>}

        {hasUnresolved && <section className="crm-gmail-attempts" aria-labelledby="crm-gmail-attempts-title">
          <div className="crm-gmail-section-title">
            <div><span className="crm-gmail-step">DELIVERY EVIDENCE</span><h3 id="crm-gmail-attempts-title">Needs reconciliation</h3></div>
            <span className="crm-gmail-pill unknown">Replies blocked</span>
          </div>
          <p>Unknown or attempting sends block additional replies. Reconcile checks the existing attempt only; it never resends. Gmail acceptance does not mean delivered.</p>
          {unresolvedAttempts.map(attempt => <article className="crm-gmail-attempt-row" key={attempt.id}>
            <div><strong>Attempt {attempt.id}</strong><span>{clean(attempt.status)} · {formatTime(attempt.created_at)}</span></div>
            <button className="crm-btn" type="button" disabled={!!busyAction} onClick={() => void reconcile(attempt)}>{busyAction === "reconcile" ? "Checking…" : "Reconcile status"}</button>
          </article>)}
          {unresolvedMessages.filter(message => !unresolvedAttempts.some(attempt => attempt.message_id === message.id)).map(message => <article className="crm-gmail-attempt-row" key={`message-${message.id}`}>
            <div><strong>{message.subject}</strong><span>{clean(message.status)} · reconciliation attempt not reported</span></div>
          </article>)}
        </section>}

        {isConnected && <section className="crm-gmail-correspondence" aria-label="Approved Gmail threads">
          {safeThreads.length === 0 && <div className="crm-gmail-empty"><strong>No approved threads returned</strong><p>The server returned no synthetic CRM threads for this location.</p></div>}
          {safeThreads.map(thread => {
            const threadMessages = messagesByThread.get(thread.id) || [];
            const linked = links.filter(link => link.thread_id === thread.id);
            return <article className="crm-gmail-thread" key={thread.id}>
              <header className="crm-gmail-thread-head">
                <div><span className="crm-gmail-thread-tag">EXACT THREAD</span><h3>{thread.label}</h3></div>
                <div className="crm-gmail-thread-meta"><span>{threadMessages.length} shown</span>{linked.map(link => <span key={link.email}>{link.email}</span>)}</div>
              </header>
              {threadMessages.length === 0
                ? <p className="crm-gmail-thread-empty">No correspondence in this approved thread yet.</p>
                : threadMessages.map(message => <MessageCard
                  key={message.id}
                  message={message}
                  draft={drafts[message.id] || ""}
                  sending={busyAction === "reply"}
                  canReply={canReply}
                  onDraft={value => setDrafts(current => ({ ...current, [message.id]: value }))}
                  onReview={() => startReplyReview(message)}
                />)}
            </article>;
          })}
        </section>}

        {canManage && data.mailbox && <section className="crm-gmail-disconnect" aria-labelledby="crm-gmail-disconnect-title">
          <div><span className="crm-gmail-step">MAINTENANCE</span><h3 id="crm-gmail-disconnect-title">Disconnect mailbox</h3>
            <p>Disconnect stops only this location. Revoking Google access can also disconnect this same mailbox at other Clubhouse locations using this application. Existing messages and uncertain-send evidence are retained.</p></div>
          <label className="crm-gmail-check"><input type="checkbox" checked={disconnectConsent} onChange={event => setDisconnectConsent(event.target.checked)} />
            I understand local disconnect versus mailbox-wide Google revocation, and want to perform the selected action.</label>
          <button className="crm-btn warn" type="button" disabled={!disconnectConsent || !!busyAction} onClick={() => void postAction("disconnect", { revision: data.revision, confirm_disconnect: true })}>
            {busyAction === "disconnect" ? "Disconnecting…" : "Disconnect Gmail"}
          </button>
          <button className="crm-btn warn" type="button" disabled={!disconnectConsent || !!busyAction} onClick={() => void postAction("revoke", { revision: data.revision, confirm_disconnect: true })}>
            {busyAction === "revoke" ? "Revoking…" : "Disconnect and revoke Google access"}
          </button>
        </section>}

        <p className="crm-gmail-footnote">Status is reported from the server. “Accepted” means Gmail accepted the request for processing, not that it was delivered or read.</p>
      </>}
    </div>

    {replyReview && <div className="crm-gmail-review-backdrop" role="presentation">
      <section className="crm-gmail-review" role="dialog" aria-modal="true" aria-labelledby="crm-gmail-review-title">
        <span className="crm-gmail-step">FINAL SEND REVIEW</span>
        <h3 id="crm-gmail-review-title">Review real staff email</h3>
        <p className="crm-gmail-review-warning">This action sends a real email to a staff address. Check the recipient, private thread, and full message before confirming.</p>
        <dl>
          <dt>To</dt><dd>{replyReview.message.from}</dd>
          <dt>Thread</dt><dd>{threadById.get(replyReview.message.thread_id) || "Exact thread not reported"}</dd>
          <dt>Subject</dt><dd>{replyReview.message.subject}</dd>
          <dt>Reply body</dt><dd className="crm-gmail-review-body">{replyReview.text}</dd>
        </dl>
        <label className="crm-gmail-check"><input type="checkbox" checked={replyConsent} onChange={event => setReplyConsent(event.target.checked)} />
          I verified the staff recipient, private thread, and exact body above. Send this real staff email now.</label>
        <div className="crm-gmail-actions">
          <button className="crm-btn quiet" type="button" disabled={busyAction === "reply"} onClick={() => { setReplyReview(null); setReplyConsent(false); }}>Return to draft</button>
          <button className="crm-btn gold" type="button" disabled={!replyConsent || !!busyAction} onClick={() => void submitReviewedReply()}>
            {busyAction === "reply" ? "Submitting once…" : "Confirm and send"}
          </button>
        </div>
      </section>
    </div>}
  </section>;
}

function MessageCard({ message, draft, sending, canReply, onDraft, onReview }: {
  message: GmailMessage;
  draft: string;
  sending: boolean;
  canReply: boolean;
  onDraft: (value: string) => void;
  onReview: () => void;
}) {
  const incoming = statusKey(message.direction) === "inbound";
  const outcomeKind = outcome(message.status);
  return <article className={`crm-gmail-message ${incoming ? "inbound" : "outbound"}`}>
    <div className="crm-gmail-message-top">
      <div><span className="crm-gmail-message-direction">{incoming ? "INBOUND" : "OUTBOUND"}</span><strong>{message.from}</strong></div>
      <span className={`crm-gmail-outcome ${outcomeKind}`}>{clean(message.status)}</span>
    </div>
    <div className="crm-gmail-message-subject">{message.subject}</div>
    <p className="crm-gmail-message-text">{message.text}</p>
    <div className="crm-gmail-message-time">{formatTime(message.received_at)}</div>
    {incoming && <div className="crm-gmail-reply-box">
      <label htmlFor={`gmail-reply-${message.id}`}>Manual staff reply
        <textarea id={`gmail-reply-${message.id}`} value={draft} onChange={event => onDraft(event.target.value)} placeholder="Write a reply for this exact staff thread…" />
      </label>
      <div className="crm-gmail-reply-actions">
        <span>Real email · review required</span>
        <button className="crm-btn" type="button" disabled={!canReply || !draft.trim() || sending} onClick={onReview}>Review reply</button>
      </div>
    </div>}
  </article>;
}
