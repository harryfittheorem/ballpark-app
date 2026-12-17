import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { z } from 'zod';
import { crmContext } from '@/lib/crm/context';
import { acknowledgeInbound } from '@/lib/crm/ai-bots/pipeline';
import { aiBotsReadiness, createServerPipeline } from '@/lib/crm/ai-bots/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * AI Bots test chat (staff only, nothing leaves the app).
 *   POST { bot_id, conversation_id?, message }  -> 202 { conversation_id, event_id }
 *        The message is stored and acknowledged at once; the reply is produced
 *        after the response (and by the sweeper if that fails).
 *   GET  ?conversation_id=...                    -> transcript and state
 * Permissions (approved): any CRM staff role on the bot's location may test;
 * each tester sees only their own test chats.
 */

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
const uuid = z.string().uuid();

const postSchema = z.object({
  bot_id: uuid,
  conversation_id: uuid.optional(),
  message: z.string().trim().min(1, 'Type a message').max(1000, 'Keep test messages under 1,000 characters'),
}).strict();

type Ctx = Awaited<ReturnType<typeof crmContext>>;

async function staff(request: Request): Promise<Ctx | Response> {
  try {
    const ctx = await crmContext(request);
    if (ctx.preview) return json({ error: 'The AI Bots test chat is not available in isolated staging.' }, 400);
    return ctx;
  } catch {
    return json({ error: 'Staff sign-in required.' }, 401);
  }
}

async function loadBot(ctx: Ctx, botId: string) {
  const db = createServiceClient();
  const { data: bot, error } = await db.from('crm_ai_bots')
    .select('id, tenant_id, location_id, status, live_version_id').eq('id', botId).maybeSingle();
  if (error) throw new Error('bot lookup failed');
  if (!bot || bot.tenant_id !== ctx.tenantId || !ctx.locations.some((l) => l.id === bot.location_id)) return null;
  return bot;
}

async function loadOwnConversation(ctx: Ctx, conversationId: string) {
  const db = createServiceClient();
  const { data, error } = await db.from('crm_ai_conversations')
    .select('id, tenant_id, location_id, bot_id, channel, state, handoff_reason, test_actor_id')
    .eq('id', conversationId).maybeSingle();
  if (error) throw new Error('conversation lookup failed');
  if (!data || data.channel !== 'test' || data.test_actor_id !== ctx.userId || data.tenant_id !== ctx.tenantId
    || !ctx.locations.some((l) => l.id === data.location_id)) return null;
  return data;
}

export async function POST(request: Request) {
  const ready = aiBotsReadiness();
  if (!ready.ok) return json({ error: ready.error }, ready.status);
  const ctx = await staff(request);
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
    } else {
      const db = createServiceClient();
      // Test the live version, or the newest draft before the first publish.
      let versionId: string | null = bot.live_version_id;
      if (!versionId) {
        const { data: latest, error } = await db.from('crm_ai_bot_versions').select('id').eq('bot_id', bot.id)
          .order('version', { ascending: false }).limit(1).maybeSingle();
        if (error) throw new Error('version lookup failed');
        versionId = latest?.id ?? null;
      }
      if (!versionId) return json({ error: 'This bot has no settings yet.' }, 409);
      const { data: created, error } = await db.from('crm_ai_conversations').insert({
        tenant_id: bot.tenant_id, location_id: bot.location_id, bot_id: bot.id, bot_version_id: versionId,
        channel: 'test', test_actor_id: ctx.userId,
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

export async function GET(request: Request) {
  const ready = aiBotsReadiness();
  if (!ready.ok) return json({ error: ready.error }, ready.status);
  const ctx = await staff(request);
  if (ctx instanceof Response) return ctx;
  const id = uuid.safeParse(new URL(request.url).searchParams.get('conversation_id'));
  if (!id.success) return json({ error: 'conversation_id is required.' }, 400);

  try {
    const conversation = await loadOwnConversation(ctx, id.data);
    if (!conversation) return json({ error: 'Test chat not found.' }, 404);
    const db = createServiceClient();
    const [messages, deliveries, pending] = await Promise.all([
      db.from('crm_ai_messages').select('author, body, model, created_at').eq('conversation_id', conversation.id).order('seq').limit(200),
      db.from('crm_ai_deliveries').select('kind, state, reason, release_at, created_at').eq('conversation_id', conversation.id).order('created_at').limit(200),
      db.from('crm_ai_inbound_events').select('id', { count: 'exact', head: true }).eq('conversation_id', conversation.id)
        .in('status', ['pending', 'processing', 'deferred']),
    ]);
    if (messages.error || deliveries.error || pending.error) throw new Error('transcript load failed');
    return json({
      conversation: { id: conversation.id, state: conversation.state, handoff_reason: conversation.handoff_reason },
      messages: messages.data,
      deliveries: deliveries.data,
      waiting: pending.count ?? 0,
    });
  } catch {
    return json({ error: 'The test chat could not be loaded. Try again shortly.' }, 503);
  }
}
