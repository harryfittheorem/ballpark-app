/**
 * The one message shape for everything Ask or jump (and the MCP server) has to
 * explain: errors, refusals, warnings and pending states. Pure and importable
 * from the browser. Copy lives here and nowhere else; it never contains codes,
 * ids, tool names or provider text. `code` is for logs only.
 */
export type Changed = 'nothing' | 'done' | 'partly' | 'unknown';
export interface MessageLink { label: string; href: string }
export interface MessageChoice { label: string; reply: string }
export interface UserMessage {
  code: MessageCode;
  severity: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  changed: Changed;
  changedText: string;
  nextStep: string | null;
  links: MessageLink[];
  choices?: MessageChoice[];
  reference: string | null;
  retryAfterSec?: number;
}

export interface MessageParams {
  role?: string; action?: string; noun?: string; record?: string;
  location?: string; locations?: string[];
  what?: string; name?: string; count?: number; choices?: MessageChoice[]; details?: string;
  player?: string; family?: string; contact?: string; reason?: string;
  date?: string; time?: string; amount?: string; limit?: string;
  feature?: string; reconnect?: boolean; channel?: 'texts' | 'emails' | 'messages';
  done?: string[]; notDone?: string[];
  tooLong?: boolean;
  /** The connection, not the role, does not allow it. */
  limited?: boolean;
  /** What was or was not changed, when the ledger says something else than the default. */
  changed?: Changed; changedText?: string; nextStep?: string | null;
  links?: MessageLink[]; reference?: string | null; retryAfterSec?: number;
}

const NOTHING = 'Nothing was changed.', NOTHING_NEW = 'Nothing new was changed.';
const UNKNOWN = 'It may already be done.';
type Built = Pick<UserMessage, 'severity' | 'title' | 'message' | 'changed' | 'changedText' | 'nextStep'>;
const info = (title: string, message: string, changedText: string, nextStep: string | null = null, changed: Changed = 'nothing'): Built => ({ severity: 'info', title, message, changed, changedText, nextStep });
const warning = (title: string, message: string, changedText: string, nextStep: string | null = null, changed: Changed = 'nothing'): Built => ({ severity: 'warning', title, message, changed, changedText, nextStep });
const error = (title: string, message: string, changedText: string, nextStep: string | null = null, changed: Changed = 'nothing'): Built => ({ severity: 'error', title, message, changed, changedText, nextStep });

const list = (items?: string[]) => !items?.length ? 'your assigned locations'
  : items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
const act = (p: MessageParams) => p.action || 'do that';
const at = (p: MessageParams) => p.location || 'that location';
const family = (p: MessageParams) => p.family || 'this family';
const Family = (p: MessageParams) => p.family || 'This family';
const record = (p: MessageParams) => p.record || 'the record';

const CATALOG = {
  chat_moved_on: () => info('This chat was updated', "This chat was updated in another tab, so I haven't run your new message yet.", NOTHING_NEW, 'Check the latest messages, then send yours again.'),
  role_denied: p => p.limited ? warning('Not allowed for this connection', `This connection can't ${act(p)}.`, NOTHING, 'The person who owns it can reconnect it with more access.') : warning('Not allowed for your role', `Your role${p.role ? ` (${p.role})` : ''} can't ${act(p)}.`, NOTHING, 'Ask an owner or admin if you need this.'),
  location_denied: p => warning('Not available at that location', `You can't ${act(p)} in ${at(p)}. This account only covers ${list(p.locations)}.`, NOTHING),
  signed_out: () => error('Please sign in again', 'Your sign-in has expired.', NOTHING_NEW, 'Sign in, then send your message again.'),
  access_changed: () => warning('Your access changed', "Your role or locations changed, so this conversation can't continue.", NOTHING_NEW, 'Start a new conversation.'),
  task_unavailable: () => warning('Conversation not found', "This conversation isn't available anymore.", NOTHING_NEW, 'Pick one of your recent conversations or start a new one.'),
  not_found: p => warning('Not found', `I couldn't find ${p.what || 'a record'}${p.name ? ` called "${p.name}"` : ''} in ${list(p.locations)}.`, NOTHING, 'Check the spelling or give another detail.'),
  several_matches: p => info('Which one?', `I found ${p.count ?? p.choices?.length ?? 'several'} matches${p.name ? ` for "${p.name}"` : ''}.`, NOTHING, 'Choose one to continue.'),
  missing_details: p => info('A few details needed', `To ${act(p)}, I need ${p.details || 'a few more details'}.`, NOTHING),
  slot_taken: p => warning('Time not available', p.time || p.date ? `${[p.time, p.date && `${p.time ? 'on ' : ''}${p.date}`].filter(Boolean).join(' ')} at ${at(p)} is already taken.` : `That time at ${at(p)} is already taken.`, 'Nothing was booked.', 'Pick another time.'),
  booking_blocked: p => warning('Not booked', `${p.player || 'This player'} can't be booked: ${p.reason || 'there is no active membership or pack'}.`, 'Nothing was booked.'),
  payment_declined: p => error('Payment declined', `The card for ${family(p)} was declined${p.reason ? ` (${p.reason})` : ''}.`, 'Nothing was charged.', 'Ask the family to update their card, or try again after they do.'),
  no_card: p => warning('No card on file', `${Family(p)} has no saved card, so nothing was charged.`, 'Nothing was charged.', 'Send them their secure payment link instead?'),
  payment_auth_needed: p => warning('Waiting for the family', `The bank needs ${family(p)} to confirm this payment. It is not paid yet.`, 'The payment is started but not paid.', 'Send the payment link, then check again later.', 'partly'),
  billing_safety_locked: () => warning('Refunds are locked', "Refunds aren't turned on for this location yet (Billing Safety).", 'No money was refunded.', 'Ask HQ to turn on Billing Safety.'),
  payment_limit: p => warning('Over the payment limit', `${p.amount || 'This amount'} is more than this connection's limit${p.limit ? ` of ${p.limit}` : ''}.`, 'Nothing was charged.', 'Ask an owner to raise the limit, or do this from the page.'),
  stripe_not_connected: p => warning('Card payments not set up', `${p.location || 'This location'} isn't connected to Stripe, so nothing was charged.`, 'Nothing was charged.', 'An owner can finish the Stripe setup.'),
  not_set_up: p => warning('Not set up yet', `${p.feature || 'This feature'} isn't set up for ${p.location || 'this location'} yet${p.reconnect ? ', or needs reconnecting' : ''}.`, 'Nothing was sent.', 'Ask an owner or admin to finish the setup.'),
  message_rejected: p => warning('Message not sent', `${p.contact || 'This contact'} has opted out of ${p.channel || 'messages'}, so the message wasn't sent. Don't retry.`, 'Nothing was sent.'),
  message_queued: p => info('Message queued', `The message to ${p.contact || 'this contact'} is queued. It hasn't been delivered yet.`, 'The message is waiting to be sent.', 'Check the conversation later.', 'partly'),
  refund_pending: p => info('Refund on its way', `The refund for ${family(p)} was accepted but isn't finished yet.`, 'The refund is waiting on the bank.', "Check the payment later. Don't refund it again.", 'partly'),
  waiting_for_family: p => info('Waiting for the family', `The secure link was emailed to ${family(p)}. The membership starts once they add a card and the first payment goes through.`, 'The link was sent. Nothing was charged yet.', 'Check their profile later.', 'partly'),
  partial: p => warning('Partly done', `${p.done?.length ? `Done: ${p.done.join(', ')}. ` : ''}${p.notDone?.length ? `Not done: ${p.notDone.join(', ')}.` : ''}`.trim() || 'Some of the steps ran and some did not.', 'Some of this was changed.', "Finish only the part that wasn't done.", 'partly'),
  unknown_outcome: p => warning('Result not confirmed', `I couldn't confirm whether ${p.noun || 'the change'} went through. Don't repeat it yet.`, UNKNOWN, `Check ${record(p)} first.`, 'unknown'),
  conflict_busy: p => warning('Busy', 'Someone else is changing this record right now.', NOTHING_NEW, `Wait a moment, then check ${record(p)}.`),
  rate_limited: p => warning('Too many requests', `You've sent a lot of requests. Try again in ${p.retryAfterSec ?? 60} seconds.`, NOTHING_NEW),
  assistant_down: () => error('Assistant unavailable', "The assistant can't answer right now.", NOTHING, 'Search and jump still work. Try again in a minute.'),
  network_lost: () => error('Connection lost', 'The connection dropped before the answer arrived.', NOTHING, 'Try again.'),
  emergency_stopped: () => warning('Changes are paused', 'This connection was stopped, so changes are blocked.', NOTHING, 'The person who owns this connection can turn it back on.'),
  revoked: () => warning('Changes are paused', 'This connection was stopped, so changes are blocked.', NOTHING, 'Reconnect it to make changes again.'),
  invalid_input: p => info(p.tooLong ? 'That question is too long' : 'Nothing to send yet', p.tooLong ? 'Please keep questions under 1,000 characters.' : 'Please type a question.', NOTHING),
  confirm_expired: () => info('Confirmation expired', 'This confirmation expired.', NOTHING, 'Ask again to get a new one.'),
  confirm_changed: () => info('The details changed', 'Something changed since I asked, so I did not run it.', NOTHING, 'Check the new details below.'),
  confirm_unavailable: p => warning("Can't run this yet", `To ${act(p)}, I need a one-tap confirmation, and confirmations aren't turned on yet.`, NOTHING, 'Make this change from its page for now.'),
  camp_not_cancellable: p => warning("Can't cancel this camp", p.reason || 'This camp cannot be cancelled right now.', NOTHING),
  camp_cancelled: p => info('Camp cancelled', `The camp is cancelled and its upcoming days are off the schedule${p.count != null ? ` (${p.count} registered ${p.count === 1 ? 'player' : 'players'})` : ''}. Nobody was refunded or told.`, 'Families were not refunded or messaged.', 'Open Camps to refund families by hand and review the draft notice.', 'done'),
  declined: p => info('Not run', `OK, I didn't ${act(p)}.`, NOTHING),
  unexpected: p => error('Something went wrong', 'Something went wrong on our side.', p.changed === 'unknown' ? `I couldn't confirm whether anything changed. Check ${record(p)} before trying again.` : NOTHING,
    p.changed === 'unknown' ? 'Tell support the reference below if you need help.' : 'Try again, or tell support the reference below.', p.changed ?? 'nothing'),
} satisfies Record<string, (p: MessageParams) => Built>;

export type MessageCode = keyof typeof CATALOG;
export const MESSAGE_CODES = Object.keys(CATALOG) as MessageCode[];

/** Text that reached us from a model, a record or a user: no ids, no tool names, no markup, bounded. */
export function plain(value: unknown, max = 80): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[<>`{}[\]\\]/g, '').replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '')
    .replace(/\b[a-z]+(?:_[a-z]+)+\b/g, m => m.replaceAll('_', ' ')).replace(/\s+/g, ' ').trim().slice(0, max);
  return text || undefined;
}

export const referenceFor = (id?: string | null) => id ? `Ref ${id.replaceAll('-', '').slice(0, 6).toUpperCase()}` : null;

export function userMessage(code: MessageCode, params: MessageParams = {}): UserMessage {
  const known = Object.hasOwn(CATALOG, code) ? code : 'unexpected';
  const built = (CATALOG[known] as (p: MessageParams) => Built)(params);
  const message: UserMessage = {
    code: known, ...built,
    ...(params.changedText ? { changedText: params.changedText } : {}),
    ...(params.changed ? { changed: params.changed } : {}),
    ...(params.nextStep !== undefined ? { nextStep: params.nextStep } : {}),
    links: params.links ?? [],
    ...(params.choices?.length ? { choices: params.choices } : {}),
    reference: built.severity === 'error' || built.changed === 'unknown' ? params.reference ?? null : null,
    ...(params.retryAfterSec !== undefined ? { retryAfterSec: params.retryAfterSec } : {}),
  };
  return message;
}

/** The message sentence already says what was (not) changed. */
export const repeats = (m: UserMessage) => m.message.toLowerCase().includes(m.changedText.toLowerCase().replace(/\.$/, ''));

/** One line for places that can only show text (older mobile apps, the answer field). */
export function messageText(m: UserMessage): string {
  return [m.message, repeats(m) ? '' : m.changedText, m.nextStep].filter(Boolean).join(' ');
}

/** Rebuild a stored or received message, dropping anything that is not the known shape. */
export function parseUserMessage(raw: unknown): UserMessage | undefined {
  const m = raw as UserMessage | null;
  if (!m || typeof m !== 'object' || typeof m.title !== 'string' || typeof m.message !== 'string' || typeof m.changedText !== 'string'
    || !Array.isArray(m.links) || !Object.hasOwn(CATALOG, m.code)) return undefined;
  return m;
}

const BOOKING_REASONS: [RegExp, (p: MessageParams) => string][] = [
  [/membership_paused|membership is paused/i, () => 'the membership is paused'],
  [/membership_cancelled|membership (?:has been|is) cancelled/i, () => 'the membership is cancelled'],
  [/booking_past_pack_expiration|pack_expired|pack expir|past the .*expiration/i, p => p.date ? `the pack expired on ${p.date}` : 'the pack has expired by that date'],
  [/weekly session/i, () => 'all sessions for this week are used'],
  [/no_session_credits|0 session credits|no sessions? (?:credits )?(?:left|remaining)/i, () => 'no sessions are left on the pack'],
  [/membership_payment_overdue|payment is past due/i, () => 'the membership payment is past due'],
  [/membership_pending|pending payment/i, () => 'enrollment is still waiting for payment'],
  [/no_active_membership|active membership or session pack/i, () => 'there is no active membership or pack'],
];
export function bookingReason(raw: string, params: MessageParams = {}): string | null {
  return BOOKING_REASONS.find(([pattern]) => pattern.test(raw))?.[1](params) ?? null;
}

const DECLINE_REASONS: [RegExp, string][] = [
  [/insufficient/i, 'not enough funds'], [/expired/i, 'the card has expired'], [/lost|stolen/i, 'the bank blocked the card'],
  [/cvc|security code/i, 'the security code was wrong'],
];

/**
 * Map a known handler, ledger or provider sentence to catalog copy. The raw
 * text is only matched, never shown. Null = unmapped (use the fallback).
 */
export function classifyFailure(raw: string, area: 'booking' | 'payment' | 'message' | 'other', params: MessageParams = {}): { code: MessageCode; params: MessageParams } | null {
  const hit = (code: MessageCode, extra: MessageParams = {}) => ({ code, params: { ...params, ...extra } });
  if (/slot_not_available|time slot was just taken|rental_resource_not_available|no rental cage is available|not available for (?:this|that) time|slot is (?:full|taken)/i.test(raw)) return hit('slot_taken');
  if (area === 'booking') {
    const packDate = raw.match(/expired on ([^.)]+)|expiration date \(([^)]+)\)/i);
    const reason = bookingReason(raw, { date: packDate?.[1] ?? packDate?.[2] });
    if (reason) return hit('booking_blocked', { reason });
  }
  if (/billing[ -]safety|awaiting separately approved activation/i.test(raw)) return hit('billing_safety_locked');
  if (/owner-chosen|payment limit/i.test(raw)) {
    const amounts = raw.match(/\$[\d,]+\.\d{2}/g) ?? [];
    return hit('payment_limit', amounts.length > 1 ? { amount: amounts[0], limit: amounts[1] } : { limit: amounts[0] });
  }
  if (/not connected to stripe|connected stripe account|not have a connected/i.test(raw)) return hit('stripe_not_connected');
  if (/no saved (?:card|payment)|not have a saved card|no_payment_method|needs_payment_method/i.test(raw)) return hit('no_card');
  if (area === 'payment' && /requires_action|authentication_required|needs? customer authentication/i.test(raw)) return hit('payment_auth_needed');
  if (area === 'payment' && /declin|insufficient_funds|insufficient funds|card has expired|expired_card|incorrect_cvc|security code|do_not_honor|payment attempt failed|card_error/i.test(raw)) {
    return hit('payment_declined', { reason: DECLINE_REASONS.find(([p]) => p.test(raw))?.[1] });
  }
  if (area === 'message') {
    if (/\bSTOP\b|\bDND\b|opted[ -]?out|unsubscrib|suppress/i.test(raw)) return hit('message_rejected');
    if (/not (?:enabled|configured|connected|set up|ready)|reconnect|needs? authoriz|mailbox|not verified/i.test(raw)) return hit('not_set_up', { reconnect: /reconnect|authoriz/i.test(raw) });
  }
  if (/too many|rate limit/i.test(raw)) return hit('rate_limited', { retryAfterSec: Number(raw.match(/(\d+) seconds?/)?.[1]) || (Number(raw.match(/(\d+) minutes?/)?.[1]) || 1) * 60 });
  if (/is changing (?:this|the same) record|already in progress/i.test(raw)) return hit('conflict_busy');
  if (/emergency-stopped/i.test(raw)) return hit('emergency_stopped');
  if (/connection revoked/i.test(raw)) return hit('revoked');
  if (/\bnot found\b|couldn't find|could not find/i.test(raw)) {
    const what = raw.match(/\b(player|athlete|family|membership|booking|location|plan|product|payment|transaction|contact|conversation|charge|pack|form|override)\b/i)?.[1]?.toLowerCase();
    return hit('not_found', { what: what ? `${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}` : 'that record' });
  }
  return null;
}
