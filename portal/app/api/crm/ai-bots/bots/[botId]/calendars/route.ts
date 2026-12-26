import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { json, loadBot, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET -> calendars at the bot's location, for the "Stop when booked" setting. */
async function onGET(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    const { data, error } = await db.from('crm_lead_calendars').select('id, data').eq('location_id', bot.location_id).eq('tenant_id', bot.tenant_id).limit(200);
    if (error) throw new Error('calendars failed');
    const calendars = (data ?? []).map((c) => {
      const d = (c.data ?? {}) as { name?: unknown; active?: unknown };
      return { id: c.id as string, name: typeof d.name === 'string' && d.name ? d.name : 'Untitled calendar', active: d.active !== false };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return json({ calendars });
  } catch {
    return json({ error: 'Calendars could not be loaded.' }, 503);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
