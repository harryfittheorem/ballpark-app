import type { AssistantContext } from './context';
import { classifyFailure, plain, referenceFor, userMessage, type MessageCode, type MessageParams, type UserMessage } from './userMessages';
import { linkFor, verifiedLinks, type LinkKind } from './links';
import { subjectFor, type Subject } from './subject';
import { toolWords, type ToolWords } from './toolWords';

/** What the tool engine knows about a call that did not simply succeed. */
export interface CallFacts {
  tool: string; title?: string; args: Record<string, unknown>; write: boolean;
  /** Ledger row, when one exists. */
  status?: string; operationId?: string | null; error?: string | null; result?: unknown;
  /** Refused before any operation existed. */
  refusal?: { code?: string; text: string; user?: { code: MessageCode; params?: MessageParams } };
  /** Something was sent to a handler and the answer never came back. */
  uncertain?: boolean;
}

export const ROLE_NAME: Record<string, string> = { super_admin: 'HQ', owner: 'Owner', admin: 'Admin', staff: 'Staff', instructor: 'Instructor' };

const LINK_FOR: Partial<Record<MessageCode, LinkKind>> = {
  location_denied: 'own-schedule', slot_taken: 'calendar', booking_blocked: 'player', payment_declined: 'failed-payments', no_card: 'player',
  payment_auth_needed: 'player', stripe_not_connected: 'payouts', not_set_up: 'crm-settings', message_queued: 'conversation', message_rejected: 'conversation',
  emergency_stopped: 'agents', revoked: 'agents', refund_pending: 'payments', waiting_for_family: 'player',
};
function recordLink(tool: string, words: ToolWords): LinkKind {
  if (words.area === 'booking' || ['cancel_booking', 'attendance', 'checkin_update', 'cage_assign'].includes(tool)) return 'calendar';
  if (words.area === 'message') return 'conversation';
  if (tool === 'payment_retry') return 'failed-payments';
  if (words.area === 'payment' || tool === 'scheduled_charge_update') return tool === 'membership_activate' ? 'player' : 'payments';
  if (tool.startsWith('announcement_')) return 'announcements';
  if (tool === 'camp_change') return 'camps';
  if (tool.startsWith('waiver')) return 'waivers';
  if (tool === 'membership_plan_change') return 'plans';
  if (tool === 'stripe_connect_disconnect') return 'payouts';
  if (tool.startsWith('pack')) return 'packs';
  if (tool.startsWith('crm_')) return 'conversation';
  return 'player';
}

const definite = (result: unknown) => {
  const body = (result as { response?: { rateLimited?: unknown; notPerformed?: unknown } } | null)?.response;
  return body?.rateLimited === true || body?.notPerformed === true;
};

/** Decide what changed from the ledger only. The model's opinion is never used. */
export function changedFrom(facts: Pick<CallFacts, 'status' | 'result' | 'uncertain' | 'tool' | 'args' | 'error'>): 'nothing' | 'done' | 'partly' | 'unknown' {
  if (facts.uncertain) return 'unknown';
  const status = facts.status;
  if (status === 'succeeded') return 'done';
  if (status === 'queued') return 'partly';
  if (status === 'needs_reconciliation' || status === 'running') return 'unknown';
  if (status === 'failed') {
    const r = facts.result as { transient?: boolean; http_status?: number } | null;
    if (r?.transient && !definite(facts.result)) return 'unknown';
    // The refund engine answers 409 both before and after it reaches the provider.
    const refund = facts.tool === 'transaction_refund' || facts.tool === 'payment_refund_partial' || (facts.tool === 'pack_update' && facts.args.action === 'refund');
    if (refund && r?.http_status === 409 && !definite(facts.result) && !/only paid|billing[ -]safety|already in progress/i.test(facts.error ?? '')) return 'unknown';
  }
  return 'nothing';
}

export async function explain(ctx: AssistantContext, facts: CallFacts): Promise<UserMessage | null> {
  const words = toolWords(facts.tool, facts.args, facts.title);
  const changed = facts.refusal ? 'nothing' : changedFrom(facts);
  const raw = facts.refusal?.text ?? facts.error ?? '';
  const camp = changed === 'done' && facts.tool === 'camp_change' ? (facts.result as { response?: { campCancelled?: unknown; registered?: unknown } } | null)?.response : undefined;
  if (changed === 'done' && camp?.campCancelled !== true) {
    const body = (facts.result as { response?: { receipt_sent?: unknown; receipt_error?: unknown } } | null)?.response;
    if (!(facts.tool === 'pos_checkout_saved_card' && body?.receipt_error)) return null;
  }
  const subject: Subject = await subjectFor(ctx, facts.args).catch(() => ({}));
  const base: MessageParams = {
    role: ROLE_NAME[ctx.effectiveRole], locations: ctx.allowedLocations.map(l => l.name), action: words.action, noun: words.noun,
    record: words.record, location: subject.location, player: subject.player, family: subject.family, contact: subject.contact,
    date: subject.date, time: subject.bookingId ? undefined : subject.time, reference: referenceFor(facts.operationId),
  };
  const build = async (code: MessageCode, extra: MessageParams = {}, link: LinkKind | undefined = LINK_FOR[code]) => {
    const params = { ...base, ...extra };
    const links = link ? await verifiedLinks(ctx, linkFor(ctx, link, subject)).catch(() => []) : [];
    const message = userMessage(code, { ...params, links: [...(extra.links ?? []), ...links] });
    // Never send someone to a page they cannot open.
    if (code === 'stripe_not_connected' && !links.length) message.nextStep = 'Ask an owner to finish the Stripe setup.';
    if (code === 'not_set_up' && links.length) message.nextStep = 'Finish the setup in CRM settings.';
    if (code === 'unknown_outcome' && !links.length) message.nextStep = `Ask an owner or admin to check ${words.record} first.`;
    return message;
  };

  if (changed === 'done' && camp) return build('camp_cancelled', { count: typeof camp.registered === 'number' ? camp.registered : undefined }, 'camps');
  if (changed === 'done') return build('partial', { done: [`the card was charged for ${subject.family ?? 'the family'}`], notDone: ['the emailed receipt'], nextStep: 'Resend the receipt. Do not charge again.' }, 'payments');
  if (facts.refusal?.user) return build(facts.refusal.user.code, facts.refusal.user.params);
  if (facts.refusal?.code === 'location_scope_denied') {
    const named = plain(facts.args.location_name ?? facts.args.location, 60);
    return build('location_denied', { location: named });
  }
  if (facts.refusal?.code) {
    const connection = classifyFailure(raw, 'other');
    return connection?.code === 'payment_limit' ? build('payment_limit', { ...connection.params, changedText: words.nothing })
      : build('role_denied', { limited: /reconnect with a wider grant/.test(raw) });
  }

  if (changed === 'partly') {
    if (facts.tool === 'enrollment_create' || facts.tool === 'enrollment_send_link') return build('waiting_for_family');
    if (words.area === 'payment') return build('refund_pending');
    return build('message_queued');
  }
  if (changed === 'unknown') {
    if (/Enrollment created .*not emailed/i.test(raw)) return build('partial', { done: ['the enrollment was created'], notDone: ['the secure link email'], nextStep: 'Send the enrollment link again. Do not enroll them a second time.' }, 'player');
    const known = words.area === 'payment' ? classifyFailure(raw, 'payment') : null;
    if (known?.code === 'payment_auth_needed') return build('payment_auth_needed');
    return build('unknown_outcome', {}, recordLink(facts.tool, words));
  }
  const known = classifyFailure(raw, words.area);
  if (known) {
    const extra = Object.fromEntries(Object.entries(known.params).filter(([, v]) => v !== undefined)) as MessageParams;
    if (known.code === 'not_found') extra.changedText = words.nothing;
    if (known.code === 'payment_limit' || known.code === 'rate_limited') extra.changedText = known.code === 'payment_limit' ? words.nothing : undefined;
    if (known.code === 'not_set_up') { extra.feature = /mail/i.test(raw + JSON.stringify(facts.args.channel ?? '')) ? 'Email' : /sms|twilio|text/i.test(raw + facts.tool + String(facts.args.channel ?? '')) ? 'Texting' : 'Messaging'; }
    if (known.code === 'message_rejected') extra.channel = facts.tool === 'crm_send_text' ? 'texts' : /mail/.test(facts.tool) ? 'emails' : 'messages';
    if (known.code === 'conflict_busy') return build(known.code, extra, recordLink(facts.tool, words));
    return build(known.code, extra);
  }
  if (facts.refusal && /required|must (?:be|list|map)|which (?:one|date)|say (?:which|what)|ask which|pick an?|need(?:s)? (?:a|the)/i.test(raw)) return build('missing_details');
  return build('unexpected', { changedText: words.nothing });
}

/** A turn that never finished: unknown when a change had started, otherwise nothing happened. */
export function lostTurn(ctx: AssistantContext, actions: { tool: string; title: string; status: string }[], reference: string | null): UserMessage {
  const open = actions.find(a => a.status === 'running' || a.status === 'needs_reconciliation');
  if (open) {
    const words = toolWords(open.tool, {}, open.title);
    const links = linkFor(ctx, recordLink(open.tool, words));
    return userMessage('unknown_outcome', { noun: words.noun, record: words.record, links, reference, ...(links.length ? {} : { nextStep: `Ask an owner or admin to check ${words.record} first.` }) });
  }
  const done = actions.some(a => a.status === 'succeeded' || a.status === 'queued');
  return userMessage('assistant_down', { reference, ...(done ? { changed: 'partly', changedText: 'The changes listed here were made.', nextStep: 'Search and jump still work. Do not repeat those changes.' } : {}) });
}
