"use client";

import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { estimateTokens, knowledgeTokenEstimate } from "@/lib/crm/ai-bots/diff";
import { DEFAULT_OPT_OUT_KEYWORDS } from "@/lib/crm/ai-bots/opt-out";
import type { BotSettings, RoutingSettings } from "@/lib/crm/ai-bots/settings";
import type { ModelOption } from "./api";
import { LinesField, NumberField, Section, SelectField, TextField, ToggleField } from "./AiBotFields";

/**
 * The settings tabs of the bot editor. Each panel edits part of one draft;
 * the editor validates and saves the whole draft.
 */

export type UpdateSettings = (change: (current: BotSettings) => BotSettings) => void;

interface PanelProps {
  settings: BotSettings;
  update: UpdateSettings;
  readOnly: boolean;
}

const EFFORT_HELP: Record<string, string> = {
  low: "Low: quick and cheapest. Good for short text replies.",
  medium: "Medium: a bit more careful, costs more.",
  high: "High: more careful still, slower and dearer.",
  xhigh: "Extra high: for hard problems; rarely worth it for texting.",
  max: "Maximum: slowest and most expensive.",
};

const perMillion = (model?: ModelOption) => (model ? `$${model.input_usd} in / $${model.output_usd} out per million tokens` : "");

export function BrainPanel({ settings, update, readOnly, models }: PanelProps & { models: ModelOption[] }) {
  const main = models.find((m) => m.model_id === settings.default_model);
  const efforts = main?.efforts ?? [settings.effort];
  const canTurnOff = !!main && main.thinking_off_efforts.includes(settings.effort);
  const modelOptions = (current: string) => (
    <>
      {models.map((m) => <option key={m.model_id} value={m.model_id}>{m.display_name}</option>)}
      {!models.some((m) => m.model_id === current) ? <option value={current}>{current} (not available)</option> : null}
    </>
  );
  return (
    <div className="aib-stack">
      <Section title="Models" description="Only Anthropic Claude models are offered. Prices come from the model list and can change.">
        <SelectField label="Main model" value={settings.default_model} disabled={readOnly}
          helper={<>Answers every message. {perMillion(main)}</>}
          onChange={(model) => update((s) => {
            const next = models.find((m) => m.model_id === model);
            const effort = next && !next.efforts.includes(s.effort) ? (next.efforts[0] as BotSettings["effort"]) : s.effort;
            return { ...s, default_model: model, effort };
          })}>
          {modelOptions(settings.default_model)}
        </SelectField>
        <SelectField label="Stronger model" value={settings.escalation_model} disabled={readOnly}
          helper={<>Used when smart switching spots an upset parent or a tricky request. {perMillion(models.find((m) => m.model_id === settings.escalation_model))}</>}
          onChange={(model) => update((s) => ({ ...s, escalation_model: model }))}>
          {modelOptions(settings.escalation_model)}
        </SelectField>
      </Section>
      <RoutingSection settings={settings} update={update} readOnly={readOnly} />

      <Section title="Thinking" description="How much the model thinks before it answers. More thinking can help hard questions, but costs more and is slower.">
        <SelectField label="Thinking effort" value={settings.effort} disabled={readOnly} helper={EFFORT_HELP[settings.effort]}
          onChange={(effort) => update((s) => ({ ...s, effort: effort as BotSettings["effort"], thinking: s.thinking === "off" && !main?.thinking_off_efforts.includes(effort) ? "adaptive" : s.thinking }))}>
          {efforts.map((e) => <option key={e} value={e}>{e === "xhigh" ? "extra high" : e}</option>)}
        </SelectField>
        <ToggleField label="Let the model think before replying" checked={settings.thinking === "adaptive"} disabled={readOnly || (!canTurnOff && settings.thinking === "adaptive")}
          helper={canTurnOff ? "On: it decides how much to think. Off: faster, fewer tokens." : "This model must think at this effort level."}
          onChange={(on) => update((s) => ({ ...s, thinking: on ? "adaptive" : "off" }))} />
      </Section>
      <Section title="Limits" description="Keep replies short and costs predictable.">
        <NumberField label="Reply budget" suffix="tokens" min={64} max={8192} value={settings.max_reply_tokens} disabled={readOnly}
          helper="Includes the model's thinking. 1,024 is plenty for text replies." onChange={(n) => update((s) => ({ ...s, max_reply_tokens: n }))} />
        <NumberField label="Messages it remembers" min={2} max={60} value={settings.history_limit} disabled={readOnly}
          helper="How many earlier messages in the chat the bot reads each time." onChange={(n) => update((s) => ({ ...s, history_limit: n }))} />
        <NumberField label="Action steps per message" min={1} max={8} value={settings.max_tool_loops} disabled={readOnly}
          helper="How many actions (like checking times) it may take before it must answer. After that it hands off to a person." onChange={(n) => update((s) => ({ ...s, max_tool_loops: n }))} />
      </Section>
    </div>
  );
}

const SWITCH_SIGNALS: { key: keyof RoutingSettings["signals"]; label: string; helper: string }[] = [
  { key: "upset", label: "Upset parent", helper: "Words like \"ridiculous\" or \"unacceptable\", or a message in capitals." },
  { key: "sensitive", label: "Refunds, complaints, legal or injuries", helper: "Money back, double charges, cancelling a membership, lawyers, someone getting hurt." },
  { key: "multi_step", label: "Requests with several parts", helper: "Several days, times or children in one message. Length alone never counts." },
  { key: "tool_failure", label: "An action failed", helper: "Checking times or booking did not work, so the next replies use the stronger model." },
  { key: "output_check", label: "A reply was stopped by a check", helper: "A reply broke a rule and was held back, so the next replies use the stronger model." },
  { key: "no_progress", label: "Going round in circles", helper: "Many messages without anything getting done. Questions the bot answers normally don't count, and it never applies to a bot with no actions." },
];

function RoutingSection({ settings, update, readOnly }: PanelProps) {
  const routing = settings.routing;
  const on = routing.mode === "rules";
  const same = settings.escalation_model === settings.default_model;
  const setRouting = (fn: (r: RoutingSettings) => RoutingSettings) => update((s) => ({ ...s, routing: fn(s.routing) }));
  return (
    <Section title="Smart switching" description="Simple messages go to the main model. When something below is spotted, the bot switches to the stronger model for the rest of the chat. Every switch is logged with its reason.">
      <ToggleField label="Switch to the stronger model when needed" checked={on} disabled={readOnly}
        helper={same && on ? "The main and stronger models are the same, so switching changes nothing. Pick a different stronger model above." : "Off: every message uses the main model."}
        onChange={(next) => setRouting((r) => ({ ...r, mode: next ? "rules" : "off" }))} />
      {on ? (
        <>
          {SWITCH_SIGNALS.map((signal) => (
            <ToggleField key={signal.key} label={signal.label} helper={signal.helper} checked={routing.signals[signal.key]} disabled={readOnly}
              onChange={(next) => setRouting((r) => ({ ...r, signals: { ...r.signals, [signal.key]: next } }))} />
          ))}
          {routing.signals.no_progress ? (
            <NumberField label="Messages without progress" min={3} max={30} value={routing.no_progress_turns} disabled={readOnly}
              helper="After this many replies with nothing done, switch to the stronger model."
              onChange={(n) => setRouting((r) => ({ ...r, no_progress_turns: n }))} />
          ) : null}
          <LinesField label="Your own switch words" max={50} value={routing.keywords} disabled={readOnly} rows={3}
            placeholder="tournament&#10;team rate"
            helper="One per line. Whole words, any capitals. A message with one of these goes to the stronger model."
            onChange={(keywords) => setRouting((r) => ({ ...r, keywords }))} />
          <SelectField label="After switching" value={routing.sticky_reset_turns === null ? "stay" : "reset"} disabled={readOnly}
            helper="Staying on is safer for upset parents. Going back saves money on long chats."
            onChange={(choice) => setRouting((r) => ({ ...r, sticky_reset_turns: choice === "stay" ? null : r.sticky_reset_turns ?? 5 }))}>
            <option value="stay">Stay on the stronger model for the rest of the chat</option>
            <option value="reset">Go back to the main model after some calm messages</option>
          </SelectField>
          {routing.sticky_reset_turns !== null ? (
            <NumberField label="Calm messages before going back" min={1} max={50} value={routing.sticky_reset_turns} disabled={readOnly}
              onChange={(n) => setRouting((r) => ({ ...r, sticky_reset_turns: n }))} />
          ) : null}
        </>
      ) : null}
    </Section>
  );
}

export function PersonaPanel({ settings, update, readOnly }: PanelProps) {
  return (
    <div className="aib-stack">
      <Section title="Who the bot is" description="Describe the bot as you would brief a new front-desk hire. Customers never see this text.">
        <TextField label="Persona" multiline rows={5} maxLength={4000} value={settings.persona} disabled={readOnly}
          helper="Name, tone and what it helps with." onChange={(persona) => update((s) => ({ ...s, persona }))} />
        <LinesField label="Rules" max={40} value={settings.rules} disabled={readOnly} rows={6}
          helper="Short, clear instructions, e.g. “Never discuss prices; offer a team member instead.”" onChange={(rules) => update((s) => ({ ...s, rules }))} />
      </Section>
      <Section title="Set messages" description="Fixed texts the bot sends without asking the model.">
        <TextField label="Message when the bot is stuck" multiline maxLength={480} value={settings.fallback_message} disabled={readOnly}
          helper="Sent if the model can't produce a safe answer." onChange={(fallback_message) => update((s) => ({ ...s, fallback_message }))} />
        <TextField label="Message when handing to a person" multiline maxLength={480} value={settings.escalation_message} disabled={readOnly}
          helper="Sent when the conversation goes to your team." onChange={(escalation_message) => update((s) => ({ ...s, escalation_message }))} />
        <TextField label="Greeting" optional multiline maxLength={480} value={settings.greeting} disabled={readOnly}
          helper="For conversations the bot starts. Not used until the text-message channel is set up." onChange={(greeting) => update((s) => ({ ...s, greeting }))} />
      </Section>
    </div>
  );
}

export function KnowledgePanel({ settings, update, readOnly }: PanelProps) {
  const total = knowledgeTokenEstimate(settings.knowledge);
  const setEntry = (index: number, patch: Partial<BotSettings["knowledge"][number]>) =>
    update((s) => ({ ...s, knowledge: s.knowledge.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)) }));
  return (
    <div className="aib-stack">
      <Section title="Business knowledge" description={<>Facts the bot may use: hours, ages you coach, what to bring, where to park. Every entry is read with every message, so keep it short and factual. Treat it as public. <strong>About {total.toLocaleString()} tokens in total.</strong></>}>
        {settings.knowledge.length === 0 ? <p className="aib-muted">No knowledge yet. The bot will only know what its persona and rules say.</p> : null}
        {settings.knowledge.map((entry, index) => (
          <div className="aib-knowledge" key={index}>
            <div className="aib-knowledge-head">
              <Badge tone="info">About {estimateTokens(`${entry.title}\n${entry.body}`).toLocaleString()} tokens</Badge>
              {!readOnly ? <Button variant="ghost" size="sm" type="button" icon={<Trash2 size={14} aria-hidden="true" />} aria-label={`Remove ${entry.title || "this entry"}`}
                onClick={() => update((s) => ({ ...s, knowledge: s.knowledge.filter((_, i) => i !== index) }))}>Remove</Button> : null}
            </div>
            <TextField label="Title" maxLength={120} value={entry.title} disabled={readOnly} onChange={(title) => setEntry(index, { title })} />
            <TextField label="Text" multiline rows={5} maxLength={20000} value={entry.body} disabled={readOnly} onChange={(body) => setEntry(index, { body })} />
          </div>
        ))}
        {!readOnly && settings.knowledge.length < 50 ? (
          <Button variant="secondary" size="sm" type="button" icon={<Plus size={14} aria-hidden="true" />}
            onClick={() => update((s) => ({ ...s, knowledge: [...s.knowledge, { title: "", body: "" }] }))}>Add knowledge</Button>
        ) : null}
        <p className="ui-helper">Website pages and files as sources arrive in Phase 5.</p>
      </Section>
    </div>
  );
}

export function ActionsPanel({ settings, update, readOnly }: PanelProps) {
  const tools = settings.tools;
  return (
    <div className="aib-stack">
      <p className="aib-notice">Bookings use a practice calendar for now. Nothing is added to your real calendars until the calendar connection is approved (Phase 5).</p>
      <Section title="Check open times">
        <ToggleField label="The bot can look up open session times" checked={tools.check_availability.enabled} disabled={readOnly}
          helper="It only offers times this check returns; it never makes times up."
          onChange={(enabled) => update((s) => ({ ...s, tools: { ...s.tools, check_availability: { ...s.tools.check_availability, enabled }, book_appointment: enabled ? s.tools.book_appointment : { ...s.tools.book_appointment, enabled: false } } }))} />
        <NumberField label="How far ahead it can look" suffix="days" min={1} max={60} value={tools.check_availability.max_days_ahead} disabled={readOnly || !tools.check_availability.enabled}
          onChange={(n) => update((s) => ({ ...s, tools: { ...s.tools, check_availability: { ...s.tools.check_availability, max_days_ahead: n } } }))} />
      </Section>
      <Section title="Book sessions">
        <ToggleField label="The bot can book a session" checked={tools.book_appointment.enabled} disabled={readOnly || !tools.check_availability.enabled}
          helper={tools.check_availability.enabled ? "Only after the parent picks a time. One booking per conversation; changes go to your team." : "Turn on “look up open session times” first."}
          onChange={(enabled) => update((s) => ({ ...s, tools: { ...s.tools, book_appointment: { ...s.tools.book_appointment, enabled } } }))} />
        <LinesField label="Session types it may book" max={20} value={tools.book_appointment.allowed_session_types} disabled={readOnly || !tools.book_appointment.enabled}
          placeholder={"Hitting Lesson\nEvaluation"} onChange={(allowed) => update((s) => ({ ...s, tools: { ...s.tools, book_appointment: { ...s.tools.book_appointment, allowed_session_types: allowed } } }))} />
      </Section>
      <Section title="Hand off to a person">
        <ToggleField label="The bot can hand a conversation to your team" checked={tools.escalate_to_human.enabled} disabled={readOnly}
          helper="Recommended. It hands off when someone asks for a person, is upset, or asks about money or injuries."
          onChange={(enabled) => update((s) => ({ ...s, tools: { ...s.tools, escalate_to_human: { enabled } } }))} />
      </Section>
    </div>
  );
}

export function GuardrailsPanel({ settings, update, readOnly, locationTimezone }: PanelProps & { locationTimezone: string }) {
  const resume = settings.handoff.auto_resume_minutes;
  const quiet = settings.quiet_hours;
  return (
    <div className="aib-stack">
      <Section title="Replies" description="Checked by the system after the model writes a reply, before anything is sent.">
        <NumberField label="Longest reply" suffix="characters" min={80} max={1600} value={settings.guardrails.max_reply_chars} disabled={readOnly}
          helper="Longer replies are cut at a sentence end. 480 is about three text messages." onChange={(n) => update((s) => ({ ...s, guardrails: { ...s.guardrails, max_reply_chars: n } }))} />
        <LinesField label="Blocked phrases" max={50} value={settings.guardrails.blocked_phrases} disabled={readOnly}
          helper="A reply containing one of these is replaced by the “stuck” message." onChange={(list) => update((s) => ({ ...s, guardrails: { ...s.guardrails, blocked_phrases: list } }))} />
        <LinesField label="Websites it may link to" max={20} value={settings.guardrails.allowed_link_domains} disabled={readOnly}
          placeholder="infinitehitting.com" helper="Any other link is removed from the reply." onChange={(list) => update((s) => ({ ...s, guardrails: { ...s.guardrails, allowed_link_domains: list } }))} />
      </Section>
      <Section title="Hand-off rules" description="These words send the conversation straight to your team, without asking the model.">
        <LinesField label="Words that hand off to a person" max={50} value={settings.handoff.keywords} disabled={readOnly}
          onChange={(keywords) => update((s) => ({ ...s, handoff: { ...s.handoff, keywords } }))} />
        <ToggleField label="Bot comes back on its own" checked={resume !== null} disabled={readOnly}
          helper={resume === null
            ? "Off: the bot stays quiet until someone on your team turns it back on for that chat. Chats stopped by a spending limit still come back when the limit resets, unless your team has replied."
            : "After this many minutes the bot answers again, unless someone on your team has replied in the chat."}
          onChange={(on) => update((s) => ({ ...s, handoff: { ...s.handoff, auto_resume_minutes: on ? 240 : null } }))} />
        {resume !== null ? <NumberField label="Comes back after" suffix="minutes" min={5} max={10080} value={resume} disabled={readOnly}
          onChange={(n) => update((s) => ({ ...s, handoff: { ...s.handoff, auto_resume_minutes: n } }))} /> : null}
      </Section>
      <Section title="Quiet hours" description="No bot message is sent in this window. Messages that arrive then are answered when it ends. Confirm the window with whoever owns compliance.">
        <ToggleField label="Use quiet hours" checked={quiet.enabled} disabled={readOnly} onChange={(enabled) => update((s) => ({ ...s, quiet_hours: { ...s.quiet_hours, enabled } }))} />
        <div className="aib-grid">
          <TimeField label="Starts" value={quiet.start} disabled={readOnly || !quiet.enabled} onChange={(start) => update((s) => ({ ...s, quiet_hours: { ...s.quiet_hours, start } }))} />
          <TimeField label="Ends" value={quiet.end} disabled={readOnly || !quiet.enabled} onChange={(end) => update((s) => ({ ...s, quiet_hours: { ...s.quiet_hours, end } }))} />
        </div>
        <SelectField label="Time zone" value={quiet.timezone ?? ""} disabled={readOnly || !quiet.enabled}
          onChange={(tz) => update((s) => ({ ...s, quiet_hours: { ...s.quiet_hours, timezone: tz || null } }))}>
          <option value="">The location&apos;s time zone ({locationTimezone})</option>
          {["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles"].map((tz) => <option key={tz} value={tz}>{tz}</option>)}
          {quiet.timezone && !["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles"].includes(quiet.timezone) ? <option value={quiet.timezone}>{quiet.timezone}</option> : null}
        </SelectField>
      </Section>
      <Section title="Opt-out words" description="A message that is only one of these words (any capitals, spaces or end punctuation) stops all messages to that person at once. Flagged for compliance review.">
        <div className="aib-chips" aria-label="Opt-out words that always work">
          {DEFAULT_OPT_OUT_KEYWORDS.map((word) => <Badge key={word} tone="neutral">{word}</Badge>)}
        </div>
        <p className="ui-helper">These always work and can&apos;t be removed.</p>
        <LinesField label="Extra opt-out words" max={20} value={settings.opt_out.extra_keywords} disabled={readOnly}
          helper="Letters, numbers and single spaces only." onChange={(extra) => update((s) => ({ ...s, opt_out: { extra_keywords: extra } }))} />
      </Section>
      <Section title="Message limits" description="Stops runaway conversations and costs.">
        <div className="aib-grid">
          <NumberField label="Messages allowed per window" min={1} max={100} value={settings.limits.max_inbound_per_window} disabled={readOnly}
            onChange={(n) => update((s) => ({ ...s, limits: { ...s.limits, max_inbound_per_window: n } }))} />
          <NumberField label="Window length" suffix="minutes" min={1} max={1440} value={settings.limits.window_minutes} disabled={readOnly}
            onChange={(n) => update((s) => ({ ...s, limits: { ...s.limits, window_minutes: n } }))} />
        </div>
        <NumberField label="Most bot replies per conversation" min={1} max={500} value={settings.limits.max_bot_replies_per_conversation} disabled={readOnly}
          helper="After this, the conversation goes to your team." onChange={(n) => update((s) => ({ ...s, limits: { ...s.limits, max_bot_replies_per_conversation: n } }))} />
      </Section>
    </div>
  );
}

function TimeField({ label, value, onChange, disabled }: { label: string; value: string; onChange: (next: string) => void; disabled?: boolean }) {
  return (
    <label className="ui-field">
      <span className="ui-label">{label}</span>
      <input className="ui-input" type="time" step={60} value={value} disabled={disabled}
        onChange={(event) => { if (/^\d{2}:\d{2}$/.test(event.target.value)) onChange(event.target.value); }} />
    </label>
  );
}
