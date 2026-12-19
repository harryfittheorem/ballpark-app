import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_TIMEZONE } from './time';
import type { BotStatus, Channel, ConversationState, DeliveryKind } from './checks';
import type {
  AuditEntry, Claim, ConversationRow, Delivery, DeliveryState, EngineStore, EventStatus, InboundEvent, MessageRecord,
  RouteRecord, Runtime, ToolCallRecord, ToolCallStatus,
} from './engine-store';
import type { OutcomeLabel, RouteSignal, RouteState } from './routing';
import { NEW_CONTACT, parseContactFacts, type ContactFacts } from './contact-gate';
import { testChatOverridesSchema } from './settings';
import { CalendarError, mockSlotsFor, slotDate, type Booking, type CalendarProvider, type CreateBookingInput, type Slot } from './tools/calendar';

/**
 * EngineStore over the pending crm_ai_* schema (supabase/pending/ai-bots).
 * Server only, service role: callers have already checked the person's role
 * and location. The atomic steps are SQL functions; errors never include row
 * contents or message text.
 */

type Row = Record<string, unknown>;

const date = (value: unknown): Date | null => (typeof value === 'string' ? new Date(value) : null);

function toEvent(row: Row): InboundEvent {
  return {
    id: String(row.id), conversationId: String(row.conversation_id), dedupeKey: String(row.dedupe_key),
    seq: Number(row.seq), text: String(row.body), receivedAt: new Date(String(row.received_at)),
    status: row.status as EventStatus, attempts: Number(row.attempts), leaseUntil: date(row.lease_until),
    processAfter: date(row.process_after), outcome: (row.outcome as string | null) ?? null,
  };
}

function toClaim(row: Row): Claim {
  return { event: toEvent(row), token: String(row.lease_token) };
}

function toDelivery(row: Row): Delivery {
  return {
    id: String(row.id), conversationId: String(row.conversation_id), eventId: (row.event_id as string | null) ?? null,
    answersSeq: row.answers_seq === null || row.answers_seq === undefined ? null : Number(row.answers_seq),
    idempotencyKey: String(row.idempotency_key), kind: row.kind as DeliveryKind, text: String(row.body),
    state: row.state as DeliveryState, releaseAt: date(row.release_at), reason: (row.reason as string | null) ?? null,
    providerRef: (row.provider_ref as string | null) ?? null, model: (row.model as string | null) ?? null,
    attempts: Number(row.attempts), updatedAt: new Date(String(row.updated_at)),
  };
}

function toToolCall(row: Row): ToolCallRecord {
  return {
    idempotencyKey: String(row.idempotency_key), conversationId: String(row.conversation_id), eventId: (row.event_id as string | null) ?? null,
    tool: String(row.tool), input: row.input, sideEffect: Boolean(row.side_effect), status: row.status as ToolCallStatus,
    result: (row.result as string | null) ?? null,
  };
}

/** Router state in the database's key names (crm_ai_apply_route_state). */
const stateJson = (state: RouteState) => ({
  sticky_model: state.stickyModel ?? '', sticky_reason: state.stickyReason ?? '',
  calm_turns: state.calmTurns, turns_since_progress: state.turnsSinceProgress,
});

function fail(what: string): never {
  throw new Error(`AI Bots store: ${what} failed`);
}

export class SupabaseEngineStore implements EngineStore {
  constructor(private readonly db: SupabaseClient) {}

  async loadRuntime(conversationId: string): Promise<Runtime | null> {
    const { data: c, error } = await this.db.from('crm_ai_conversations')
      .select('id, tenant_id, location_id, bot_id, bot_version_id, channel, state, thread_id, handoff_reason, handoff_until, handoff_at, sticky_model, sticky_reason, sticky_calm_turns, turns_since_progress, test_overrides')
      .eq('id', conversationId).maybeSingle();
    if (error) fail('load conversation');
    if (!c) return null;
    const [bot, version, crmLocation, location] = await Promise.all([
      this.db.from('crm_ai_bots').select('status').eq('id', c.bot_id).single(),
      this.db.from('crm_ai_bot_versions').select('settings').eq('id', c.bot_version_id).single(),
      this.db.from('crm_locations').select('timezone').eq('location_id', c.location_id).maybeSingle(),
      this.db.from('locations').select('name').eq('id', c.location_id).maybeSingle(),
    ]);
    if (bot.error || version.error || crmLocation.error || location.error) fail('load bot');
    const conversation: ConversationRow = {
      id: c.id, tenantId: c.tenant_id, locationId: c.location_id, botId: c.bot_id, botVersionId: c.bot_version_id,
      channel: c.channel as Channel, state: c.state as ConversationState, handoffReason: c.handoff_reason, handoffUntil: date(c.handoff_until), handoffAt: date(c.handoff_at),
      threadId: c.thread_id ?? null,
    };
    return {
      conversation,
      botStatus: bot.data.status as BotStatus,
      settings: version.data.settings,
      timezone: crmLocation.data?.timezone || DEFAULT_TIMEZONE,
      locationName: location.data?.name || 'our facility',
      // Test chats are staff; SMS contact names arrive with the SMS adapter.
      contactFirstName: null,
      route: {
        stickyModel: c.sticky_model ?? null, stickyReason: c.sticky_reason ?? null,
        calmTurns: Number(c.sticky_calm_turns ?? 0), turnsSinceProgress: Number(c.turns_since_progress ?? 0),
      },
      // Bad comparison settings are ignored rather than trusted.
      testOverrides: c.channel === 'test' && c.test_overrides ? testChatOverridesSchema.safeParse(c.test_overrides).data ?? null : null,
    };
  }

  async acceptInbound(input: { conversationId: string; dedupeKey: string; text: string; receivedAt: Date }) {
    const { data, error } = await this.db.rpc('crm_ai_accept_inbound', {
      p_conversation: input.conversationId, p_dedupe_key: input.dedupeKey, p_body: input.text, p_received_at: input.receivedAt.toISOString(),
    });
    if (error || !data) fail('accept inbound');
    return { event: toEvent(data.event), duplicate: Boolean(data.duplicate) };
  }

  async claimEvent(eventId: string, _now: Date, leaseMs: number): Promise<Claim | null> {
    const { data, error } = await this.db.rpc('crm_ai_claim_event', { p_event: eventId, p_lease_seconds: Math.round(leaseMs / 1000) });
    if (error) fail('claim event');
    return data ? toClaim(data) : null;
  }

  async claimDueEvents(_now: Date, leaseMs: number, limit: number): Promise<Claim[]> {
    const { data, error } = await this.db.rpc('crm_ai_claim_due_events', { p_limit: limit, p_lease_seconds: Math.round(leaseMs / 1000) });
    if (error) fail('claim due events');
    return ((data ?? []) as Row[]).map(toClaim);
  }

  async finishEvent(claim: Claim, patch: { status: Exclude<EventStatus, 'processing'>; outcome: string; processAfter?: Date | null }) {
    const { data, error } = await this.db.rpc('crm_ai_finish_event', {
      p_event: claim.event.id, p_token: claim.token, p_status: patch.status, p_outcome: patch.outcome,
      p_process_after: patch.processAfter ? patch.processAfter.toISOString() : null,
    });
    if (error) fail('finish event');
    return Boolean(data);
  }

  async hasNewerInbound(conversationId: string, seq: number) {
    const { count, error } = await this.db.from('crm_ai_inbound_events').select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId).gt('seq', seq);
    if (error) fail('check newer inbound');
    return (count ?? 0) > 0;
  }

  async countInboundSince(conversationId: string, since: Date) {
    const { count, error } = await this.db.from('crm_ai_inbound_events').select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId).gte('received_at', since.toISOString());
    if (error) fail('count inbound');
    return count ?? 0;
  }

  async countBotReplies(conversationId: string) {
    const { count, error } = await this.db.from('crm_ai_messages').select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId).eq('author', 'bot');
    if (error) fail('count replies');
    return count ?? 0;
  }

  async history(conversationId: string, uptoSeq: number, limit: number): Promise<MessageRecord[]> {
    const { data, error } = await this.db.from('crm_ai_messages').select('id, conversation_id, seq, author, body, created_at')
      .eq('conversation_id', conversationId).lte('seq', uptoSeq).order('seq', { ascending: false }).limit(limit);
    if (error) fail('load history');
    return (data ?? []).reverse().map((m) => ({
      id: m.id, conversationId: m.conversation_id, seq: Number(m.seq), author: m.author, text: m.body, createdAt: new Date(m.created_at),
    }));
  }

  async isSuppressed(key: string) {
    const { count, error } = await this.db.from('crm_ai_suppressions').select('id', { count: 'exact', head: true }).eq('suppression_key', key);
    if (error) fail('check suppression');
    return (count ?? 0) > 0;
  }

  async suppress(entry: { key: string; tenantId: string; locationId: string; conversationId: string; source: 'keyword' | 'staff' }) {
    const { error } = await this.db.from('crm_ai_suppressions').upsert({
      tenant_id: entry.tenantId, location_id: entry.locationId, conversation_id: entry.conversationId,
      suppression_key: entry.key, source: entry.source,
    }, { onConflict: 'suppression_key', ignoreDuplicates: true });
    if (error) fail('record opt-out');
  }

  async setConversationState(conversationId: string, patch: { state: ConversationState; handoffReason?: string | null; handoffUntil?: Date | null; handoffAt?: Date | null }) {
    const update: Row = { state: patch.state };
    if (patch.handoffReason !== undefined) update.handoff_reason = patch.handoffReason;
    if (patch.handoffUntil !== undefined) update.handoff_until = patch.handoffUntil ? patch.handoffUntil.toISOString() : null;
    if (patch.handoffAt !== undefined) update.handoff_at = patch.handoffAt ? patch.handoffAt.toISOString() : null;
    if (patch.state === 'closed') update.closed_at = new Date().toISOString();
    const { error } = await this.db.from('crm_ai_conversations').update(update).eq('id', conversationId);
    if (error) fail('update conversation');
  }

  async contactFacts(conversation: ConversationRow, watchedCalendarIds: readonly string[]): Promise<ContactFacts> {
    if (!conversation.threadId) return NEW_CONTACT;
    const { data, error } = await this.db.rpc('crm_ai_contact_gate', { p_thread: conversation.threadId, p_calendar_ids: [...watchedCalendarIds] });
    if (error || !data) fail('load contact gate');
    return parseContactFacts(data);
  }

  async staffRepliedSince(conversationId: string, since: Date | null) {
    let query = this.db.from('crm_ai_messages').select('id').eq('conversation_id', conversationId).eq('author', 'staff');
    if (since) query = query.gte('created_at', since.toISOString());
    const { data, error } = await query.limit(1);
    if (error) fail('check staff replies');
    return (data ?? []).length > 0;
  }

  async getDelivery(idempotencyKey: string) {
    const { data, error } = await this.db.from('crm_ai_deliveries').select('*').eq('idempotency_key', idempotencyKey).maybeSingle();
    if (error) fail('load delivery');
    return data ? toDelivery(data) : null;
  }

  async createDelivery(input: Pick<Delivery, 'conversationId' | 'eventId' | 'answersSeq' | 'idempotencyKey' | 'kind' | 'text' | 'model'>) {
    const { data, error } = await this.db.rpc('crm_ai_create_delivery', {
      p_conversation: input.conversationId, p_event: input.eventId, p_answers_seq: input.answersSeq,
      p_key: input.idempotencyKey, p_kind: input.kind, p_body: input.text, p_model: input.model,
    });
    if (error || !data) fail('create delivery');
    return toDelivery(data);
  }

  async transitionDelivery(id: string, from: DeliveryState[], to: DeliveryState, patch: { releaseAt?: Date | null; reason?: string | null; providerRef?: string | null; countAttempt?: boolean } = {}) {
    const p: Row = {};
    if (patch.releaseAt !== undefined) p.release_at = patch.releaseAt ? patch.releaseAt.toISOString() : null;
    if (patch.reason !== undefined) p.reason = patch.reason;
    if (patch.providerRef !== undefined) p.provider_ref = patch.providerRef;
    if (patch.countAttempt) p.count_attempt = true;
    const { data, error } = await this.db.rpc('crm_ai_transition_delivery', { p_delivery: id, p_from: from, p_to: to, p_patch: p });
    if (error) fail('update delivery');
    return data ? toDelivery(data) : null;
  }

  async dueHeldDeliveries(now: Date, limit: number) {
    const { data, error } = await this.db.from('crm_ai_deliveries').select('*').eq('state', 'held')
      .lte('release_at', now.toISOString()).order('release_at').limit(limit);
    if (error) fail('load held deliveries');
    return (data ?? []).map(toDelivery);
  }

  async unconfirmedDeliveries(updatedBefore: Date, limit: number) {
    const { data, error } = await this.db.from('crm_ai_deliveries').select('*').in('state', ['sending', 'unknown'])
      .lte('updated_at', updatedBefore.toISOString()).order('updated_at').limit(limit);
    if (error) fail('load unconfirmed deliveries');
    return (data ?? []).map(toDelivery);
  }

  async appendOutbound(delivery: Delivery) {
    const { error } = await this.db.rpc('crm_ai_append_outbound', { p_delivery: delivery.id });
    if (error) fail('append transcript');
  }

  async getToolCall(idempotencyKey: string) {
    const { data, error } = await this.db.from('crm_ai_tool_calls').select('*').eq('idempotency_key', idempotencyKey).maybeSingle();
    if (error) fail('load tool call');
    return data ? toToolCall(data) : null;
  }

  async startToolCall(record: Omit<ToolCallRecord, 'status' | 'result'>) {
    const { data: conversation, error: convError } = await this.db.from('crm_ai_conversations')
      .select('tenant_id, location_id').eq('id', record.conversationId).single();
    if (convError) fail('start tool call');
    const { error } = await this.db.from('crm_ai_tool_calls').upsert({
      tenant_id: conversation.tenant_id, location_id: conversation.location_id, conversation_id: record.conversationId,
      event_id: record.eventId, idempotency_key: record.idempotencyKey, tool: record.tool, input: record.input ?? {}, side_effect: record.sideEffect,
    }, { onConflict: 'idempotency_key', ignoreDuplicates: true });
    if (error) fail('start tool call');
    const stored = await this.getToolCall(record.idempotencyKey);
    if (!stored) fail('start tool call');
    return stored;
  }

  async finishToolCall(idempotencyKey: string, status: Exclude<ToolCallStatus, 'started'>, result: string) {
    const { error } = await this.db.from('crm_ai_tool_calls').update({ status, result: result.slice(0, 8000) }).eq('idempotency_key', idempotencyKey);
    if (error) fail('finish tool call');
  }

  async audit(entry: AuditEntry) {
    const { error } = await this.db.from('crm_ai_audit').insert({
      tenant_id: entry.tenantId, location_id: entry.locationId, bot_id: entry.botId, action: entry.action,
      detail: { ...entry.detail, conversation_id: entry.conversationId },
    });
    if (error) fail('write audit');
  }

  async recordRoute(input: { eventId: string; conversationId: string; model: string; reason: string; signals: RouteSignal[]; sticky: boolean; next: RouteState }): Promise<RouteRecord> {
    const { data, error } = await this.db.rpc('crm_ai_record_route', {
      p_event: input.eventId, p_model: input.model, p_reason: input.reason, p_signals: input.signals, p_sticky: input.sticky, p_state: stateJson(input.next),
    });
    if (error || !data) fail('record route');
    return {
      model: String(data.model), reason: String(data.reason), signals: (data.signals ?? []) as RouteSignal[],
      sticky: Boolean(data.sticky), replayed: Boolean(data.replayed),
    };
  }

  async recordTurnOutcome(input: { eventId: string; conversationId: string; label: OutcomeLabel; next: RouteState }): Promise<boolean> {
    const { data, error } = await this.db.rpc('crm_ai_record_turn_outcome', { p_event: input.eventId, p_outcome: input.label, p_state: stateJson(input.next) });
    if (error) fail('record turn outcome');
    return Boolean(data);
  }
}

/** The mock calendar, persisted in crm_ai_mock_bookings so every server instance agrees. */
export class SupabaseMockCalendar implements CalendarProvider {
  constructor(private readonly db: SupabaseClient) {}

  private toBooking(row: Row): Booking {
    return {
      id: String(row.id), requestKey: String(row.request_key), locationId: String(row.location_id), conversationId: String(row.conversation_id),
      slotId: String(row.slot_id), sessionType: String(row.session_type), attendeeName: String(row.attendee_name),
      start: new Date(String(row.starts_at)), status: row.status as Booking['status'],
    };
  }

  async listSlots(input: { locationId: string; date: string; timezone: string }): Promise<Slot[]> {
    const { data, error } = await this.db.from('crm_ai_mock_bookings').select('slot_id')
      .eq('location_id', input.locationId).eq('status', 'confirmed').like('slot_id', `slot_${input.date}_%`);
    if (error) throw new CalendarError('provider_error', 'Mock calendar unavailable');
    const taken = new Set((data ?? []).map((row) => row.slot_id));
    return mockSlotsFor(input.date, input.timezone).filter((slot) => !taken.has(slot.id));
  }

  async findBooking(requestKey: string): Promise<Booking | null> {
    const { data, error } = await this.db.from('crm_ai_mock_bookings').select('*').eq('request_key', requestKey).maybeSingle();
    if (error) throw new CalendarError('provider_error', 'Mock calendar unavailable');
    return data ? this.toBooking(data) : null;
  }

  async listBookingsForConversation(conversationId: string): Promise<Booking[]> {
    const { data, error } = await this.db.from('crm_ai_mock_bookings').select('*').eq('conversation_id', conversationId);
    if (error) throw new CalendarError('provider_error', 'Mock calendar unavailable');
    return (data ?? []).map((row) => this.toBooking(row));
  }

  async createBooking(input: CreateBookingInput): Promise<Booking> {
    const existing = await this.findBooking(input.requestKey);
    if (existing) return existing;
    const date = slotDate(input.slotId);
    const slot = date ? mockSlotsFor(date, input.timezone).find((s) => s.id === input.slotId) : undefined;
    if (!slot) throw new CalendarError('invalid_slot', 'That time is not a bookable slot');
    const { data: conversation, error: convError } = await this.db.from('crm_ai_conversations').select('tenant_id').eq('id', input.conversationId).single();
    if (convError) throw new CalendarError('provider_error', 'Mock calendar unavailable');
    const { data, error } = await this.db.from('crm_ai_mock_bookings').insert({
      tenant_id: conversation.tenant_id, location_id: input.locationId, conversation_id: input.conversationId, request_key: input.requestKey,
      slot_id: input.slotId, session_type: input.sessionType, attendee_name: input.attendeeName, starts_at: slot.start.toISOString(),
    }).select('*').single();
    if (error) {
      if (error.code === '23505') {
        const raced = await this.findBooking(input.requestKey);
        if (raced) return raced;
        throw new CalendarError('slot_unavailable', 'That time was just taken');
      }
      throw new CalendarError('provider_error', 'Mock calendar unavailable');
    }
    return this.toBooking(data);
  }
}
