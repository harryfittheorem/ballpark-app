"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GmailStatus } from "@/lib/crm/gmail-types";
import CRMChannelMessaging from "./CRMChannelMessaging";
import "./customer-channels.css";

type Props = { locationId: string; preview: boolean };
type Readiness = { ready: boolean; encryption?: boolean; database?: boolean; oauth?: boolean; blockers?: string[] };
type StatusWithSetup = GmailStatus & { setup_ready?: boolean; authorization_url?: string; readiness?: Readiness; storage_ready?: boolean };
type ErrorPayload = { error?: string };
type Action = "connect" | "disconnect" | "revoke";
const normalized = (value?: string) => (value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
const connectedStates = ["connected", "authorized", "active"];

function safeReadinessCopy(readiness?: Readiness) {
  if (!readiness || readiness.ready) return [];
  const copy: string[] = [];
  if (readiness.encryption === false) copy.push("Secure credential storage is not ready.");
  if (readiness.database === false) copy.push("Facility connection storage is not ready.");
  if (readiness.oauth === false) copy.push("Clubhouse’s Google connection is not ready. Ask Clubhouse support to finish platform setup; you do not need to configure Google credentials.");
  const knownBlockers: Record<string, string> = {
    encryption: "Secure credential storage is not ready.",
    database: "Facility connection storage is not ready.",
    oauth: "Clubhouse’s Google connection is not ready. Ask Clubhouse support to finish platform setup; you do not need to configure Google credentials.",
  };
  for (const blocker of readiness.blockers || []) {
    const normalizedBlocker = blocker.toLowerCase().replace(/[^a-z]/g, "");
    const match = Object.keys(knownBlockers).find(key => normalizedBlocker.includes(key));
    if (match) copy.push(knownBlockers[match]);
  }
  return [...new Set(copy.length ? copy : ["A required Clubhouse connection check is not ready."])];
}

function gmailStatus(data: StatusWithSetup | null, preview: boolean) {
  if (!data || !connectedStates.includes(normalized(data.state))) {
    if (["error", "authorization_error", "authorization_required", "requires_reauthorization", "reauthorize_required"].includes(normalized(data?.state))) return { label: "Needs attention", tone: "warning" };
    return { label: "Not connected", tone: "quiet" };
  }
  return { label: preview ? "Account connected · staff-only" : "Account connected", tone: "info" };
}

export default function CRMCustomerGmail({ locationId, preview }: Props) {
  const [data, setData] = useState<StatusWithSetup | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [mailboxEmail, setMailboxEmail] = useState("");
  const [startHour, setStartHour] = useState("9");
  const [endHour, setEndHour] = useState("18");
  const [dailyCap, setDailyCap] = useState("3");
  const [consent, setConsent] = useState(false);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [disconnectApproved, setDisconnectApproved] = useState(false);
  const [pendingDisconnect, setPendingDisconnect] = useState<"disconnect" | "revoke">("disconnect");
  const [showConnect, setShowConnect] = useState(false);
  const generation = useRef(0);
  const readSequence = useRef(0);
  const [authorizationFailed, setAuthorizationFailed] = useState(false);

  const endpoint = useMemo(() => `/api/crm/gmail?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}&customer=1`, [locationId, preview]);
  const reload = useCallback(async () => {
    if (!locationId) return;
    const identity = generation.current;
    const request = ++readSequence.current;
    setLoading(true); setLoadError("");
    try {
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const result = await response.json() as StatusWithSetup & ErrorPayload;
      if (identity !== generation.current || request !== readSequence.current) return;
      if (!response.ok) throw new Error(result.error || "Gmail connection details could not be loaded.");
      setData(result);
      setMailboxEmail(current => current || result.mailbox || "");
      if (result.policy) {
        setStartHour(String(result.policy.start_hour));
        setEndHour(String(result.policy.end_hour));
        setDailyCap(String(result.policy.daily_cap));
      }
      if (["authorization_error", "authorization_required", "requires_reauthorization", "reauthorize_required"].includes(normalized(result.state))) setShowConnect(true);
    } catch (error) {
      if (identity !== generation.current || request !== readSequence.current) return;
      setLoadError(error instanceof Error ? error.message : "Gmail connection details could not be loaded.");
    } finally { if (identity === generation.current && request === readSequence.current) setLoading(false); }
  }, [endpoint, locationId, preview]);
  useEffect(() => {
    generation.current++;
    setData(null); setLoading(true); setLoadError(""); setActionError(""); setNotice(""); setBusy(false);
    setMailboxEmail(""); setStartHour("9"); setEndHour("18"); setDailyCap("3"); setConsent(false);
    setShowDisconnectConfirm(false); setDisconnectApproved(false); setPendingDisconnect("disconnect"); setShowConnect(false);
    const callbackParams = new URLSearchParams(window.location.search);
    const callbackResult = callbackParams.get("gmail");
    const callbackError = callbackParams.get("error");
    const callbackText = normalized(callbackResult || callbackError || "");
    const cancelled = ["cancelled", "authorization_cancelled", "access_denied"].includes(callbackText);
    const failed = cancelled || !!callbackError || ["authorization_failed", "authorization_error", "error", "failed"].includes(callbackText);
    setAuthorizationFailed(failed);
    if (failed) {
      setShowConnect(true);
      setNotice(cancelled
        ? "Google sign-in was cancelled. No new mailbox authorization was saved; check current status below."
        : "Google could not complete the connection. No new mailbox authorization was saved; review setup and current status below.");
    }
    void reload();
    return () => { generation.current++; };
  }, [reload]);
  function clearFeedback() {
    setActionError(""); setNotice(""); setAuthorizationFailed(false);
    const url=new URL(window.location.href);
    url.searchParams.delete("gmail"); url.searchParams.delete("error");
    window.history.replaceState(window.history.state,"",url);
  }

  const isConnected = connectedStates.includes(normalized(data?.state));
  const needsAttention = ["error", "authorization_error", "authorization_required", "requires_reauthorization", "reauthorize_required"].includes(normalized(data?.state));
  const status = gmailStatus(data, preview);
  const validPolicy = Number.isInteger(Number(startHour)) && Number(startHour) >= 0 && Number(startHour) < 24 &&
    Number.isInteger(Number(endHour)) && Number(endHour) > Number(startHour) && Number(endHour) <= 24 &&
    Number.isInteger(Number(dailyCap)) && Number(dailyCap) >= 1 && Number(dailyCap) <= 100;
  const mailboxValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailboxEmail.trim());
  const setupReady = data?.setup_ready === true && data?.platform_ready === true;
  const readinessBlocked = data?.readiness?.ready === false;
  const readinessCopy = safeReadinessCopy(data?.readiness);

  async function act(action: Action) {
    if (!data) return;
    const identity = generation.current;
    setBusy(true); setActionError(""); setNotice("");
    if (action === "connect") setAuthorizationFailed(false);
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(action === "connect" ? (preview ? {
          action, mailbox_email: mailboxEmail.trim(), revision: data.revision,
          confirm_staff_only: true, confirm_consent: consent,
          policy: { start_hour: Number(startHour), end_hour: Number(endHour), daily_cap: Number(dailyCap) },
        } : {
          action, mailbox_email: mailboxEmail.trim(), revision: data.revision, confirm_consent: consent,
        }) : { action, revision: data.revision, confirm_disconnect: true }),
      });
      const result = await response.json() as StatusWithSetup & ErrorPayload;
      if (identity !== generation.current) return;
      if (!response.ok) throw new Error(result.error || "That Gmail connection change was not completed.");
      if (action === "connect") {
        const target = result.authorization_url || (result as unknown as { url?: string }).url;
        let parsed: URL | null = null;
        try { parsed = new URL(target || ""); } catch { /* Ignore malformed redirects. */ }
        if (!parsed || parsed.protocol !== "https:" || parsed.hostname !== "accounts.google.com") throw new Error("Google authorization could not be started safely. No redirect was made.");
        window.location.assign(parsed.toString());
        return;
      }
      setData(result);
      setShowDisconnectConfirm(false); setDisconnectApproved(false);
      setShowConnect(false);
      setNotice(action === "disconnect"
        ? "Gmail was disconnected for this facility. Existing data and uncertain send attempts are retained."
        : "Google access was revoked. Other Clubhouse locations using this same mailbox may also be disconnected; existing data and uncertain attempts are retained.");
      if (action === "revoke") setShowConnect(false);
    } catch (error) {
      if (identity === generation.current) {
        const text = error instanceof Error ? error.message : "That Gmail connection change was not completed.";
        setActionError(text);
        if (action === "revoke") await reload();
        if (action === "connect" && authorizationFailed) setShowConnect(true);
      }
    } finally { if (identity === generation.current) setBusy(false); }
  }

  if (loading && !data && !loadError) return <section className="crm-customer-channel" aria-label="Gmail connection"><div className="cc-skeleton"><i /><i /></div></section>;

  return <section className="crm-customer-channel" aria-labelledby="customer-gmail-title">
    <header className="cc-card-head">
      <div className="cc-channel-mark mail" aria-hidden="true">MAIL</div>
      <div className="cc-title"><h2 id="customer-gmail-title">Gmail</h2><p>{preview ? "Connect a staff mailbox for facility communications." : "Connect a facility-managed mailbox for account verification."}</p></div>
      <span className={`cc-status ${status.tone}`}><i aria-hidden="true" />{status.label}</span>
    </header>
    {preview && <p className="cc-stage-note">Staff-only staging preview. Mailbox contents and message activity are not shown here.</p>}
     {readinessBlocked && <div className="cc-readiness" role="status"><strong>Connection setup is temporarily unavailable</strong><ul>{readinessCopy.map(item => <li key={item}>{item}</li>)}</ul><p>These are Clubhouse platform setup checks, not steps for your facility to configure.</p></div>}
    {loadError && <div className="cc-alert" role="alert"><span>{loadError}</span><button type="button" disabled={busy} onClick={() => void reload()}>Retry</button></div>}
    {actionError && <p className="cc-alert" role="alert">{actionError}</p>}
    {notice && <p className="cc-success" role="status">{notice}</p>}
    {data && <div className="cc-account-row"><div><span className="cc-kicker">{preview ? "STAFF MAILBOX" : "FACILITY MAILBOX"}</span><strong>{data.mailbox || "No mailbox connected"}</strong><small>{isConnected ? "Authorization recorded for this facility" : "No active mailbox authorization"}</small></div><span className={`cc-mini-state ${status.tone}`}>{status.label}</span></div>}
    <p className="cc-explainer">{preview
      ? "Account connection alone does not confirm send eligibility or email delivery."
      : "Account connection is separate from test/live messaging controls. It does not start mailbox polling, enable sending or confirm delivery."}</p>
    {!preview && <CRMChannelMessaging locationId={locationId} channel="email" connected={isConnected && !readinessBlocked} />}
    {data?.mailbox && <p className="cc-help">{data.checked_at ? `Last observed mailbox check: ${new Date(data.checked_at).toLocaleString()}.` : "Mailbox health has not been observed yet."} Saved authorization is separate from current access and delivery.</p>}

    {!isConnected && !needsAttention && !showConnect && <div className="cc-connect-cta"><p>Connect a facility-managed mailbox through Google.</p><button className="cc-primary" type="button" disabled={busy || readinessBlocked} onClick={() => setShowConnect(true)}>Connect Gmail</button></div>}
    {showConnect && <div className="cc-inline-form">
      <div className="cc-section-intro"><h3>{isConnected || needsAttention ? "Reconnect mailbox" : "Connect a mailbox"}</h3><p>Use a mailbox managed by your facility. Google will ask you to approve account connection on its sign-in page.</p></div>
      {preview && !setupReady
        ? <p className="cc-note">Gmail setup is not ready for this location yet. Ask your Clubhouse administrator for help.</p>
        : <>
          <div className="cc-fields"><label>{preview ? "Staff mailbox email" : "Facility mailbox email"}<input disabled={busy || readinessBlocked} type="email" autoComplete="email" value={mailboxEmail} onChange={event => setMailboxEmail(event.target.value)} placeholder="staff@yourfacility.com" /></label></div>
          {preview && <div className="cc-policy cc-fields">
            <label>Contact window starts<input disabled={busy} type="number" min="0" max="23" value={startHour} onChange={event => setStartHour(event.target.value)} /><small>Facility local time · hour 0–23</small></label>
            <label>Contact window ends<input disabled={busy} type="number" min="1" max="24" value={endHour} onChange={event => setEndHour(event.target.value)} /><small>Facility local time · hour 1–24</small></label>
            <label>Daily contact cap<input disabled={busy} type="number" min="1" max="100" value={dailyCap} onChange={event => setDailyCap(event.target.value)} /><small>Maximum approved daily attempts</small></label>
          </div>}
          <label className="cc-check"><input disabled={busy || readinessBlocked} type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />{preview
            ? "I confirm this is an approved staff mailbox and I have permission to connect it for this facility."
            : "I confirm this facility is authorized to connect this mailbox."}</label>
          <div className="cc-actions"><button className="cc-primary" type="button" disabled={!data || busy || readinessBlocked || (preview && (data.platform_ready !== true || data.setup_ready !== true)) || !mailboxValid || (preview && (!validPolicy || !consent)) || (!preview && !consent) || (data.storage_ready !== undefined && data.storage_ready !== true)} onClick={() => void act("connect")}>{busy ? "Starting Google sign-in…" : isConnected || needsAttention ? "Reconnect with Google" : "Connect with Google"}</button><button className="cc-subtle" type="button" disabled={busy} onClick={() => { clearFeedback(); setShowConnect(false); setConsent(false); }}>Cancel</button></div>
        </>}
    </div>}
    <footer className="cc-card-foot">
      <details className="cc-manage">
        <summary aria-label="More Gmail actions">Manage</summary>
        <div className="cc-menu">
          <button type="button" disabled={busy || loading} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); clearFeedback(); void reload(); }}>Refresh status</button>
          {(isConnected || needsAttention || !!data?.mailbox) && <button type="button" disabled={busy || readinessBlocked} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setShowConnect(true); setConsent(false); }}>Reconnect mailbox</button>}
          {data?.mailbox && <button type="button" disabled={busy} className="danger" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setPendingDisconnect("disconnect"); setShowDisconnectConfirm(true); setDisconnectApproved(false); }}>Disconnect this facility</button>}
          {data?.mailbox && <button type="button" disabled={busy} className="danger" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setPendingDisconnect("revoke"); setShowDisconnectConfirm(true); setDisconnectApproved(false); }}>Revoke Google access</button>}
        </div>
      </details>
    </footer>
    {showDisconnectConfirm && <div className="cc-confirm" role="group" aria-label="Confirm Gmail disconnection">
      <p><strong>Choose carefully.</strong> Disconnect stops Gmail for this facility. Revoking removes Google access for the same mailbox across other Clubhouse locations too. Existing messages and unknown send attempts are retained.</p>
      <label><input disabled={busy} type="checkbox" checked={disconnectApproved} onChange={event => setDisconnectApproved(event.target.checked)} />I understand the impact of disconnecting or revoking access.</label>
      <button className="cc-danger" type="button" disabled={busy || !disconnectApproved} onClick={() => void act(pendingDisconnect)}>{pendingDisconnect === "revoke" ? "Confirm revoke access" : "Confirm disconnect"}</button>
      <button className="cc-subtle" type="button" disabled={busy} onClick={() => setShowDisconnectConfirm(false)}>Cancel</button>
    </div>}
    <p className="cc-footnote">Some production messaging features are not active yet. A connection alone does not indicate send readiness.</p>
  </section>;
}
