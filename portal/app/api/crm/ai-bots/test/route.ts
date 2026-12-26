import { ownerRoute } from '@/lib/owner/scope';
import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { z } from 'zod';
import { json, loadBot, staffContext, type StaffCtx } from '@/lib/crm/ai-bots/manager';
import { acknowledgeInbound } from '@/lib/crm/ai-bots/pipeline';
import { createServerPipeline } from '@/lib/crm/ai-bots/server';
import { gateLabel, contactGate, testContactFacts } from '@/lib/crm/ai-bots/contact-gate';
import {
  applyTestOverrides, DEFAULT_TEST_CONTACT, parseBotSettings, SettingsError, testContactSchema, testOverridesSchema, validateAgainstCatalog,
} from '@/lib/crm/ai-bots/settings';
import { loadModelCatalog } from '@/lib/crm/ai-bots/store';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * AI Bots test chat (staff only, nothing leaves the app).
 *   POST { bot_id, conversation_id?, version?, compare?, message } -> 202 { conversation_id, event_id }
 *        A new chat uses the draft (default when there is one) or the live
 *        version. `compare` (new chats only) changes the main model, effort,
 *        thinking or smart switching for this chat, for side-by-side tests;
 *        it never applies to a real channel. The message is stored and
 *        acknowledged at once; the reply is produced after the response (and
 *        by the sweeper if that fails).
 *        `contact` pretends the test contact is Enabled, booked on the watched
 *        calendar or on DND (default: Enabled, not booked, not on DND); it can
 *        be changed on an existing chat and applies to the next message.
 *   GET  ?conversation_id=...  -> transcript with, per bot reply: model, tokens,
 *        cost and route reason; plus state, pending work, the pretend contact
 *        and why the last message got no reply (if it was skipped).
 * Permissions (approved): any CRM staff role on the bot's location may test;
 * each tester sees only their own test chats.
 */

const uuid = z.string().uuid();

const postSchema = z.object({
  bot_id: uuid,
  conversation_id: uuid.optional(),
  version: z.enum(['draft', 'live']).optional(),
  compare: testOverridesSchema.optional(),
  contact: testContactSchema.optional(),
  message: z.string().trim().min(1, 'Type a message').max(1000, 'Keep test messages under 1,000 characters'),
}).strict();

async function loadOwnConversation(ctx: StaffCtx, conversationId: string) {
  const db = createServiceClient();
  const { data, error } = await db.from('crm_ai_conversations')
    .select('id, tenant_id, location_id, bot_id, bot_version_id, channel, state, handoff_reason, test_actor_id, test_overrides, sticky_model')
    .eq('id', conversationId).maybeSingle();
  if (error) throw new Error('conversation lookup failed');
  if (!data || data.channel !== 'test' || data.test_actor_id !== ctx.userId || data.tenant_id !== ctx.tenantId
    || !ctx.locations.some((l) => l.id === data.location_id)) return null;
  return data;
}

async function onPOST(request: Request) {
  const ctx = await staffContext(request, { needsModel: true });
  if (ctx instanceof Response) return ctx;

  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400);
  const input = parsed.data;

  try {
    const bot = await loadBot(ctx, input.bot_id);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    if (bot.status === 'archived') return json({ error: 'This bot is archived.' }, 409);

    let conversationId = input.conversation_id;
    if (conversationId) {
      const conversation = await loadOwnConversation(ctx, conversationId);
      if (!conversation || conversation.bot_id !== bot.id) return json({ error: 'Test chat not found.' }, 404);
      if (input.compare) return json({ error: 'Comparison settings are chosen when a test chat starts.' }, 400);
      if (input.contact) {
        const current = conversation.test_overrides && typeof conversation.test_overrides === 'object' ? conversation.test_overrides : {};
        const { error } = await createServiceClient().from('crm_ai_conversations')
          .update({ test_overrides: { ...current, contact: input.contact } }).eq('id', conversation.id).eq('channel', 'test');
        if (error) throw new Error('contact update failed');
      }
    } else {
      const db = createServiceClient();
      const { data: draft, error: draftError } = await db.from('crm_ai_bot_versions').select('id, settings')
        .eq('bot_id', bot.id).eq('status', 'draft').maybeSingle();
      if (draftError) throw new Error('version lookup failed');
      const wanted = input.version ?? (draft ? 'draft' : 'live');
      const versionId = wanted === 'draft' ? draft?.id ?? null : bot.live_version_id;
      if (!versionId) {
        return json({ error: wanted === 'draft' ? 'There is no draft to test. Start one, or test the live version.' : 'Nothing is published yet. Test the draft instead.' }, 409);
      }
      const compare = input.compare && Object.keys(input.compare).length ? input.compare : null;
      const overrides = compare || input.contact ? { ...(compare ?? {}), ...(input.contact ? { contact: input.contact } : {}) } : null;
      if (compare) {
        // The comparison must be a setting the models accept.
        const { data: version, error: versionError } = await db.from('crm_ai_bot_versions').select('settings').eq('id', versionId).single();
        if (versionError) throw new Error('version lookup failed');
        let settings;
        try {
          settings = applyTestOverrides(parseBotSettings(version.settings), compare);
        } catch (error) {
          return json({ error: error instanceof SettingsError ? error.message : 'The version settings are invalid.' }, 400);
        }
        const problems = validateAgainstCatalog(settings, await loadModelCatalog(db));
        if (problems.length) return json({ error: problems[0], problems }, 400);
      }
      const { data: created, error } = await db.from('crm_ai_conversations').insert({
        tenant_id: bot.tenant_id, location_id: bot.location_id, bot_id: bot.id, bot_version_id: versionId,
        channel: 'test', test_actor_id: ctx.userId, test_overrides: overrides,
      }).select('id').single();
      if (error || !created) throw new Error('conversation create failed');
      conversationId = created.id as string;
    }

    const deps = await createServerPipeline();
    const ack = await acknowledgeInbound(
      deps,
      { conversationId: conversationId!, externalId: randomUUID(), text: input.message, receivedAt: new Date() },
      (task) => after(task),
    );
    return json({ conversation_id: conversationId, event_id: ack.eventId }, 202);
  } catch {
    return json({ error: 'The test chat could not take that message. Try again shortly.' }, 503);
  }
}

interface ReplyMeta {
  calls: number; input_tokens: number; output_tokens: number; cost_usd: number; latency_ms: number; models: string[];
  route_reason: string | null; signals: string[]; sticky: boolean;
}

async function onGET(request: Request) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const id = uuid.safeParse(new URL(request.url).searchParams.get('conversation_id'));
  if (!id.success) return json({ error: 'conversation_id is required.' }, 400);

  try {
    const conversation = await loadOwnConversation(ctx, id.data);
    if (!conversation) return json({ error: 'Test chat not found.' }, 404);
    const db = createServiceClient();
    const [messages, deliveries, pending, usage, version, routes, skipped] = await Promise.all([
      db.from('crm_ai_messages').select('author, body, model, delivery_id, created_at').eq('conversation_id', conversation.id).order('seq').limit(200),
      db.from('crm_ai_deliveries').select('id, event_id, kind, state, reason, release_at, created_at').eq('conversation_id', conversation.id).order('created_at').limit(200),
      db.from('crm_ai_inbound_events').select('status, outcome, process_after').eq('conversation_id', conversation.id)
        .in('status', ['pending', 'processing', 'deferred']).limit(50),
      db.from('crm_ai_usage').select('event_id, model_id, input_tokens, output_tokens, cache_write_5m_tokens, cache_write_1h_tokens, cost_usd, latency_ms, route_reason')
        .eq('conversation_id', conversation.id).limit(1000),
      db.from('crm_ai_bot_versions').select('version, status').eq('id', conversation.bot_version_id).maybeSingle(),
      db.from('crm_ai_route_decisions').select('event_id, model_id, reason, signals, sticky').eq('conversation_id', conversation.id).limit(1000),
      db.from('crm_ai_inbound_events').select('outcome').eq('conversation_id', conversation.id).eq('status', 'done')
        .order('created_at', { ascending: false }).limit(1),
    ]);
    if (messages.error || deliveries.error || pending.error || usage.error || version.error || routes.error || skipped.error) throw new Error('transcript load failed');
    const overrides = (conversation.test_overrides ?? {}) as Record<string, unknown>;
    const contact = testContactSchema.safeParse(overrides.contact);
    const testContact = contact.success ? contact.data : DEFAULT_TEST_CONTACT;
    const { contact: _contact, ...compare } = overrides;
    void _contact;
    const lastOutcome = (skipped.data?.[0]?.outcome as string | undefined) ?? '';
    const skipReason = /^dropped_contact_(dnd|not_enabled|booked)$/.exec(lastOutcome)?.[1] as 'dnd' | 'not_enabled' | 'booked' | undefined;
    const routeByEvent = new Map((routes.data ?? []).map((r) => [r.event_id as string, r] as const));

    const meta = new Map<string, ReplyMeta>();
    for (const row of usage.data ?? []) {
      if (!row.event_id) continue;
      const route = routeByEvent.get(row.event_id);
      const m: ReplyMeta = meta.get(row.event_id) ?? {
        calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, latency_ms: 0, models: [],
        route_reason: route?.reason ?? null, signals: (route?.signals as string[] | null) ?? [], sticky: Boolean(route?.sticky),
      };
      m.calls += 1;
      m.input_tokens += row.input_tokens + row.cache_write_5m_tokens + row.cache_write_1h_tokens;
      m.output_tokens += row.output_tokens;
      m.cost_usd += Number(row.cost_usd);
      m.latency_ms += row.latency_ms;
      if (!m.models.includes(row.model_id)) m.models.push(row.model_id);
      m.route_reason = m.route_reason ?? row.route_reason;
      meta.set(row.event_id, m);
    }
    const byDelivery = new Map((deliveries.data ?? []).map((d) => [d.id, d] as const));
    return json({
      conversation: {
        id: conversation.id, state: conversation.state, handoff_reason: conversation.handoff_reason,
        version: version.data?.version ?? null, version_status: version.data?.status ?? null,
        compare: Object.keys(compare).length ? compare : null, on_stronger_model: Boolean(conversation.sticky_model),
        contact: testContact,
        contact_state: gateLabel(contactGate(testContactFacts(testContact, ['watched'], new Date()), ['watched'])),
        last_skip: skipReason ? gateLabel({ allowed: false, reason: skipReason }).reason : null,
      },
      messages: (messages.data ?? []).map((m) => {
        const delivery = m.delivery_id ? byDelivery.get(m.delivery_id) : undefined;
        return {
          author: m.author, body: m.body, created_at: m.created_at,
          kind: delivery?.kind ?? null,
          meta: delivery?.event_id ? meta.get(delivery.event_id) ?? null : null,
        };
      }),
      // Replies not shown yet: held for quiet hours, dropped, or still sending.
      pending_deliveries: (deliveries.data ?? []).filter((d) => d.state !== 'accepted')
        .map((d) => ({ kind: d.kind, state: d.state, reason: d.reason, release_at: d.release_at })),
      waiting: (pending.data ?? []).length,
      deferred_until: (pending.data ?? []).filter((e) => e.status === 'deferred').map((e) => e.process_after).sort()[0] ?? null,
    });
  } catch {
    return json({ error: 'The test chat could not be loaded. Try again shortly.' }, 503);
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
export const GET = ownerRoute(onGET, { crm: true });
