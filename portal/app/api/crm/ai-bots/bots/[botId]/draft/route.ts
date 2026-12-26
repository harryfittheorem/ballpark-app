import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { diffSettings } from '@/lib/crm/ai-bots/diff';
import { canEdit, EDIT_DENIED, json, loadBot, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { botSettingsSchema, validateAgainstCatalog } from '@/lib/crm/ai-bots/settings';
import { loadModelCatalog } from '@/lib/crm/ai-bots/store';
import { settingsHash } from '@/lib/crm/ai-bots/versioning';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The bot's editable draft (owners and location admins).
 *   POST { from_version_id? }                 -> the draft, created from a
 *        published version (default: live) if there is none yet.
 *   PUT  { settings, expected_updated_at }    -> saved draft; 409 when someone
 *        else saved in between.
 */

const createSchema = z.object({ from_version_id: z.string().uuid().optional() }).strict();
const saveSchema = z.object({ settings: z.unknown(), expected_updated_at: z.string().min(10).max(40) }).strict();

async function editableBot(request: Request, params: BotParams['params']) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return { response: ctx };
  if (!canEdit(ctx)) return { response: json({ error: EDIT_DENIED }, 403) };
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return { response: json({ error: 'Bot not found.' }, 404) };
  const db = createServiceClient();
  const bot = await loadBot(ctx, botId.data, db);
  if (!bot) return { response: json({ error: 'Bot not found.' }, 404) };
  return { ctx, db, bot };
}

async function onPOST(request: Request, { params }: BotParams) {
  try {
    const found = await editableBot(request, params);
    if ('response' in found) return found.response;
    const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return json({ error: 'Invalid request' }, 400);
    const { data, error } = await found.db.rpc('crm_ai_create_draft', {
      p_bot: found.bot.id, p_tenant: found.ctx.tenantId, p_from_version: parsed.data.from_version_id ?? null, p_actor: found.ctx.userId,
    });
    if (error) return json({ error: 'Start the draft from a published version.' }, 409);
    return json({ version_id: data.version_id, version: data.version, created: data.created }, data.created ? 201 : 200);
  } catch {
    return json({ error: 'The draft could not be started. Try again shortly.' }, 503);
  }
}

async function onPUT(request: Request, { params }: BotParams) {
  try {
    const found = await editableBot(request, params);
    if ('response' in found) return found.response;
    const body = saveSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return json({ error: 'Invalid request' }, 400);
    const settings = botSettingsSchema.safeParse(body.data.settings);
    if (!settings.success) {
      const issue = settings.error.issues[0];
      return json({ error: issue?.message ?? 'Some settings are invalid.', path: issue?.path ?? [] }, 400);
    }
    const catalog = await loadModelCatalog(found.db);
    const problems = validateAgainstCatalog(settings.data, catalog);
    if (problems.length) return json({ error: problems[0], problems }, 400);
    const watched = settings.data.stop_on_booking.calendar_ids;
    if (watched.length) {
      const { data: calendars, error: calendarError } = await found.db.from('crm_lead_calendars').select('id')
        .in('id', watched).eq('location_id', found.bot.location_id).eq('tenant_id', found.bot.tenant_id);
      if (calendarError) throw new Error('calendar lookup failed');
      if ((calendars ?? []).length !== watched.length) {
        return json({ error: 'Choose a calendar from this location for "Stop when booked".', path: ['stop_on_booking', 'calendar_ids'] }, 400);
      }
    }

    const { data: draft, error: draftError } = await found.db.from('crm_ai_bot_versions')
      .select('id, version, settings, updated_at').eq('bot_id', found.bot.id).eq('status', 'draft').maybeSingle();
    if (draftError) throw new Error('draft lookup failed');
    if (!draft) return json({ error: 'There is no draft to save. Start a new draft first.' }, 409);
    if (new Date(draft.updated_at).getTime() !== new Date(body.data.expected_updated_at).getTime()) {
      return json({ error: 'Someone else saved this draft since you opened it. Reload to see their changes.' }, 409);
    }
    const { data: saved, error } = await found.db.from('crm_ai_bot_versions')
      .update({ settings: settings.data }).eq('id', draft.id).eq('status', 'draft').eq('updated_at', draft.updated_at)
      .select('updated_at').maybeSingle();
    if (error) throw new Error('save failed');
    if (!saved) return json({ error: 'Someone else saved this draft since you opened it. Reload to see their changes.' }, 409);
    const changed = diffSettings(draft.settings, settings.data).map((c) => c.path);
    await found.db.from('crm_ai_audit').insert({
      tenant_id: found.bot.tenant_id, location_id: found.bot.location_id, bot_id: found.bot.id, actor_id: found.ctx.userId,
      action: 'version.save', detail: { version_id: draft.id, version: draft.version, changed: [...new Set(changed)] },
    });
    return json({ updated_at: saved.updated_at, content_hash: settingsHash(settings.data) });
  } catch {
    return json({ error: 'The draft was not saved. Try again shortly.' }, 503);
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
export const PUT = ownerRoute(onPUT, { crm: true });
