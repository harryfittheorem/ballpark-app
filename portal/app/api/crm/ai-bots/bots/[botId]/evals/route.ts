import { ownerRoute } from '@/lib/owner/scope';
import { after } from 'next/server';
import { z } from 'zod';
import { EFFORTS } from '@/lib/crm/ai-bots/catalog';
import { estimateEval } from '@/lib/crm/ai-bots/evals/estimate';
import { validateArms, type EvalArm } from '@/lib/crm/ai-bots/evals/runner';
import { SCENARIO_KEYS } from '@/lib/crm/ai-bots/evals/scenarios';
import { executeEvalRun } from '@/lib/crm/ai-bots/evals/server-run';
import { canEdit, EDIT_DENIED, json, loadBot, locationInfo, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { parseBotSettings, SettingsError } from '@/lib/crm/ai-bots/settings';
import { loadModelCatalog } from '@/lib/crm/ai-bots/store';
import { settingsHash } from '@/lib/crm/ai-bots/versioning';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Checks (eval runs) for a bot.
 *   GET  ?version_id=...  -> recent runs with results (anyone who can see the bot)
 *   POST { version_id, request_key, compare?, estimate_only? } (owners and
 *        location admins) -> estimate, or 202 { run_id } and the run starts
 *        after the response. The first setting is always the version as
 *        configured (the publish gate); `compare` adds one side-by-side setting.
 * Cost: every run has a hard $2 cap in the database. A run whose estimate is
 * above $2 is refused here (it needs the account owner's approval first).
 */

const STALE_MS = 15 * 60_000;
const uuid = z.string().uuid();
const postSchema = z.object({
  version_id: uuid,
  request_key: uuid,
  compare: z.object({
    model: z.string().regex(/^claude-[a-z0-9-]{1,60}$/),
    effort: z.enum(EFFORTS),
    thinking: z.enum(['adaptive', 'off']),
  }).strict().nullable().optional(),
  estimate_only: z.boolean().optional(),
}).strict();

const RUN_COLUMNS = 'id, bot_version_id, content_hash, status, arms, scenario_keys, estimate_usd, cap_usd, spent_usd, gate_passed, results, error, created_at, started_at, finished_at, updated_at';

async function onGET(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const botId = uuid.safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  const versionId = new URL(request.url).searchParams.get('version_id');
  if (versionId && !uuid.safeParse(versionId).success) return json({ error: 'Invalid version_id.' }, 400);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    let query = db.from('crm_ai_eval_runs').select(RUN_COLUMNS).eq('bot_id', bot.id).order('created_at', { ascending: false }).limit(10);
    if (versionId) query = query.eq('bot_version_id', versionId);
    const { data, error } = await query;
    if (error) throw new Error('runs failed');
    const now = Date.now();
    return json({
      runs: (data ?? []).map((run) => ({
        ...run,
        // A run with no progress for 15 minutes was interrupted (server restart).
        status: (run.status === 'running' || run.status === 'queued') && now - new Date(run.updated_at).getTime() > STALE_MS ? 'error' : run.status,
        error: (run.status === 'running' || run.status === 'queued') && now - new Date(run.updated_at).getTime() > STALE_MS ? 'The check was interrupted. Run it again.' : run.error,
      })),
    });
  } catch {
    return json({ error: 'Checks could not be loaded. Try again shortly.' }, 503);
  }
}

async function onPOST(request: Request, { params }: BotParams) {
  const parsedEarly = postSchema.safeParse(await request.json().catch(() => null));
  const ctx = await staffContext(request, { needsModel: !(parsedEarly.success && parsedEarly.data.estimate_only) });
  if (ctx instanceof Response) return ctx;
  if (!canEdit(ctx)) return json({ error: EDIT_DENIED }, 403);
  const botId = uuid.safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  if (!parsedEarly.success) return json({ error: parsedEarly.error.issues[0]?.message ?? 'Invalid request' }, 400);
  const input = parsedEarly.data;
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    const { data: version, error: versionError } = await db.from('crm_ai_bot_versions')
      .select('id, settings').eq('id', input.version_id).eq('bot_id', bot.id).maybeSingle();
    if (versionError) throw new Error('version failed');
    if (!version) return json({ error: 'Version not found.' }, 404);
    let settings;
    try {
      settings = parseBotSettings(version.settings);
    } catch (error) {
      return json({ error: error instanceof SettingsError ? error.message : 'The version settings are invalid.' }, 400);
    }
    const [catalog, location] = await Promise.all([loadModelCatalog(db), locationInfo(bot.location_id, db)]);
    const arms: EvalArm[] = [{ label: 'As configured', model: settings.default_model, effort: settings.effort, thinking: settings.thinking, gate: true }];
    if (input.compare) {
      let name = input.compare.model;
      try { name = catalog.get(input.compare.model).display_name; } catch { /* reported by validateArms */ }
      arms.push({ label: `Compare: ${name}, ${input.compare.effort} effort${input.compare.thinking === 'off' ? ', thinking off' : ''}`, ...input.compare, gate: false });
    }
    const problems = validateArms(settings, arms, catalog);
    if (problems.length) return json({ error: problems[0], problems }, 400);
    const estimate = estimateEval(settings, arms, SCENARIO_KEYS, catalog, location.name);
    if (input.estimate_only) return json({ estimate, arms });
    if (estimate.overCap) {
      return json({ error: `This check is estimated at $${estimate.totalUsd.toFixed(2)}, above the $${estimate.capUsd.toFixed(2)} limit per run. Remove the comparison, or ask the account owner to approve a bigger run.`, estimate }, 409);
    }

    const { data, error } = await db.rpc('crm_ai_start_eval_run', {
      p_request_key: input.request_key, p_tenant: ctx.tenantId, p_bot: bot.id, p_version: version.id,
      p_content_hash: settingsHash(version.settings), p_arms: arms, p_scenarios: [...SCENARIO_KEYS],
      p_estimate: estimate.totalUsd, p_actor: ctx.userId,
    });
    if (error) throw new Error('start failed');
    if (!data.ok) {
      if (data.reason === 'busy') return json({ error: 'A check is already running for this bot. Wait for it to finish.' }, 409);
      return json({ error: 'This check would go over the $2.00 limit per run.' }, 409);
    }
    if (data.created) after(() => executeEvalRun(data.run_id as string));
    return json({ run_id: data.run_id, estimate }, 202);
  } catch {
    return json({ error: 'The check could not start. Try again shortly.' }, 503);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
export const POST = ownerRoute(onPOST, { crm: true });
