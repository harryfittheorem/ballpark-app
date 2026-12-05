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

const EMPTY_TEST_CHECKS: TestChecks = {
  charges: false, consent: false, restrictions: false, dedicated: false, callback: false,
};
const TERMINAL_ATTEMPTS = new Set(["delivered", "failed", "received"]);
const RECHECKABLE_ATTEMPTS = new Set(["unknown", "attempting"]);
const safeReleaseMessage = "Clubhouse is preparing this messaging update for your location. No provider changes were made. Please try again later or contact Clubhouse support.";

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
  const [reviewAction, setReviewAction] = useState<"enable" | "resume" | null>(null);
  const [recipientName, setRecipientName] = useState("");
  const [recipientEndpoint, setRecipientEndpoint] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [startHour, setStartHour] = useState("9");
  const [endHour, setEndHour] = useState("18");
  const [dailyCap, setDailyCap] = useState("3");
  const [numberSid, setNumberSid] = useState("");
  const [testChecks, setTestChecks] = useState<TestChecks>(EMPTY_TEST_CHECKS);
  const [enableReviewed, setEnableReviewed] = useState(false);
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
    setEnableReviewed(false);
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
    ? numberSid : availableNumbers.length === 1 ? availableNumbers[0].sid : "";
  const numberValid = channel === "email" || !!effectiveNumberSid;
  const testConfirmed = testChecks.charges && testChecks.consent && testChecks.restrictions &&
    (channel === "email" || (testChecks.dedicated && testChecks.callback));
  const activeMode = data?.mode === "test" || data?.mode === "live";
  const canPollReplies = connected && channel === "email" && activeMode && data?.connection_current === true && !isExpired(data);
  const selectedRecipient = data?.recipients?.find(recipient => recipient.thread_id === selectedThreadId);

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
        if (action === "enable") {
          // This new setup path can be awaiting release while the existing
          // channel still supports pause/off, tests and reconciliation.
          setActionError(result.error || safeReleaseMessage);
          await reload();
          return;
        }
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
        enable: channel === "sms" ? "Texting is enabled for this facility. Carrier eligibility and delivery are not verified." : "Email is enabled for this facility. Delivery is not verified.",
        resume: "Messaging is resumed.",
        reconcile: "Attempt status refreshed from the provider.",
        poll: "Reply check completed. Only replies returned by the messaging service are shown.",
      };
      setNotice(successCopy[action] || "Messaging status updated.");
      if (action === "test") {
        setShowTestForm(false);
        setTestChecks(EMPTY_TEST_CHECKS);
      }
      if (action === "enable" || action === "resume") {
        setReviewAction(null);
        setEnableReviewed(false);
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

  function beginReview(action: "enable" | "resume") {
    setReviewAction(action);
    setEnableReviewed(false);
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
      {!connected && <p>Connect this account before enabling messaging. Existing pause and off controls remain available.</p>}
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
      <p className="cc-messaging-context">Enable a channel when you are ready to communicate. This does not send a message or confirm carrier eligibility or delivery.</p>
      {(data.sender || data.expires_at || data.test_passed || data.policy) && <details className="cc-connection-details">
        <summary>Connection details</summary>
        <div className="cc-messaging-summary">
          <div><span>Sender</span><strong>{data.sender || "Not confirmed"}</strong></div>
          {data.test_passed && <div><span>Test history</span><strong>Test recorded</strong></div>}
          {data.expires_at && <div><span>Test access expires</span><strong>{new Date(data.expires_at).toLocaleString()}</strong></div>}
          {data.policy && <div><span>Contact limits</span><strong>{formatHour(data.policy.start_hour)}–{formatHour(data.policy.end_hour)} · {data.policy.daily_cap}/day</strong></div>}
        </div>
      </details>}

      {(data.mode === "off" || data.mode === "test") && <div className="cc-messaging-actions">
        <p>{!connected ? "Connect the facility account to continue." : channel === "sms" ? "Choose the facility number that will send texts." : "Google account consent is complete. Review and enable email for this location."}</p>
        {!reviewAction && <button className="cc-primary" type="button" disabled={busy || !connected} onClick={() => beginReview("enable")}>{channel === "sms" ? "Enable texting" : "Enable email"}</button>}
        {data.mode === "off" && <button className="cc-subtle" type="button" disabled={busy || !connected} onClick={() => setShowTestForm(current => !current)}>
          {showTestForm ? "Hide optional test" : "Optional: send yourself a test"}
        </button>}
      </div>}

      {(data.mode === "off" || data.mode === "test" || data.mode === "paused") && channel === "sms" && <label className="cc-select-label cc-sms-number">Facility SMS number
        <select disabled={busy || !availableNumbers.length} value={effectiveNumberSid} onChange={event => { setNumberSid(event.target.value); setEnableReviewed(false); }}>
          <option value="">Choose a number</option>
          {availableNumbers.map(number => <option key={number.sid} value={number.sid}>{number.phone}</option>)}
        </select>
      </label>}

      {reviewAction && data.mode !== "live" && <div className="cc-messaging-panel">
        <div className="cc-impact">
          <strong>Review before {reviewAction === "enable" ? (channel === "sms" ? "enabling texting" : "enabling email") : "resuming messaging"}</strong>
          {channel === "sms"
            ? <p>Texts and replies will use {availableNumbers.find(number => number.sid === effectiveNumberSid)?.phone || "the selected number"}. Replies may stop reaching GoHighLevel (GHL). Voice routes are unchanged. Message charges may apply; send only to people who consent and follow provider and carrier restrictions.</p>
            : <p>Email will be available for this facility after your Google account consent. Sending can incur normal provider charges; send only to people who consent and follow applicable restrictions.</p>}
          <span>Contact limits: {formatHour(data.policy?.start_hour ?? 9)}–{formatHour(data.policy?.end_hour ?? 18)} facility/recipient local time · {data.policy?.daily_cap ?? 3}/day. Existing limits stay unchanged.</span>
        </div>
        <div className="cc-checklist">
          <label><input disabled={busy} type="checkbox" checked={enableReviewed} onChange={event => setEnableReviewed(event.target.checked)} />
            I reviewed this change and accept applicable message charges, have recipient consent, and will follow provider restrictions{channel === "sms" ? "; I understand replies may stop reaching GHL and voice routes are unchanged" : ""}.</label>
        </div>
        <div className="cc-actions">
          <button className="cc-primary" type="button" disabled={busy || !connected || !enableReviewed || (channel === "sms" && !effectiveNumberSid)} onClick={() => void mutate("enable", {
            ...(channel === "sms" ? { number_sid: effectiveNumberSid } : {}),
            confirm_enable: true, confirm_live: true, confirm_charges: true, confirm_consent: true,
            confirm_restrictions: true, confirm_dedicated: true, confirm_sms_callback: true,
          })}>{busy ? "Enabling…" : reviewAction === "enable" ? (channel === "sms" ? "Confirm and enable texting" : "Confirm and enable email") : "Confirm and resume"}</button>
          <button className="cc-subtle" type="button" disabled={busy} onClick={() => { setReviewAction(null); setEnableReviewed(false); }}>Cancel</button>
        </div>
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

      {data.mode === "live" && <div className="cc-messaging-actions">
        <p>{channel === "sms" ? "Texting is enabled for this facility." : "Email is enabled for this facility."} Carrier eligibility and delivery are not verified by this status.</p>
        <button className="cc-primary" type="button" onClick={() => { const target = new URL(window.location.href); target.searchParams.set("view", "inbox"); window.location.assign(target.pathname + target.search); }}>Open Conversations</button>
      </div>}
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

      {data.mode === "paused" && <div className="cc-messaging-actions">
        <p>Messaging is paused for this facility. Review the channel impact before resuming.</p>
        <button className="cc-primary" type="button" disabled={busy || !connected} onClick={() => beginReview("resume")}>Review and resume</button>
        <button className="cc-subtle" type="button" disabled={busy} onClick={()=>void mutate("off")}>Turn off messaging</button>
      </div>}

      {data.attempts.length > 0 && <details className="cc-attempt-history">
        <summary>Recent message attempts</summary>
        <div className="cc-attempts">
          <ul>{data.attempts.slice(0, 8).map(attempt => <li key={attempt.id}>
            <div><span className={`cc-attempt-status ${attempt.status.toLowerCase()}`}>{statusLabel(attempt.status)}</span><small>{new Date(attempt.created_at).toLocaleString()}</small></div>
            {RECHECKABLE_ATTEMPTS.has(attempt.status.toLowerCase()) && <button className="cc-messaging-link" type="button" disabled={busy} onClick={() => void mutate("reconcile", {}, { reconcileKey: attempt.id })}>Recheck status</button>}
          </li>)}</ul>
          {channel === "email" && <p>“Accepted” means the provider accepted the request; it does not confirm inbox delivery.</p>}
        </div>
      </details>}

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
