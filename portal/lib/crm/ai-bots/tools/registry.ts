import { createHash } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { EngineStore } from '../engine-store';
import type { BotSettings } from '../settings';
import { addDays, formatLocalTime, localDate } from '../time';
import { CalendarError, slotDate, type CalendarProvider } from './calendar';

/**
 * The bot's own narrow tool registry (approved): customer-facing tools only,
 * never the owner-authority assistant/MCP tools. Each tool has a JSON schema,
 * a zod parser, a per-bot enable flag, allowlist checks, an idempotency key and
 * an audit record. Side-effecting tools are never replayed: a call whose key
 * already succeeded returns the stored result. Tool inputs never choose a
 * recipient, phone number, email address or URL.
 */

export interface ToolContext {
  tenantId: string;
  locationId: string;
  botId: string;
  conversationId: string;
  eventId: string | null;
  settings: BotSettings;
  timezone: string;
  now: Date;
  calendar: CalendarProvider;
  store: EngineStore;
}

export interface Escalation {
  reason: string;
  summary: string;
}

export interface ToolOutcome {
  ok: boolean;
  /** What the model sees. Short JSON or a sentence; never internal errors. */
  content: string;
  escalate?: Escalation;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Anthropic.Tool.InputSchema;
  parse: z.ZodType;
  sideEffect: boolean;
  enabled(settings: BotSettings): boolean;
  /** Stable across retries of the same intent. */
  idempotencyKey(input: unknown, ctx: ToolContext): string;
  redact(input: unknown): unknown;
  run(input: unknown, ctx: ToolContext): Promise<ToolOutcome>;
}

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((part) => `${part[0]}.`).join(' ');

function dateWindow(ctx: ToolContext): { first: string; last: string } {
  const first = localDate(ctx.now, ctx.timezone);
  return { first, last: addDays(first, ctx.settings.tools.check_availability.max_days_ahead) };
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The manager's allowlist of days (Actions tab). null = allowed. */
function weekdayRefusal(date: string, ctx: ToolContext): string | null {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const allowed = ctx.settings.tools.check_availability.allowed_weekdays;
  if (allowed.includes(day)) return null;
  const names = [...allowed].sort().map((d) => WEEKDAY_NAMES[d]).join(', ');
  return `Sessions can't be offered by text on ${WEEKDAY_NAMES[day]}s. Days you may offer: ${names}.`;
}

// ---------------------------------------------------------------------------
const availabilityInput = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();

const checkAvailability: ToolDefinition = {
  name: 'check_availability',
  description: 'List open session times on one date at this location. Call this before offering any time; never invent times. Dates are YYYY-MM-DD in the location\'s time zone.',
  inputSchema: {
    type: 'object',
    properties: { date: { type: 'string', description: 'Local date, YYYY-MM-DD' } },
    required: ['date'],
    additionalProperties: false,
  },
  parse: availabilityInput,
  sideEffect: false,
  enabled: (s) => s.tools.check_availability.enabled,
  idempotencyKey: (input, ctx) => `avail:${sha(`${ctx.eventId ?? ctx.conversationId}:${stableJson(input)}`)}`,
  redact: (input) => input,
  async run(raw, ctx) {
    const { date } = availabilityInput.parse(raw);
    const { first, last } = dateWindow(ctx);
    if (date < first || date > last) {
      return { ok: false, content: JSON.stringify({ error: `Only dates from ${first} to ${last} can be checked.` }) };
    }
    const refused = weekdayRefusal(date, ctx);
    if (refused) return { ok: false, content: JSON.stringify({ error: refused }) };
    const slots = (await ctx.calendar.listSlots({ locationId: ctx.locationId, date, timezone: ctx.timezone }))
      .filter((slot) => slot.start > ctx.now)
      .slice(0, 8);
    return {
      ok: true,
      content: JSON.stringify({
        date,
        slots: slots.map((slot) => ({ slot_id: slot.id, time: formatLocalTime(slot.start, ctx.timezone) })),
        ...(slots.length === 0 ? { note: 'No open times that day.' } : {}),
      }),
    };
  },
};

// ---------------------------------------------------------------------------
const bookingInput = z.object({
  slot_id: z.string().max(40),
  session_type: z.string().trim().min(1).max(60),
  attendee_name: z.string().trim().min(1).max(80),
}).strict();

/** The calendar request key for a conversation and slot (stable across retries). */
export function bookingRequestKey(conversationId: string, slotId: string): string {
  return `aibot:${sha(`${conversationId}:${slotId}`).slice(0, 40)}`;
}

const bookAppointment: ToolDefinition = {
  name: 'book_appointment',
  description: 'Book one session for the customer. Only use a slot_id returned by check_availability, only after the customer has clearly chosen that time, and only for an allowed session type. attendee_name is the athlete\'s name.',
  inputSchema: {
    type: 'object',
    properties: {
      slot_id: { type: 'string', description: 'A slot_id from check_availability' },
      session_type: { type: 'string', description: 'One of the session types listed in your instructions' },
      attendee_name: { type: 'string', description: 'The athlete\'s name' },
    },
    required: ['slot_id', 'session_type', 'attendee_name'],
    additionalProperties: false,
  },
  parse: bookingInput,
  sideEffect: true,
  enabled: (s) => s.tools.book_appointment.enabled,
  // Keyed on the conversation and slot, not the event: a retry or a later
  // message asking for the same time can never book it twice.
  idempotencyKey: (input, ctx) => `book:${bookingRequestKey(ctx.conversationId, (input as z.infer<typeof bookingInput>).slot_id)}`,
  redact: (input) => {
    const parsed = input as z.infer<typeof bookingInput>;
    return { ...parsed, attendee_name: initials(parsed.attendee_name) };
  },
  async run(raw, ctx) {
    const input = bookingInput.parse(raw);
    const allowed = ctx.settings.tools.book_appointment.allowed_session_types;
    const sessionType = allowed.find((type) => type.toLowerCase() === input.session_type.toLowerCase());
    if (!sessionType) return { ok: false, content: JSON.stringify({ error: `Session type must be one of: ${allowed.join(', ')}.` }) };
    const date = slotDate(input.slot_id);
    const { first, last } = dateWindow(ctx);
    if (!date || date < first || date > last) return { ok: false, content: JSON.stringify({ error: 'Unknown slot_id. Call check_availability and use one of its slot_id values.' }) };
    const refusedDay = weekdayRefusal(date, ctx);
    if (refusedDay) return { ok: false, content: JSON.stringify({ error: refusedDay }) };

    const key = bookingRequestKey(ctx.conversationId, input.slot_id);
    const confirmed = (booking: { start: Date; sessionType: string }) => ({
      ok: true,
      content: JSON.stringify({ booked: true, session_type: booking.sessionType, time: formatLocalTime(booking.start, ctx.timezone) }),
    });

    // Read back before creating anything.
    const existing = await ctx.calendar.findBooking(key);
    if (existing?.status === 'confirmed') return confirmed(existing);
    const other = (await ctx.calendar.listBookingsForConversation(ctx.conversationId)).find((b) => b.status === 'confirmed');
    if (other) {
      return { ok: false, content: JSON.stringify({ error: `This customer already has a ${other.sessionType} on ${formatLocalTime(other.start, ctx.timezone)}. A team member must change it; offer to hand off.` }) };
    }
    const slot = (await ctx.calendar.listSlots({ locationId: ctx.locationId, date, timezone: ctx.timezone })).find((s) => s.id === input.slot_id);
    if (!slot || slot.start <= ctx.now) return { ok: false, content: JSON.stringify({ error: 'That time is no longer open. Check availability again.' }) };

    try {
      await ctx.calendar.createBooking({
        requestKey: key, locationId: ctx.locationId, conversationId: ctx.conversationId,
        slotId: input.slot_id, sessionType, attendeeName: input.attendee_name, timezone: ctx.timezone,
      });
    } catch (error) {
      // The provider may have stored it before failing: read back first.
      const after = await ctx.calendar.findBooking(key);
      if (after?.status === 'confirmed') return confirmed(after);
      if (error instanceof CalendarError && error.code === 'slot_unavailable') {
        return { ok: false, content: JSON.stringify({ error: 'That time was just taken. Check availability again.' }) };
      }
      throw error;
    }
    const verified = await ctx.calendar.findBooking(key);
    if (verified?.status !== 'confirmed') throw new Error('Booking could not be verified');
    return confirmed(verified);
  },
};

// ---------------------------------------------------------------------------
const ESCALATION_REASONS = ['customer_asked_for_person', 'complaint_or_upset', 'cannot_help', 'billing_or_refund', 'safety_or_injury', 'other'] as const;
const escalateInput = z.object({ reason: z.enum(ESCALATION_REASONS), summary: z.string().trim().min(1).max(300) }).strict();

const escalateToHuman: ToolDefinition = {
  name: 'escalate_to_human',
  description: 'Hand the conversation to a team member. Use it when the customer asks for a person, is upset, asks about money, refunds, injuries or anything you cannot handle, or when a tool keeps failing. After calling it, do not answer further.',
  inputSchema: {
    type: 'object',
    properties: {
      reason: { type: 'string', enum: [...ESCALATION_REASONS] },
      summary: { type: 'string', description: 'One or two sentences for the team member: what the customer needs.' },
    },
    required: ['reason', 'summary'],
    additionalProperties: false,
  },
  parse: escalateInput,
  sideEffect: true,
  enabled: (s) => s.tools.escalate_to_human.enabled,
  idempotencyKey: (_input, ctx) => `escalate:${ctx.eventId ?? ctx.conversationId}`,
  redact: (input) => ({ reason: (input as z.infer<typeof escalateInput>).reason, summary_chars: (input as z.infer<typeof escalateInput>).summary.length }),
  async run(raw) {
    const input = escalateInput.parse(raw);
    return { ok: true, content: JSON.stringify({ handed_off: true }), escalate: { reason: input.reason, summary: input.summary } };
  },
};

export const BUILTIN_TOOLS: readonly ToolDefinition[] = Object.freeze([checkAvailability, bookAppointment, escalateToHuman]);

export function enabledTools(settings: BotSettings, registry: readonly ToolDefinition[] = BUILTIN_TOOLS): ToolDefinition[] {
  return registry.filter((tool) => tool.enabled(settings));
}

export function toolParams(tools: readonly ToolDefinition[]): Anthropic.Tool[] {
  return tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema }));
}

export interface ToolRun {
  block: Anthropic.ToolResultBlockParam;
  escalate?: Escalation;
  replayed: boolean;
  ok: boolean;
}

const errorResult = (id: string, message: string): Anthropic.ToolResultBlockParam => ({
  type: 'tool_result', tool_use_id: id, is_error: true, content: JSON.stringify({ error: message }),
});

/** Runs one tool_use block. Never throws: failures become is_error results. */
export async function runToolCall(use: Anthropic.ToolUseBlock, tools: readonly ToolDefinition[], ctx: ToolContext): Promise<ToolRun> {
  const tool = tools.find((candidate) => candidate.name === use.name);
  if (!tool) return { block: errorResult(use.id, 'That action is not available.'), replayed: false, ok: false };
  const parsed = tool.parse.safeParse(use.input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { block: errorResult(use.id, `Invalid input at ${issue.path.join('.') || 'input'}: ${issue.message}`), replayed: false, ok: false };
  }

  const key = tool.idempotencyKey(parsed.data, ctx);
  const prior = await ctx.store.getToolCall(key);
  if (tool.sideEffect && prior?.status === 'succeeded' && prior.result !== null) {
    const escalate = tool.name === 'escalate_to_human' ? escalateInput.safeParse(parsed.data) : null;
    return {
      block: { type: 'tool_result', tool_use_id: use.id, content: prior.result },
      escalate: escalate?.success ? { reason: escalate.data.reason, summary: escalate.data.summary } : undefined,
      replayed: true,
      ok: true,
    };
  }
  await ctx.store.startToolCall({
    idempotencyKey: key, conversationId: ctx.conversationId, eventId: ctx.eventId, tool: tool.name,
    input: tool.redact(parsed.data), sideEffect: tool.sideEffect,
  });
  try {
    const outcome = await tool.run(parsed.data, ctx);
    await ctx.store.finishToolCall(key, outcome.ok ? 'succeeded' : 'failed', outcome.content);
    return {
      block: { type: 'tool_result', tool_use_id: use.id, content: outcome.content, ...(outcome.ok ? {} : { is_error: true }) },
      escalate: outcome.escalate,
      replayed: false,
      ok: outcome.ok,
    };
  } catch {
    const message = 'The action failed. Offer to have a team member help.';
    await ctx.store.finishToolCall(key, 'failed', JSON.stringify({ error: message }));
    return { block: errorResult(use.id, message), replayed: false, ok: false };
  }
}
