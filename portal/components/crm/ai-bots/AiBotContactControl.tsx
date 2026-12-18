"use client";

import { useCallback, useEffect, useState } from "react";
import { readJsonResponse } from "@/lib/crm/safe-json";
import { formatWhen } from "./api";

/**
 * AI bot Enable/Disable for one contact, shown in the inbox contact panel next
 * to DND. Hidden when AI Bots is off, the location has no bot, or the person
 * cannot open AI Bots. The bot never texts first: Enable only lets it answer
 * when this contact texts in. DND always wins; a booking on the bot's watched
 * calendar turns it off until someone presses Enable again.
 */

interface ContactBotState extends Record<string, unknown> {
  on: boolean;
  label: string;
  reason: string;
  /** False when no bot is turned on at this location, so no one gets a reply yet. */
  bot_on: boolean;
  enabled: boolean;
  dnd: boolean;
  enabled_at: string | null;
  enabled_by_me: boolean;
  disabled_at: string | null;
  disabled_by_me: boolean;
}

async function call(threadId: string, enabled?: boolean): Promise<{ ok: true; state: ContactBotState } | { ok: false; status: number; error: string }> {
  const response = await fetch(`/api/crm/ai-bots/contacts/${threadId}`, {
    method: enabled === undefined ? "GET" : "POST",
    headers: enabled === undefined ? undefined : { "Content-Type": "application/json" },
    body: enabled === undefined ? undefined : JSON.stringify({ enabled }),
    cache: "no-store",
    credentials: "same-origin",
  });
  const parsed = await readJsonResponse<ContactBotState>(response, "AI bot state unavailable");
  return parsed.ok ? { ok: true, state: parsed.data } : { ok: false, status: parsed.status, error: parsed.error };
}

export function AiBotContactControl({ threadId, dnd, timezone, disabled }: { threadId: string; dnd: boolean; timezone?: string; disabled?: boolean }) {
  const [state, setState] = useState<ContactBotState | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const result = await call(threadId);
    if (result.ok) { setState(result.state); setHidden(false); setError(""); }
    else if ([400, 401, 403, 404].includes(result.status)) setHidden(true);
    else setError(result.error);
  }, [threadId]);

  // Reload when the contact or its DND changes.
  useEffect(() => { setState(null); void load(); }, [load, dnd]);

  if (hidden || (!state && !error)) return null;

  const press = async () => {
    if (!state) return;
    setBusy(true);
    setError("");
    const result = await call(threadId, !state.on);
    if (result.ok) setState(result.state);
    else setError(result.error);
    setBusy(false);
  };

  const who = (mine: boolean) => (mine ? "you" : "a team member");
  const history = state?.enabled && state.enabled_at
    ? `Enabled by ${who(state.enabled_by_me)} ${formatWhen(state.enabled_at, timezone)}.`
    : state?.disabled_at ? `Disabled by ${who(state.disabled_by_me)} ${formatWhen(state.disabled_at, timezone)}.` : "";
  // Enable when off for any reason except DND; Disable when on.
  const nextEnable = state ? !state.on : true;

  return (
    <div className="cx-dnd-toggle" style={{ cursor: "default", justifyContent: "space-between" }} aria-live="polite">
      <div>
        <strong>{state ? state.label : "AI bot"}</strong>
        {state && !state.bot_on ? <span>No AI bot is turned on at this location, so no contact gets a bot reply.</span> : null}
        {state ? <span>{state.reason}{history ? ` ${history}` : ""}</span> : null}
        {error ? <span role="alert">{error}</span> : null}
      </div>
      {state ? (
        <button type="button" className="cx-btn" disabled={disabled || busy || (nextEnable && state.dnd)}
          title={nextEnable && state.dnd ? "Turn DND off first" : undefined}
          onClick={() => void press()}>
          {busy ? "Saving…" : nextEnable ? "Enable" : "Disable"}
        </button>
      ) : null}
    </div>
  );
}
