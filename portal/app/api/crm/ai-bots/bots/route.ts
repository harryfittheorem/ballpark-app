import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { canEdit, EDIT_DENIED, hasLocation, json, listBots, pgCode, staffContext } from '@/lib/crm/ai-bots/manager';
import { defaultBotSettings } from '@/lib/crm/ai-bots/settings';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * AI Bots at one location.
 *   GET  ?location_id=...                         -> bots, can_edit
 *   POST { location_id, name, description? }      -> 201 { bot_id, version_id }
 *        New bots start as a draft (version 1) with the default settings.
 */

const uuid = z.string().uuid();
const createSchema = z.object({
  location_id: uuid,
  name: z.string().trim().min(1, 'Give the bot a name').max(80, 'Keep the name under 80 characters'),
  description: z.string().trim().max(500, 'Keep the description under 500 characters').optional(),
}).strict();

async function onGET(request: Request) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const locationId = uuid.safeParse(new URL(request.url).searchParams.get('location_id'));
  if (!locationId.success) return json({ error: 'location_id is required.' }, 400);
  if (!hasLocation(ctx, locationId.data)) return json({ error: 'Location not found.' }, 404);
  try {
    const db = createServiceClient();
    const bots = await listBots(locationId.data, db);
    const ids = bots.map((b) => b.id);
    const versions = ids.length
      ? await db.from('crm_ai_bot_versions').select('id, bot_id, version, status').in('bot_id', ids)
      : { data: [], error: null };
    if (versions.error) throw new Error('versions failed');
    return json({
      can_edit: canEdit(ctx),
      bots: bots.map((bot) => {
        const own = (versions.data ?? []).filter((v) => v.bot_id === bot.id);
        return {
          id: bot.id, name: bot.name, description: bot.description, status: bot.status, updated_at: bot.updated_at,
          live_version: own.find((v) => v.id === bot.live_version_id)?.version ?? null,
          draft_version: own.find((v) => v.status === 'draft')?.version ?? null,
        };
      }),
    });
  } catch {
    return json({ error: 'AI Bots could not be loaded. Try again shortly.' }, 503);
  }
}

async function onPOST(request: Request) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  if (!canEdit(ctx)) return json({ error: EDIT_DENIED }, 403);
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400);
  if (!hasLocation(ctx, parsed.data.location_id)) return json({ error: 'Location not found.' }, 404);
  const { data, error } = await createServiceClient().rpc('crm_ai_create_bot', {
    p_tenant: ctx.tenantId, p_location: parsed.data.location_id, p_name: parsed.data.name,
    p_description: parsed.data.description ?? null, p_settings: defaultBotSettings(), p_actor: ctx.userId,
  });
  if (error) {
    if (pgCode(error) === '23505') return json({ error: 'A bot with this name already exists at this location.' }, 409);
    return json({ error: 'The bot could not be created. Try again shortly.' }, 503);
  }
  return json({ bot_id: data.bot_id, version_id: data.version_id }, 201);
}

export const GET = ownerRoute(onGET, { crm: true });
export const POST = ownerRoute(onPOST, { crm: true });
