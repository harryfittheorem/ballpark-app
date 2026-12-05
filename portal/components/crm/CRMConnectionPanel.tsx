"use client";

import { Loader } from "@/components/ui/Loader";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CRMConnections, CRMNumber } from "../../lib/crm/connection-types";
import "./connection.css";
import CRMCustomerConnection from "./CRMCustomerConnection";

type Props = { locationId: string; preview: boolean; onChanged?: () => void; customer?: boolean };
type Action = "authorize" | "health" | "bind" | "disconnect";
type ActionError = { error?: string; routing_review_required?: boolean };

const blankChecks = { dedicated: false, routing: false, consent: false, registration: false };
const text = (value: unknown, fallback = "Not reported") =>
  typeof value === "string" && value.trim() ? value : fallback;

export default function CRMConnectionPanel({ locationId, preview, onChanged, customer = false }: Props) {
  if (customer) return <CRMCustomerConnection locationId={locationId} preview={preview} onChanged={onChanged} />;
  return <CRMEngineeringConnection locationId={locationId} preview={preview} onChanged={onChanged} />;
}

function CRMEngineeringConnection({locationId,preview,onChanged}:Props) {
  const [data, setData] = useState<CRMConnections | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [managerOnly, setManagerOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [routingReviewRequired, setRoutingReviewRequired] = useState(false);
  const [accountSid, setAccountSid] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [numberSid, setNumberSid] = useState("");
  const [operatorId, setOperatorId] = useState("");
  const [approvedNumbers, setApprovedNumbers] = useState("");
  const [staffHandset, setStaffHandset] = useState("");
  const [startHour, setStartHour] = useState("9");
  const [endHour, setEndHour] = useState("18");
  const [dailyCap, setDailyCap] = useState("5");
  const [policyApproval, setPolicyApproval] = useState("");
  const [approval, setApproval] = useState("");
  const [checks, setChecks] = useState(blankChecks);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const endpoint = useMemo(() =>
    `/api/crm/connections?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`,
  [locationId, preview]);

  const reload = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    setLoadError("");
    setManagerOnly(false);
    try {
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store" });
      const result = await response.json() as CRMConnections | ActionError;
      if (!response.ok) {
        if (response.status === 403) {
          setManagerOnly(true);
          setData(null);
          return;
        }
        throw new Error(text((result as ActionError).error, "Connection information is unavailable"));
      }
      const connections = result as CRMConnections;
      setData(connections);
      setNumberSid(current => current || connections.connection?.number_sid || connections.connection?.numbers?.[0]?.sid || "");
      setOperatorId(current => connections.operators.some(operator => operator.id === current)
        ? current : connections.operators.find(operator => operator.id === connections.saved_operator_id)?.id ||
          connections.operators.find(operator => operator.id === connections.actor_id)?.id || "");
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "Connection information is unavailable");
    } finally {
      setLoading(false);
    }
  }, [endpoint, locationId]);

  useEffect(() => {
    setData(null);
    setAccountSid("");
    setAuthToken("");
    setNumberSid("");
    setOperatorId("");
    setChecks(blankChecks);
    void reload();
  }, [reload]);

  const connection = data?.connection;
  const selectedNumber = connection?.numbers?.find(number => number.sid === numberSid);
  const approvedList = useMemo(() => approvedNumbers.split(/[\n,]/).map(number => number.trim()).filter(Boolean), [approvedNumbers]);
  const validRecipientList = approvedList.length >= 2 && approvedList.length <= 19 &&
    approvedList.every(number => /^\+[1-9]\d{7,14}$/.test(number)) &&
    approvedList.includes(staffHandset.trim()) &&
    approvedList.some(number => number !== staffHandset.trim() && number !== selectedNumber?.phone);
  const bindingRequirements: { met: boolean; message: string }[] = [
    { met: !!data?.can_manage, message: "Sign in as an authorized location manager." },
    { met: !!connection && ["authorized", "routed"].includes(connection.state), message: "Authorize the location's Twilio account." },
    { met: !!selectedNumber?.sms && !!selectedNumber?.voice, message: "Select a dedicated number supporting both SMS and voice." },
    { met: !!operatorId, message: "Select an eligible operator." },
    { met: validRecipientList, message: "Enter two distinct staff phones in international format, one per line, and include the callback handset in that list." },
    { met: /^\+[1-9]\d{7,14}$/.test(staffHandset.trim()) && staffHandset.trim() !== selectedNumber?.phone, message: "Enter a callback handset in international format, different from the Twilio sender." },
    { met: Number.isInteger(Number(startHour)) && Number(startHour) >= 0 && Number(startHour) < 24 &&
      Number.isInteger(Number(endHour)) && Number(endHour) <= 24 && Number(endHour) > Number(startHour), message: "Enter valid contact hours, with the end later than the start." },
    { met: Number.isInteger(Number(dailyCap)) && Number(dailyCap) >= 1 && Number(dailyCap) <= 100, message: "Enter a daily cap from 1 to 100, within your approved limit." },
    { met: !!policyApproval.trim(), message: "Record contact-policy approval evidence." },
    { met: !!approval.trim(), message: "Record sender ownership and routing approval evidence." },
    { met: checks.dedicated, message: "Confirm the selected sender is dedicated to staff-only use." },
    { met: checks.routing, message: "Review and confirm the SMS and voice routing change." },
    { met: checks.consent, message: "Confirm staff consent and exclusion of customer recipients." },
    { met: checks.registration, message: "Review the account's messaging registration and restrictions." },
  ];
  const missingBindingRequirements = bindingRequirements.filter(requirement => !requirement.met);
  const canBind = missingBindingRequirements.length === 0;

  async function submit(action: Action) {
    if (!data) return;
    setBusy(true);
    setActionError("");
    setActionSuccess("");
    setRoutingReviewRequired(false);
    try {
      const body: Record<string, unknown> = { action, revision: data.connection?.revision ?? 0 };
      if (action === "authorize") {
        body.account_sid = accountSid.trim();
        body.auth_token = authToken;
      }
      if (action === "bind") {
        body.number_sid = numberSid;
        body.operator_id = operatorId;
        body.approved_numbers = approvedList;
        body.staff_handset = staffHandset.trim();
        body.policy = {
          start_hour: Number(startHour),
          end_hour: Number(endHour),
          daily_cap: Number(dailyCap),
          approval: policyApproval.trim(),
        };
        body.approval = approval.trim();
        body.confirm_dedicated = checks.dedicated;
        body.confirm_routing = checks.routing;
        body.confirm_consent = checks.consent;
        body.confirm_registration = checks.registration;
      }
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json() as CRMConnections | ActionError;
      if (!response.ok) {
        const failure = result as ActionError;
        setRoutingReviewRequired(Boolean(failure.routing_review_required));
        throw new Error(text(failure.error, "Connection change was not saved"));
      }
      const updated = result as CRMConnections;
      setData(updated);
      if (action === "authorize") {
        setNumberSid(updated.connection?.number_sid || updated.connection?.numbers?.[0]?.sid || "");
      }
      setConfirmDisconnect(false);
      if (action === "authorize") {
        setAccountSid("");
        setChecks(blankChecks);
      }
      if (action === "bind") {
        setChecks(blankChecks);
        const savedOperator = updated.operators.find(operator => operator.id === updated.saved_operator_id);
        setActionSuccess(`Location bound successfully for ${savedOperator?.name || "the saved operator"} and dispatch paused. The four confirmation boxes were cleared intentionally; they are required again only if you change or repeat the binding.`);
      }
      if (action === "health") {
        setChecks(blankChecks);
        setActionSuccess("Twilio inventory refreshed. No routing was changed and no rehearsal was started. Review the refreshed number routing below, recheck the four confirmations, then bind to save your operator selection.");
      }
      onChanged?.();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Connection change was not saved");
    } finally {
      // Credentials are sent only to the same-origin server endpoint and never retained.
      setAuthToken("");
      setBusy(false);
    }
  }

  function toggleCheck(key: keyof typeof blankChecks, checked: boolean) {
    setChecks(current => ({ ...current, [key]: checked }));
  }

  if (loading && !data && !managerOnly) {
    return <section className="crm-connection-panel crm-card" aria-label="Location provider connection">
      <div className="crm-loading crm-connection-loading crm-legacy-only" aria-label="Loading connection setup" />
      <div className="crm-approved-only" style={{ padding: 18 }}><Loader label="Loading connection setup" /></div>
    </section>;
  }

  if (managerOnly) {
    return <section className="crm-connection-panel crm-card" aria-labelledby="crm-connection-title">
      <header className="crm-connection-head">
        <div><span className="crm-eyebrow">Location setup</span><h2 id="crm-connection-title">Provider connection</h2></div>
      </header>
      <div className="crm-connection-body">
        <p className="crm-connection-note">Connection setup is limited to an authorized manager for this location. Ask your location manager to review or change provider access.</p>
      </div>
    </section>;
  }

  return <section className="crm-connection-panel crm-card" aria-labelledby="crm-connection-title">
    <header className="crm-connection-head">
      <div>
        <span className="crm-eyebrow">Location-scoped · staff-only setup</span>
        <h2 id="crm-connection-title">Provider connection</h2>
        <p>Review the account and this location’s callback before assigning a sender. A configured connection is not evidence that a message was delivered.</p>
      </div>
      <div className="crm-connection-inline">
        {connection && <span className="crm-connection-status">State: {text(connection.state)}</span>}
        <button className="crm-btn quiet" type="button" disabled={busy || loading} onClick={() => void reload()}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </header>
    <div className="crm-connection-body">
      {(loadError || actionError) && <p className="crm-error" role="alert">{loadError || actionError}</p>}
      {actionSuccess && <p className="crm-connection-note" role="status">{actionSuccess}</p>}
      {routingReviewRequired && <div className="crm-connection-note warning" role="alert">
        <p>Routing review required. The pilot remains paused. The page Refresh button only reloads saved data; refresh Twilio inventory below, review the routes, and confirm again before binding.</p>
        <button className="crm-btn" type="button" disabled={busy || !data} onClick={() => void submit("health")}>
          {busy ? "Checking…" : "Refresh Twilio inventory"}
        </button>
      </div>}
      {!data && !loadError && !managerOnly && <p className="crm-connection-note">No connection details were returned for this location.</p>}
      {data && <>
        {preview && <p className="crm-connection-note warning">
          Preview uses a synthetic database. It may support separately approved real staff-only transport; ordinary simulation does not contact a provider. The simulation and provider rehearsal are separate.
        </p>}
        <div className="crm-connection-grid">
          <section className="crm-connection-section" aria-labelledby="crm-authorize-title">
            <h3 id="crm-authorize-title">1 · Authorize account</h3>
            <p>Enter the Twilio Account SID and Auth Token for this location. The Auth Token is needed to validate signed webhooks. This is account-token authorization, not OAuth.</p>
            <form className="crm-connection-form" onSubmit={event => event.preventDefault()}>
              <label htmlFor="crm-account-sid">Account SID
                <input id="crm-account-sid" value={accountSid} onChange={event => setAccountSid(event.target.value)} autoComplete="off" spellCheck={false} />
              </label>
              <label htmlFor="crm-auth-token">Auth Token
                <input id="crm-auth-token" type="password" value={authToken} onChange={event => setAuthToken(event.target.value)} autoComplete="new-password" />
              </label>
            </form>
            <div className="crm-connection-actions">
              <button className="crm-btn gold" type="button" disabled={busy || !accountSid.trim() || !authToken} onClick={() => void submit("authorize")}>
                {connection?.state === "authorization_error" ? "Reconnect account, stay paused" : "Authorize / reconnect, stay paused"}
              </button>
              {connection && <button className="crm-btn" type="button" disabled={busy} onClick={() => void submit("health")}>
                Check health &amp; routing
              </button>}
            </div>
            <p className="crm-label">Credentials are submitted to the protected same-origin endpoint and cleared from this form after the request. Reauthorization pauses the binding.</p>
            {data.storage_ready === false && <p className="crm-connection-note warning">Secure credential storage is not ready. Authorization cannot be safely retained.</p>}
          </section>

          <section className="crm-connection-section" aria-labelledby="crm-account-title">
            <h3 id="crm-account-title">Account evidence</h3>
            {connection ? <>
              <div className="crm-number-preview">
                <article><strong>Provider account</strong><dl>
                  <dt>Account name</dt><dd>{text(connection.account_name)}</dd>
                  <dt>Account type</dt><dd>{text(connection.account_type)}</dd>
                  <dt>Account status</dt><dd>{text(connection.account_status)}</dd>
                  <dt>Account hint</dt><dd>{text(connection.account_hint)}</dd>
                  <dt>Last checked</dt><dd>{connection.checked_at ? new Date(connection.checked_at).toLocaleString() : "Not checked"}</dd>
                </dl></article>
              </div>
              {connection.error && <p className="crm-connection-note warning">{connection.error}</p>}
            </> : <p>No provider account has been authorized for this location.</p>}
          </section>

          <section className="crm-connection-section wide" aria-labelledby="crm-routing-title">
            <h3 id="crm-routing-title">2 · Inventory &amp; routing review</h3>
            <p>Inventory and routes below come from the server’s account inspection. Select a dedicated number with both SMS and voice capability.</p>
            {connection?.numbers?.length ? <>
              <div className="crm-connection-form">
                <label htmlFor="crm-number-sid">Dedicated location number
                  <select id="crm-number-sid" value={numberSid} onChange={event => setNumberSid(event.target.value)}>
                    {connection.numbers.map(number => <option key={number.sid} value={number.sid}>
                      {number.phone} · {number.name || "Unlabelled"}{number.sms ? " · SMS" : ""}{number.voice ? " · Voice" : ""}
                    </option>)}
                  </select>
                </label>
              </div>
              <div className="crm-number-preview">
                {connection.numbers.map(number => <NumberRoute key={number.sid} number={number} selected={number.sid === numberSid} canonicalCallback={data.callback_url} />)}
              </div>
            </> : <p>{connection ? "No numbers were returned in the verified account inventory." : "Authorize an account to inspect its number inventory."}</p>}
            <div className="crm-connection-form" style={{ marginTop: 14 }}>
              <label htmlFor="crm-canonical-callback">Canonical callback URL · read only
                <input id="crm-canonical-callback" className="crm-readonly" readOnly value={data.callback_url || ""} />
              </label>
            </div>
            {connection?.routed_at && <p>Routing was configured at {new Date(connection.routed_at).toLocaleString()}.</p>}
          </section>

          <section className="crm-connection-section wide" aria-labelledby="crm-bind-title">
            <h3 id="crm-bind-title">3 · Bind this location, paused</h3>
            <p>Only eligible operators returned for this location appear here. Keep staff test recipients separate from the dedicated sender and use a distinct callback handset.</p>
            <div className="crm-connection-form">
              <label htmlFor="crm-eligible-operator">Eligible operator
                <select id="crm-eligible-operator" value={operatorId} onChange={event => setOperatorId(event.target.value)}>
                  <option value="">{data.operators.length === 0 ? "No eligible operators available" : "Select an eligible operator"}</option>
                  {data.operators.map(operator => <option key={operator.id} value={operator.id}>{operator.name} · {operator.role}</option>)}
                </select>
              </label>
              <p className="crm-connection-note">
                <strong>Saved operator:</strong> {data.operators.find(operator => operator.id === data.saved_operator_id)?.name || "Not assigned"}.
                {operatorId && operatorId !== data.saved_operator_id && <span role="status"> Your dropdown selection is not saved yet. Complete the confirmations and bind to save it.</span>}
              </p>
              <label htmlFor="crm-approved-numbers">Approved staff test numbers · E.164, one per line
                <textarea id="crm-approved-numbers" value={approvedNumbers} onChange={event => setApprovedNumbers(event.target.value)} placeholder="+14155550123&#10;+14155550456" />
              </label>
              <label htmlFor="crm-staff-handset">Separate callback handset · E.164
                <input id="crm-staff-handset" type="tel" value={staffHandset} onChange={event => setStaffHandset(event.target.value)} placeholder="+14155550123" autoComplete="tel" />
              </label>
              <div className="crm-connection-grid">
                <label htmlFor="crm-start-hour">Contact window starts · local hour (0–23)
                  <input id="crm-start-hour" type="number" min="0" max="23" step="1" value={startHour} onChange={event => setStartHour(event.target.value)} />
                </label>
                <label htmlFor="crm-end-hour">Contact window ends · local hour (1–24)
                  <input id="crm-end-hour" type="number" min="1" max="24" step="1" value={endHour} onChange={event => setEndHour(event.target.value)} />
                </label>
                <label htmlFor="crm-daily-cap">Daily staff-test cap · 1–100
                  <input id="crm-daily-cap" type="number" min="1" max="100" step="1" value={dailyCap} onChange={event => setDailyCap(event.target.value)} />
                </label>
              </div>
              <label htmlFor="crm-policy-approval">Contact policy approval evidence
                <textarea id="crm-policy-approval" value={policyApproval} onChange={event => setPolicyApproval(event.target.value)} placeholder="Record the approving manager and the approved contact window / cap." />
              </label>
              <label htmlFor="crm-general-approval">General approval evidence · sender ownership and routing authorization
                <textarea id="crm-general-approval" value={approval} onChange={event => setApproval(event.target.value)} placeholder="Record who approved this location’s dedicated sender and staff-only rehearsal." />
              </label>
            </div>
            <div className="crm-connection-checks">
              <label><input type="checkbox" checked={checks.dedicated} onChange={event => toggleCheck("dedicated", event.target.checked)} />
                I confirm the selected number is dedicated to this location’s approved staff-only use.</label>
              <label><input type="checkbox" checked={checks.routing} onChange={event => toggleCheck("routing", event.target.checked)} />
                I reviewed the selected number’s SMS and voice routes; both must use the canonical callback with POST and no competing application or trunk routing.</label>
              <label><input type="checkbox" checked={checks.consent} onChange={event => toggleCheck("consent", event.target.checked)} />
                I confirm staff test identities have approved consent and no family/guardian recipients are included.</label>
              <label><input type="checkbox" checked={checks.registration} onChange={event => toggleCheck("registration", event.target.checked)} />
                I reviewed the provider account’s registration status and any messaging restrictions.</label>
            </div>
            <div className="crm-connection-actions">
              <button className="crm-btn gold" type="button" disabled={busy || !canBind} aria-describedby={!canBind ? "crm-binding-requirements" : undefined} onClick={() => void submit("bind")}>Bind location, keep paused</button>
            </div>
            {!canBind && <div id="crm-binding-requirements" className="crm-connection-note" aria-live="polite">
              <strong>{connection?.state === "routed" ? "To change or repeat this binding:" : "Before you can bind this location:"}</strong>
              <ul>{missingBindingRequirements.map(requirement => <li key={requirement.message}>{requirement.message}</li>)}</ul>
            </div>}
            <p className="crm-label">Binding stops dispatch first. The server validates the inventory, eligibility, contact policy, evidence and callback; no provider status or delivery is inferred here.</p>
          </section>

          <section className="crm-connection-section wide" aria-labelledby="crm-other-services-title">
            <h3 id="crm-other-services-title">Other channels</h3>
            <p>These are server-reported capability states, not assumed integrations.</p>
            <div className="crm-blocked-list">
              <BlockedRow name="Gmail" state={data.gmail.state} message={data.gmail.message} />
              <BlockedRow name="Meta" state={data.meta.state} message={data.meta.message} />
              <BlockedRow name="Model" state={data.model.state} message={data.model.message} />
            </div>
          </section>

          {connection && <section className="crm-connection-section wide" aria-labelledby="crm-disconnect-title">
            <h3 id="crm-disconnect-title">Maintenance</h3>
            <p>Credential reconnects and disconnects pause the location binding. A successful health check never starts dispatch; a failed check disconnects transport.</p>
            <p>Disconnect does not revoke your Twilio token or restore the number’s previous SMS/voice routes. Verified callbacks, including STOP and pending receipts, continue to be processed; the encrypted credential is retained for that purpose.</p>
            <div className="crm-connection-checks">
              <label><input type="checkbox" checked={confirmDisconnect} onChange={event => setConfirmDisconnect(event.target.checked)} />
                I understand disconnecting will pause this location’s provider binding.</label>
            </div>
            <div className="crm-connection-actions">
              <button className="crm-btn warn" type="button" disabled={busy || !confirmDisconnect} onClick={() => void submit("disconnect")}>Disconnect provider, stay paused</button>
            </div>
          </section>}
        </div>
      </>}
    </div>
  </section>;
}

function NumberRoute({ number, selected, canonicalCallback }: { number: CRMNumber; selected: boolean; canonicalCallback: string }) {
  const matches = (url: string, method: string, applicationSid: string, trunkSid: string) =>
    !!canonicalCallback && url === canonicalCallback && method.toUpperCase() === "POST" && !applicationSid && !trunkSid;
  return <article aria-label={`${number.phone} routing ${selected ? "selected" : ""}`}>
    <strong>{number.phone} · {number.name || "Unlabelled"} {selected ? "· selected" : ""}</strong>
    <dl>
      <dt>Number SID</dt><dd>{number.sid}</dd>
      <dt>SMS capability</dt><dd>{number.sms ? "Available" : "Not available"}</dd>
      <dt>Voice capability</dt><dd>{number.voice ? "Available" : "Not available"}</dd>
      <dt>SMS route</dt><dd>{text(number.sms_url, "No URL")} · {text(number.sms_method, "No method")} · {matches(number.sms_url, number.sms_method, number.sms_application_sid, number.trunk_sid) ? "matches callback" : "review required"}</dd>
      <dt>Voice route</dt><dd>{text(number.voice_url, "No URL")} · {text(number.voice_method, "No method")} · {matches(number.voice_url, number.voice_method, number.voice_application_sid, number.trunk_sid) ? "matches callback" : "review required"}</dd>
      <dt>SMS application</dt><dd>{text(number.sms_application_sid, "None reported")}</dd>
      <dt>Voice application</dt><dd>{text(number.voice_application_sid, "None reported")}</dd>
      <dt>Trunk</dt><dd>{text(number.trunk_sid, "None reported")}</dd>
    </dl>
  </article>;
}

function BlockedRow({ name, state, message }: { name: string; state: string; message: string }) {
  return <article className="crm-blocked-row">
    <strong>{name}<span className="crm-connection-status">{text(state)}</span></strong>
    <p>{text(message)}</p>
  </article>;
}
