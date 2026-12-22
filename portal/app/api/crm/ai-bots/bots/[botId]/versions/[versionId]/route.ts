import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { json, loadBot, staffContext } from '@/lib/crm/ai-bots/manager';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET one version's full settings (any staff who can see the bot), for Compare. */
async function onGET(request: Request, { params }: { params: Promise<{ botId: string; versionId: string }> }) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const ids = z.object({ botId: z.string().uuid(), versionId: z.string().uuid() }).safeParse(await params);
  if (!ids.success) return json({ error: 'Version not found.' }, 404);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, ids.data.botId, db);
    if (!bot) return json({ error: 'Version not found.' }, 404);
    const { data, error } = await db.from('crm_ai_bot_versions')
      .select('id, version, status, settings, published_at, publish_override_reason, eval_run_id')
      .eq('id', ids.data.versionId).eq('bot_id', bot.id).maybeSingle();
    if (error) throw new Error('version failed');
    if (!data) return json({ error: 'Version not found.' }, 404);
    return json({ version: data });
  } catch {
    return json({ error: 'The version could not be loaded. Try again shortly.' }, 503);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
