import type { ChannelAdapter, InboundMessage } from './channels/types';
import { finalCheck, preCheck, type Channel, type DeliveryKind } from './checks';
import type { CallClaude } from './claude-client';
import { contactGate, testContactFacts, type GateResult } from './contact-gate';
import { runTurn, type HandoffReason } from './engine';
import type { Claim, Delivery, EngineStore, InboundEvent, Runtime } from './engine-store';
import { isOptOutMessage } from './opt-out';
import { buildContextText, buildMessages, buildSystemBlocks } from './prompt';
import { afterTurn, INITIAL_ROUTE_STATE, isQuestion, routeTurn } from './routing';
import { sanitizeReply } from './sanitize';
import { applyTestOverrides, DEFAULT_TEST_CONTACT, parseBotSettings, realChannelSettings, type BotSettings } from './settings';
import type { CalendarProvider } from './tools/calendar';
import { BUILTIN_TOOLS, enabledTools, type Escalation, type ToolDefinition } from './tools/registry';

/**
 * Inbound message -> reply.
 *
 *   acceptInbound   durable event (dedupe key), opt-out recorded at once
 *   processEvent    claim (lease + token) -> contact gate + pre-checks -> route (main or
 *                   stronger model, logged once per event) -> prompt -> model
 *                   and tool loop -> sanitise -> turn outcome (router state)
 *                   -> delivery (idempotency key)
 *   deliver         final re-check -> checkpoint "sending" -> adapter.send
 *   sweep           due/expired events, held deliveries, stale "sending"
 *
 * A delivery that may have reached the provider ("sending" after a crash, or
 * "unknown") is reconciled with the adapter and never sent blindly again.
 */

export interface PipelineLogEvent {
  event: string;
  conversationId?: string;
  eventId?: string;
  deliveryId?: string;
  reason?: string;
}

export interface PipelineDeps {
  store: EngineStore;
  channels: Partial<Record<Channel, ChannelAdapter>>;
  callClaude: CallClaude;
  calendar: CalendarProvider;
  tools?: readonly ToolDefinition[];
  now?: () => Date;
  /** IDs and reasons only, never message text. */
  log?: (event: PipelineLogEvent) => void;
  leaseMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
}

/** Enough to store an inbound message (no model, no calendar, no key needed). */
export type AcceptDeps = Pick<PipelineDeps, 'store' | 'channels' | 'log' | 'now'>;

export type ProcessStatus =
  | 'not_claimed' | 'replied' | 'held' | 'dropped' | 'opted_out' | 'deferred' | 'handoff' | 'retry_later' | 'failed' | 'unknown_delivery';

export interface ProcessOutcome {
  status: ProcessStatus;
  reason?: string;
}

export type DeliverOutcome = 'sent' | 'already_sent' | 'held' | 'dropped' | 'unknown' | 'failed' | 'retry' | 'busy';

/** Longer than a full turn (several model calls), so a live worker is rarely overtaken. */
const DEFAULT_LEASE_MS = 300_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 60_000;

export const replyKey = (eventId: string) => `reply:${eventId}`;

const clock = (deps: Pick<PipelineDeps, 'now'>) => (deps.now ? deps.now() : new Date());
const log = (deps: Pick<PipelineDeps, 'log'>, event: PipelineLogEvent) => deps.log?.(event);

export class PipelineError extends Error {
  constructor(readonly code: 'conversation_not_found' | 'no_channel', message: string) {
    super(message);
    this.name = 'PipelineError';
  }
}

function settingsOrNull(raw: unknown): BotSettings | null {
  try {
    return parseBotSettings(raw);
  } catch {
    return null;
  }
}

/**
 * May the bot talk to this contact (Enabled, not on DND, not stopped by a
 * booking)? Test chats use the Test tab's pretend contact; real channels read
 * the contact's facts. Checked before the model and again before every send.
 */
async function gateFor(deps: PipelineDeps, runtime: Runtime, settings: BotSettings): Promise<GateResult> {
  const watched = settings.stop_on_booking.calendar_ids;
  const facts = runtime.conversation.channel === 'test'
    ? testContactFacts(runtime.testOverrides?.contact ?? DEFAULT_TEST_CONTACT, watched, clock(deps))
    : await deps.store.contactFacts(runtime.conversation, watched);
  return contactGate(facts, watched);
}

function adapterFor(deps: Pick<PipelineDeps, 'channels'>, runtime: Runtime): ChannelAdapter {
  const adapter = deps.channels[runtime.conversation.channel];
  if (!adapter) throw new PipelineError('no_channel', `No adapter for channel ${runtime.conversation.channel}`);
  return adapter;
}

// ---------------------------------------------------------------------------
// Accept (the fast part of a webhook)
// ---------------------------------------------------------------------------

/**
 * Store the inbound message durably and return. Opt-outs are recorded here,
 * before any processing, so a STOP blocks every send path straight away.
 */
export async function acceptInbound(deps: AcceptDeps, message: InboundMessage): Promise<{ eventId: string; duplicate: boolean; optedOut: boolean }> {
  const runtime = await deps.store.loadRuntime(message.conversationId);
  if (!runtime) throw new PipelineError('conversation_not_found', 'Conversation not found');
  const adapter = adapterFor(deps, runtime);
  const settings = settingsOrNull(runtime.settings);
  const optedOut = isOptOutMessage(message.text, settings?.opt_out.extra_keywords ?? []);
  if (optedOut) {
    await deps.store.suppress({
      key: adapter.suppressionKey(runtime.conversation), tenantId: runtime.conversation.tenantId,
      locationId: runtime.conversation.locationId, conversationId: runtime.conversation.id, source: 'keyword',
    });
  }
  const { event, duplicate } = await deps.store.acceptInbound({
    conversationId: message.conversationId,
    dedupeKey: `${adapter.channel}:${message.externalId}`,
    text: message.text,
    receivedAt: message.receivedAt,
  });
  log(deps, { event: duplicate ? 'inbound_duplicate' : 'inbound_accepted', conversationId: message.conversationId, eventId: event.id });
  return { eventId: event.id, duplicate, optedOut };
}

/**
 * Accept, then process after the response has gone. `schedule` is Next's
 * after() in routes; if processing never runs or fails, the sweeper finishes
 * it. A duplicate (provider resend) is acknowledged without reprocessing.
 */
export async function acknowledgeInbound(
  deps: PipelineDeps,
  message: InboundMessage,
  schedule: (task: () => Promise<void>) => void,
): Promise<{ eventId: string; duplicate: boolean }> {
  const accepted = await acceptInbound(deps, message);
  if (!accepted.duplicate) {
    schedule(async () => {
      try {
        await processEvent(deps, accepted.eventId);
      } catch {
        log(deps, { event: 'process_failed_left_for_sweeper', eventId: accepted.eventId });
      }
    });
  }
  return { eventId: accepted.eventId, duplicate: accepted.duplicate };
}

// ---------------------------------------------------------------------------
// Process
// ---------------------------------------------------------------------------

export async function processEvent(deps: PipelineDeps, eventId: string): Promise<ProcessOutcome> {
  const claim = await deps.store.claimEvent(eventId, clock(deps), deps.leaseMs ?? DEFAULT_LEASE_MS);
  if (!claim) return { status: 'not_claimed' };
  return processClaim(deps, claim);
}

async function finish(deps: PipelineDeps, claim: Claim, status: 'done' | 'failed' | 'pending' | 'deferred', outcome: string, processAfter: Date | null = null) {
  const ok = await deps.store.finishEvent(claim, { status, outcome, processAfter });
  if (!ok) log(deps, { event: 'claim_lost', eventId: claim.event.id, reason: outcome });
}

function deliverStatus(outcome: DeliverOutcome): ProcessStatus {
  if (outcome === 'sent' || outcome === 'already_sent') return 'replied';
  if (outcome === 'held') return 'held';
  if (outcome === 'dropped') return 'dropped';
  if (outcome === 'unknown') return 'unknown_delivery';
  if (outcome === 'retry') return 'retry_later';
  return outcome === 'busy' ? 'replied' : 'failed';
}

async function settleDelivery(deps: PipelineDeps, claim: Claim, delivery: Delivery): Promise<ProcessOutcome> {
  const outcome = await deliver(deps, delivery);
  if (outcome === 'retry') {
    const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    if (claim.event.attempts >= maxAttempts) {
      await deps.store.transitionDelivery(delivery.id, ['prepared'], 'failed', { reason: 'send_attempts_exhausted' });
      await finish(deps, claim, 'failed', 'send_attempts_exhausted');
      return { status: 'failed', reason: 'send_attempts_exhausted' };
    }
    const retryAt = new Date(clock(deps).getTime() + (deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS) * claim.event.attempts);
    await finish(deps, claim, 'pending', 'send_retry', retryAt);
    return { status: 'retry_later', reason: 'send_failed' };
  }
  await finish(deps, claim, 'done', `delivery_${outcome}`);
  return { status: deliverStatus(outcome), reason: outcome };
}

/**
 * Hand the chat to a person. It comes back to the bot at handoffUntil: for a
 * spending limit, when the limit's day or month ends; otherwise after the
 * bot's auto-resume minutes, if set. Either way it stays with staff if a team
 * member has replied in the meantime (checked in processClaim).
 */
async function handoff(
  deps: PipelineDeps, claim: Claim, runtime: Runtime, settings: BotSettings,
  reason: HandoffReason | 'handoff_keyword' | 'reply_limit' | 'attempts_exhausted', escalation?: Escalation, resumeAt?: Date | null,
): Promise<ProcessOutcome> {
  const now = clock(deps);
  const minutes = settings.handoff.auto_resume_minutes;
  const note = escalation ? `${reason} (${escalation.reason}): ${escalation.summary}` : reason;
  const until = reason === 'spend_cap' && resumeAt ? resumeAt : minutes ? new Date(now.getTime() + minutes * 60_000) : null;
  await deps.store.setConversationState(runtime.conversation.id, {
    state: 'handoff',
    handoffReason: note.slice(0, 500),
    handoffUntil: until,
    handoffAt: now,
  });
  await deps.store.audit({
    tenantId: runtime.conversation.tenantId, locationId: runtime.conversation.locationId, botId: runtime.conversation.botId,
    conversationId: runtime.conversation.id, action: 'handoff', detail: { reason, escalation_reason: escalation?.reason ?? null, event_id: claim.event.id },
  });
  log(deps, { event: 'handoff', conversationId: runtime.conversation.id, eventId: claim.event.id, reason });
  const delivery = await deps.store.createDelivery({
    conversationId: runtime.conversation.id, eventId: claim.event.id, answersSeq: claim.event.seq,
    idempotencyKey: replyKey(claim.event.id), kind: 'handoff_notice', text: settings.escalation_message, model: null,
  });
  const settled = await settleDelivery(deps, claim, delivery);
  return { status: 'handoff', reason: `${reason}; delivery ${settled.reason ?? settled.status}` };
}

async function processClaim(deps: PipelineDeps, claim: Claim): Promise<ProcessOutcome> {
  const event: InboundEvent = claim.event;
  const now = clock(deps);
  const runtime = await deps.store.loadRuntime(event.conversationId);
  if (!runtime) {
    await finish(deps, claim, 'failed', 'conversation_missing');
    return { status: 'failed', reason: 'conversation_missing' };
  }
  const adapter = deps.channels[runtime.conversation.channel];
  if (!adapter) {
    await finish(deps, claim, 'failed', 'no_channel_adapter');
    return { status: 'failed', reason: 'no_channel_adapter' };
  }
  const versionSettings = settingsOrNull(runtime.settings);
  // Comparison settings exist only on test chats; never on a real channel.
  // Real channels never get the calendar actions (no real calendar yet).
  const settings = !versionSettings ? null : runtime.conversation.channel === 'test'
    ? applyTestOverrides(versionSettings, runtime.testOverrides)
    : realChannelSettings(versionSettings);
  if (!settings) {
    await deps.store.setConversationState(runtime.conversation.id, { state: 'handoff', handoffReason: 'invalid_bot_settings', handoffAt: now });
    await finish(deps, claim, 'failed', 'invalid_settings');
    return { status: 'failed', reason: 'invalid_settings' };
  }

  // A delivery from an earlier attempt of this event: finish it, never regenerate.
  const existing = await deps.store.getDelivery(replyKey(event.id));
  if (existing) return settleDelivery(deps, claim, existing);

  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  if (event.attempts > maxAttempts) return handoff(deps, claim, runtime, settings, 'attempts_exhausted');

  const conversation = runtime.conversation;
  const suppressionKey = adapter.suppressionKey(conversation);

  // A handed-off chat due back with the bot stays with staff once a team member has replied.
  let handoffUntil = conversation.handoffUntil;
  if (conversation.state === 'handoff' && handoffUntil && handoffUntil.getTime() <= now.getTime()
    && await deps.store.staffRepliedSince(conversation.id, conversation.handoffAt ?? null)) {
    await deps.store.setConversationState(conversation.id, { state: 'handoff', handoffUntil: null });
    handoffUntil = null;
    log(deps, { event: 'handoff_kept_staff_replied', conversationId: conversation.id, eventId: event.id });
  }

  const windowStart = new Date(now.getTime() - settings.limits.window_minutes * 60_000);
  const [suppressed, contact, newerInbound, recentInboundCount, botReplyCount] = await Promise.all([
    deps.store.isSuppressed(suppressionKey),
    gateFor(deps, runtime, settings),
    deps.store.hasNewerInbound(conversation.id, event.seq),
    deps.store.countInboundSince(conversation.id, windowStart),
    deps.store.countBotReplies(conversation.id),
  ]);
  const pre = preCheck({
    text: event.text, settings, channel: conversation.channel, botStatus: runtime.botStatus,
    conversationState: conversation.state, handoffUntil,
    suppressed, contact, newerInbound, recentInboundCount, botReplyCount, timezone: runtime.timezone, now,
  });
  log(deps, { event: 'pre_check', conversationId: conversation.id, eventId: event.id, reason: pre.action === 'drop' || pre.action === 'handoff' || pre.action === 'defer' ? `${pre.action}:${pre.reason}` : pre.action });

  switch (pre.action) {
    case 'opt_out':
      await deps.store.suppress({ key: suppressionKey, tenantId: conversation.tenantId, locationId: conversation.locationId, conversationId: conversation.id, source: 'keyword' });
      await deps.store.audit({ tenantId: conversation.tenantId, locationId: conversation.locationId, botId: conversation.botId, conversationId: conversation.id, action: 'opt_out', detail: { event_id: event.id } });
      await finish(deps, claim, 'done', 'opted_out');
      return { status: 'opted_out' };
    case 'drop':
      await finish(deps, claim, 'done', `dropped_${pre.reason}`);
      return { status: 'dropped', reason: pre.reason };
    case 'defer':
      await finish(deps, claim, 'deferred', pre.reason, pre.until);
      return { status: 'deferred', reason: pre.reason };
    case 'handoff':
      return handoff(deps, claim, runtime, settings, pre.reason);
    case 'proceed':
      if (pre.resumeFromHandoff) await deps.store.setConversationState(conversation.id, { state: 'active', handoffReason: null, handoffUntil: null });
      break;
  }

  // Route: main or stronger model. Logged once per event; a retry reuses it.
  const decision = routeTurn({ settings, text: event.text, state: runtime.route ?? INITIAL_ROUTE_STATE });
  const route = await deps.store.recordRoute({
    eventId: event.id, conversationId: conversation.id, model: decision.model, reason: decision.reason,
    signals: decision.signals, sticky: decision.sticky, next: decision.next,
  });
  const routedState = route.replayed ? runtime.route ?? INITIAL_ROUTE_STATE : decision.next;
  log(deps, { event: 'route', conversationId: conversation.id, eventId: event.id, reason: route.reason });

  const tools = enabledTools(settings, deps.tools ?? BUILTIN_TOOLS);
  const history = await deps.store.history(conversation.id, event.seq, settings.history_limit);
  let toolFailed = false;
  let progress = false;
  const turn = await runTurn({
    settings,
    model: route.model,
    system: buildSystemBlocks(settings, tools, runtime.locationName),
    messages: buildMessages(history, buildContextText({ now, timezone: runtime.timezone, channel: conversation.channel, contactFirstName: runtime.contactFirstName })),
    tools,
    toolContext: {
      tenantId: conversation.tenantId, locationId: conversation.locationId, botId: conversation.botId, conversationId: conversation.id,
      eventId: event.id, settings, timezone: runtime.timezone, now, calendar: deps.calendar, store: deps.store,
    },
    callClaude: deps.callClaude,
    usage: {
      tenantId: conversation.tenantId, locationId: conversation.locationId, botId: conversation.botId,
      botVersionId: conversation.botVersionId, conversationId: conversation.id, eventId: event.id, purpose: 'reply', routeReason: route.reason,
    },
    onToolRun: (tool, ok) => {
      if (!ok) toolFailed = true;
      else if (tool !== 'escalate_to_human') progress = true;
    },
  });

  let kind: DeliveryKind;
  let text: string;
  let replyModel: string | null = null;
  let outputRejected = false;
  switch (turn.kind) {
    case 'handoff':
      if (turn.reason === 'refusal') log(deps, { event: 'refusal', conversationId: conversation.id, eventId: event.id, reason: turn.refusalCategory ?? 'unspecified' });
      return handoff(deps, claim, runtime, settings, turn.reason, turn.escalation, turn.resumeAt);
    case 'retry_later':
      if (event.attempts >= maxAttempts) return handoff(deps, claim, runtime, settings, 'model_error');
      await finish(deps, claim, 'pending', `model_${turn.errorCode}`, new Date(now.getTime() + (deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS) * event.attempts));
      return { status: 'retry_later', reason: turn.errorCode };
    case 'fallback':
      log(deps, { event: 'fallback', conversationId: conversation.id, eventId: event.id, reason: turn.reason });
      kind = 'fallback';
      text = settings.fallback_message;
      break;
    case 'reply': {
      const clean = sanitizeReply(turn.text, settings.guardrails);
      replyModel = turn.model;
      if (clean.ok) {
        kind = 'reply';
        text = clean.text;
        if (clean.changes.length) log(deps, { event: 'sanitized', conversationId: conversation.id, eventId: event.id, reason: clean.changes.join(',') });
      } else {
        log(deps, { event: 'output_rejected', conversationId: conversation.id, eventId: event.id, reason: clean.reason });
        outputRejected = true;
        kind = 'fallback';
        text = settings.fallback_message;
      }
      break;
    }
  }

  // Router state for the next turn (a failure here switches later turns).
  const outcome = afterTurn(settings, routedState, {
    toolFailed, outputRejected, progress,
    answered: kind === 'reply' && isQuestion(event.text),
    actionsEnabled: tools.some((tool) => tool.name !== 'escalate_to_human'),
  });
  await deps.store.recordTurnOutcome({ eventId: event.id, conversationId: conversation.id, label: outcome.label, next: outcome.next });

  const delivery = await deps.store.createDelivery({
    conversationId: conversation.id, eventId: event.id, answersSeq: event.seq,
    idempotencyKey: replyKey(event.id), kind, text, model: replyModel,
  });
  return settleDelivery(deps, claim, delivery);
}

// ---------------------------------------------------------------------------
// Deliver
// ---------------------------------------------------------------------------

export async function deliver(deps: PipelineDeps, start: Delivery): Promise<DeliverOutcome> {
  let delivery = start;
  if (delivery.state === 'accepted') return 'already_sent';
  if (delivery.state === 'dropped') return 'dropped';
  if (delivery.state === 'failed') return 'failed';

  const runtime = await deps.store.loadRuntime(delivery.conversationId);
  if (!runtime) return 'failed';
  const adapter = adapterFor(deps, runtime);

  if (delivery.state === 'sending' || delivery.state === 'unknown') {
    const seen = await adapter.reconcile({ conversation: runtime.conversation, idempotencyKey: delivery.idempotencyKey });
    if (seen === 'accepted') {
      const done = await deps.store.transitionDelivery(delivery.id, ['sending', 'unknown'], 'accepted', { reason: 'reconciled' });
      if (done) await deps.store.appendOutbound(done);
      return 'sent';
    }
    if (seen === 'unknown') {
      // Touch the row so the sweeper does not re-check it on every run.
      await deps.store.transitionDelivery(delivery.id, ['sending', 'unknown'], 'unknown', { reason: 'unconfirmed' });
      log(deps, { event: 'delivery_unknown', deliveryId: delivery.id, conversationId: delivery.conversationId });
      return 'unknown';
    }
    const reset = await deps.store.transitionDelivery(delivery.id, ['sending', 'unknown'], 'prepared', { reason: 'reconciled_not_sent' });
    if (!reset) return 'busy';
    delivery = reset;
  }

  const settings = settingsOrNull(runtime.settings);
  if (!settings) {
    await deps.store.transitionDelivery(delivery.id, ['prepared', 'held'], 'dropped', { reason: 'invalid_settings' });
    return 'dropped';
  }
  const conversation = runtime.conversation;
  const [suppressed, contact, newerInbound] = await Promise.all([
    deps.store.isSuppressed(adapter.suppressionKey(conversation)),
    gateFor(deps, runtime, settings),
    delivery.answersSeq === null ? Promise.resolve(false) : deps.store.hasNewerInbound(conversation.id, delivery.answersSeq),
  ]);
  const now = clock(deps);
  const check = finalCheck({
    kind: delivery.kind, settings, channel: conversation.channel, botStatus: runtime.botStatus,
    conversationState: conversation.state, suppressed, contact, newerInbound, timezone: runtime.timezone, now,
  });
  if (check.action === 'hold') {
    const held = await deps.store.transitionDelivery(delivery.id, ['prepared', 'held'], 'held', { releaseAt: check.until, reason: 'quiet_hours' });
    log(deps, { event: 'delivery_held', deliveryId: delivery.id, conversationId: conversation.id, reason: 'quiet_hours' });
    return held ? 'held' : 'busy';
  }
  if (check.action === 'drop') {
    await deps.store.transitionDelivery(delivery.id, ['prepared', 'held'], 'dropped', { reason: check.reason });
    log(deps, { event: 'delivery_dropped', deliveryId: delivery.id, conversationId: conversation.id, reason: check.reason });
    return 'dropped';
  }

  // Checkpoint before handing the message to the channel.
  const sending = await deps.store.transitionDelivery(delivery.id, ['prepared', 'held'], 'sending', { countAttempt: true, releaseAt: null });
  if (!sending) return 'busy';
  let result;
  try {
    result = await adapter.send({ conversation, idempotencyKey: sending.idempotencyKey, text: sending.text });
  } catch {
    result = { status: 'unknown' as const, reason: 'adapter_threw' };
  }
  if (result.status === 'accepted') {
    const done = await deps.store.transitionDelivery(sending.id, ['sending'], 'accepted', { providerRef: result.providerRef, reason: null });
    if (done) await deps.store.appendOutbound(done);
    log(deps, { event: 'delivery_sent', deliveryId: sending.id, conversationId: conversation.id });
    return 'sent';
  }
  if (result.status === 'failed') {
    await deps.store.transitionDelivery(sending.id, ['sending'], result.retryable ? 'prepared' : 'failed', { reason: result.reason });
    log(deps, { event: 'delivery_failed', deliveryId: sending.id, conversationId: conversation.id, reason: result.reason });
    return result.retryable ? 'retry' : 'failed';
  }
  await deps.store.transitionDelivery(sending.id, ['sending'], 'unknown', { reason: result.reason });
  log(deps, { event: 'delivery_unknown', deliveryId: sending.id, conversationId: conversation.id, reason: result.reason });
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Sweep (cron)
// ---------------------------------------------------------------------------

export interface SweepSummary {
  events: number;
  released: number;
  reconciled: number;
}

export async function sweep(deps: PipelineDeps, options: { limit?: number } = {}): Promise<SweepSummary> {
  const limit = Math.max(1, Math.min(options.limit ?? 25, 100));
  const now = clock(deps);
  const leaseMs = deps.leaseMs ?? DEFAULT_LEASE_MS;
  const summary: SweepSummary = { events: 0, released: 0, reconciled: 0 };

  for (const claim of await deps.store.claimDueEvents(now, leaseMs, limit)) {
    try {
      await processClaim(deps, claim);
    } catch {
      log(deps, { event: 'sweep_event_failed', eventId: claim.event.id });
    }
    summary.events += 1;
  }
  for (const delivery of await deps.store.dueHeldDeliveries(now, limit)) {
    try {
      await deliver(deps, delivery);
    } catch {
      log(deps, { event: 'sweep_release_failed', deliveryId: delivery.id });
    }
    summary.released += 1;
  }
  // Reconcile only: an unconfirmed delivery is sent again only if the channel
  // says it definitely did not go out.
  for (const delivery of await deps.store.unconfirmedDeliveries(new Date(now.getTime() - leaseMs), limit)) {
    try {
      await deliver(deps, delivery);
    } catch {
      log(deps, { event: 'sweep_reconcile_failed', deliveryId: delivery.id });
    }
    summary.reconciled += 1;
  }
  return summary;
}
