"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Columns2, RotateCcw, Send } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { routeReasonLabel, SIGNAL_LABELS, type RouteSignal } from "@/lib/crm/ai-bots/routing";
import { DEFAULT_TEST_CONTACT, type BotSettings, type TestContact, type TestOverrides } from "@/lib/crm/ai-bots/settings";
import { api, errorText, formatWhen, usd, type BotDetail, type ModelOption } from "./api";
import { SelectField, ToggleField } from "./AiBotFields";

/**
 * Private test chat. Messages go through the real pipeline (checks, model,
 * actions, guardrails) on the test channel: nothing leaves the portal. Each
 * bot reply shows the model, tokens, cost and why that model was used.
 *
 * Compare mode runs two test chats side by side: the left one as configured,
 * the right one with a different model, effort, thinking or smart-switching
 * choice. Each message is sent to both.
 */

interface ReplyMeta { calls: number; input_tokens: number; output_tokens: number; cost_usd: number; latency_ms: number; models: string[]; route_reason: string | null; signals: string[]; sticky: boolean }
interface ChatMessage { author: "contact" | "bot" | "staff"; body: string; created_at: string; kind: "reply" | "fallback" | "handoff_notice" | null; meta: ReplyMeta | null }
interface Transcript extends Record<string, unknown> {
  conversation: {
    id: string; state: "active" | "handoff" | "closed"; handoff_reason: string | null; version: number | null; version_status: "draft" | "published" | null;
    compare: TestOverrides | null; on_stronger_model: boolean;
    contact?: TestContact; contact_state?: { on: boolean; label: string; reason: string }; last_skip?: string | null;
  };
  messages: ChatMessage[];
  pending_deliveries: { kind: string; state: string; reason: string | null; release_at: string | null }[];
  waiting: number;
  deferred_until: string | null;
}

type Side = "left" | "right";
type CompareSettings = Required<TestOverrides>;

const KIND_LABEL: Record<string, string> = { fallback: "“Stuck” message", handoff_notice: "Handed to a person" };
const POLL_MS = 1500;
const MAX_POLLS = 120;

function fitModel(model: ModelOption | undefined, choice: CompareSettings): CompareSettings {
  if (!model) return choice;
  const effort = model.efforts.includes(choice.effort) ? choice.effort : (model.efforts[0] as CompareSettings["effort"]);
  const thinking = choice.thinking === "off" && !model.thinking_off_efforts.includes(effort) ? "adaptive" : choice.thinking;
  return { ...choice, effort, thinking };
}

function initialCompare(settings: BotSettings | undefined, models: ModelOption[]): CompareSettings | null {
  if (!settings) return null;
  const other = models.find((m) => m.model_id !== settings.default_model);
  const base: CompareSettings = { default_model: other?.model_id ?? settings.default_model, effort: settings.effort, thinking: settings.thinking, routing_mode: settings.routing.mode };
  return fitModel(other, base);
}

/** One test conversation, polled until the bot has answered. */
function ChatPane({ conversationId, pollKey, title, detail, onSpent, onTotal, emptyHint }: {
  conversationId: string | null;
  pollKey: number;
  title?: string;
  detail: BotDetail;
  onSpent?: () => void;
  onTotal?: (usd: number, version: { status: string | null; number: number | null }) => void;
  emptyHint: string;
}) {
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const modelName = (id: string) => detail.models.find((m) => m.model_id === id)?.display_name ?? id;

  useEffect(() => {
    setTranscript(null);
    setError("");
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) return;
    let stopped = false;
    let count = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const data = await api<Transcript>(`/api/crm/ai-bots/test?conversation_id=${conversationId}`);
        if (stopped) return;
        setTranscript(data);
        setError("");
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
  }, [conversationId, pollKey, onSpent]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "nearest" }); }, [transcript?.messages.length]);

  const totalCost = (transcript?.messages ?? []).reduce((sum, m) => sum + (m.meta?.cost_usd ?? 0), 0);
  useEffect(() => {
    onTotal?.(totalCost, { status: transcript?.conversation.version_status ?? null, number: transcript?.conversation.version ?? null });
  }, [onTotal, totalCost, transcript?.conversation.version_status, transcript?.conversation.version]);

  const conversation = transcript?.conversation;
  const thinking = !!transcript && transcript.waiting > 0 && !transcript.deferred_until;
  const held = transcript?.pending_deliveries.find((d) => d.state === "held");

  return (
    <div className="aib-pane">
      {title ? (
        <div className="aib-pane-head">
          <strong>{title}</strong>
          <span className="aib-muted">{conversation ? `${usd(totalCost)} so far` : ""}{conversation?.on_stronger_model ? " · on the stronger model" : ""}</span>
        </div>
      ) : null}
      <div className="aib-chat" aria-live="polite" aria-label={title ? `Test conversation: ${title}` : "Test conversation"}>
        {!transcript?.messages.length && !thinking ? <p className="aib-muted aib-center">{emptyHint}</p> : null}
        {transcript?.messages.map((m, i) => (
          <div key={i} className={`aib-msg ${m.author === "contact" ? "is-contact" : "is-bot"}`}>
            <div className="aib-bubble">{m.body}</div>
            {m.author !== "contact" ? (
              <div className="aib-meta">
                {m.kind && KIND_LABEL[m.kind] ? <Badge tone={m.kind === "handoff_notice" ? "warning" : "danger"}>{KIND_LABEL[m.kind]}</Badge> : null}
                {m.meta ? (
                  <>
                    <span>
                      {m.meta.models.map(modelName).join(", ")} · {m.meta.input_tokens.toLocaleString()} in / {m.meta.output_tokens.toLocaleString()} out tokens
                      {" "}· {usd(m.meta.cost_usd)} · {m.meta.calls} call{m.meta.calls === 1 ? "" : "s"} · {(m.meta.latency_ms / 1000).toFixed(1)}s
                    </span>
                    <span>Why this model: {routeReasonLabel(m.meta.route_reason)}</span>
                    {m.meta.signals.length && !m.meta.sticky ? (
                      <span className="aib-chips">
                        {m.meta.signals.map((s) => <Badge key={s} tone="info">{SIGNAL_LABELS[s as RouteSignal] ?? s}</Badge>)}
                      </span>
                    ) : null}
                  </>
                ) : <span>No AI call (set message)</span>}
              </div>
            ) : null}
          </div>
        ))}
        {thinking ? <div className="aib-msg is-bot"><div className="aib-bubble aib-typing" aria-label="The bot is replying">…</div></div> : null}
        <div ref={endRef} />
      </div>
      {conversation?.last_skip ? <p className="aib-warning" role="status">No reply to the last message: {conversation.last_skip}</p> : null}
      {transcript?.deferred_until ? <p className="aib-warning" role="status">Quiet hours: the reply will be worked out after {formatWhen(transcript.deferred_until, detail.location.timezone)}.</p> : null}
      {held ? <p className="aib-warning" role="status">A reply is held for quiet hours until {formatWhen(held.release_at, detail.location.timezone)}.</p> : null}
      {conversation?.state === "handoff" ? (
        <p className="aib-warning" role="status">
          This chat was handed to a person{conversation.handoff_reason ? ` (${conversation.handoff_reason.split(":")[0].replace(/_/g, " ")})` : ""}. The bot stays quiet now. Start a new test chat to try again.
        </p>
      ) : null}
      {error ? <p className="ui-error" role="alert">{error}</p> : null}
    </div>
  );
}

export function AiBotTestChat({ detail, dirty, onSpent }: { detail: BotDetail; dirty: boolean; onSpent?: () => void }) {
  const hasDraft = !!detail.draft;
  const hasLive = !!detail.live;
  const [target, setTarget] = useState<"draft" | "live">(hasDraft ? "draft" : "live");
  const [comparing, setComparing] = useState(false);
  const targetSettings = target === "draft" ? detail.draft?.settings : detail.live?.settings;
  const [compare, setCompare] = useState<CompareSettings | null>(() => initialCompare(targetSettings, detail.models));
  const [ids, setIds] = useState<Record<Side, string | null>>({ left: null, right: null });
  const [pollKeys, setPollKeys] = useState<Record<Side, number>>({ left: 0, right: 0 });
  const [totals, setTotals] = useState<Record<Side, number>>({ left: 0, right: 0 });
  const [version, setVersion] = useState<{ status: string | null; number: number | null }>({ status: null, number: null });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [contact, setContact] = useState<TestContact>({ ...DEFAULT_TEST_CONTACT });

  const started = !!ids.left || !!ids.right;
  const compareModel = detail.models.find((m) => m.model_id === compare?.default_model);

  useEffect(() => {
    if (!started) setCompare(initialCompare(targetSettings, detail.models));
  }, [started, targetSettings, detail.models]);

  const onLeftTotal = useCallback((value: number, v: { status: string | null; number: number | null }) => {
    setTotals((t) => (t.left === value ? t : { ...t, left: value }));
    setVersion((current) => (current.status === v.status && current.number === v.number ? current : v));
  }, []);
  const onRightTotal = useCallback((value: number) => setTotals((t) => (t.right === value ? t : { ...t, right: value })), []);

  async function sendTo(side: Side, message: string): Promise<void> {
    const id = ids[side];
    const body = id
      ? { bot_id: detail.bot.id, message, conversation_id: id, contact }
      : { bot_id: detail.bot.id, message, version: target, contact, ...(side === "right" && compare ? { compare } : {}) };
    const result = await api<{ conversation_id: string }>("/api/crm/ai-bots/test", { method: "POST", body });
    setIds((current) => ({ ...current, [side]: result.conversation_id }));
    setPollKeys((current) => ({ ...current, [side]: current[side] + 1 }));
  }

  async function send() {
    const message = text.trim();
    if (!message) return;
    setSending(true);
    setError("");
    const sides: Side[] = comparing ? ["left", "right"] : ["left"];
    const results = await Promise.allSettled(sides.map((side) => sendTo(side, message)));
    const failed = results.map((r, i) => ({ r, side: sides[i] })).filter((x) => x.r.status === "rejected");
    if (failed.length < sides.length) setText("");
    if (failed.length) {
      const reason = (failed[0].r as PromiseRejectedResult).reason;
      const where = comparing ? (failed.length === 2 ? "either chat" : failed[0].side === "left" ? "the left chat" : "the right chat") : "";
      setError(`${errorText(reason, "The message was not sent.")}${where ? ` (not sent to ${where})` : ""}`);
    }
    setSending(false);
  }

  function reset() {
    setIds({ left: null, right: null });
    setTotals({ left: 0, right: 0 });
    setVersion({ status: null, number: null });
    setError("");
    setText("");
  }

  const updateCompare = (fn: (c: CompareSettings) => CompareSettings) => setCompare((c) => (c ? fn(c) : c));
  const canSendNew = target === "draft" ? hasDraft : hasLive;
  const compareSummary = compare
    ? `${compareModel?.display_name ?? compare.default_model}, ${compare.effort === "xhigh" ? "extra high" : compare.effort} effort, thinking ${compare.thinking === "off" ? "off" : "on"}, smart switching ${compare.routing_mode === "rules" ? "on" : "off"}`
    : "";

  return (
    <div className="aib-stack">
      <p className="aib-notice">Test chats stay inside the portal. They use the real checks, model and actions (with the practice calendar), and they do cost a little: each reply shows its cost. Comparing sends every message twice, so it costs about double.</p>
      <div className="aib-toolbar">
        {!started ? (
          <div className="aib-inline">
            <div className="aib-inline" role="radiogroup" aria-label="Which version to test">
              <span className="ui-label">Test</span>
              <label className="aib-radio"><input type="radio" name="aib-target" checked={target === "draft"} disabled={!hasDraft} onChange={() => setTarget("draft")} /> Draft{detail.draft ? ` (version ${detail.draft.version})` : ""}</label>
              <label className="aib-radio"><input type="radio" name="aib-target" checked={target === "live"} disabled={!hasLive} onChange={() => setTarget("live")} /> Live{detail.live ? ` (version ${detail.live.version})` : ""}</label>
            </div>
            <Button variant={comparing ? "primary" : "ghost"} size="sm" type="button" aria-pressed={comparing} disabled={!compare}
              icon={<Columns2 size={14} aria-hidden="true" />} onClick={() => setComparing((c) => !c)}>
              Compare two settings
            </Button>
          </div>
        ) : (
          <span className="aib-muted">
            Testing {version.status === "draft" ? "the draft" : version.status ? "a published version" : "…"}{version.number ? `, version ${version.number}` : ""}
            {" "}· total {usd(totals.left + (comparing ? totals.right : 0))}
          </span>
        )}
        <Button variant="ghost" size="sm" type="button" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={reset} disabled={!started}>New test chat</Button>
      </div>
      <section className="aib-section" aria-label="Pretend contact">
        <header>
          <h3>Pretend contact</h3>
          <p className="ui-helper">On a real channel the bot only answers contacts that are enabled, not on DND and not stopped by a booking on the watched calendar. Change these to see what happens; they apply from the next message{comparing ? ", in both chats" : ""}.</p>
        </header>
        <div className="aib-contact-switches">
          <ToggleField label="Enabled" checked={contact.enabled} onChange={(enabled) => setContact((c) => ({ ...c, enabled }))} />
          <ToggleField label="Booked on the watched calendar" checked={contact.booked} onChange={(booked) => setContact((c) => ({ ...c, booked }))} />
          <ToggleField label="On DND" checked={contact.dnd} onChange={(dnd) => setContact((c) => ({ ...c, dnd }))} />
        </div>
      </section>
      {dirty && target === "draft" ? <p className="aib-warning" role="status">You have unsaved changes. The test chat uses the last saved draft.</p> : null}

      {comparing && compare && !started ? (
        <section className="aib-section" aria-label="Settings for the right-hand chat">
          <header>
            <h3>Right-hand chat</h3>
            <p>The left chat uses the {target} as saved. The right chat uses the same bot with these changes. Nothing here is saved to the bot.</p>
          </header>
          <div className="aib-grid">
            <SelectField label="Main model" value={compare.default_model}
              onChange={(model) => updateCompare((c) => fitModel(detail.models.find((m) => m.model_id === model), { ...c, default_model: model }))}>
              {detail.models.map((m) => <option key={m.model_id} value={m.model_id}>{m.display_name}</option>)}
            </SelectField>
            <SelectField label="Thinking effort" value={compare.effort}
              onChange={(effort) => updateCompare((c) => fitModel(compareModel, { ...c, effort: effort as CompareSettings["effort"] }))}>
              {(compareModel?.efforts ?? [compare.effort]).map((e) => <option key={e} value={e}>{e === "xhigh" ? "extra high" : e}</option>)}
            </SelectField>
          </div>
          <ToggleField label="Let the model think before replying" checked={compare.thinking === "adaptive"}
            disabled={!compareModel?.thinking_off_efforts.includes(compare.effort) && compare.thinking === "adaptive"}
            helper={compareModel?.thinking_off_efforts.includes(compare.effort) ? undefined : "This model must think at this effort level."}
            onChange={(on) => updateCompare((c) => ({ ...c, thinking: on ? "adaptive" : "off" }))} />
          <ToggleField label="Smart switching" checked={compare.routing_mode === "rules"}
            helper="On: upset or tricky messages go to the stronger model set on the Brain tab."
            onChange={(on) => updateCompare((c) => ({ ...c, routing_mode: on ? "rules" : "off" }))} />
        </section>
      ) : null}

      <div className={comparing ? "aib-compare" : undefined}>
        <ChatPane conversationId={ids.left} pollKey={pollKeys.left} detail={detail} onSpent={onSpent} onTotal={onLeftTotal}
          title={comparing ? "As configured" : undefined}
          emptyHint="Write a message as a parent would, for example “Do you have lessons for a 10 year old this week?”" />
        {comparing ? (
          <ChatPane conversationId={ids.right} pollKey={pollKeys.right} detail={detail} onSpent={onSpent} onTotal={onRightTotal}
            title={`Changed: ${compareSummary}`} emptyHint="The same messages, answered with the changed settings." />
        ) : null}
      </div>

      {error ? <p className="ui-error" role="alert">{error}</p> : null}

      <form className="aib-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <label className="aib-sr-only" htmlFor="aib-test-message">Test message</label>
        <textarea id="aib-test-message" className="ui-input" rows={2} maxLength={1000} placeholder={comparing ? "Type a message as a parent; both chats get it…" : "Type a message as a parent…"} value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} />
        <Button type="submit" icon={<Send size={14} aria-hidden="true" />} loading={sending} disabled={!text.trim() || (!started && !canSendNew)}>Send</Button>
      </form>
    </div>
  );
}
