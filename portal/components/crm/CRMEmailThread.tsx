"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GmailStatus, GmailMessage } from "@/lib/crm/gmail-types";

export default function CRMEmailThread({ locationId, threadId, actorId, preview, onSettings }: {
  locationId: string; threadId: string; actorId: string; preview: boolean; onSettings: () => void;
}) {
  const [data, setData] = useState<GmailStatus | null>(null);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const draftKey = `crm-email-draft:${preview}:${actorId}:${locationId}:${threadId}`;
  const attempts = useRef(new Map<string, string>());
  const endpoint = `/api/crm/gmail?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}&conversation_id=${encodeURIComponent(threadId)}`;
  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: "no-store", credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Email is unavailable");
      setData(result); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Email is unavailable"); }
  }, [endpoint]);
  useEffect(() => { setData(null); void load(); }, [load]);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) setDrafts(d => ({ ...d, [threadId]: saved }));
    } catch { setError("Browser draft storage unavailable. Keep this page open until the reply is saved."); }
  }, [draftKey, threadId]);
  const messages = data?.messages.filter(m => m.thread_id === threadId) || [];
  const replyTo = [...messages].reverse().find(m => m.direction === "inbound");
  const mapping = data?.links.find(l => l.thread_id === threadId);
  const text = drafts[threadId] || "";
  async function send() {
    if (!replyTo || !text.trim() || busy) return;
    setBusy(true); setError("");
    const fingerprint = JSON.stringify([threadId, replyTo.id, text]);
    const key = attempts.current.get(fingerprint) || crypto.randomUUID();
    attempts.current.set(fingerprint, key);
    try {
      const response = await fetch(endpoint, { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply", message_id: replyTo.id, key, text, confirm_send: true }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Email was not confirmed. Check status before retrying.");
      setData(result);
      const latestOutbound=(result.messages || []).filter((message: GmailMessage)=>message.thread_id===threadId && message.direction==='outbound').at(0);
      if(!latestOutbound || latestOutbound.status!=='accepted'){
        throw new Error(latestOutbound?.status==='rejected'
          ? "Gmail rejected the email. Your draft is retained."
          : "The email outcome is not confirmed. Your draft is retained. Do not resend; ask support to check the existing attempt.");
      }
      setDrafts(d => ({ ...d, [threadId]: "" }));
      try { sessionStorage.removeItem(draftKey); } catch { /* In-memory draft was cleared after confirmed acceptance. */ }
      attempts.current.delete(fingerprint);
    } catch (e) { setError(e instanceof Error ? e.message : "Email outcome unknown. Check status before retrying."); }
    finally { setBusy(false); }
  }
  async function sync() {
    setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "sync" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Email sync failed");
      setData(result);
    } catch (e) { setError(e instanceof Error ? e.message : "Email sync failed"); }
    finally { setBusy(false); }
  }
  return <div className="cx-email">
    {error && <p className="cx-alert" role="alert">{error}</p>}
    <div className="cx-mail-history">
      {messages.map(m => <article className={`cx-message ${m.direction === "outbound" ? "out" : ""}`} key={m.id}>
        <div className="cx-bubble"><strong>{m.subject}</strong><p>{m.text}</p></div>
        <small>{m.from} · {m.status}{m.direction === "outbound" && m.status === "accepted" ? " by Gmail—not delivery confirmation" : ""}</small>
      </article>)}
      {!messages.length && <p className="cx-empty">{mapping ? "No imported email in this approved thread yet." : "This conversation has no approved email correspondence mapped."}</p>}
    </div>
    <div className="cx-composer">
      <p className="cx-muted">From {data?.mailbox || "No connected mailbox"} · To {mapping?.email || "No approved recipient"}</p>
      <textarea aria-label="Email reply" value={text} onChange={e => {
        const value = e.target.value;
        setDrafts(d => ({ ...d, [threadId]: value }));
        try { sessionStorage.setItem(draftKey, value); } catch { setError("Draft retained in this tab only; browser storage is unavailable."); }
      }} placeholder="Write an email reply…" />
      <div className="cx-compose-footer"><button className="cx-btn" disabled={busy || data?.state !== "connected"} onClick={() => void sync()}>Check for new email</button><button className="cx-primary" disabled={busy || !replyTo || !text.trim() || !mapping || data?.state !== "connected"} onClick={() => void send()}>{busy ? "Sending…" : "Send email"}</button></div>
      {(!mapping || !data?.mailbox) && <button className="cx-link" onClick={onSettings}>Open email settings</button>}
    </div>
  </div>;
}
