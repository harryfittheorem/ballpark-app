"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { normalizeCRMState } from "@/lib/crm/normalize";
import { readJsonResponse } from "@/lib/crm/safe-json";
import type { CRMEvent, CRMState, CRMThread } from "@/lib/crm/types";

interface Props {
  locationId: string;
  threadId: string;
  preview?: boolean;
  /** The SMS / Email / Internal note tab strip, drawn in the composer bar like the other channels. */
  composerTabs: ReactNode;
  timezone?: string;
  onChanged?: () => void;
}

const NOTE_KIND = "private note";
const NOTE_MAX = 4000;

/**
 * Internal notes for one contact, inside the Contacts card. Same data as the
 * Conversations "Internal note" tab: a note is an event on the contact's thread,
 * so a note saved in either place shows in both. Notes are staff-only; they are
 * never texted or emailed and the AI never sees them (engine.ts strips them).
 */
export default function CRMContactNotes({ locationId, threadId, preview = false, composerTabs, timezone, onChanged }: Props) {
  const [thread, setThread] = useState<CRMThread | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  // Same key until the save is confirmed, so a retry after a dropped connection cannot save the note twice.
  const pending = useRef<{ text: string; key: string } | null>(null);
  const sequence = useRef(0);

  const query = useCallback(() => {
    const params = new URLSearchParams();
    if (preview) params.set("preview", "1");
    if (locationId) params.set("location_id", locationId);
    return params.size ? `?${params.toString()}` : "";
  }, [locationId, preview]);

  const apply = useCallback((state: CRMState | undefined | null) => {
    if (!state) return false;
    const found = normalizeCRMState(state).threads.find((t) => t.id === threadId) ?? null;
    setThread(found);
    return !!found;
  }, [threadId]);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/crm${query()}`, { credentials: "include", headers: { Accept: "application/json" } });
      const parsed = await readJsonResponse<{ state?: CRMState; error?: string }>(response, "Could not load notes");
      if (request !== sequence.current) return;
      if (!parsed.ok || !parsed.data?.state) throw new Error(parsed.error || parsed.data?.error || "Could not load notes.");
      if (!apply(parsed.data.state)) setError("This contact's conversation could not be found.");
    } catch (failure) {
      if (request === sequence.current) setError(failure instanceof Error ? failure.message : "Could not load notes.");
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, [apply, query]);

  useEffect(() => { setThread(null); setText(""); setNotice(""); pending.current = null; void load(); return () => { sequence.current++; }; }, [load, threadId]);

  /** After a failed save the conversation may have moved on (a new reply bumps its revision): fetch the latest so the next try can succeed. */
  async function refreshQuietly() {
    try {
      const response = await fetch(`/api/crm${query()}`, { credentials: "include", headers: { Accept: "application/json" } });
      const parsed = await readJsonResponse<{ state?: CRMState }>(response, "Could not refresh");
      if (parsed.ok) apply(parsed.data?.state);
    } catch { /* The error already shown stays; the text is kept. */ }
  }

  async function save() {
    const body = text.trim();
    if (!body || saving || !thread) return;
    setSaving(true);
    setError("");
    setNotice("");
    const key = pending.current?.text === body ? pending.current.key : crypto.randomUUID();
    pending.current = { text: body, key };
    try {
      const response = await fetch(`/api/crm${query()}`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ location_id: locationId || undefined, command: { kind: "note", key, thread_id: thread.id, revision: thread.revision, text: body } }),
      });
      const parsed = await readJsonResponse<{ state?: CRMState; error?: string }>(response, "Note was not saved");
      if (!parsed.ok || parsed.data?.error || !parsed.data?.state) {
        if (response.status < 500) pending.current = null;
        if (parsed.data?.state) apply(parsed.data.state);
        throw new Error(parsed.error || parsed.data?.error || `Note was not saved (HTTP ${response.status}).`);
      }
      apply(parsed.data.state);
      pending.current = null;
      setText("");
      setNotice("Private note saved.");
      onChanged?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The note was not confirmed. Your text is still here; try again.");
      await refreshQuietly();
    } finally {
      setSaving(false);
    }
  }

  const notes: CRMEvent[] = (thread?.events ?? []).filter((event) => event.kind === NOTE_KIND);
  const when = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timezone ? { timeZone: timezone } : {}) })
      : "";
  };

  return <div className="cx-email-thread">
    <div className="cx-timeline" aria-label="Internal notes" aria-live="polite">
      {notes.map((note) => <article key={note.id} className="cx-msg-row out">
        <div className="cx-msg-bubble"><strong className="cx-msg-subject">Private staff note</strong><p>{note.body}</p></div>
        <small className="cx-msg-meta">{note.author === "staff" ? "Staff" : note.author}{when(note.at) ? ` · ${when(note.at)}` : ""}{note.simulated ? " · Simulated" : ""}</small>
      </article>)}
      {!notes.length && <div className="cx-empty-chat"><p>{loading ? "Loading notes…" : "No internal notes yet. Notes are only visible to your team."}</p></div>}
    </div>
    {error && <p className="cx-alert" role="alert">{error}</p>}
    {notice && <div className="cx-status-pill" role="status">{notice}</div>}
    <div className="cx-composer">
      <div className="cx-composer-bar">{composerTabs}<span className="cx-sender-pill">Internal note</span></div>
      <textarea aria-label="Private staff note" disabled={saving || !thread} value={text} maxLength={NOTE_MAX}
        onChange={(event) => setText(event.target.value)} placeholder="Add a private note for your team…" />
      <div className="cx-compose-footer">
        <small>Private note · only your team sees this</small>
        <div><button type="button" className="cx-primary" disabled={saving || !thread || !text.trim()} onClick={() => void save()}>{saving ? "Saving…" : "Save note"}</button></div>
      </div>
    </div>
  </div>;
}
