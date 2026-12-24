"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, RefreshCw, Settings2, Unlink, Video, X } from "lucide-react";
import type {
  CalendarConnectionView,
  CalendarConnectionsSnapshot,
  ConnectionProviderId,
  SyncMode,
} from "@/lib/crm/calendar-connections-types";
import "./crm-calendar-connections.css";

type ProviderMeta = {
  id: ConnectionProviderId;
  title: string;
  description: string;
  badgeText: string;
  badgeColor: string;
};

const CALENDAR_ITEMS: ProviderMeta[] = [
  {
    id: "google_calendar",
    title: "Google Calendar",
    description: "Connect your Google Calendar",
    badgeText: "G",
    badgeColor: "#1a73e8",
  },
  // Hidden for now (not in use yet); uncomment to bring back the Outlook Calendar card.
  // {
  //   id: "outlook_calendar",
  //   title: "Outlook Calendar",
  //   description: "Connect your Office 365, Outlook.com, live.com, or hotmail calendar",
  //   badgeText: "O",
  //   badgeColor: "#0078d4",
  // },
  {
    id: "icloud_calendar",
    title: "iCloud Calendar",
    description: "Connect your iCloud Calendar",
    badgeText: "iC",
    badgeColor: "#0284c7",
  },
  {
    id: "calendly",
    title: "Calendly",
    description: "Connect your Calendly account to sync all Calendly events into the system",
    badgeText: "C",
    badgeColor: "#006bff",
  },
];

const VIDEO_ITEMS: ProviderMeta[] = [
  {
    id: "google_meet",
    title: "Google Meet",
    description: "Connect Google Meet to generate a unique meeting link each time",
    badgeText: "M",
    badgeColor: "#0f9d58",
  },
  // Hidden for now (not in use yet); uncomment to bring back the Zoom card.
  // {
  //   id: "zoom",
  //   title: "Zoom",
  //   description: "Connect Zoom to generate a unique meeting link each time",
  //   badgeText: "Z",
  //   badgeColor: "#2d8cff",
  // },
  {
    id: "microsoft_teams",
    title: "Microsoft Teams",
    description: "Connect Microsoft Teams to generate a unique meeting link each time",
    badgeText: "T",
    badgeColor: "#5b5fc7",
  },
];

const SYNC_MODE_LABELS: Record<SyncMode, string> = {
  two_way: "Two-way sync (manage CRM from this calendar)",
  one_way: "One-way sync (push CRM bookings & check conflicts)",
  read_only: "Check conflicts only",
};

function fmtSynced(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
}

export default function CRMCalendarConnections({ locationId }: { locationId: string }) {
  const [snapshot, setSnapshot] = useState<CalendarConnectionsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyProvider, setBusyProvider] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Credential modals for iCloud & Calendly
  const [icloudOpen, setIcloudOpen] = useState(false);
  const [appleId, setAppleId] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [calendlyOpen, setCalendlyOpen] = useState(false);
  const [calendlyToken, setCalendlyToken] = useState("");

  // Manage modal for connected calendar settings
  const [manageProvider, setManageProvider] = useState<ConnectionProviderId | null>(null);
  const [draftLinkedId, setDraftLinkedId] = useState("");
  const [draftSyncMode, setDraftSyncMode] = useState<SyncMode>("two_way");
  const [draftConflicts, setDraftConflicts] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/crm/calendar-connections?location_id=${encodeURIComponent(locationId)}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.snapshot) {
        throw new Error(json?.error || `Could not load calendar connections (${res.status}).`);
      }
      setSnapshot(json.snapshot as CalendarConnectionsSnapshot);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load calendar connections.");
    } finally {
      setLoading(false);
    }
  }, [locationId]);

  useEffect(() => {
    void load();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const connected = params.get("connected");
      const calError = params.get("cal_error");
      if (connected) {
        setNotice(`Connected ${connected.replace(/_/g, " ")} successfully.`);
      } else if (calError) {
        setError(calError);
      }
    }
  }, [load]);

  const byProvider = new Map<ConnectionProviderId, CalendarConnectionView>();
  for (const conn of snapshot?.connections ?? []) {
    byProvider.set(conn.provider, conn);
  }
  const googleCalConnected = byProvider.get("google_calendar")?.status === "connected";

  async function postAction(body: Record<string, unknown>, providerKey: string) {
    setBusyProvider(providerKey);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/crm/calendar-connections", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location_id: locationId, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Request failed (${res.status}).`);
      if (json?.auth_url && typeof json.auth_url === "string") {
        window.location.href = json.auth_url;
        return null;
      }
      if (json?.snapshot) {
        setSnapshot(json.snapshot as CalendarConnectionsSnapshot);
      }
      return json;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Calendar connection action failed.");
      return null;
    } finally {
      setBusyProvider("");
    }
  }

  function openManage(conn: CalendarConnectionView) {
    setManageProvider(conn.provider);
    setDraftLinkedId(conn.linked_calendar_id || conn.available_calendars[0]?.id || "");
    setDraftSyncMode(conn.sync_mode || "two_way");
    setDraftConflicts(conn.conflict_calendar_ids || []);
  }

  async function handleConnect(provider: ConnectionProviderId) {
    const conn = byProvider.get(provider);
    if (provider === "icloud_calendar") {
      setAppleId("");
      setAppPassword("");
      setIcloudOpen(true);
      return;
    }
    if (provider === "calendly") {
      setCalendlyToken("");
      setCalendlyOpen(true);
      return;
    }
    if (provider === "google_meet") {
      if (!googleCalConnected) {
        await postAction({ action: "start_oauth", provider: "google_calendar" }, "google_meet");
        return;
      }
      const res = await postAction({ action: "toggle_google_meet", enabled: true }, "google_meet");
      if (res) setNotice("Google Meet enabled — unique meeting links will be generated for new appointments.");
      return;
    }
    if (conn && !conn.ready) {
      setError(conn.setup_hint || `${provider.replace(/_/g, " ")} OAuth credentials are not configured yet.`);
      return;
    }
    await postAction({ action: "start_oauth", provider }, provider);
  }

  const managedConn = manageProvider ? byProvider.get(manageProvider) || null : null;

  return (
    <div className="cal-conn">
      {error && (
        <div className="cal-conn-alert" role="alert">
          <span>{error}</span>
          <button type="button" className="cal-conn-btn" onClick={() => setError("")}>Dismiss</button>
        </div>
      )}
      {notice && (
        <div className="cal-conn-toast" role="status">
          <span>{notice}</span>
          <button type="button" className="cal-conn-btn" onClick={() => setNotice("")}>Dismiss</button>
        </div>
      )}

      {/* Connected Calendars */}
      <section className="cal-conn-card" aria-label="Connected calendars">
        <header className="cal-conn-head">
          <h2>Connected calendars</h2>
          <p>Easily connect your third-party calendar(s) to check availability, update appointments as they&apos;re scheduled and avoid double bookings.</p>
        </header>
        <div className="cal-conn-list">
          {CALENDAR_ITEMS.map(item => {
            const conn = byProvider.get(item.id);
            const connected = conn?.status === "connected";
            const busy = busyProvider === item.id || loading;
            return (
              <div className="cal-conn-row" key={item.id}>
                <div className="cal-conn-row-left">
                  <span className="cal-conn-icon" style={{ color: item.badgeColor }} aria-hidden="true">
                    {item.badgeText}
                  </span>
                  <div className="cal-conn-meta">
                    <div className="cal-conn-title-row">
                      <strong>{item.title}</strong>
                      <Info size={13} style={{ color: "var(--ui-text-2)", opacity: 0.7 }} aria-hidden="true" />
                      {connected && (
                        <span className="cal-conn-badge ok">
                          <CheckCircle2 size={11} /> Connected
                        </span>
                      )}
                      {conn?.status === "error" && (
                        <span className="cal-conn-badge warn">Needs attention</span>
                      )}
                    </div>
                    <small>{item.description}</small>
                    {connected && conn && (
                      <div className="cal-conn-connected-line">
                        {conn.account_email && <span><strong>{conn.account_email}</strong></span>}
                        {conn.linked_calendar_name && <span>· Linked: {conn.linked_calendar_name}</span>}
                        <span>· {SYNC_MODE_LABELS[conn.sync_mode]}</span>
                        {conn.last_synced_at && <span>· Synced {fmtSynced(conn.last_synced_at)}</span>}
                      </div>
                    )}
                    {!connected && conn && !conn.ready && conn.setup_hint && (
                      <small style={{ color: "#b45309", marginTop: 2 }}>{conn.setup_hint}</small>
                    )}
                  </div>
                </div>
                <div className="cal-conn-actions">
                  {connected && conn ? (
                    <>
                      <button type="button" className="cal-conn-btn" disabled={busy} onClick={() => openManage(conn)}>
                        <Settings2 size={13} /> Manage
                      </button>
                      <button
                        type="button"
                        className="cal-conn-btn"
                        disabled={busy}
                        onClick={async () => {
                          const res = await postAction({ action: "sync_now", provider: item.id }, item.id);
                          if (res) setNotice(`${item.title} synced.`);
                        }}
                      >
                        <RefreshCw size={13} /> Sync
                      </button>
                      <button
                        type="button"
                        className="cal-conn-btn danger"
                        disabled={busy}
                        onClick={async () => {
                          if (!window.confirm(`Disconnect ${item.title}?`)) return;
                          const res = await postAction({ action: "disconnect", provider: item.id }, item.id);
                          if (res) setNotice(`${item.title} disconnected.`);
                        }}
                      >
                        <Unlink size={13} /> Disconnect
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="cal-conn-btn primary"
                      disabled={busy}
                      onClick={() => void handleConnect(item.id)}
                    >
                      {busyProvider === item.id ? "Connecting…" : "Connect"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Video Conferencing */}
      <section className="cal-conn-card" aria-label="Video conferencing">
        <header className="cal-conn-head">
          <h2>Video conferencing</h2>
          <p>Automatically generate unique meeting links and share them whenever an appointment is scheduled.</p>
        </header>

        {!googleCalConnected && (
          <div className="cal-conn-notice" role="status">
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>Google Meet requires Google Calendar to be connected. Please connect your Google Calendar to proceed.</span>
          </div>
        )}

        <div className="cal-conn-list">
          {VIDEO_ITEMS.map(item => {
            const conn = byProvider.get(item.id);
            const connected = conn?.status === "connected";
            const busy = busyProvider === item.id || loading;
            const isMeetBlocked = item.id === "google_meet" && !googleCalConnected;
            return (
              <div className="cal-conn-row" key={item.id}>
                <div className="cal-conn-row-left">
                  <span className="cal-conn-icon" style={{ color: item.badgeColor }} aria-hidden="true">
                    <Video size={16} />
                  </span>
                  <div className="cal-conn-meta">
                    <div className="cal-conn-title-row">
                      <strong>{item.title}</strong>
                      <Info size={13} style={{ color: "var(--ui-text-2)", opacity: 0.7 }} aria-hidden="true" />
                      {connected && (
                        <span className="cal-conn-badge ok">
                          <CheckCircle2 size={11} /> Connected
                        </span>
                      )}
                    </div>
                    <small>{item.description}</small>
                    {connected && conn?.account_email && (
                      <div className="cal-conn-connected-line">
                        <span><strong>{conn.account_email}</strong> · Auto-generates meeting links for new appointments</span>
                      </div>
                    )}
                    {!connected && !isMeetBlocked && conn && !conn.ready && conn.setup_hint && (
                      <small style={{ color: "#b45309", marginTop: 2 }}>{conn.setup_hint}</small>
                    )}
                  </div>
                </div>
                <div className="cal-conn-actions">
                  {connected ? (
                    <button
                      type="button"
                      className="cal-conn-btn danger"
                      disabled={busy}
                      onClick={async () => {
                        const res = item.id === "google_meet"
                          ? await postAction({ action: "toggle_google_meet", enabled: false }, item.id)
                          : await postAction({ action: "disconnect", provider: item.id }, item.id);
                        if (res) setNotice(`${item.title} disconnected.`);
                      }}
                    >
                      <Unlink size={13} /> Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="cal-conn-btn primary"
                      disabled={busy}
                      onClick={() => void handleConnect(item.id)}
                    >
                      {busyProvider === item.id
                        ? "Connecting…"
                        : isMeetBlocked
                          ? "Connect Google calendar"
                          : "Connect"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* iCloud CalDAV Modal */}
      {icloudOpen && (
        <div className="cal-conn-modal-overlay" role="dialog" aria-modal="true" aria-label="Connect iCloud Calendar">
          <div className="cal-conn-modal">
            <div className="cal-conn-modal-head">
              <h3>Connect iCloud Calendar</h3>
              <button type="button" className="cal-conn-btn" onClick={() => setIcloudOpen(false)} aria-label="Close"><X size={14} /></button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--ui-text-2)" }}>
              Enter your Apple ID email and an App-Specific Password generated at appleid.apple.com. Your credentials are encrypted before storage.
            </p>
            <label className="cal-conn-field">
              Apple ID email
              <input type="email" placeholder="you@icloud.com" value={appleId} onChange={e => setAppleId(e.target.value)} />
            </label>
            <label className="cal-conn-field">
              App-Specific Password
              <input type="password" placeholder="xxxx-xxxx-xxxx-xxxx" value={appPassword} onChange={e => setAppPassword(e.target.value)} />
            </label>
            <div className="cal-conn-modal-foot">
              <button type="button" className="cal-conn-btn" onClick={() => setIcloudOpen(false)}>Cancel</button>
              <button
                type="button"
                className="cal-conn-btn primary"
                disabled={busyProvider === "icloud_calendar" || !appleId.trim() || appPassword.trim().length < 8}
                onClick={async () => {
                  const res = await postAction(
                    { action: "connect_icloud", apple_id: appleId.trim(), app_password: appPassword.trim() },
                    "icloud_calendar",
                  );
                  if (res) {
                    setIcloudOpen(false);
                    setNotice("iCloud Calendar connected.");
                  }
                }}
              >
                {busyProvider === "icloud_calendar" ? "Verifying…" : "Connect iCloud"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Calendly Token Modal */}
      {calendlyOpen && (
        <div className="cal-conn-modal-overlay" role="dialog" aria-modal="true" aria-label="Connect Calendly">
          <div className="cal-conn-modal">
            <div className="cal-conn-modal-head">
              <h3>Connect Calendly</h3>
              <button type="button" className="cal-conn-btn" onClick={() => setCalendlyOpen(false)} aria-label="Close"><X size={14} /></button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--ui-text-2)" }}>
              Paste a Calendly Personal Access Token from Calendly → Integrations → API &amp; Webhooks to sync your Calendly events into the CRM.
            </p>
            <label className="cal-conn-field">
              Calendly Personal Access Token
              <input type="password" placeholder="eyJraWQiOi..." value={calendlyToken} onChange={e => setCalendlyToken(e.target.value)} />
            </label>
            <div className="cal-conn-modal-foot">
              <button type="button" className="cal-conn-btn" onClick={() => setCalendlyOpen(false)}>Cancel</button>
              <button
                type="button"
                className="cal-conn-btn primary"
                disabled={busyProvider === "calendly" || calendlyToken.trim().length < 20}
                onClick={async () => {
                  const res = await postAction(
                    { action: "connect_calendly_token", token: calendlyToken.trim() },
                    "calendly",
                  );
                  if (res) {
                    setCalendlyOpen(false);
                    setNotice("Calendly connected and event types synced.");
                  }
                }}
              >
                {busyProvider === "calendly" ? "Verifying…" : "Connect Calendly"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manage Connected Calendar Modal */}
      {managedConn && (
        <div className="cal-conn-modal-overlay" role="dialog" aria-modal="true" aria-label="Manage connected calendar">
          <div className="cal-conn-modal">
            <div className="cal-conn-modal-head">
              <h3>Manage {CALENDAR_ITEMS.find(c => c.id === managedConn.provider)?.title}</h3>
              <button type="button" className="cal-conn-btn" onClick={() => setManageProvider(null)} aria-label="Close"><X size={14} /></button>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--ui-text-2)" }}>
              Choose which external calendar receives CRM appointments and which calendars are checked for conflicts to prevent double bookings.
            </p>
            <label className="cal-conn-field">
              Linked calendar (add &amp; manage CRM appointments here)
              <select value={draftLinkedId} onChange={e => setDraftLinkedId(e.target.value)}>
                <option value="">Do not push CRM appointments</option>
                {managedConn.available_calendars.map(cal => (
                  <option key={cal.id} value={cal.id}>
                    {cal.name}{cal.primary ? " (Primary)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="cal-conn-field">
              Sync direction
              <select value={draftSyncMode} onChange={e => setDraftSyncMode(e.target.value as SyncMode)}>
                <option value="two_way">{SYNC_MODE_LABELS.two_way}</option>
                <option value="one_way">{SYNC_MODE_LABELS.one_way}</option>
                <option value="read_only">{SYNC_MODE_LABELS.read_only}</option>
              </select>
            </label>
            <div className="cal-conn-field">
              <span>Check for conflicts in these calendars</span>
              <div className="cal-conn-checklist">
                {managedConn.available_calendars.length ? managedConn.available_calendars.map(cal => {
                  const checked = draftConflicts.includes(cal.id);
                  return (
                    <label key={cal.id} className="cal-conn-check-item">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={e => {
                          setDraftConflicts(prev =>
                            e.target.checked ? [...new Set([...prev, cal.id])] : prev.filter(id => id !== cal.id),
                          );
                        }}
                      />
                      <span>{cal.name}{cal.primary ? " (Primary)" : ""}</span>
                    </label>
                  );
                }) : (
                  <small style={{ color: "var(--ui-text-2)" }}>Click Sync on this calendar to load your external calendars.</small>
                )}
              </div>
            </div>
            <div className="cal-conn-modal-foot">
              <button type="button" className="cal-conn-btn" onClick={() => setManageProvider(null)}>Cancel</button>
              <button
                type="button"
                className="cal-conn-btn primary"
                disabled={busyProvider === managedConn.provider}
                onClick={async () => {
                  const linked = managedConn.available_calendars.find(c => c.id === draftLinkedId);
                  const res = await postAction(
                    {
                      action: "update_settings",
                      provider: managedConn.provider,
                      linked_calendar_id: draftLinkedId || null,
                      linked_calendar_name: linked?.name || null,
                      conflict_calendar_ids: draftConflicts,
                      sync_mode: draftSyncMode,
                    },
                    managedConn.provider,
                  );
                  if (res) {
                    setManageProvider(null);
                    setNotice("Calendar sync settings saved.");
                  }
                }}
              >
                {busyProvider === managedConn.provider ? "Saving…" : "Save settings"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
