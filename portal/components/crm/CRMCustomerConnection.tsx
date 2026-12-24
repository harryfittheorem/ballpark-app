"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CRMConnections, CRMNumber } from "@/lib/crm/connection-types";
import CRMChannelMessaging from "./CRMChannelMessaging";
import "./customer-channels.css";

type Props = { locationId: string; preview: boolean; onChanged?: () => void };
type ErrorPayload = { error?: string };
type Checks = { ownership: boolean; routing: boolean; consent: boolean; registration: boolean };
type Readiness = { ready: boolean; encryption?: boolean; database?: boolean; oauth?: boolean; blockers?: string[] };
type CustomerConnections = CRMConnections & { setup_ready?: boolean; readiness?: Readiness };
const EMPTY_CHECKS: Checks = { ownership: false, routing: false, consent: false, registration: false };

function safeReadinessCopy(readiness?: Readiness) {
  if (!readiness || readiness.ready) return [];
  const copy: string[] = [];
  if (readiness.encryption === false) copy.push("Clubhouse secure connection storage is not ready.");
  if (readiness.database === false) copy.push("Clubhouse facility connection setup is not ready.");
  if (readiness.oauth === false) copy.push("Clubhouse account verification is not ready.");
  const knownBlockers: Record<string, string> = {
    encryption: "Clubhouse secure connection storage is not ready.",
    database: "Clubhouse facility connection setup is not ready.",
    oauth: "Clubhouse account verification is not ready.",
  };
  for (const blocker of readiness.blockers || []) {
    const normalized = blocker.toLowerCase().replace(/[^a-z]/g, "");
    const match = Object.keys(knownBlockers).find(key => normalized.includes(key));
    if (match) copy.push(knownBlockers[match]);
  }
  return [...new Set(copy.length ? copy : ["A required Clubhouse connection check is not ready."])];
}

function statusCopy(connection: CRMConnections["connection"] | undefined, setupReady: boolean, checkedFresh: boolean, preview: boolean) {
  if (!connection) return { label: "Not connected", tone: "quiet", detail: "Connect the Twilio account used by this facility." };
  if (connection.state === "authorization_error") return { label: "Needs attention", tone: "warning", detail: "The account could not be verified. Reconnect to continue." };
  if (connection.state === "routed" && preview) return checkedFresh
    ? { label: "Connected · number configured", tone: "success", detail: "The account and facility number are configured. This does not confirm message eligibility or delivery." }
    : { label: "Check needed", tone: "warning", detail: "Connection details are missing a recent health check. Refresh status before relying on them." };
  if (connection.state === "routed") return { label: "Account connected", tone: "success", detail: "Verified account and number details are shown read-only. Saving this connection does not change routing or enable sending or calls." };
  if (connection.state === "authorized" && !preview) return { label: "Account connected", tone: "success", detail: "Account access is saved. Number details are read-only; this does not change routing or enable sending or calls." };
  if (connection.state === "authorized") return setupReady
    ? { label: "Account connected · finish setup", tone: "info", detail: "Choose an existing facility number and review the routing change." }
    : { label: "Setup pending", tone: "info", detail: "Account access is saved. Clubhouse setup must be ready before a number can be configured." };
  return { label: "Not connected", tone: "quiet", detail: "Connect the Twilio account used by this facility." };
}

export default function CRMCustomerConnection({ locationId, preview, onChanged }: Props) {
  const [data, setData] = useState<CustomerConnections | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [accountSid, setAccountSid] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [numberSid, setNumberSid] = useState("");
  const [startHour, setStartHour] = useState("9");
  const [endHour, setEndHour] = useState("18");
  const [dailyCap, setDailyCap] = useState("5");
  const [checks, setChecks] = useState<Checks>(EMPTY_CHECKS);
  const [showConnect, setShowConnect] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [disconnectApproved, setDisconnectApproved] = useState(false);
  const generation = useRef(0);

  const endpoint = useMemo(() => `/api/crm/connections?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}&customer=1`, [locationId, preview]);
  const reload = useCallback(async () => {
    if (!locationId) return;
    const request = ++generation.current;
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const result = await response.json() as CustomerConnections & ErrorPayload;
      if (request !== generation.current) return;
      if (!response.ok) throw new Error(result.error || "Text and voice connection details could not be loaded.");
      setData(result);
      setNumberSid(current => result.connection?.numbers?.some(number => number.sid === current)
        ? current : result.connection?.number_sid || result.connection?.numbers?.[0]?.sid || "");
      if (result.connection?.policy) {
        setStartHour(String(result.connection.policy.start_hour));
        setEndHour(String(result.connection.policy.end_hour));
        setDailyCap(String(result.connection.policy.daily_cap));
      }
    } catch (error) {
      if (request !== generation.current) return;
      setLoadError(error instanceof Error ? error.message : "Text and voice connection details could not be loaded.");
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [endpoint, locationId]);
  useEffect(() => {
    generation.current++;
    setData(null); setLoading(true); setLoadError(""); setActionError(""); setMessage(""); setBusy(false);
    setAccountSid(""); setAuthToken(""); setNumberSid(""); setStartHour("9"); setEndHour("18"); setDailyCap("5");
    setChecks(EMPTY_CHECKS); setShowConnect(false); setShowSetup(false); setShowDisconnectConfirm(false); setDisconnectApproved(false);
    void reload();
    return () => { generation.current++; };
  }, [reload]);

  const connection = data?.connection;
  const disconnected = !connection || ["disconnected", "not_connected", "revoked"].includes(connection.state.toLowerCase());
  const canChooseNumber = !!connection && ["authorized", "routed"].includes(connection.state.toLowerCase());
  const checkedAt = connection?.checked_at ? Date.parse(connection.checked_at) : Number.NaN;
  const checkedFresh = !loadError && !actionError && Number.isFinite(checkedAt) && Date.now() - checkedAt >= 0 && Date.now() - checkedAt <= 15 * 60 * 1000;
  const state = statusCopy(connection, data?.setup_ready === true, checkedFresh, preview);
  const numbers = connection?.numbers || [];
  const selected = numbers.find(number => number.sid === numberSid);
  const setupReady = data?.setup_ready === true;
  const policyIsValid = Number.isInteger(Number(startHour)) && Number(startHour) >= 0 && Number(startHour) < 24 &&
    Number.isInteger(Number(endHour)) && Number(endHour) > Number(startHour) && Number(endHour) <= 24 &&
    Number.isInteger(Number(dailyCap)) && Number(dailyCap) >= 1 && Number(dailyCap) <= 100;
  const canConfigure = Boolean(selected?.sms && selected.voice && policyIsValid &&
    checks.ownership && checks.routing && checks.consent && checks.registration);
  const readinessBlocked = data?.readiness?.ready === false;
  const readinessCopy = safeReadinessCopy(data?.readiness);

  async function submit(action: "authorize" | "health" | "configure" | "disconnect") {
    if (!data) return;
    const request = ++generation.current;
    setBusy(true); setActionError(""); setMessage("");
    try {
      const body: Record<string, unknown> = { action, revision: connection?.revision ?? 0 };
      if (action === "authorize") {
        body.account_sid = accountSid.trim();
        body.auth_token = authToken;
      }
      if (action === "configure") {
        body.number_sid = numberSid;
        body.confirm_ownership = checks.ownership;
        body.confirm_routing = checks.routing;
        body.confirm_consent = checks.consent;
        body.confirm_registration = checks.registration;
        body.policy = { start_hour: Number(startHour), end_hour: Number(endHour), daily_cap: Number(dailyCap) };
      }
      const response = await fetch(endpoint, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json() as CustomerConnections & ErrorPayload;
      if (request !== generation.current) return;
      if (!response.ok) throw new Error(result.error || "That connection change was not saved.");
      setData(result);
      if (action === "authorize") {
        setAccountSid(""); setAuthToken(""); setShowConnect(false); setShowSetup(preview);
        setNumberSid(result.connection?.number_sid || result.connection?.numbers?.[0]?.sid || "");
        setMessage(preview
          ? "Twilio account verified. Choose a facility number and review its routing before completing setup."
          : "Twilio account verified. Number details are read-only; this does not change routing or enable sending or calls.");
      } else if (action === "configure") {
        setChecks(EMPTY_CHECKS); setShowSetup(false);
        setMessage("Facility number setup saved. This confirms account configuration only—not message eligibility or delivery.");
      } else if (action === "health") {
        setMessage("Account status refreshed. Health information can be out of date and does not confirm delivery.");
      } else {
        setShowDisconnectConfirm(false); setDisconnectApproved(false);
        setShowConnect(false); setShowSetup(false); setAccountSid(""); setAuthToken(""); setNumberSid("");
        setChecks(EMPTY_CHECKS); setStartHour("9"); setEndHour("18"); setDailyCap("5");
        setMessage("Text and voice connection disconnected for this facility.");
      }
      onChanged?.();
    } catch (error) {
      if (request !== generation.current) return;
      setActionError(error instanceof Error ? error.message : "That connection change was not saved.");
    } finally {
      if (request === generation.current) { setAuthToken(""); setBusy(false); }
    }
  }

  if (loading && !data && !loadError) return <section className="crm-customer-channel" aria-label="Text and voice connection"><div className="cc-skeleton"><i /><i /></div></section>;

  return <section className="crm-customer-channel" aria-labelledby="customer-twilio-title">
    <header className="cc-card-head">
      <div className="cc-channel-mark" aria-hidden="true">SMS</div>
      <div className="cc-title"><h2 id="customer-twilio-title">Text &amp; voice</h2><p>Connect the facility’s Twilio account for location communications.</p></div>
      <span className={`cc-status ${state.tone}`}><i aria-hidden="true" />{state.label}</span>
    </header>
    {preview && <p className="cc-stage-note">Staff-only staging preview. Do not use this setup for customer communications.</p>}
    {(loadError || actionError) && <div className="cc-alert" role="alert"><span>{loadError || actionError}</span>{loadError && <button type="button" onClick={() => void reload()}>Retry</button>}</div>}
    {message && <p className="cc-success" role="status">{message}</p>}
    {readinessBlocked && <div className="cc-readiness" role="status"><strong>Connection setup is temporarily unavailable</strong><ul>{readinessCopy.map(item => <li key={item}>{item}</li>)}</ul><p>These are Clubhouse platform setup checks. Contact Clubhouse support if they persist.</p></div>}
    {connection && <div className="cc-account-row">
      <div><span className="cc-kicker">{connection.state === "disconnected" ? "PREVIOUS TWILIO ACCOUNT" : "TWILIO ACCOUNT"}</span><strong>{connection.account_name || "Saved account"}</strong><small>{connection.sender || connection.account_hint || "Account details available"}</small></div>
      <small className={`cc-checked ${checkedFresh ? "fresh" : "stale"}`}>{checkedFresh ? "Checked" : "Health check missing or stale"}{connection.checked_at ? ` · ${new Date(connection.checked_at).toLocaleString()}` : ""}</small>
    </div>}
    {!connection && <p className="cc-explainer">{state.detail}</p>}
    {connection && <p className="cc-explainer">{state.detail} Connection status is not a promise that messages can be sent or delivered.</p>}
    {!preview && <CRMChannelMessaging
      locationId={locationId}
      channel="sms"
      numbers={numbers.map(number => ({ sid: number.sid, phone: number.phone, sms: number.sms }))}
      connected={canChooseNumber && !readinessBlocked}
    />}

    {disconnected && !showConnect && <div className="cc-connect-cta"><p>{state.detail}</p><button className="cc-primary" type="button" disabled={busy || readinessBlocked} onClick={() => setShowConnect(true)}>Connect Twilio</button></div>}
    {showConnect && <div className="cc-inline-form">
      <div className="cc-section-intro"><h3>{connection ? "Reconnect account" : "Connect your account"}</h3><p>Use your Twilio Account SID and Auth Token. This is a direct account connection, not an OAuth sign-in.</p></div>
      <div className="cc-fields cc-two">
        <label>Account SID<input disabled={busy || readinessBlocked} autoComplete="off" spellCheck={false} value={accountSid} onChange={event => setAccountSid(event.target.value)} placeholder="AC…" /></label>
        <label>Auth Token<input disabled={busy || readinessBlocked} type="password" autoComplete="new-password" value={authToken} onChange={event => setAuthToken(event.target.value)} /></label>
      </div>
      <p className="cc-help">Find both in the Twilio Console under Account info. The Auth Token is sent securely to Clubhouse, then cleared from this form. <a href="https://www.twilio.com/docs/iam/api/account" target="_blank" rel="noreferrer">Twilio account credentials help</a>.</p>
      <div className="cc-actions"><button className="cc-primary" type="button" disabled={!data || busy || readinessBlocked || (!data.readiness && data.storage_ready !== true) || !accountSid.trim() || !authToken} onClick={() => void submit("authorize")}>{busy ? "Connecting…" : connection ? "Reconnect Twilio" : "Connect Twilio"}</button><button className="cc-subtle" type="button" disabled={busy} onClick={() => { setShowConnect(false); setAccountSid(""); setAuthToken(""); }}>Cancel</button></div>
      {data && !data.readiness && data.storage_ready !== true && <p className="cc-help">Secure credential storage is not ready, so account credentials cannot be saved yet.</p>}
    </div>}

    {connection && !disconnected && !preview && numbers.length > 0 && <div className="cc-readonly-numbers">
      <strong>Verified facility numbers <span>Read-only</span></strong>
      <ul>{numbers.map(number => <li key={number.sid}><span>{number.phone}{number.name ? ` · ${number.name}` : ""}</span></li>)}</ul>
      <p>Saving account access buys no number, changes no routing, and enables no sending or calls.</p>
    </div>}
    {preview && canChooseNumber && showSetup && <div className="cc-setup">
      <div className="cc-section-intro"><span className="cc-step">FACILITY NUMBER</span><h3>Choose a number, review the change</h3><p>Clubhouse will not buy a number. Select one already in this Twilio account.</p></div>
      {numbers.length ? <>
        <label className="cc-select-label">Available number
          <select disabled={busy} value={numberSid} onChange={event => { setNumberSid(event.target.value); setChecks(EMPTY_CHECKS); }}>
            {numbers.map((number: CRMNumber) => <option key={number.sid} value={number.sid}>{number.phone}{number.name ? ` · ${number.name}` : ""} · SMS {number.sms ? "available" : "unavailable"} · Voice {number.voice ? "available" : "unavailable"}</option>)}
          </select>
        </label>
        {selected && <div className="cc-impact"><strong>Before you approve</strong><p>Completing setup changes this number’s SMS and voice routing for this facility. Existing routes may be replaced. Review the impact with your Twilio administrator before continuing.</p><span>{selected.phone} · SMS {selected.sms ? "supported" : "not supported"} · Voice {selected.voice ? "supported" : "not supported"}</span></div>}
        <div className="cc-policy cc-fields">
            <label>Contact window starts<input disabled={busy} type="number" min="0" max="23" value={startHour} onChange={event => setStartHour(event.target.value)} /><small>Facility local time · hour 0–23</small></label>
            <label>Contact window ends<input disabled={busy} type="number" min="1" max="24" value={endHour} onChange={event => setEndHour(event.target.value)} /><small>Facility local time · hour 1–24</small></label>
            <label>Daily contact cap<input disabled={busy} type="number" min="1" max="100" value={dailyCap} onChange={event => setDailyCap(event.target.value)} /><small>Maximum approved daily attempts</small></label>
        </div>
        <div className="cc-checklist">
          <label><input disabled={busy} type="checkbox" checked={checks.ownership} onChange={event => setChecks(current => ({ ...current, ownership: event.target.checked }))} />This number is owned by this facility and approved for its communications.</label>
          <label><input disabled={busy} type="checkbox" checked={checks.routing} onChange={event => setChecks(current => ({ ...current, routing: event.target.checked }))} />I understand and explicitly approve the SMS and voice routing change described above.</label>
          <label><input disabled={busy} type="checkbox" checked={checks.consent} onChange={event => setChecks(current => ({ ...current, consent: event.target.checked }))} />I confirm recipient consent and will honor applicable contact preferences.</label>
          <label><input disabled={busy} type="checkbox" checked={checks.registration} onChange={event => setChecks(current => ({ ...current, registration: event.target.checked }))} />I reviewed the account’s messaging registration and restrictions.</label>
        </div>
        <div className="cc-actions"><button className="cc-primary" type="button" disabled={busy || !setupReady || !canConfigure} onClick={() => void submit("configure")}>{busy ? "Saving setup…" : "Approve routing & finish setup"}</button><button className="cc-subtle" type="button" disabled={busy} onClick={() => { setShowSetup(false); setChecks(EMPTY_CHECKS); }}>Not now</button></div>
        {!setupReady && <p className="cc-help">Facility setup is not ready yet. Clubhouse must prepare its approved internal connection first. If no number is available, ask your Twilio administrator to add one. Clubhouse does not purchase numbers.</p>}
      </> : <p className="cc-note">No selectable numbers were returned. Add a number in Twilio, then refresh this page.</p>}
    </div>}

    <footer className="cc-card-foot">
      <details className="cc-manage">
        <summary aria-label="More text and voice actions">Manage</summary>
        <div className="cc-menu">
          <button type="button" disabled={busy || loading} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); void reload(); }}>Refresh status</button>
          {connection && <button type="button" disabled={busy || readinessBlocked} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setAccountSid(""); setAuthToken(""); setChecks(EMPTY_CHECKS); setShowConnect(true); setShowSetup(false); }}>Reconnect account</button>}
          {connection && <button type="button" disabled={busy} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); void submit("health"); }}>Check account status</button>}
          {preview && canChooseNumber && <button type="button" disabled={busy} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setShowSetup(true); setShowConnect(false); setChecks(EMPTY_CHECKS); }}>Manage number setup</button>}
          {connection && <button type="button" disabled={busy} className="danger" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setShowDisconnectConfirm(true); setDisconnectApproved(false); }}>Disconnect this facility</button>}
        </div>
      </details>
    </footer>
    {showDisconnectConfirm && <div className="cc-confirm" role="group" aria-label="Confirm disconnect">
      <p>Disconnecting pauses this facility’s connection and clears its Twilio number and browser calling setup, so you can connect a different account. Message history is kept. It does not revoke the Twilio account token or restore previous number routing.</p>
      <label><input disabled={busy} type="checkbox" checked={disconnectApproved} onChange={event => setDisconnectApproved(event.target.checked)} />I understand this facility will be disconnected.</label>
      <button className="cc-danger" type="button" disabled={busy || !disconnectApproved} onClick={() => void submit("disconnect")}>{busy ? "Disconnecting…" : "Confirm disconnect"}</button>
      <button className="cc-subtle" type="button" disabled={busy} onClick={() => setShowDisconnectConfirm(false)}>Cancel</button>
    </div>}
  </section>;
}
