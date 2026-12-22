import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { goLiveRefusal } from '@/lib/crm/ai-bots/go-live';
import { canEdit, EDIT_DENIED, json, loadBot, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Live version controls (owners and location admins).
 *   POST { action: 'set_live', version_id, reason }   roll back (or forward) to
 *        a published version; the reason is logged.
 *   POST { action: 'move_open_conversations' }        move open conversations
 *        onto the live version (they otherwise stay on the version they began on).
 */

const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('set_live'),
    version_id: z.string().uuid(),
    reason: z.string().trim().min(3, 'Say briefly why (at least 3 characters)').max(500, 'Keep the reason under 500 characters'),
  }).strict(),
  z.object({ action: z.literal('move_open_conversations') }).strict(),
]);

async function onPOST(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  if (!canEdit(ctx)) return json({ error: EDIT_DENIED }, 403);
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    if (parsed.data.action === 'move_open_conversations') {
      if (!bot.live_version_id) return json({ error: 'Publish a version first.' }, 409);
      const { data, error } = await db.rpc('crm_ai_move_open_conversations', { p_bot: bot.id, p_tenant: ctx.tenantId, p_actor: ctx.userId });
      if (error) throw new Error('move failed');
      return json({ ok: true, moved: data });
    }
    const { data, error } = await db.rpc('crm_ai_set_live_version', {
      p_bot: bot.id, p_tenant: ctx.tenantId, p_version: parsed.data.version_id, p_reason: parsed.data.reason, p_actor: ctx.userId,
    });
    const refused = goLiveRefusal(error);
    if (refused) return json({ error: `This bot is on, and that version watches no calendar. ${refused}` }, 409);
    if (error) throw new Error('set live failed');
    if (!data.ok) return json({ error: 'Only a published version can go live.' }, 409);
    return json({ ok: true, version: data.version, unchanged: data.unchanged });
  } catch {
    return json({ error: 'The live version was not changed. Try again shortly.' }, 503);
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
