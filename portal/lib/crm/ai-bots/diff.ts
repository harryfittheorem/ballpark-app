/**
 * Plain-language comparison of two bot versions' settings. Browser-safe.
 */

export interface SettingChange {
  path: string;
  label: string;
  before: string;
  after: string;
}

/** Labels a non-technical manager sees, by settings path. */
export const SETTING_LABELS: Readonly<Record<string, string>> = Object.freeze({
  persona: 'Who the bot is (persona)',
  rules: 'Rules',
  greeting: 'Greeting',
  fallback_message: 'Message when the bot is stuck',
  escalation_message: 'Message when handing to a person',
  language: 'Language',
  default_model: 'Main model',
  escalation_model: 'Stronger model',
  effort: 'Thinking effort',
  thinking: 'Thinking',
  max_reply_tokens: 'Reply budget (tokens)',
  history_limit: 'Messages it remembers',
  max_tool_loops: 'Action steps per message',
  'tools.check_availability.enabled': 'Can check open times',
  'tools.check_availability.max_days_ahead': 'How far ahead it can look (days)',
  'tools.check_availability.allowed_weekdays': 'Days it may offer',
  'tools.book_appointment.enabled': 'Can book sessions',
  'tools.book_appointment.allowed_session_types': 'Session types it may book',
  'tools.escalate_to_human.enabled': 'Can hand off to a person',
  'guardrails.max_reply_chars': 'Longest reply (characters)',
  'guardrails.blocked_phrases': 'Blocked phrases',
  'guardrails.allowed_link_domains': 'Websites it may link to',
  'handoff.keywords': 'Words that hand off to a person',
  'handoff.auto_resume_minutes': 'Bot returns after (minutes)',
  'quiet_hours.enabled': 'Quiet hours',
  'quiet_hours.start': 'Quiet hours start',
  'quiet_hours.end': 'Quiet hours end',
  'quiet_hours.timezone': 'Quiet hours time zone',
  'opt_out.extra_keywords': 'Extra opt-out words',
  'limits.max_inbound_per_window': 'Messages allowed per window',
  'limits.window_minutes': 'Window length (minutes)',
  'limits.max_bot_replies_per_conversation': 'Most bot replies per conversation',
  'stop_on_booking.calendar_ids': 'Stop when booked on',
  'routing.mode': 'Smart switching',
  'routing.signals.upset': 'Switch: upset parent',
  'routing.signals.sensitive': 'Switch: refunds, complaints, legal or injuries',
  'routing.signals.multi_step': 'Switch: requests with several parts',
  'routing.signals.tool_failure': 'Switch: an action failed',
  'routing.signals.output_check': 'Switch: a reply was stopped by a check',
  'routing.signals.no_progress': 'Switch: going round in circles',
  'routing.no_progress_turns': 'Messages without progress',
  'routing.keywords': 'Your own switch words',
  'routing.sticky_reset_turns': 'Calm messages before going back',
  examples: 'Example conversations',
  knowledge: 'Business knowledge',
});

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** JSON with object keys sorted at every level; arrays keep their order. */
export function canonicalJson(value: unknown): string {
  const normalize = (v: unknown): Json => {
    if (Array.isArray(v)) return v.map(normalize);
    if (isObject(v)) {
      const out: Record<string, Json> = {};
      for (const key of Object.keys(v).sort()) {
        if (v[key] !== undefined) out[key] = normalize(v[key]);
      }
      return out;
    }
    if (v === undefined) return null;
    return v as Json;
  };
  return JSON.stringify(normalize(value));
}

export function formatSettingValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not set';
  if (value === true) return 'On';
  if (value === false) return 'Off';
  if (Array.isArray(value)) return value.length ? value.map((item) => (isObject(item) ? canonicalJson(item) : String(item))).join(', ') : 'None';
  if (isObject(value)) return canonicalJson(value);
  return String(value);
}

function leaves(value: unknown, prefix: string, out: Map<string, unknown>): void {
  if (isObject(value)) {
    for (const key of Object.keys(value)) leaves(value[key], prefix ? `${prefix}.${key}` : key, out);
    return;
  }
  out.set(prefix, value);
}

function knowledgeChanges(before: unknown, after: unknown): SettingChange[] {
  const entries = (value: unknown) => new Map(
    (Array.isArray(value) ? value : [])
      .filter(isObject)
      .map((item) => [String(item.title ?? ''), String(item.body ?? '')] as const),
  );
  const a = entries(before);
  const b = entries(after);
  const label = SETTING_LABELS.knowledge;
  const changes: SettingChange[] = [];
  for (const [title, body] of b) {
    if (!a.has(title)) changes.push({ path: 'knowledge', label, before: 'Not there', after: `Added "${title}"` });
    else if (a.get(title) !== body) changes.push({ path: 'knowledge', label, before: `"${title}" (old text)`, after: `"${title}" (new text)` });
  }
  for (const title of a.keys()) {
    if (!b.has(title)) changes.push({ path: 'knowledge', label, before: `"${title}"`, after: 'Removed' });
  }
  if (!changes.length && canonicalJson(before) !== canonicalJson(after)) {
    changes.push({ path: 'knowledge', label, before: 'Old order', after: 'New order' });
  }
  return changes;
}

/** Every setting that differs between two versions, in a stable order. */
export function diffSettings(before: unknown, after: unknown): SettingChange[] {
  const a = new Map<string, unknown>();
  const b = new Map<string, unknown>();
  leaves(isObject(before) ? before : {}, '', a);
  leaves(isObject(after) ? after : {}, '', b);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => {
    const order = Object.keys(SETTING_LABELS);
    const ix = order.indexOf(x);
    const iy = order.indexOf(y);
    return (ix === -1 ? order.length : ix) - (iy === -1 ? order.length : iy) || x.localeCompare(y);
  });
  const changes: SettingChange[] = [];
  for (const path of paths) {
    const x = a.get(path);
    const y = b.get(path);
    if (canonicalJson(x) === canonicalJson(y)) continue;
    if (path === 'knowledge') {
      changes.push(...knowledgeChanges(x, y));
      continue;
    }
    if (path === 'examples') {
      const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
      const text = (v: unknown) => `${count(v)} example${count(v) === 1 ? '' : 's'}`;
      changes.push({ path, label: SETTING_LABELS.examples, before: text(x), after: count(x) === count(y) ? `${text(y)} (edited)` : text(y) });
      continue;
    }
    if (path === 'tools.check_availability.allowed_weekdays') {
      const days = (v: unknown) => (Array.isArray(v) ? v.map((d) => WEEKDAY_SHORT[Number(d)] ?? String(d)).join(', ') : 'Every day');
      changes.push({ path, label: SETTING_LABELS[path], before: days(x), after: days(y) });
      continue;
    }
    changes.push({ path, label: SETTING_LABELS[path] ?? path, before: formatSettingValue(x), after: formatSettingValue(y) });
  }
  return changes;
}

/**
 * Rough token estimate for text added to the prompt (about 4 characters a
 * token, plus 30% for the newer tokenizer). Shown as "about", never billed:
 * real costs come from the API's usage numbers.
 */
export function estimateTokens(text: string): number {
  return Math.ceil((text.length / 4) * 1.3);
}

export function knowledgeTokenEstimate(knowledge: readonly { title: string; body: string }[]): number {
  return knowledge.reduce((sum, item) => sum + estimateTokens(`${item.title}\n${item.body}\n`), 0);
}
