"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Channel = "sms" | "email";
type NumberOption = { sid: string; phone: string; sms: boolean };
type Recipient = { endpoint: string; thread_id: string; thread_revision: number };
type Attempt = { id: string; status: string; thread_id: string; mode: string; created_at: string };
type Policy = { start_hour: number; end_hour: number; daily_cap: number };
type MessagingData = {
  mode: "off" | "test" | "live" | "paused";
  resume_mode?: "test" | "live" | null;
  revision: number;
  sender?: string | null;
  expires_at?: string | null;
  policy: Policy;
  connection_current: boolean;
  test_passed: boolean;
  recipients: Recipient[];
  attempts: Attempt[];
};
type ErrorPayload = { error?: string; code?: string };
type Props = {
  locationId: string;
  channel: Channel;
  numbers?: NumberOption[];
  connected: boolean;
};
type TestChecks = {
  charges: boolean;
  consent: boolean;
  restrictions: boolean;
  dedicated: boolean;
  callback: boolean;
};
type ReviewChecks = { live: boolean; consent: boolean; restrictions: boolean };

const EMPTY_TEST_CHECKS: TestChecks = {
  charges: false, consent: false, restrictions: false, dedicated: false, callback: false,
};
const EMPTY_REVIEW_CHECKS: ReviewChecks = { live: false, consent: false, restrictions: false };
const TERMINAL_ATTEMPTS = new Set(["delivered", "failed", "received"]);
const RECHECKABLE_ATTEMPTS = new Set(["unknown", "attempting"]);
const safeReleaseMessage = "Messaging controls are not available for this location yet.";

function statusLabel(value: string) {
  const status = value.toLowerCase();
  if (status === "accepted") return "Accepted by provider";
  if (status === "delivered") return "Delivered";
  if (status === "attempting") return "Attempting";
  if (status === "queued") return "Queued";
  if (status === "failed") return "Failed";
  if (status === "unknown") return "Unknown";
  if (status === "received") return "Reply received";
  return value || "Status unavailable";
}

function validEndpoint(channel: Channel, value: string) {
  const endpoint = value.trim();
  return channel === "email"
    ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(endpoint)
    : /^\+?[0-9][0-9\s().-]{6,19}$/.test(endpoint);
}

function formatHour(hour?: number) {
  if (hour === undefined || !Number.isFinite(hour)) return "—";
  return `${String(hour).padStart(2, "0")}:00`;
}

function isExpired(data: MessagingData | null) {
  if (!data?.expires_at) return false;
  const expiry = Date.parse(data.expires_at);
  return !Number.isFinite(expiry) || expiry <= Date.now();
}

export default function CRMChannelMessaging({ locationId, channel, numbers = [], connected }: Props) {
  const [data, setData] = useState<MessagingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [releaseUnavailable, setReleaseUnavailable] = useState(false);
  const [showTestForm, setShowTestForm] = useState(false);
  const [reviewAction, setReviewAction] = useState<"activate" | "resume" | null>(null);
  const [recipientName, setRecipientName] = useState("");
  const [recipientEndpoint, setRecipientEndpoint] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [startHour, setStartHour] = useState("9");
  const [endHour, setEndHour] = useState("18");
  const [dailyCap, setDailyCap] = useState("3");
  const [numberSid, setNumberSid] = useState("");
  const [testChecks, setTestChecks] = useState<TestChecks>(EMPTY_TEST_CHECKS);
  const [reviewChecks, setReviewChecks] = useState<ReviewChecks>(EMPTY_REVIEW_CHECKS);
  const [composeText, setComposeText] = useState("");
  const [composeSubject, setComposeSubject] = useState("");
  const [selectedThreadId, setSelectedThreadId] = useState("");
  const generation = useRef(0);
  const readSequence = useRef(0);
  const sendKeys = useRef(new Map<string, string>());

  const endpoint = useMemo(
    () => `/api/crm/messaging?location_id=${encodeURIComponent(locationId)}&channel=${channel}`,
    [locationId, channel],
  );
  const availableNumbers = useMemo(() => numbers.filter(number => number.sms), [numbers]);

  const reload = useCallback(async (): Promise<MessagingData | null> => {
    if (!locationId) return null;
    const identity = generation.current;
    const sequence = ++readSequence.current;
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(endpoint, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const result = await response.json().catch(() => ({})) as MessagingData & ErrorPayload;
      if (identity !== generation.current || sequence !== readSequence.current) return null;
      if (!response.ok && result.code === "CHANNEL_RELEASE_REQUIRED") {
        setData(null);
        setReleaseUnavailable(true);
        setLoadError("");
        return null;
      }
      if (!response.ok) throw new Error(result.error || "Messaging status could not be loaded.");
      setReleaseUnavailable(false);
      setData(result);
      setSelectedThreadId(current => result.recipients?.some(recipient => recipient.thread_id === current)
        ? current : result.recipients?.[0]?.thread_id || "");
      return result;
    } catch (error) {
      if (identity !== generation.current || sequence !== readSequence.current) return null;
      setLoadError(error instanceof Error ? error.message : "Messaging status could not be loaded.");
      return null;
    } finally {
      if (identity === generation.current && sequence === readSequence.current) setLoading(false);
    }
  }, [endpoint, locationId]);

  useEffect(() => {
    generation.current++;
    readSequence.current++;
    sendKeys.current.clear();
    setData(null);
    setLoading(connected);
    setBusy(false);
    setLoadError("");
    setActionError("");
    setNotice("");
    setReleaseUnavailable(false);
    setShowTestForm(false);
    setReviewAction(null);
    setRecipientName("");
    setRecipientEndpoint("");
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    setStartHour("9");
    setEndHour("18");
    setDailyCap("3");
    setNumberSid("");
    setTestChecks(EMPTY_TEST_CHECKS);
    setReviewChecks(EMPTY_REVIEW_CHECKS);
    setComposeText("");
    setComposeSubject("");
    setSelectedThreadId("");
    void reload();
    return () => {
      generation.current++;
      readSequence.current++;
    };
  }, [connected, locationId, channel, reload]);

  const policyValid = startHour.trim() !== "" && endHour.trim() !== "" && dailyCap.trim() !== "" &&
    Number.isInteger(Number(startHour)) && Number(startHour) >= 0 && Number(startHour) <= 23 &&
    Number.isInteger(Number(endHour)) && Number(endHour) > Number(startHour) && Number(endHour) <= 24 &&
    Number.isInteger(Number(dailyCap)) && Number(dailyCap) >= 1 && Number(dailyCap) <= 5;
  const recipientValid = recipientName.trim().length > 0 && validEndpoint(channel, recipientEndpoint) && timezone.trim().length > 0;
  const effectiveNumberSid = availableNumbers.some(number => number.sid === numberSid)
    ? numberSid : availableNumbers[0]?.sid || "";
  const numberValid = channel === "email" || !!effectiveNumberSid;
  const testConfirmed = testChecks.charges && testChecks.consent && testChecks.restrictions &&
    (channel === "email" || (testChecks.dedicated && testChecks.callback));
  const hasCurrentTest = connected && data?.test_passed === true && data.connection_current === true;
  const activeMode = data?.mode === "test" || data?.mode === "live";
  const canPollReplies = connected && channel === "email" && activeMode && data?.connection_current === true && !isExpired(data);
  const selectedRecipient = data?.recipients?.find(recipient => recipient.thread_id === selectedThreadId);
  const policy = data?.policy;

  async function mutate(
    action: string,
    payload: Record<string, unknown> = {},
    options: { reusePayload?: string; reconcileKey?: string } = {},
  ) {
    if (!data || busy || releaseUnavailable) return;
    const identity = generation.current;
    let key = options.reconcileKey || "";
    if (!key && options.reusePayload) {
      key = sendKeys.current.get(options.reusePayload) || crypto.randomUUID();
      sendKeys.current.set(options.reusePayload, key);
    }
    if (!key) key = crypto.randomUUID();
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ action, key, revision: data.revision, ...payload }),
      });
      const result = await response.json().catch(() => ({})) as ErrorPayload;
      if (identity !== generation.current) return;
      if (!response.ok && result.code === "CHANNEL_RELEASE_REQUIRED") {
        setData(null);
        setReleaseUnavailable(true);
        setActionError(safeReleaseMessage);
        return;
      }
      if (!response.ok) throw new Error(result.error || "That messaging change was not saved.");
      const successCopy: Record<string, string> = {
        test: "Test messaging is enabled. No message was sent by enabling the test.",
        send: "Message request submitted. Check the attempt status below; provider acceptance is not delivery.",
        off: "Testing is turned off. Existing provider-accepted messages cannot be recalled.",
        pause: "Messaging is paused independently. Existing provider-accepted messages cannot be recalled.",
        activate: "Customer messaging is enabled. This does not send drafts, release old queues, or enable workflows.",
        resume: "Messaging is resumed. This does not send drafts, release old queues, or enable workflows.",
        reconcile: "Attempt status refreshed from the provider.",
        poll: "Reply check completed. Only replies returned by the messaging service are shown.",
      };
      setNotice(successCopy[action] || "Messaging status updated.");
      if (action === "test") {
        setShowTestForm(false);
        setTestChecks(EMPTY_TEST_CHECKS);
      }
      if (action === "activate" || action === "resume") {
        setReviewAction(null);
        setReviewChecks(EMPTY_REVIEW_CHECKS);
      }
      const refreshed = await reload();
      if (options.reusePayload && payload.thread_id) {
        const latest = refreshed?.attempts
          ?.filter(attempt => attempt.thread_id === payload.thread_id)
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
        if (latest && TERMINAL_ATTEMPTS.has(latest.status.toLowerCase())) {
          sendKeys.current.delete(options.reusePayload);
        }
      }
    } catch (error) {
      if (identity === generation.current) {
        setActionError(error instanceof Error ? error.message : "That messaging change was not saved.");
        // A policy/revision conflict is not a missing release. Keep pause/off
        // and reconciliation available, using the latest channel revision.
        await reload();
      }
    } finally {
      if (identity === generation.current) setBusy(false);
    }
  }

  function beginReview(action: "activate" | "resume") {
    setReviewAction(action);
    setReviewChecks(EMPTY_REVIEW_CHECKS);
  }

  function sendMessage() {
    if (!data || !selectedRecipient || !composeText.trim()) return;
    const payload: Record<string, unknown> = {
      thread_id: selectedRecipient.thread_id,
      thread_revision: selectedRecipient.thread_revision,
      text: composeText.trim(),
      confirm_send: true,
    };
    if (channel === "email") payload.subject = composeSubject.trim();
    const cacheKey = JSON.stringify(payload);
    void mutate("send", payload, { reusePayload: cacheKey });
  }

  return <div className="cc-messaging" aria-label={`${channel === "sms" ? "Text" : "Email"} messaging controls`}>
    {!connected && <p>Connect this account before enabling tests. Existing evidence and pause/off controls remain available.</p>}
    <div className="cc-messaging-head">
      <div>
        <span className="cc-kicker">MESSAGING</span>
        <strong>{channel === "sms" ? "Text messaging" : "Email messaging"}</strong>
      </div>
      {data && !releaseUnavailable && <span className={`cc-mode-badge ${data.mode}`}>{data.mode}</span>}
      {data && !releaseUnavailable && <button type="button" className="cc-messaging-link" disabled={busy || loading} onClick={() => void reload()}>Refresh</button>}
    </div>

    {loading && !data && !releaseUnavailable && <div className="cc-messaging-skeleton" aria-label="Loading messaging status"><i /><i /></div>}
    {releaseUnavailable && <div className="cc-note cc-messaging-note"><strong>Messaging is not released here.</strong><p>{safeReleaseMessage} This screen does not indicate sending readiness.</p></div>}
    {loadError && <div className="cc-alert" role="alert"><span>{loadError}</span><button type="button" disabled={busy} onClick={() => void reload()}>Retry</button></div>}
    {actionError && <p className="cc-alert" role="alert">{actionError}</p>}
    {notice && <p className="cc-success" role="status">{notice}</p>}

    {data && !releaseUnavailable && <>
      <p className="cc-messaging-context">
        Connection status is not sending readiness. Tests require current sent/delivery evidence and a received reply—not a connection badge.
      </p>
      <div className="cc-messaging-summary">
        <div><span>Sender</span><strong>{data.sender || "Not confirmed"}</strong></div>
        <div><span>Connection</span><strong>{data.connection_current ? "Current" : "Needs a current check"}</strong></div>
        <div><span>Test evidence</span><strong>{data.test_passed ? "Passed" : "Not passed"}</strong></div>
        {data.expires_at && <div><span>Test access expires</span><strong>{new Date(data.expires_at).toLocaleString()}</strong></div>}
      </div>

      {data.mode === "off" && <div className="cc-messaging-actions">
        <p>Start with one message to yourself or a staff member. Enabling test mode does not send anything.</p>
        <button className="cc-primary" type="button" disabled={busy || !connected} onClick={() => setShowTestForm(current => !current)}>
          {showTestForm ? "Close test setup" : "Test connection"}
        </button>
      </div>}

      {showTestForm && data.mode === "off" && <div className="cc-messaging-panel">
        <div className="cc-impact">
          <strong>Before enabling a test</strong>
          <p>Tests send real messages and may incur normal charges. Twilio trial recipients, A2P registration and toll-free restrictions vary. Gmail consent, test audience and app-verification requirements vary. Enabling the test itself never sends a message.</p>
          {channel === "sms" && <p>Using the dedicated SMS sender may affect this number’s SMS sender/callback configuration. This approval does not change voice routing.</p>}
        </div>
        <div className="cc-fields cc-messaging-fields">
          <label>Your name<input disabled={busy} value={recipientName} onChange={event => setRecipientName(event.target.value)} autoComplete="name" /></label>
          <label>{channel === "sms" ? "Your or staff phone" : "Your or staff email"}<input disabled={busy} type={channel === "email" ? "email" : "tel"} value={recipientEndpoint} onChange={event => setRecipientEndpoint(event.target.value)} placeholder={channel === "sms" ? "+1 415 555 0184" : "staff@facility.example"} /></label>
          <label>Recipient time zone<input disabled={busy} value={timezone} onChange={event => setTimezone(event.target.value)} /></label>
          {channel === "sms" && <label>Available SMS number<select disabled={busy || !availableNumbers.length} value={effectiveNumberSid} onChange={event => setNumberSid(event.target.value)}>
            {availableNumbers.length ? availableNumbers.map(number => <option key={number.sid} value={number.sid}>{number.phone}</option>) : <option value="">No SMS number available</option>}
          </select></label>}
          <label>Contact window starts<input disabled={busy} type="number" min="0" max="23" value={startHour} onChange={event => setStartHour(event.target.value)} /></label>
          <label>Contact window ends<input disabled={busy} type="number" min="1" max="24" value={endHour} onChange={event => setEndHour(event.target.value)} /></label>
          <label>Daily cap (maximum 5)<input disabled={busy} type="number" min="1" max="5" value={dailyCap} onChange={event => setDailyCap(event.target.value)} /></label>
        </div>
        <div className="cc-checklist">
          <label><input disabled={busy} type="checkbox" checked={testChecks.charges} onChange={event => setTestChecks(current => ({ ...current, charges: event.target.checked }))} />I understand a real test may incur normal message charges.</label>
          <label><input disabled={busy} type="checkbox" checked={testChecks.consent} onChange={event => setTestChecks(current => ({ ...current, consent: event.target.checked }))} />This is my or a staff member’s address, and they consent to receive the test.</label>
          <label><input disabled={busy} type="checkbox" checked={testChecks.restrictions} onChange={event => setTestChecks(current => ({ ...current, restrictions: event.target.checked }))} />I reviewed the provider restrictions described above; requirements vary by account and recipient.</label>
          {channel === "sms" && <>
            <label><input disabled={busy} type="checkbox" checked={testChecks.dedicated} onChange={event => setTestChecks(current => ({ ...current, dedicated: event.target.checked }))} />I understand the dedicated sender may affect SMS sender configuration, not voice routing.</label>
            <label><input disabled={busy} type="checkbox" checked={testChecks.callback} onChange={event => setTestChecks(current => ({ ...current, callback: event.target.checked }))} />I approve the dedicated SMS callback impact; this does not change voice routes.</label>
          </>}
        </div>
        <div className="cc-actions">
          <button className="cc-primary" type="button" disabled={busy || !recipientValid || !policyValid || !numberValid || !testConfirmed} onClick={() => void mutate("test", {
            recipients: [{ name: recipientName.trim(), endpoint: recipientEndpoint.trim(), timezone: timezone.trim() }],
            policy: { start_hour: Number(startHour), end_hour: Number(endHour), daily_cap: Number(dailyCap) },
            ...(channel === "sms" ? { number_sid: effectiveNumberSid } : {}),
            confirm_charges: true, confirm_consent: true, confirm_restrictions: true,
            ...(channel === "sms" ? { confirm_dedicated: true, confirm_sms_callback: true } : {}),
          })}>{busy ? "Enabling test…" : "Enable test mode"}</button>
          <button className="cc-subtle" type="button" disabled={busy} onClick={() => { setShowTestForm(false); setTestChecks(EMPTY_TEST_CHECKS); }}>Cancel</button>
        </div>
      </div>}

      {data.mode === "live" && <p>Customer messaging is enabled. Create and review new messages in Conversations. Staff test recipients are not a customer audience.</p>}
      {data.mode === "test" && <>
        {isExpired(data) && <p className="cc-alert" role="status">Test access has expired. Refresh or restart testing before sending or checking for replies.</p>}
        {channel === "email" && <p className="cc-help">Google acceptance is not inbox delivery. Reply checks only show replies returned by the mail service.</p>}
        <div className="cc-message-compose">
          <div className="cc-section-intro"><h3>{data.mode === "test" ? "Send a test message" : "Compose a message"}</h3><p>Nothing sends until you choose Send below. Provider acceptance does not guarantee delivery.</p></div>
          {data.recipients.length > 0 ? <>
            <label className="cc-select-label">Recipient
              <select disabled={busy} value={selectedThreadId} onChange={event => setSelectedThreadId(event.target.value)}>
                {data.recipients.map((recipient, index) => <option key={`${recipient.thread_id}-${index}`} value={recipient.thread_id}>{recipient.endpoint}</option>)}
              </select>
            </label>
            {channel === "email" && <label className="cc-message-label">Subject<input disabled={busy} value={composeSubject} onChange={event => setComposeSubject(event.target.value)} maxLength={160} /></label>}
            <label className="cc-message-label">Message<textarea disabled={busy} value={composeText} onChange={event => setComposeText(event.target.value)} rows={3} maxLength={1000} /></label>
            <button className="cc-primary" type="button" disabled={busy || !connected || !data.connection_current || !selectedRecipient || !composeText.trim() || (channel === "email" && !composeSubject.trim()) || isExpired(data)} onClick={sendMessage}>
              {busy ? "Submitting…" : channel === "sms" ? "Send test SMS" : "Send test email"}
            </button>
          </> : <p className="cc-note">No test recipient is available. Configure one in Test connection before composing.</p>}
        </div>
      </>}

      {data.mode === "test" && hasCurrentTest && <div className="cc-messaging-actions">
        <p>Current sent/delivery evidence and a received reply are required before customer messaging can be enabled.</p>
        <button className="cc-primary" type="button" disabled={busy || isExpired(data)} onClick={() => beginReview("activate")}>Enable customer messaging</button>
      </div>}

      {data.mode === "paused" && <div className="cc-messaging-actions">
        <p>Messaging is paused. {data.resume_mode === "test" ? "Turn off testing, then start a new bounded test." : "Review sender, policy and consent before resuming."}</p>
        {data.resume_mode !== "test" && <button className="cc-primary" type="button" disabled={busy} onClick={() => beginReview("resume")}>Review and resume</button>}
        <button className="cc-subtle" type="button" disabled={busy} onClick={()=>void mutate("off")}>Turn off messaging</button>
      </div>}

      {reviewAction && <div className="cc-messaging-panel">
        <div className="cc-impact">
          <strong>Review before {reviewAction === "activate" ? "enabling customer messaging" : "resuming messaging"}</strong>
          <p>Enabling or resuming does not send drafts, release old queues, enable workflows, or recall messages already accepted by a provider.</p>
          <span>Sender: {data.sender || "Not confirmed"} · Window: {formatHour(policy?.start_hour)}–{formatHour(policy?.end_hour)} · Daily cap: {policy?.daily_cap ?? "—"}</span>
        </div>
        <div className="cc-checklist">
          <label><input disabled={busy} type="checkbox" checked={reviewChecks.live} onChange={event => setReviewChecks(current => ({ ...current, live: event.target.checked }))} />I reviewed the sender and policy and intend to enable customer messaging.</label>
          <label><input disabled={busy} type="checkbox" checked={reviewChecks.consent} onChange={event => setReviewChecks(current => ({ ...current, consent: event.target.checked }))} />I have valid recipient consent and will honor contact preferences.</label>
          <label><input disabled={busy} type="checkbox" checked={reviewChecks.restrictions} onChange={event => setReviewChecks(current => ({ ...current, restrictions: event.target.checked }))} />I reviewed the current provider restrictions for this account and audience.</label>
        </div>
        <div className="cc-actions">
          <button className="cc-primary" type="button" disabled={busy || !hasCurrentTest || isExpired(data) || !reviewChecks.live || !reviewChecks.consent || !reviewChecks.restrictions} onClick={() => void mutate(reviewAction, {
            confirm_live: true, confirm_consent: true, confirm_restrictions: true,
          })}>{busy ? "Saving…" : reviewAction === "activate" ? "Confirm and enable" : "Confirm and resume"}</button>
          <button className="cc-subtle" type="button" disabled={busy} onClick={() => { setReviewAction(null); setReviewChecks(EMPTY_REVIEW_CHECKS); }}>Cancel</button>
        </div>
      </div>}

      {data.attempts.length > 0 && <div className="cc-attempts">
        <strong>Recent message attempts</strong>
        <ul>{data.attempts.slice(0, 8).map(attempt => <li key={attempt.id}>
          <div><span className={`cc-attempt-status ${attempt.status.toLowerCase()}`}>{statusLabel(attempt.status)}</span><small>{new Date(attempt.created_at).toLocaleString()}</small></div>
          {RECHECKABLE_ATTEMPTS.has(attempt.status.toLowerCase()) && <button className="cc-messaging-link" type="button" disabled={busy} onClick={() => void mutate("reconcile", {}, { reconcileKey: attempt.id })}>Recheck status</button>}
        </li>)}</ul>
        {channel === "email" && <p>“Accepted” means the provider accepted the request; it does not confirm inbox delivery.</p>}
      </div>}

      {data.mode === "test" && <div className="cc-messaging-actions cc-messaging-management">
        <button className="cc-subtle" type="button" disabled={busy} onClick={() => void mutate("off")}>Turn off testing</button>
        <button className="cc-subtle" type="button" disabled={busy} onClick={() => void mutate("pause")}>Pause messaging</button>
      </div>}
      {data.mode === "live" && <div className="cc-messaging-actions cc-messaging-management">
        <button className="cc-subtle" type="button" disabled={busy} onClick={() => void mutate("pause")}>Pause messaging</button>
      </div>}

      {canPollReplies && <div className="cc-messaging-actions cc-messaging-replies">
        <p>Check for replies to current test/live threads. No mailbox contents are shown outside returned replies.</p>
        <button className="cc-subtle" type="button" disabled={busy} onClick={() => void mutate("poll")}>{busy ? "Checking…" : "Check for replies"}</button>
      </div>}
    </>}
  </div>;
}
