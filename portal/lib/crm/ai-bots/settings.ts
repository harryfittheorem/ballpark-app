import { z } from 'zod';
import { EFFORTS, type ModelCatalog } from './catalog';
import { KEYWORD_PATTERN } from './opt-out';
import { isValidTimeZone } from './time';

/**
 * A bot version's settings: a full snapshot, validated on every load. Model
 * names are checked against the catalog separately (validateAgainstCatalog),
 * because the catalog is data.
 */

const shortText = (max: number) => z.string().trim().min(1, 'Fill in the empty field or remove it').max(max);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const modelId = z.string().regex(/^claude-[a-z0-9-]{1,60}$/, 'Only Anthropic Claude model IDs are allowed');

export const ALL_WEEKDAYS = Object.freeze([0, 1, 2, 3, 4, 5, 6]);
export const KNOWLEDGE_BODY_MAX = 20_000;
export const KNOWLEDGE_MAX_ENTRIES = 50;
export const EXAMPLES_MAX = 10;
export const KNOWLEDGE_FILE_TYPES = ['txt', 'docx', 'pdf'] as const;

const knowledgeSource = z.object({
  kind: z.enum(['upload', 'template']),
  file_name: z.string().trim().min(1).max(200).nullable(),
  file_type: z.enum(KNOWLEDGE_FILE_TYPES).nullable(),
}).strict();
/** Smart model switching (rules router). Kept in the version, so it is checked and rolled back with it. */
export const DEFAULT_ROUTING = Object.freeze({
  mode: 'rules' as const,
  signals: Object.freeze({ upset: true, sensitive: true, multi_step: true, tool_failure: true, output_check: true, no_progress: true }),
  keywords: Object.freeze([] as string[]),
  no_progress_turns: 6,
  sticky_reset_turns: 5 as number | null,
});

export const routingSchema = z.object({
  /** off: always the main model. rules: switch to the stronger model on the signals below. */
  mode: z.enum(['off', 'rules']),
  signals: z.object({
    upset: z.boolean(),
    sensitive: z.boolean(),
    multi_step: z.boolean(),
    tool_failure: z.boolean(),
    output_check: z.boolean(),
    no_progress: z.boolean(),
  }).strict(),
  /** Extra words or phrases that switch to the stronger model. */
  keywords: z.array(z.string().trim().min(1).max(60)).max(50),
  /** Turns in a row with no successful action before "no progress" applies. */
  no_progress_turns: z.number().int().min(3).max(30),
  /** null: stay on the stronger model for the rest of the conversation. */
  sticky_reset_turns: z.number().int().min(1).max(50).nullable(),
}).strict();

export type RoutingSettings = z.infer<typeof routingSchema>;

export const defaultRouting = (): RoutingSettings => ({
  ...DEFAULT_ROUTING, signals: { ...DEFAULT_ROUTING.signals }, keywords: [...DEFAULT_ROUTING.keywords],
});

const hostname = z.string().trim().toLowerCase().regex(/^(?!-)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/, 'Use a domain such as example.com');

export const botSettingsSchema = z.object({
  persona: shortText(4000),
  rules: z.array(shortText(500)).max(40),
  greeting: z.string().trim().max(480),
  fallback_message: shortText(480),
  escalation_message: shortText(480),
  language: z.enum(['en']),
  default_model: modelId,
  escalation_model: modelId,
  effort: z.enum(EFFORTS),
  thinking: z.enum(['adaptive', 'off']),
  max_reply_tokens: z.number().int().min(64).max(8192),
  history_limit: z.number().int().min(2).max(60),
  max_tool_loops: z.number().int().min(1).max(8),
  tools: z.object({
    check_availability: z.object({
      enabled: z.boolean(),
      max_days_ahead: z.number().int().min(1).max(60),
      /** Days of the week (0 = Sunday) the bot may offer. Added in Phase 5. */
      allowed_weekdays: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one day').max(7).default(() => [...ALL_WEEKDAYS]),
    }).strict(),
    book_appointment: z.object({ enabled: z.boolean(), allowed_session_types: z.array(shortText(60)).max(20) }).strict(),
    escalate_to_human: z.object({ enabled: z.boolean() }).strict(),
  }).strict(),
  guardrails: z.object({
    max_reply_chars: z.number().int().min(80).max(1600),
    blocked_phrases: z.array(shortText(100)).max(50),
    allowed_link_domains: z.array(hostname).max(20),
  }).strict(),
  handoff: z.object({
    keywords: z.array(shortText(60)).max(50),
    /** null: stay with staff until someone resumes the bot. */
    auto_resume_minutes: z.number().int().min(5).max(10_080).nullable(),
  }).strict(),
  quiet_hours: z.object({
    enabled: z.boolean(),
    start: hhmm,
    end: hhmm,
    /** null: the location's time zone. */
    timezone: z.string().refine(isValidTimeZone, 'Unknown time zone').nullable(),
  }).strict(),
  opt_out: z.object({
    /** Added to the defaults; the defaults can never be removed. */
    extra_keywords: z.array(z.string().trim().max(30).regex(KEYWORD_PATTERN, 'Letters, digits and single spaces only')).max(20),
  }).strict(),
  limits: z.object({
    max_inbound_per_window: z.number().int().min(1).max(100),
    window_minutes: z.number().int().min(1).max(1440),
    max_bot_replies_per_conversation: z.number().int().min(1).max(500),
  }).strict(),
  knowledge: z.array(z.object({
    title: shortText(120),
    body: shortText(KNOWLEDGE_BODY_MAX),
    /** Where the text came from (Phase 5). The text itself is always what the manager reviewed. */
    source: knowledgeSource.nullable().default(null),
  }).strict()).max(KNOWLEDGE_MAX_ENTRIES),
  // Added in Phase 4; versions saved before it get the defaults.
  routing: routingSchema.default(defaultRouting),
  // Added in Phase 5; versions saved before it get the defaults.
  /** "Parent says / good reply" pairs shown to the model as style examples. */
  examples: z.array(z.object({ parent: shortText(500), reply: shortText(480) }).strict()).max(EXAMPLES_MAX).default(() => []),
  /** A booking on a watched calendar stops the bot for that contact (one calendar for now). */
  stop_on_booking: z.object({
    calendar_ids: z.array(z.string().uuid('Choose a calendar from the list')).max(1, 'Choose one calendar for now'),
  }).strict().default(() => ({ calendar_ids: [] })),
}).strict().superRefine((s, ctx) => {
  if (s.tools.book_appointment.enabled && s.tools.book_appointment.allowed_session_types.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tools', 'book_appointment', 'allowed_session_types'], message: 'Choose at least one session type the bot may book' });
  }
  if (s.tools.book_appointment.enabled && !s.tools.check_availability.enabled) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tools', 'check_availability', 'enabled'], message: 'Booking needs the availability check turned on' });
  }
});

export type BotSettings = z.infer<typeof botSettingsSchema>;

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsError';
  }
}

export function parseBotSettings(raw: unknown): BotSettings {
  const parsed = botSettingsSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SettingsError(`Bot settings are invalid at ${issue.path.join('.') || 'settings'}: ${issue.message}`);
  }
  return parsed.data;
}

/**
 * Comparison settings for a test chat (Test tab, side by side). Only these
 * fields can differ from the version; they never apply to a real channel.
 */
export const testOverridesSchema = z.object({
  default_model: modelId.optional(),
  effort: z.enum(EFFORTS).optional(),
  thinking: z.enum(['adaptive', 'off']).optional(),
  routing_mode: z.enum(['off', 'rules']).optional(),
}).strict();

export type TestOverrides = z.infer<typeof testOverridesSchema>;

/**
 * Test chats only: pretend facts about the contact (Test tab switches), so a
 * manager can see what the bot does when a contact is not enabled, has booked
 * on the watched calendar, or is on DND. A real channel reads the real facts.
 */
export const testContactSchema = z.object({
  enabled: z.boolean(),
  booked: z.boolean(),
  dnd: z.boolean(),
}).strict();

export type TestContact = z.infer<typeof testContactSchema>;

export const DEFAULT_TEST_CONTACT: Readonly<TestContact> = Object.freeze({ enabled: true, booked: false, dnd: false });

/** Stored test_overrides of a test chat: comparison settings plus the pretend contact. */
export const testChatOverridesSchema = testOverridesSchema.extend({ contact: testContactSchema.optional() }).strict();

export type TestChatOverrides = z.infer<typeof testChatOverridesSchema>;

export function applyTestOverrides(settings: BotSettings, overrides: TestOverrides | null | undefined): BotSettings {
  if (!overrides) return settings;
  return {
    ...settings,
    default_model: overrides.default_model ?? settings.default_model,
    effort: overrides.effort ?? settings.effort,
    thinking: overrides.thinking ?? settings.thinking,
    routing: { ...settings.routing, mode: overrides.routing_mode ?? settings.routing.mode },
  };
}

/** Settings for a new bot: cheap model, low effort, quiet 21:00-08:00. */
export function defaultBotSettings(): BotSettings {
  return {
    persona: 'You are the friendly front-desk assistant for a youth baseball and softball training facility. You help parents with questions and booking sessions.',
    rules: [
      'Keep replies short: one to three sentences, plain text, no lists or formatting.',
      'Only offer times that the availability tool returned.',
      'Never discuss prices, refunds or medical questions; offer a team member instead.',
    ],
    greeting: '',
    fallback_message: "Sorry, I couldn't put that together. A team member will follow up shortly.",
    escalation_message: 'Thanks! A team member will reply to you here shortly.',
    language: 'en',
    default_model: 'claude-haiku-5-5',
    escalation_model: 'claude-sonnet-5-5',
    effort: 'low',
    thinking: 'adaptive',
    max_reply_tokens: 1024,
    history_limit: 20,
    max_tool_loops: 4,
    tools: {
      check_availability: { enabled: true, max_days_ahead: 21, allowed_weekdays: [...ALL_WEEKDAYS] },
      book_appointment: { enabled: true, allowed_session_types: ['Hitting Lesson', 'Evaluation'] },
      escalate_to_human: { enabled: true },
    },
    guardrails: { max_reply_chars: 480, blocked_phrases: [], allowed_link_domains: [] },
    handoff: { keywords: ['refund', 'lawyer', 'complaint', 'injured', 'injury'], auto_resume_minutes: null },
    quiet_hours: { enabled: true, start: '21:00', end: '08:00', timezone: null },
    opt_out: { extra_keywords: [] },
    limits: { max_inbound_per_window: 10, window_minutes: 10, max_bot_replies_per_conversation: 40 },
    knowledge: [],
    routing: defaultRouting(),
    examples: [],
    stop_on_booking: { calendar_ids: [] },
  };
}

/** Problems with the models in these settings, as plain sentences. Empty = fine. */
export function validateAgainstCatalog(settings: BotSettings, catalog: ModelCatalog): string[] {
  const problems: string[] = [];
  for (const [label, id] of [['Default model', settings.default_model], ['Escalation model', settings.escalation_model]] as const) {
    let model;
    try {
      model = catalog.get(id);
    } catch {
      problems.push(`${label} ${id} is not an active model.`);
      continue;
    }
    const caps = model.capabilities;
    if (!caps.efforts.includes(settings.effort)) problems.push(`${label} ${id} does not accept effort ${settings.effort}.`);
    if (settings.thinking === 'off' && (caps.thinking_off === null || !caps.thinking_off_efforts.includes(settings.effort))) {
      problems.push(`${label} ${id} cannot turn thinking off at effort ${settings.effort}.`);
    }
    if (settings.max_reply_tokens > caps.max_output_tokens) problems.push(`${label} ${id} allows at most ${caps.max_output_tokens} reply tokens.`);
  }
  return problems;
}

/**
 * Settings as used on a real channel (Phase 6). Real calendars are not
 * connected yet, so the bot never offers or books times on real texts: both
 * calendar actions are off and booking requests go to the team.
 */
export function realChannelSettings(settings: BotSettings): BotSettings {
  return {
    ...settings,
    tools: {
      ...settings.tools,
      check_availability: { ...settings.tools.check_availability, enabled: false },
      book_appointment: { ...settings.tools.book_appointment, enabled: false },
    },
  };
}
