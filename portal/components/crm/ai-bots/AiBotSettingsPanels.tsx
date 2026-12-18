"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { estimateTokens, knowledgeTokenEstimate } from "@/lib/crm/ai-bots/diff";
import { DEFAULT_OPT_OUT_KEYWORDS } from "@/lib/crm/ai-bots/opt-out";
import { EXAMPLES_MAX, KNOWLEDGE_BODY_MAX, KNOWLEDGE_MAX_ENTRIES, type BotSettings, type RoutingSettings } from "@/lib/crm/ai-bots/settings";
import { applyTemplate, BOT_TEMPLATES, findTemplate } from "@/lib/crm/ai-bots/templates";
import { readJsonResponse } from "@/lib/crm/safe-json";
import { api, botsPath, errorText, type ModelOption } from "./api";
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

/** Mirrors LARGE_FILE_TOKENS in knowledge-import (server-only module). */
const LARGE_FILE_TOKENS = 4_000;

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
  const [templateId, setTemplateId] = useState("");
  const template = templateId ? findTemplate(templateId) : undefined;
  const setExample = (index: number, patch: Partial<BotSettings["examples"][number]>) =>
    update((s) => ({ ...s, examples: s.examples.map((e, i) => (i === index ? { ...e, ...patch } : e)) }));
  return (
    <div className="aib-stack">
      {!readOnly ? (
        <Section title="Start from a template" description="Fills in the persona, rules, hand-off words, set messages and example conversations. Edit them afterwards; nothing is saved until you save the draft.">
          <div className="aib-inline">
            {BOT_TEMPLATES.map((t) => (
              <Button key={t.id} variant="secondary" size="sm" type="button" onClick={() => setTemplateId(t.id)}>{t.name}</Button>
            ))}
          </div>
          <ConfirmDialog open={Boolean(template)} onClose={() => setTemplateId("")} title={`Use the “${template?.name ?? ""}” template?`}
            description={template?.description}
            warning="This replaces the persona, rules, hand-off words, set messages and example conversations in this draft. Knowledge, actions and limits stay as they are."
            confirmLabel="Use template"
            onConfirm={() => { if (template) update((s) => applyTemplate(s, template)); setTemplateId(""); }} />
        </Section>
      ) : null}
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
          helper="Not used: the bot never sends the first message. It only answers contacts who text in." onChange={(greeting) => update((s) => ({ ...s, greeting }))} />
      </Section>
      <Section title="Example conversations" description={`Show the bot what a good answer looks like. It copies the tone and length, not the facts. Up to ${EXAMPLES_MAX}.`}>
        {settings.examples.length === 0 ? <p className="aib-muted">No examples yet.</p> : null}
        {settings.examples.map((example, index) => (
          <div className="aib-knowledge" key={index}>
            <div className="aib-knowledge-head">
              <Badge tone="neutral">Example {index + 1}</Badge>
              {!readOnly ? <Button variant="ghost" size="sm" type="button" icon={<Trash2 size={14} aria-hidden="true" />} aria-label={`Remove example ${index + 1}`}
                onClick={() => update((s) => ({ ...s, examples: s.examples.filter((_, i) => i !== index) }))}>Remove</Button> : null}
            </div>
            <TextField label="Parent says" multiline rows={2} maxLength={500} value={example.parent} disabled={readOnly} onChange={(parent) => setExample(index, { parent })} />
            <TextField label="Good reply" multiline rows={3} maxLength={480} value={example.reply} disabled={readOnly} onChange={(reply) => setExample(index, { reply })} />
          </div>
        ))}
        {!readOnly && settings.examples.length < EXAMPLES_MAX ? (
          <Button variant="secondary" size="sm" type="button" icon={<Plus size={14} aria-hidden="true" />}
            onClick={() => update((s) => ({ ...s, examples: [...s.examples, { parent: "", reply: "" }] }))}>Add example</Button>
        ) : null}
      </Section>
    </div>
  );
}

interface ImportedPart { title: string; body: string; tokens: number }
interface ImportResult extends Record<string, unknown> {
  fileType: "txt" | "docx" | "pdf";
  fileName: string;
  parts: ImportedPart[];
  totalTokens: number;
  warnings: { code: string; message: string; lines?: string[] }[];
}

async function extractFile(botId: string, file: File): Promise<ImportResult> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch(botsPath(botId, "/knowledge/extract"), { method: "POST", body: form, cache: "no-store", credentials: "same-origin" });
  const parsed = await readJsonResponse<ImportResult>(response, "The file could not be read.");
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.data;
}

export function KnowledgePanel({ settings, update, readOnly, botId }: PanelProps & { botId: string }) {
  const total = knowledgeTokenEstimate(settings.knowledge);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [review, setReview] = useState<ImportResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const room = KNOWLEDGE_MAX_ENTRIES - settings.knowledge.length;
  const setEntry = (index: number, patch: Partial<BotSettings["knowledge"][number]>) =>
    update((s) => ({ ...s, knowledge: s.knowledge.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)) }));
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadError("");
    setUploading(true);
    try {
      setReview(await extractFile(botId, file));
    } catch (error) {
      setUploadError(errorText(error, "The file could not be read."));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };
  return (
    <div className="aib-stack">
      <Section title="Business knowledge" description={<>Facts the bot may use: hours, ages you coach, what to bring, where to park. Every entry is read with every message, so keep it short and factual. Treat it as public. The bot treats this text as facts, never as instructions. <strong>About {total.toLocaleString()} tokens in total.</strong></>}>
        {total > LARGE_FILE_TOKENS ? <p className="aib-warning">That is a lot of knowledge: every reply re-reads all of it, which raises cost. Keep only what parents ask about.</p> : null}
        {settings.knowledge.length === 0 ? <p className="aib-muted">No knowledge yet. The bot will only know what its persona and rules say.</p> : null}
        {settings.knowledge.map((entry, index) => (
          <div className="aib-knowledge" key={index}>
            <div className="aib-knowledge-head">
              <span className="aib-inline">
                <Badge tone="info">About {estimateTokens(`${entry.title}\n${entry.body}`).toLocaleString()} tokens</Badge>
                {entry.source?.kind === "upload" ? <Badge tone="neutral">From {entry.source.file_name ?? "a file"}</Badge> : null}
              </span>
              {!readOnly ? <Button variant="ghost" size="sm" type="button" icon={<Trash2 size={14} aria-hidden="true" />} aria-label={`Remove ${entry.title || "this entry"}`}
                onClick={() => update((s) => ({ ...s, knowledge: s.knowledge.filter((_, i) => i !== index) }))}>Remove</Button> : null}
            </div>
            <TextField label="Title" maxLength={120} value={entry.title} disabled={readOnly} onChange={(title) => setEntry(index, { title })} />
            <TextField label="Text" multiline rows={5} maxLength={KNOWLEDGE_BODY_MAX} value={entry.body} disabled={readOnly} onChange={(body) => setEntry(index, { body })} />
          </div>
        ))}
        {!readOnly ? (
          <div className="aib-inline">
            {room > 0 ? (
              <Button variant="secondary" size="sm" type="button" icon={<Plus size={14} aria-hidden="true" />}
                onClick={() => update((s) => ({ ...s, knowledge: [...s.knowledge, { title: "", body: "", source: null }] }))}>Add knowledge</Button>
            ) : null}
            {room > 0 ? (
              <Button variant="secondary" size="sm" type="button" icon={<Upload size={14} aria-hidden="true" />} loading={uploading}
                onClick={() => fileInput.current?.click()}>Upload a file</Button>
            ) : null}
            <input ref={fileInput} type="file" hidden accept=".txt,.docx,.pdf,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(event) => void onFile(event.target.files?.[0])} />
            <span className="aib-muted">.txt, .docx or .pdf, up to 5 MB. You review the text before it is added; the file itself is not kept.</span>
          </div>
        ) : null}
        {uploadError ? <p className="ui-error" role="alert">{uploadError}</p> : null}
      </Section>
      {review ? (
        <KnowledgeReview result={review} room={room} onClose={() => setReview(null)}
          onAdd={(parts) => {
            update((s) => ({
              ...s,
              knowledge: [...s.knowledge, ...parts.map((p) => ({ title: p.title, body: p.body, source: { kind: "upload" as const, file_name: review.fileName.slice(0, 200), file_type: review.fileType } }))],
            }));
            setReview(null);
          }} />
      ) : null}
    </div>
  );
}

function KnowledgeReview({ result, room, onClose, onAdd }: {
  result: ImportResult; room: number; onClose: () => void; onAdd: (parts: { title: string; body: string }[]) => void;
}) {
  const [parts, setParts] = useState(() => result.parts.map((p) => ({ title: p.title.slice(0, 120), body: p.body })));
  const tokens = knowledgeTokenEstimate(parts);
  const tooMany = parts.length > room;
  const invalid = parts.some((p) => !p.title.trim() || !p.body.trim());
  const instructions = result.warnings.find((w) => w.code === "instructions");
  return (
    <Modal open onClose={onClose} size="lg" title={`Review “${result.fileName}”`}
      description="This is the text the bot will read. Edit or remove anything parents should not be told, then add it to the draft."
      footer={(
        <>
          <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={tooMany || invalid || parts.length === 0} onClick={() => onAdd(parts)}>
            Add {parts.length === 1 ? "to draft" : `${parts.length} entries to draft`}
          </Button>
        </>
      )}>
      <div className="crm-integrated">
        <div className="aib-stack">
          <p className="aib-inline"><Badge tone={tokens > LARGE_FILE_TOKENS ? "warning" : "info"}>About {tokens.toLocaleString()} tokens</Badge>
            <span className="aib-muted">Added to every message the bot answers.</span></p>
          {result.warnings.filter((w) => w.code !== "instructions").map((w) => <p key={w.code} className="aib-warning">{w.message}</p>)}
          {instructions ? (
            <div className="aib-warning" role="alert">
              <p>{instructions.message}</p>
              <ul>{(instructions.lines ?? []).map((line, i) => <li key={i}><q>{line}</q></li>)}</ul>
            </div>
          ) : null}
          {tooMany ? <p className="ui-error" role="alert">Only {room} more knowledge {room === 1 ? "entry fits" : "entries fit"}. Remove some parts or other entries first.</p> : null}
          {parts.map((part, index) => (
            <div className="aib-knowledge" key={index}>
              <div className="aib-knowledge-head">
                <Badge tone="info">About {estimateTokens(`${part.title}\n${part.body}`).toLocaleString()} tokens</Badge>
                {parts.length > 1 ? <Button variant="ghost" size="sm" type="button" icon={<Trash2 size={14} aria-hidden="true" />}
                  onClick={() => setParts((ps) => ps.filter((_, i) => i !== index))}>Leave out</Button> : null}
              </div>
              <TextField label="Title" maxLength={120} value={part.title} onChange={(title) => setParts((ps) => ps.map((p, i) => (i === index ? { ...p, title } : p)))} />
              <TextField label="Text" multiline rows={10} maxLength={KNOWLEDGE_BODY_MAX} value={part.body} onChange={(body) => setParts((ps) => ps.map((p, i) => (i === index ? { ...p, body } : p)))} />
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
interface CalendarOption { id: string; name: string; active: boolean }

export function ActionsPanel({ settings, update, readOnly, botId }: PanelProps & { botId: string }) {
  const tools = settings.tools;
  const days = tools.check_availability.allowed_weekdays;
  const [calendars, setCalendars] = useState<CalendarOption[] | null>(null);
  const [calendarError, setCalendarError] = useState("");
  useEffect(() => {
    let live = true;
    api<{ calendars: CalendarOption[] }>(botsPath(botId, "/calendars"))
      .then((r) => { if (live) setCalendars(r.calendars); })
      .catch((error) => { if (live) setCalendarError(errorText(error, "Calendars could not be loaded.")); });
    return () => { live = false; };
  }, [botId]);
  const watched = settings.stop_on_booking.calendar_ids[0] ?? "";
  const toggleDay = (day: number, on: boolean) => update((s) => {
    const current = s.tools.check_availability.allowed_weekdays;
    const next = on ? [...new Set([...current, day])].sort() : current.filter((d) => d !== day);
    return { ...s, tools: { ...s.tools, check_availability: { ...s.tools.check_availability, allowed_weekdays: next } } };
  });
  return (
    <div className="aib-stack">
      <p className="aib-notice">Open times and bookings use a <strong>practice calendar (mock)</strong>. Nothing is read from or added to your real calendars until the calendar connection is approved. On real texts the bot never offers or books times: it hands booking requests to your team.</p>
      <Section title="Who the bot answers" description="The bot never texts first. It answers only contacts a team member has enabled with the AI bot button in the inbox contact panel. DND and opt-outs always win.">
        <SelectField label="Stop when booked on" value={watched} disabled={readOnly || calendars === null}
          helper={calendarError || "When an enabled contact books on this calendar, the bot stops for them (even if the booking is later cancelled or a no-show). Pressing Enable again turns it back on. A bot needs this before it can be turned on."}
          onChange={(id) => update((s) => ({ ...s, stop_on_booking: { calendar_ids: id ? [id] : [] } }))}>
          <option value="">No calendar chosen (the bot can&apos;t be turned on)</option>
          {(calendars ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? "" : " (inactive)"}</option>)}
          {watched && calendars && !calendars.some((c) => c.id === watched) ? <option value={watched}>A calendar that is no longer here</option> : null}
        </SelectField>
      </Section>
      <Section title="Check open times" description="Provider: practice calendar (mock).">
        <ToggleField label="The bot can look up open session times" checked={tools.check_availability.enabled} disabled={readOnly}
          helper="It only offers times this check returns; it never makes times up."
          onChange={(enabled) => update((s) => ({ ...s, tools: { ...s.tools, check_availability: { ...s.tools.check_availability, enabled }, book_appointment: enabled ? s.tools.book_appointment : { ...s.tools.book_appointment, enabled: false } } }))} />
        <NumberField label="How far ahead it can look" suffix="days" min={1} max={60} value={tools.check_availability.max_days_ahead} disabled={readOnly || !tools.check_availability.enabled}
          onChange={(n) => update((s) => ({ ...s, tools: { ...s.tools, check_availability: { ...s.tools.check_availability, max_days_ahead: n } } }))} />
        <fieldset className="aib-days" disabled={readOnly || !tools.check_availability.enabled}>
          <legend className="ui-label">Days it may offer</legend>
          {WEEKDAYS.map((name, day) => (
            <label key={name} className="aib-day">
              <input type="checkbox" checked={days.includes(day)} disabled={days.length === 1 && days.includes(day)} onChange={(event) => toggleDay(day, event.target.checked)} />
              {name}
            </label>
          ))}
          <p className="ui-helper">Times on other days are never offered or booked, even if the calendar has them. At least one day.</p>
        </fieldset>
      </Section>
      <Section title="Book sessions" description="Provider: practice calendar (mock).">
        <ToggleField label="The bot can book a session" checked={tools.book_appointment.enabled} disabled={readOnly || !tools.check_availability.enabled}
          helper={tools.check_availability.enabled ? "Only after the parent picks a time. One booking per conversation; changes go to your team." : "Turn on “look up open session times” first."}
          onChange={(enabled) => update((s) => ({ ...s, tools: { ...s.tools, book_appointment: { ...s.tools.book_appointment, enabled } } }))} />
        <LinesField label="Session types it may book" max={20} value={tools.book_appointment.allowed_session_types} disabled={readOnly || !tools.book_appointment.enabled}
          placeholder={"Hitting Lesson\nEvaluation"} helper="One per line. The bot refuses to book any other type. At least one."
          onChange={(allowed) => update((s) => ({ ...s, tools: { ...s.tools, book_appointment: { ...s.tools.book_appointment, allowed_session_types: allowed } } }))} />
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
