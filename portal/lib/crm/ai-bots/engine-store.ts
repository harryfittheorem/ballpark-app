import { randomUUID } from 'node:crypto';
import type { BotStatus, Channel, ConversationState, DeliveryKind } from './checks';
import type { OutcomeLabel, RouteSignal, RouteState } from './routing';
import { NEW_CONTACT, type ContactFacts } from './contact-gate';
import type { TestChatOverrides } from './settings';

/**
 * Storage the message pipeline needs. Every method that guards against double
 * work is atomic in the real store (crm_ai_* SQL functions) and in the memory
 * store used by tests:
 * - acceptInbound: one event per dedupe key.
 * - claimEvent / claimDueEvents: one live claim per event (lease + token).
 * - createDelivery: one delivery per idempotency key.
 * - transitionDelivery: compare-and-set on the delivery state.
 * - appendOutbound: one transcript message per delivery.
 * - startToolCall: one tool call record per idempotency key.
 */

export type EventStatus = 'pending' | 'processing' | 'deferred' | 'done' | 'failed';
export type DeliveryState = 'prepared' | 'held' | 'sending' | 'accepted' | 'unknown' | 'failed' | 'dropped';
export type MessageAuthor = 'contact' | 'bot' | 'staff';

export interface InboundEvent {
  id: string;
  conversationId: string;
  dedupeKey: string;
  seq: number;
  text: string;
  receivedAt: Date;
  status: EventStatus;
  attempts: number;
  leaseUntil: Date | null;
  processAfter: Date | null;
  outcome: string | null;
}

export interface Claim {
  event: InboundEvent;
  token: string;
}

export interface Delivery {
  id: string;
  conversationId: string;
  eventId: string | null;
  /** seq of the inbound message this answers; newer inbound supersedes it. */
  answersSeq: number | null;
  idempotencyKey: string;
  kind: DeliveryKind;
  text: string;
  state: DeliveryState;
  releaseAt: Date | null;
  reason: string | null;
  providerRef: string | null;
  model: string | null;
  attempts: number;
  updatedAt: Date;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  seq: number;
  author: MessageAuthor;
  text: string;
  createdAt: Date;
}

export interface ConversationRow {
  id: string;
  tenantId: string;
  locationId: string;
  botId: string;
  botVersionId: string;
  channel: Channel;
  state: ConversationState;
  handoffReason: string | null;
  handoffUntil: Date | null;
  /** When the chat was last handed to a person (absent on older rows). */
  handoffAt?: Date | null;
  /** The CRM contact (thread) of an SMS conversation; null for test chats. */
  threadId?: string | null;
}

export interface Runtime {
  conversation: ConversationRow;
  botStatus: BotStatus;
  /** Raw version settings; the pipeline validates them. */
  settings: unknown;
  timezone: string;
  locationName: string;
  contactFirstName: string | null;
  /** Router state of the conversation (absent: fresh conversation). */
  route?: RouteState;
  /** Test chats only: comparison settings (Test tab, side by side). */
  testOverrides?: TestChatOverrides | null;
}

export interface RouteRecord {
  model: string;
  reason: string;
  signals: RouteSignal[];
  sticky: boolean;
  /** true: this event was routed before (retry); the stored decision wins. */
  replayed: boolean;
}

export type ToolCallStatus = 'started' | 'succeeded' | 'failed';

export interface ToolCallRecord {
  idempotencyKey: string;
  conversationId: string;
  eventId: string | null;
  tool: string;
  /** Redacted input. */
  input: unknown;
  sideEffect: boolean;
  status: ToolCallStatus;
  result: string | null;
}

export interface AuditEntry {
  tenantId: string;
  locationId: string;
  botId: string;
  conversationId: string;
  action: string;
  detail: Record<string, unknown>;
}

export interface EngineStore {
  loadRuntime(conversationId: string): Promise<Runtime | null>;
  acceptInbound(input: { conversationId: string; dedupeKey: string; text: string; receivedAt: Date }): Promise<{ event: InboundEvent; duplicate: boolean }>;
  claimEvent(eventId: string, now: Date, leaseMs: number): Promise<Claim | null>;
  /** Pending or deferred events that are due, and processing events whose lease expired. */
  claimDueEvents(now: Date, leaseMs: number, limit: number): Promise<Claim[]>;
  /** Ignored (false) unless the claim is still the live one. */
  finishEvent(claim: Claim, patch: { status: Exclude<EventStatus, 'processing'>; outcome: string; processAfter?: Date | null }): Promise<boolean>;
  hasNewerInbound(conversationId: string, seq: number): Promise<boolean>;
  countInboundSince(conversationId: string, since: Date): Promise<number>;
  countBotReplies(conversationId: string): Promise<number>;
  /** The last `limit` messages with seq <= uptoSeq, oldest first. */
  history(conversationId: string, uptoSeq: number, limit: number): Promise<MessageRecord[]>;
  isSuppressed(key: string): Promise<boolean>;
  suppress(entry: { key: string; tenantId: string; locationId: string; conversationId: string; source: 'keyword' | 'staff' }): Promise<void>;
  setConversationState(conversationId: string, patch: { state: ConversationState; handoffReason?: string | null; handoffUntil?: Date | null; handoffAt?: Date | null }): Promise<void>;
  /**
   * Facts for the contact gate (contact-gate.ts): the Enable/Disable state,
   * DND, and bookings on the watched calendars. A contact nobody enabled is off.
   */
  contactFacts(conversation: ConversationRow, watchedCalendarIds: readonly string[]): Promise<ContactFacts>;
  /** A team member has written in the chat at or after `since` (any time, when since is null). */
  staffRepliedSince(conversationId: string, since: Date | null): Promise<boolean>;
  getDelivery(idempotencyKey: string): Promise<Delivery | null>;
  /** Insert, or return the existing delivery with the same key unchanged. */
  createDelivery(input: Pick<Delivery, 'conversationId' | 'eventId' | 'answersSeq' | 'idempotencyKey' | 'kind' | 'text' | 'model'>): Promise<Delivery>;
  /** Compare-and-set: null when the delivery is not in one of `from`. */
  transitionDelivery(id: string, from: DeliveryState[], to: DeliveryState, patch?: { releaseAt?: Date | null; reason?: string | null; providerRef?: string | null; countAttempt?: boolean }): Promise<Delivery | null>;
  dueHeldDeliveries(now: Date, limit: number): Promise<Delivery[]>;
  /** "sending" or "unknown" deliveries not touched since updatedBefore, for reconciliation only. */
  unconfirmedDeliveries(updatedBefore: Date, limit: number): Promise<Delivery[]>;
  /** Adds the bot's message to the transcript once per delivery. */
  appendOutbound(delivery: Delivery): Promise<void>;
  getToolCall(idempotencyKey: string): Promise<ToolCallRecord | null>;
  startToolCall(record: Omit<ToolCallRecord, 'status' | 'result'>): Promise<ToolCallRecord>;
  finishToolCall(idempotencyKey: string, status: Exclude<ToolCallStatus, 'started'>, result: string): Promise<void>;
  audit(entry: AuditEntry): Promise<void>;
  /**
   * Log the routing decision for an inbound event and move the conversation
   * to `next`, once per event. A second call returns the first decision.
   */
  recordRoute(input: { eventId: string; conversationId: string; model: string; reason: string; signals: RouteSignal[]; sticky: boolean; next: RouteState }): Promise<RouteRecord>;
  /** Record how the turn went and apply `next`, once per event. false: already recorded. */
  recordTurnOutcome(input: { eventId: string; conversationId: string; label: OutcomeLabel; next: RouteState }): Promise<boolean>;
}

/** In-memory store for tests and local runs. Same guarantees, one process. */
export class MemoryEngineStore implements EngineStore {
  readonly runtimes = new Map<string, Runtime>();
  readonly events = new Map<string, InboundEvent>();
  readonly messages: (MessageRecord & { deliveryId: string | null })[] = [];
  readonly deliveries = new Map<string, Delivery>();
  readonly toolCalls = new Map<string, ToolCallRecord>();
  readonly suppressions = new Set<string>();
  readonly audits: AuditEntry[] = [];
  readonly routes = new Map<string, { conversationId: string; model: string; reason: string; signals: RouteSignal[]; sticky: boolean; outcome: OutcomeLabel | null }>();
  private readonly claims = new Map<string, string>();
  private seq = 0;

  constructor(private readonly clock: () => Date = () => new Date()) {}

  addConversation(runtime: Runtime): void {
    this.runtimes.set(runtime.conversation.id, structuredClone(runtime));
  }

  async loadRuntime(conversationId: string): Promise<Runtime | null> {
    const runtime = this.runtimes.get(conversationId);
    return runtime ? structuredClone(runtime) : null;
  }

  async acceptInbound(input: { conversationId: string; dedupeKey: string; text: string; receivedAt: Date }) {
    const existing = [...this.events.values()].find((e) => e.dedupeKey === input.dedupeKey);
    if (existing) return { event: { ...existing }, duplicate: true };
    const seq = ++this.seq;
    const event: InboundEvent = {
      id: randomUUID(), conversationId: input.conversationId, dedupeKey: input.dedupeKey, seq, text: input.text,
      receivedAt: input.receivedAt, status: 'pending', attempts: 0, leaseUntil: null, processAfter: null, outcome: null,
    };
    this.events.set(event.id, event);
    this.messages.push({ id: randomUUID(), conversationId: input.conversationId, seq, author: 'contact', text: input.text, createdAt: input.receivedAt, deliveryId: null });
    return { event: { ...event }, duplicate: false };
  }

  private claimable(event: InboundEvent, now: Date): boolean {
    if (event.status === 'pending' || event.status === 'deferred') return !event.processAfter || event.processAfter <= now;
    return event.status === 'processing' && !!event.leaseUntil && event.leaseUntil <= now;
  }

  private take(event: InboundEvent, now: Date, leaseMs: number): Claim {
    event.status = 'processing';
    event.attempts += 1;
    event.leaseUntil = new Date(now.getTime() + leaseMs);
    const token = randomUUID();
    this.claims.set(event.id, token);
    return { event: { ...event }, token };
  }

  async claimEvent(eventId: string, now: Date, leaseMs: number): Promise<Claim | null> {
    const event = this.events.get(eventId);
    if (!event || !this.claimable(event, now)) return null;
    return this.take(event, now, leaseMs);
  }

  async claimDueEvents(now: Date, leaseMs: number, limit: number): Promise<Claim[]> {
    return [...this.events.values()]
      .filter((e) => this.claimable(e, now))
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit)
      .map((e) => this.take(e, now, leaseMs));
  }

  async finishEvent(claim: Claim, patch: { status: Exclude<EventStatus, 'processing'>; outcome: string; processAfter?: Date | null }) {
    const event = this.events.get(claim.event.id);
    if (!event || event.status !== 'processing' || this.claims.get(event.id) !== claim.token) return false;
    event.status = patch.status;
    event.outcome = patch.outcome;
    event.leaseUntil = null;
    event.processAfter = patch.processAfter ?? null;
    this.claims.delete(event.id);
    return true;
  }

  async hasNewerInbound(conversationId: string, seq: number) {
    return [...this.events.values()].some((e) => e.conversationId === conversationId && e.seq > seq);
  }

  async countInboundSince(conversationId: string, since: Date) {
    return [...this.events.values()].filter((e) => e.conversationId === conversationId && e.receivedAt >= since).length;
  }

  async countBotReplies(conversationId: string) {
    return this.messages.filter((m) => m.conversationId === conversationId && m.author === 'bot').length;
  }

  async history(conversationId: string, uptoSeq: number, limit: number): Promise<MessageRecord[]> {
    return this.messages
      .filter((m) => m.conversationId === conversationId && m.seq <= uptoSeq)
      .sort((a, b) => a.seq - b.seq)
      .slice(-limit)
      .map((m) => ({ id: m.id, conversationId: m.conversationId, seq: m.seq, author: m.author, text: m.text, createdAt: m.createdAt }));
  }

  async isSuppressed(key: string) {
    return this.suppressions.has(key);
  }

  async suppress(entry: { key: string }) {
    this.suppressions.add(entry.key);
  }

  async setConversationState(conversationId: string, patch: { state: ConversationState; handoffReason?: string | null; handoffUntil?: Date | null; handoffAt?: Date | null }) {
    const runtime = this.runtimes.get(conversationId);
    if (!runtime) return;
    runtime.conversation.state = patch.state;
    if (patch.handoffReason !== undefined) runtime.conversation.handoffReason = patch.handoffReason;
    if (patch.handoffUntil !== undefined) runtime.conversation.handoffUntil = patch.handoffUntil;
    if (patch.handoffAt !== undefined) runtime.conversation.handoffAt = patch.handoffAt;
  }

  /** Tests: contact facts by conversation id (default: a new contact, so off). */
  readonly contacts = new Map<string, ContactFacts>();

  setContactFacts(conversationId: string, facts: ContactFacts) {
    this.contacts.set(conversationId, facts);
  }

  async contactFacts(conversation: ConversationRow, watchedCalendarIds: readonly string[]): Promise<ContactFacts> {
    const facts = this.contacts.get(conversation.id) ?? NEW_CONTACT;
    const watched = new Set(watchedCalendarIds);
    return { ...facts, bookings: facts.bookings.filter((b) => watched.has(b.calendarId)) };
  }

  async staffRepliedSince(conversationId: string, since: Date | null) {
    return this.messages.some((m) => m.conversationId === conversationId && m.author === 'staff' && (!since || m.createdAt >= since));
  }

  /** Tests: a team member writes in the chat. */
  addStaffMessage(conversationId: string, text: string, at: Date = this.clock()) {
    this.messages.push({ id: randomUUID(), conversationId, seq: ++this.seq, author: 'staff', text, createdAt: at, deliveryId: null });
  }

  async getDelivery(idempotencyKey: string) {
    const found = [...this.deliveries.values()].find((d) => d.idempotencyKey === idempotencyKey);
    return found ? { ...found } : null;
  }

  async createDelivery(input: Pick<Delivery, 'conversationId' | 'eventId' | 'answersSeq' | 'idempotencyKey' | 'kind' | 'text' | 'model'>) {
    const existing = await this.getDelivery(input.idempotencyKey);
    if (existing) return existing;
    const delivery: Delivery = { ...input, id: randomUUID(), state: 'prepared', releaseAt: null, reason: null, providerRef: null, attempts: 0, updatedAt: this.clock() };
    this.deliveries.set(delivery.id, delivery);
    return { ...delivery };
  }

  async transitionDelivery(id: string, from: DeliveryState[], to: DeliveryState, patch: { releaseAt?: Date | null; reason?: string | null; providerRef?: string | null; countAttempt?: boolean } = {}) {
    const delivery = this.deliveries.get(id);
    if (!delivery || !from.includes(delivery.state)) return null;
    delivery.state = to;
    if (patch.releaseAt !== undefined) delivery.releaseAt = patch.releaseAt;
    if (patch.reason !== undefined) delivery.reason = patch.reason;
    if (patch.providerRef !== undefined) delivery.providerRef = patch.providerRef;
    if (patch.countAttempt) delivery.attempts += 1;
    delivery.updatedAt = this.clock();
    return { ...delivery };
  }

  async dueHeldDeliveries(now: Date, limit: number) {
    return [...this.deliveries.values()].filter((d) => d.state === 'held' && d.releaseAt && d.releaseAt <= now).slice(0, limit).map((d) => ({ ...d }));
  }

  async unconfirmedDeliveries(updatedBefore: Date, limit: number) {
    return [...this.deliveries.values()].filter((d) => (d.state === 'sending' || d.state === 'unknown') && d.updatedAt <= updatedBefore).slice(0, limit).map((d) => ({ ...d }));
  }

  async appendOutbound(delivery: Delivery) {
    if (this.messages.some((m) => m.deliveryId === delivery.id)) return;
    this.messages.push({ id: randomUUID(), conversationId: delivery.conversationId, seq: ++this.seq, author: 'bot', text: delivery.text, createdAt: this.clock(), deliveryId: delivery.id });
  }

  async getToolCall(idempotencyKey: string) {
    const found = this.toolCalls.get(idempotencyKey);
    return found ? { ...found } : null;
  }

  async startToolCall(record: Omit<ToolCallRecord, 'status' | 'result'>) {
    const existing = this.toolCalls.get(record.idempotencyKey);
    if (existing) return { ...existing };
    const created: ToolCallRecord = { ...record, status: 'started', result: null };
    this.toolCalls.set(record.idempotencyKey, created);
    return { ...created };
  }

  async finishToolCall(idempotencyKey: string, status: Exclude<ToolCallStatus, 'started'>, result: string) {
    const record = this.toolCalls.get(idempotencyKey);
    if (record) Object.assign(record, { status, result });
  }

  async audit(entry: AuditEntry) {
    this.audits.push(structuredClone(entry));
  }

  async recordRoute(input: { eventId: string; conversationId: string; model: string; reason: string; signals: RouteSignal[]; sticky: boolean; next: RouteState }): Promise<RouteRecord> {
    const existing = this.routes.get(input.eventId);
    if (existing) return { model: existing.model, reason: existing.reason, signals: [...existing.signals], sticky: existing.sticky, replayed: true };
    this.routes.set(input.eventId, { conversationId: input.conversationId, model: input.model, reason: input.reason, signals: [...input.signals], sticky: input.sticky, outcome: null });
    const runtime = this.runtimes.get(input.conversationId);
    if (runtime) runtime.route = { ...input.next };
    return { model: input.model, reason: input.reason, signals: [...input.signals], sticky: input.sticky, replayed: false };
  }

  async recordTurnOutcome(input: { eventId: string; conversationId: string; label: OutcomeLabel; next: RouteState }): Promise<boolean> {
    const route = this.routes.get(input.eventId);
    if (!route || route.outcome) return false;
    route.outcome = input.label;
    const runtime = this.runtimes.get(input.conversationId);
    if (runtime) runtime.route = { ...input.next };
    return true;
  }
}
