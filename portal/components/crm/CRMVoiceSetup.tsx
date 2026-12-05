"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceSetup } from "../../lib/crm/voice-types";

type Props = { locationId: string; preview: boolean; setup: VoiceSetup; onClose: () => void; onUpdated: (setup: VoiceSetup) => void };
type SetupPayload = { setup?: VoiceSetup; error?: string; code?: string };

export function CRMVoiceSetup({ locationId, preview, setup, onClose, onUpdated }: Props) {
  const [current, setCurrent] = useState(setup);
  const [disclosure, setDisclosure] = useState(setup.disclosure || "");
  const [retention, setRetention] = useState(String(setup.retention_days || 7));
  const [speech, setSpeech] = useState(false);
  const [recording, setRecording] = useState(false);
  const [context, setContext] = useState(false);
  const [confirmProvision, setConfirmProvision] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const onUpdatedRef = useRef(onUpdated);
  onUpdatedRef.current = onUpdated;

  const refreshStatus = useCallback(async () => {
    setError("");
    const params = new URLSearchParams({ location_id: locationId, ...(preview ? { preview: "1" } : {}) });
    try {
      const response = await fetch(`/api/crm/calls/setup?${params}`, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } });
      const payload = await response.json() as SetupPayload;
      if (!response.ok || !payload.setup) throw new Error(payload.error || "Setup status could not be refreshed.");
      setCurrent(payload.setup); setDisclosure(payload.setup.disclosure || ""); onUpdatedRef.current(payload.setup);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Setup status could not be refreshed."); }
  }, [locationId, preview]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  async function submit(action: "enable" | "disable") {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/crm/calls/setup?${new URLSearchParams({ location_id: locationId, ...(preview ? { preview: "1" } : {}) })}`, {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(action === "disable" ? { action } : {
          action, confirm: confirmProvision, speech_approved: speech, recording_approved: recording,
          real_context_approved: context, retention_days: Number(retention), disclosure: disclosure.trim(),
          policy_version: setup.policy_version,
        }),
      });
      const payload = await response.json() as SetupPayload;
      if (!response.ok || !payload.setup) throw new Error(payload.error || "Voice setup could not be confirmed. Refresh before retrying.");
      setCurrent(payload.setup); onUpdated(payload.setup);
      setNotice(payload.setup.state === "pending" || payload.setup.state === "provisioning"
        ? "Provisioning is pending. Refresh setup status before taking any further action."
        : payload.setup.enabled ? "Browser voice is enabled. No incoming call routing was changed." : "Voice setup is disabled.");
    } catch (caught) {
      if (action === "enable") setCurrent(value => ({ ...value, state: "uncertain", reason: "Provisioning response was not confirmed. Refresh setup status before retrying." }));
      setError(caught instanceof Error ? caught.message : "Voice setup could not be confirmed.");
    }
    finally { setBusy(false); }
  }

  return <div className="cc-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="cc-voice-modal" role="dialog" aria-modal="true" aria-labelledby="cc-setup-title">
      <header><div><span className="cc-kicker">Facility voice controls</span><h2 id="cc-setup-title">Browser calling setup</h2></div><button type="button" onClick={onClose} aria-label="Close setup">×</button></header>
      <p className="cc-setup-explanation">Enabling provisions the facility’s outbound Twilio Voice application and API credentials. It does not change incoming call routing. Secrets stay server-side.</p>
      <div className="cc-setup-state"><strong>{current.state}</strong><span>{current.reason || (current.enabled ? "Outbound browser calling is enabled." : "Outbound browser calling is disabled.")}</span></div>
      {["pending", "provisioning", "uncertain"].includes(current.state.toLowerCase()) && <button type="button" className="cc-secondary-button" disabled={busy} onClick={() => void refreshStatus()}>Refresh setup status</button>}
      {current.manager && <div className="cc-setup-form">
        <label>Approved disclosure shown to both people<textarea value={disclosure} onChange={event => setDisclosure(event.target.value)} rows={3} /></label>
        <label>Retention period (days)<input type="number" min="1" max="30" value={retention} onChange={event => setRetention(event.target.value)} /></label>
        <label className="cc-check"><input type="checkbox" checked={speech} onChange={event => setSpeech(event.target.checked)} />I approve the spoken-agent processing policy</label>
        <label className="cc-check"><input type="checkbox" checked={recording} onChange={event => setRecording(event.target.checked)} />I approve recording and transcript retention</label>
        <label className="cc-check"><input type="checkbox" checked={context} onChange={event => setContext(event.target.checked)} />I approve use of real contact and facility context</label>
        {!current.enabled && <label className="cc-check cc-setup-confirm"><input type="checkbox" checked={confirmProvision} onChange={event => setConfirmProvision(event.target.checked)} />I understand provisioning creates outbound voice credentials for this facility.</label>}
        <div className="cc-modal-actions">{current.enabled
          ? <button type="button" className="cc-danger-button" disabled={busy} onClick={() => void submit("disable")}>Disable browser calling</button>
          : <button type="button" className="cc-primary-button" disabled={busy || ["pending", "provisioning", "uncertain"].includes(current.state.toLowerCase()) || !confirmProvision || !speech || !recording || !context || !disclosure.trim() || Number(retention) < 1 || Number(retention) > 30} onClick={() => void submit("enable")}>{busy ? "Submitting…" : ["pending", "provisioning", "uncertain"].includes(current.state.toLowerCase()) ? "Refresh status before retrying" : "Enable outbound browser calling"}</button>}
          <button type="button" className="cc-secondary-button" disabled={busy} onClick={onClose}>Close</button>
        </div>
      </div>}
      {!current.manager && <p className="cc-setup-state">Facility manager access is required to change this setup.</p>}
      {error && <p role="alert" className="cc-error">{error}</p>}{notice && <p role="status" className="cc-notice">{notice}</p>}
    </section>
  </div>;
}
