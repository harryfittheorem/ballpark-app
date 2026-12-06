"use client";

import { useEffect, useState } from "react";

interface SessionTypeOption {
  id: string;
  name: string;
  duration_minutes: number;
  mapped: boolean;
}

export function EvaluationServiceSettings({ locationId, embedded = false }: { locationId: string; embedded?: boolean }) {
  const [options, setOptions] = useState<SessionTypeOption[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void fetch(`/api/crm/evaluation-service?location_id=${encodeURIComponent(locationId)}`, { credentials: "include", cache: "no-store" })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || "Appointment services could not be loaded.");
        if (!cancelled) {
          const next = Array.isArray(body?.session_types) ? body.session_types as SessionTypeOption[] : [];
          setOptions(next);
          setSelected(next.find(option => option.mapped)?.id || next[0]?.id || "");
        }
      })
      .catch(cause => { if (!cancelled) setError(cause instanceof Error ? cause.message : "Appointment services could not be loaded."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [locationId]);

  const save = async () => {
    if (!selected) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/crm/evaluation-service", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location_id: locationId, session_type_id: selected }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "The appointment service could not be saved.");
      setOptions(current => current.map(option => option.id === selected ? { ...option, mapped: true } : option));
      setMessage("Saved for this location. New calendars stay inactive until you turn them on.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The appointment service could not be saved.");
    } finally { setSaving(false); }
  };

  const sessionSelect = (
    <select className={embedded ? "ui-input" : "clc-field"} aria-label="Appointment session type" value={selected} disabled={loading || saving || options.length === 0} onChange={event => setSelected(event.target.value)}>
      {options.length === 0 ? <option value="">{loading ? "Loading…" : "No active session types"}</option> : options.map(option => (
        <option key={option.id} value={option.id}>{option.name} · {option.duration_minutes} min{option.mapped ? " · mapped" : ""}</option>
      ))}
    </select>
  );

  if (embedded) {
    return <section className="ui-card ui-card--solid ui-card-pad-md cal-service" aria-label="Appointment service">
      <div>
        <h3 className="ui-card-title">Appointment service</h3>
        <p className="ui-card-subtitle">Maps the session type used when someone books a visit here. This writes to the live location and does not turn a calendar on.</p>
      </div>
      <label className="ui-field">
        <span className="ui-label">Session type</span>
        {sessionSelect}
      </label>
      <button className="ui-btn ui-btn--primary ui-btn--sm" type="button" disabled={loading || saving || !selected} onClick={() => void save()}>{saving ? "Saving…" : "Save mapping"}</button>
      {message && <p className="ui-helper" role="status">{message}</p>}
      {error && <p className="ui-error" role="alert">{error}</p>}
    </section>;
  }

  return <section className="crm-card clc-summary" aria-label="Appointment service">
    <div className="clc-summary-lead"><span><b>Appointment service</b><small>Maps the session type used when someone books a visit here. This writes to the live location and does not turn a calendar on.</small></span></div>
    <label className="clc-search">
      <span className="clc-subline">Session type</span>
      {sessionSelect}
    </label>
    <button className="crm-btn gold" type="button" disabled={loading || saving || !selected} onClick={() => void save()}>{saving ? "Saving…" : "Save mapping"}</button>
    {message && <p className="clc-muted" role="status">{message}</p>}
    {error && <p className="clc-muted" role="alert">{error}</p>}
  </section>;
}
