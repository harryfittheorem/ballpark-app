"use client";
import { visiblePoll } from '@/lib/visiblePoll';
import { useCallback, useEffect, useState } from "react";
import CRMConnectionPanel from "./CRMConnectionPanel";

type Pilot = {
  configured: boolean; active: boolean; paused: boolean; operator_id: string | null;
  connection: string; can_configure: boolean; approval_recorded: boolean;
  allowlist_count: number; staff_handset_configured: boolean; next_action: string;
  readiness: string; blockers: string[];
  last_worker_at: string | null;
  sender?:string|null;callback_url?:string|null;staff_handset?:string|null;approved_numbers?:string[];
  outbox: { id: string; thread_id: string; status: string; reason: string | null;
    purpose: string; attempted_at: string | null }[];
};
export default function CRMPilotPanel({ locationId, preview, mode = "all" }: { locationId: string; preview: boolean; mode?: "all" | "connection" | "rehearsal" }) {
  const [pilot, setPilot] = useState<Pilot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const endpoint = `/api/crm/pilot?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`;
  const reload = useCallback(async () => {
    if (!locationId) return;
    try {
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Pilot readiness unavailable");
      setPilot(result.pilot); setError("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Pilot unavailable"); }
  }, [endpoint, locationId]);
  useEffect(() => {
    setPilot(null); setConfirmation("");
    void reload();
    const timer = visiblePoll(() => void reload(), 15000);
    return () => timer();
  }, [reload]);
  async function manage(action: string) {
    setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, payload: { confirm: confirmation } }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Pilot change was not saved");
      setPilot(result.pilot); setConfirmation("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Pilot change failed"); }
    finally { setBusy(false); }
  }
  return <>
    {mode !== "rehearsal" && <CRMConnectionPanel locationId={locationId} preview={preview} onChanged={() => void reload()} />}
    {mode !== "connection" && <details className="crm-pilot crm-section" open={mode === "rehearsal" ? true : undefined}>
    <summary>Staff-only pilot · {pilot?.readiness || "Checking readiness"}</summary>
    <p>{pilot?.next_action || "Checking this location’s readiness…"}</p>
    <p className="crm-label">No production rollout. Only explicitly approved staff test identities.
      Acceptance is not delivery, and a staff bridge is not proof the recipient answered.</p>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {pilot && <>
      {!!pilot.blockers?.length && <ul>{pilot.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>}
      <p>Approved identities: {pilot.allowlist_count} · Handset: {pilot.staff_handset_configured ? "configured" : "missing"} ·
        Operator: {pilot.operator_id ? "explicitly assigned" : "not assigned"}</p>
      <dl><dt>Location sender</dt><dd>{pilot.sender||'Not configured'}</dd>
        <dt>Permitted operator</dt><dd>{pilot.operator_id||'Not designated'}</dd>
        <dt>Allowlisted staff test identities</dt><dd>{pilot.approved_numbers?.join(', ')||'Not configured'}</dd>
        <dt>Separate callback handset</dt><dd>{pilot.staff_handset||'Not configured'}</dd>
        <dt>Provider callback</dt><dd style={{overflowWrap:'anywhere'}}>{pilot.callback_url||'Not configured; simulated receipts are not provider verification'}</dd></dl>
      <p className="crm-label">Automatic worker: {pilot.last_worker_at ? `last checked ${new Date(pilot.last_worker_at).toLocaleString()}` : "not yet verified"}.
        Provider rehearsal sign-off remains separate.</p>
      <div className="crm-pilot-actions">
        <button className="crm-btn" disabled={busy || !pilot.configured} onClick={() => void manage("pause")}>Pause dispatch</button>
        <button className="crm-btn" disabled={busy} onClick={() => void reload()}>Refresh readiness</button>
        {pilot.can_configure && <>
          <button className="crm-btn" disabled={busy || !pilot.configured} onClick={() => void manage("disconnect")}>Disconnect pilot</button>
          <button className="crm-btn" disabled={busy || !pilot.configured} onClick={() => void manage("restore")}>Restore binding, stay paused</button>
        </>}
      </div>
      {pilot.configured && <div className="crm-pilot-form">
        <label>Confirm approved staff-only rehearsal
          <input value={confirmation} onChange={e => setConfirmation(e.target.value)} placeholder="Type STAFF ONLY" autoComplete="off" />
        </label>
        <button className="crm-btn gold" disabled={busy || confirmation !== "STAFF ONLY"} onClick={() => void manage(pilot.active ? "resume" : "start")}>
          {pilot.connection === 'simulated' ? "Start or resume simulation" : "Start or resume real staff-only rehearsal"}
        </button>
        <p className="crm-label">Only the designated operator can start. Queued work is rechecked, not blindly released.
          {pilot.connection === 'rehearsal' ? 'This can place real calls and send real texts to the approved staff numbers, with provider charges. Confirm only when both staff handsets are ready.' : 'Simulation does not send real texts or place calls. Use location setup to separately authorize real staff-only transport.'}</p>
      </div>}
      {pilot.can_configure && <p className="crm-label">Connection and location binding are managed in the location setup panel above. Eligible operators are selected by name and role; raw identity IDs are not accepted here.</p>}
      <h3>Dispatch evidence</h3>
      <p className="crm-label">The automatic worker checks due work. Failed or uncertain attempts require review; they are not automatically resent.</p>
      <ul className="crm-pilot-evidence">{pilot.outbox.length ? pilot.outbox.slice(-12).reverse().map(item =>
        <li key={item.id}><strong>{item.purpose === "call" ? "Staff call" : "SMS"} · {item.status}</strong>
          <span>{item.reason || "Awaiting dispatch-time checks"}</span></li>)
        : <li>No dispatch attempts at this location.</li>}</ul>
    </>}
    </details>}
  </>;
}
