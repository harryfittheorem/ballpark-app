import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { SCENARIOS } from '@/lib/crm/ai-bots/evals/scenarios';
import { EVAL_CAP_USD } from '@/lib/crm/ai-bots/evals/estimate';
import { goLiveProblem, goLiveRefusal, realTextsProblem } from '@/lib/crm/ai-bots/go-live';
import { canEdit, EDIT_DENIED, goLiveFacts, json, loadBot, locationInfo, pgCode, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { loadModelCatalog } from '@/lib/crm/ai-bots/store';
import { settingsHash } from '@/lib/crm/ai-bots/versioning';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One bot.
 *   GET   -> bot, versions, the draft (with its content hash), the live
 *            version's settings, active models, checks, open conversations.
 *   PATCH { name?, description?, status?, real_texts? } (owners and location admins)
 * Turning on needs a watched calendar and the bot's own spending limit; real
 * texts also need the bot on and live texting at the location. Pausing or
 * archiving turns real texts off (database trigger).
 */

const patchSchema = z.object({
  name: z.string().trim().min(1, 'Give the bot a name').max(80, 'Keep the name under 80 characters').optional(),
  description: z.string().trim().max(500, 'Keep the description under 500 characters').nullable().optional(),
  status: z.enum(['draft', 'active', 'paused', 'archived']).optional(),
  real_texts: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Nothing to change');

async function onGET(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    const [versions, conversations, catalog, location, facts] = await Promise.all([
      db.from('crm_ai_bot_versions')
        .select('id, version, status, settings, created_at, updated_at, published_at, eval_run_id, publish_override_reason, content_hash')
        .eq('bot_id', bot.id).order('version', { ascending: false }),
      db.from('crm_ai_conversations').select('bot_version_id').eq('bot_id', bot.id).neq('state', 'closed').limit(5000),
      loadModelCatalog(db),
      locationInfo(bot.location_id, db),
      goLiveFacts(bot, db),
    ]);
    if (versions.error || conversations.error) throw new Error('detail failed');
    const rows = versions.data ?? [];
    const draft = rows.find((v) => v.status === 'draft') ?? null;
    const live = rows.find((v) => v.id === bot.live_version_id) ?? null;
    const open = new Map<string, number>();
    for (const c of conversations.data ?? []) open.set(c.bot_version_id, (open.get(c.bot_version_id) ?? 0) + 1);
    return json({
      can_edit: canEdit(ctx),
      bot: { id: bot.id, name: bot.name, description: bot.description, status: bot.status, location_id: bot.location_id, live_version_id: bot.live_version_id, real_texts: bot.real_texts, updated_at: bot.updated_at },
      go_live: { has_spend_limit: facts.hasSpendLimit, sms_live: facts.smsLive },
      location: location,
      versions: rows.map((v) => ({
        id: v.id, version: v.version, status: v.status, created_at: v.created_at, published_at: v.published_at,
        eval_run_id: v.eval_run_id, override_reason: v.publish_override_reason, live: v.id === bot.live_version_id,
        open_conversations: open.get(v.id) ?? 0,
      })),
      draft: draft ? { id: draft.id, version: draft.version, settings: draft.settings, updated_at: draft.updated_at, content_hash: settingsHash(draft.settings) } : null,
      live: live ? { id: live.id, version: live.version, settings: live.settings } : null,
      models: catalog.list().map((m) => ({
        model_id: m.model_id, display_name: m.display_name, efforts: m.capabilities.efforts,
        thinking_off_efforts: m.capabilities.thinking_off === null ? [] : m.capabilities.thinking_off_efforts,
        max_output_tokens: m.capabilities.max_output_tokens, input_usd: m.prices.base.input, output_usd: m.prices.base.output,
      })),
      checks: SCENARIOS.map((s) => ({ key: s.key, title: s.title, expectation: s.expectation })),
      eval_cap_usd: EVAL_CAP_USD,
    });
  } catch {
    return json({ error: 'This bot could not be loaded. Try again shortly.' }, 503);
  }
}

async function onPATCH(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  if (!canEdit(ctx)) return json({ error: EDIT_DENIED }, 403);
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400);
  const db = createServiceClient();
  try {
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    if (parsed.data.status === 'active' && !bot.live_version_id) return json({ error: 'Publish a version before turning the bot on.' }, 409);
    const facts = parsed.data.status === 'active' || parsed.data.real_texts === true ? await goLiveFacts(bot, db) : null;
    if (parsed.data.status === 'active' && facts) {
      const [live, others] = await Promise.all([
        db.from('crm_ai_bot_versions').select('settings').eq('id', bot.live_version_id as string).single(),
        db.from('crm_ai_bots').select('id').eq('location_id', bot.location_id).eq('status', 'active').neq('id', bot.id).limit(1),
      ]);
      if (live.error || others.error) throw new Error('go-live check failed');
      const problem = goLiveProblem({ liveSettings: live.data.settings, otherActiveBots: others.data.length, hasSpendLimit: facts.hasSpendLimit });
      if (problem) return json({ error: problem }, 409);
    }
    if (parsed.data.real_texts === true && facts) {
      const problem = realTextsProblem({ status: parsed.data.status ?? bot.status, hasSpendLimit: facts.hasSpendLimit, smsLive: facts.smsLive });
      if (problem) return json({ error: problem }, 409);
    }
    const patch: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.description !== undefined) patch.description = parsed.data.description || null;
    if (parsed.data.status !== undefined) patch.status = parsed.data.status;
    if (parsed.data.real_texts !== undefined && parsed.data.real_texts !== bot.real_texts) {
      patch.real_texts = parsed.data.real_texts;
      patch.real_texts_at = new Date().toISOString();
      patch.real_texts_by = ctx.userId;
    }
    if (!Object.keys(patch).length) return json({ ok: true });
    const { error } = await db.from('crm_ai_bots').update(patch).eq('id', bot.id).eq('tenant_id', ctx.tenantId);
    if (error) {
      const refused = goLiveRefusal(error);
      if (refused) return json({ error: refused }, 409);
      if (pgCode(error) === '23505') return json({ error: 'A bot with this name already exists at this location.' }, 409);
      throw new Error('update failed');
    }
    await db.from('crm_ai_audit').insert({
      tenant_id: bot.tenant_id, location_id: bot.location_id, bot_id: bot.id, actor_id: ctx.userId,
      action: 'real_texts' in patch ? 'bot.real_texts' : parsed.data.status && parsed.data.status !== bot.status ? 'bot.status' : 'bot.update',
      detail: { fields: Object.keys(patch), from_status: bot.status, to_status: parsed.data.status ?? bot.status, ...('real_texts' in patch ? { real_texts: patch.real_texts } : {}) },
    });
    return json({ ok: true });
  } catch {
    return json({ error: 'The change was not saved. Try again shortly.' }, 503);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
export const PATCH = ownerRoute(onPATCH, { crm: true });
