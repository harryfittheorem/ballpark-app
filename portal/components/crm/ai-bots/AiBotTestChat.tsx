"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Send } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { api, errorText, formatWhen, usd, type BotDetail } from "./api";

/**
 * Private test chat. Messages go through the real pipeline (checks, model,
 * actions, guardrails) on the test channel: nothing leaves the portal. Each
 * bot reply shows the model, tokens, cost and why that model was used.
 */

interface ReplyMeta { calls: number; input_tokens: number; output_tokens: number; cost_usd: number; latency_ms: number; models: string[]; route_reason: string | null }
interface ChatMessage { author: "contact" | "bot" | "staff"; body: string; created_at: string; kind: "reply" | "fallback" | "handoff_notice" | null; meta: ReplyMeta | null }
interface Transcript extends Record<string, unknown> {
  conversation: { id: string; state: "active" | "handoff" | "closed"; handoff_reason: string | null; version: number | null; version_status: "draft" | "published" | null };
  messages: ChatMessage[];
  pending_deliveries: { kind: string; state: string; reason: string | null; release_at: string | null }[];
  waiting: number;
  deferred_until: string | null;
}

const ROUTE_LABEL: Record<string, string> = { default_model: "main model" };
const KIND_LABEL: Record<string, string> = { fallback: "“Stuck” message", handoff_notice: "Handed to a person" };
const POLL_MS = 1500;
const MAX_POLLS = 120;

export function AiBotTestChat({ detail, dirty, onSpent }: { detail: BotDetail; dirty: boolean; onSpent?: () => void }) {
  const hasDraft = !!detail.draft;
  const hasLive = !!detail.live;
  const [target, setTarget] = useState<"draft" | "live">(hasDraft ? "draft" : "live");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [pollKey, setPollKey] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  const modelName = (id: string) => detail.models.find((m) => m.model_id === id)?.display_name ?? id;

  const load = useCallback(async (id: string) => {
    const data = await api<Transcript>(`/api/crm/ai-bots/test?conversation_id=${id}`);
    setTranscript(data);
    return data;
  }, []);

  useEffect(() => {
    if (!conversationId) return;
    let stopped = false;
    let count = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const data = await load(conversationId);
        if (stopped) return;
        const busy = data.waiting > 0 && !data.deferred_until;
        count += 1;
        if (busy && count < MAX_POLLS) timer = setTimeout(tick, POLL_MS);
        else onSpent?.();
      } catch (e) {
        if (!stopped) setError(errorText(e, "The test chat could not be loaded."));
      }
    };
    void tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [conversationId, pollKey, load, onSpent]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [transcript?.messages.length]);

  async function send() {
    const message = text.trim();
    if (!message) return;
    setSending(true);
    setError("");
    try {
      const result = await api<{ conversation_id: string }>("/api/crm/ai-bots/test", {
        method: "POST",
        body: { bot_id: detail.bot.id, message, ...(conversationId ? { conversation_id: conversationId } : { version: target }) },
      });
      setText("");
      setConversationId(result.conversation_id);
      setPollKey((k) => k + 1);
    } catch (e) {
      setError(errorText(e, "The message was not sent."));
    } finally {
      setSending(false);
    }
  }

  function reset() {
    setConversationId(null);
    setTranscript(null);
    setError("");
    setText("");
  }

  const conversation = transcript?.conversation;
  const thinking = !!transcript && transcript.waiting > 0 && !transcript.deferred_until;
  const held = transcript?.pending_deliveries.find((d) => d.state === "held");
  const totalCost = (transcript?.messages ?? []).reduce((sum, m) => sum + (m.meta?.cost_usd ?? 0), 0);

  return (
    <div className="aib-stack">
      <p className="aib-notice">Test chats stay inside the portal. They use the real checks, model and actions (with the practice calendar), and they do cost a little: each reply shows its cost.</p>
      <div className="aib-toolbar">
        {!conversationId ? (
          <div className="aib-inline" role="radiogroup" aria-label="Which version to test">
            <span className="ui-label">Test</span>
            <label className="aib-radio"><input type="radio" name="aib-target" checked={target === "draft"} disabled={!hasDraft} onChange={() => setTarget("draft")} /> Draft{detail.draft ? ` (version ${detail.draft.version})` : ""}</label>
            <label className="aib-radio"><input type="radio" name="aib-target" checked={target === "live"} disabled={!hasLive} onChange={() => setTarget("live")} /> Live{detail.live ? ` (version ${detail.live.version})` : ""}</label>
          </div>
        ) : (
          <span className="aib-muted">
            Testing {conversation?.version_status === "draft" ? "the draft" : "a published version"}{conversation?.version ? `, version ${conversation.version}` : ""} · total {usd(totalCost)}
          </span>
        )}
        <Button variant="ghost" size="sm" type="button" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={reset} disabled={!conversationId}>New test chat</Button>
      </div>
      {dirty && target === "draft" ? <p className="aib-warning" role="status">You have unsaved changes. The test chat uses the last saved draft.</p> : null}

      <div className="aib-chat" aria-live="polite" aria-label="Test conversation">
        {!transcript?.messages.length && !thinking ? <p className="aib-muted aib-center">Write a message as a parent would, for example “Do you have lessons for a 10 year old this week?”</p> : null}
        {transcript?.messages.map((m, i) => (
          <div key={i} className={`aib-msg ${m.author === "contact" ? "is-contact" : "is-bot"}`}>
            <div className="aib-bubble">{m.body}</div>
            {m.author !== "contact" ? (
              <div className="aib-meta">
                {m.kind && KIND_LABEL[m.kind] ? <Badge tone={m.kind === "handoff_notice" ? "warning" : "danger"}>{KIND_LABEL[m.kind]}</Badge> : null}
                {m.meta ? (
                  <span>
                    {m.meta.models.map(modelName).join(", ")} · {m.meta.input_tokens.toLocaleString()} in / {m.meta.output_tokens.toLocaleString()} out tokens
                    {" "}· {usd(m.meta.cost_usd)} · {m.meta.calls} call{m.meta.calls === 1 ? "" : "s"} · {(m.meta.latency_ms / 1000).toFixed(1)}s
                    {" "}· why this model: {ROUTE_LABEL[m.meta.route_reason ?? ""] ?? m.meta.route_reason ?? "main model"}
                  </span>
                ) : <span>No AI call (set message)</span>}
              </div>
            ) : null}
          </div>
        ))}
        {thinking ? <div className="aib-msg is-bot"><div className="aib-bubble aib-typing" aria-label="The bot is replying">…</div></div> : null}
        <div ref={endRef} />
      </div>

      {transcript?.deferred_until ? <p className="aib-warning" role="status">Quiet hours: the reply will be worked out after {formatWhen(transcript.deferred_until, detail.location.timezone)}.</p> : null}
      {held ? <p className="aib-warning" role="status">A reply is held for quiet hours until {formatWhen(held.release_at, detail.location.timezone)}.</p> : null}
      {conversation?.state === "handoff" ? <p className="aib-warning" role="status">This chat was handed to a person{conversation.handoff_reason ? ` (${conversation.handoff_reason.split(":")[0]})` : ""}. The bot stays quiet now. Start a new test chat to try again.</p> : null}
      {error ? <p className="ui-error" role="alert">{error}</p> : null}

      <form className="aib-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <label className="aib-sr-only" htmlFor="aib-test-message">Test message</label>
        <textarea id="aib-test-message" className="ui-input" rows={2} maxLength={1000} placeholder="Type a message as a parent…" value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} />
        <Button type="submit" icon={<Send size={14} aria-hidden="true" />} loading={sending} disabled={!text.trim() || (!conversationId && !(target === "draft" ? hasDraft : hasLive))}>Send</Button>
      </form>
    </div>
  );
}
