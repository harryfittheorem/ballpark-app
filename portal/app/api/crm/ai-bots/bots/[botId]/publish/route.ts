import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { goLiveRefusal } from '@/lib/crm/ai-bots/go-live';
import { canEdit, EDIT_DENIED, json, loadBot, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { parseBotSettings, SettingsError } from '@/lib/crm/ai-bots/settings';
import { settingsHash } from '@/lib/crm/ai-bots/versioning';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST { version_id, eval_run_id?, override_reason? } -> publish the draft and
 * make it live (owners and location admins).
 * Gate: a passing check of exactly these settings, or a logged override reason.
 * The database re-checks the gate and that the draft did not change meanwhile.
 */

const schema = z.object({
  version_id: z.string().uuid(),
  eval_run_id: z.string().uuid().optional(),
  override_reason: z.string().trim().max(500, 'Keep the reason under 500 characters').optional(),
}).strict().refine((v) => v.eval_run_id || (v.override_reason && v.override_reason.length >= 10), {
  message: 'Publishing needs a passing check, or a reason of at least 10 characters for skipping it.',
});

const REASONS: Record<string, [number, string]> = {
  not_draft: [409, 'This version is already published. Reload to see the latest.'],
  conflict: [409, 'The draft changed while you were publishing. Reload and check it again.'],
  gate_not_passed: [409, 'The latest check did not pass for these exact settings. Run the check again after your last edit.'],
  gate_required: [409, 'Publishing needs a passing check, or a reason for skipping it.'],
};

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
    const { data: version, error: versionError } = await db.from('crm_ai_bot_versions')
      .select('id, status, settings, updated_at').eq('id', parsed.data.version_id).eq('bot_id', bot.id).maybeSingle();
    if (versionError) throw new Error('version failed');
    if (!version || version.status !== 'draft') return json({ error: REASONS.not_draft[1] }, 409);
    try {
      parseBotSettings(version.settings);
    } catch (error) {
      return json({ error: error instanceof SettingsError ? error.message : 'The draft settings are invalid.' }, 400);
    }
    const { data, error } = await db.rpc('crm_ai_publish_version', {
      p_bot: bot.id, p_tenant: ctx.tenantId, p_version: version.id, p_expected_updated_at: version.updated_at,
      p_content_hash: settingsHash(version.settings), p_eval_run: parsed.data.eval_run_id ?? null,
      p_override_reason: parsed.data.eval_run_id ? null : parsed.data.override_reason ?? null, p_actor: ctx.userId,
    });
    const refused = goLiveRefusal(error);
    if (refused) return json({ error: `This bot is on. ${refused}` }, 409);
    if (error) throw new Error('publish failed');
    if (!data.ok) {
      const [status, message] = REASONS[data.reason as string] ?? [409, 'The version was not published.'];
      return json({ error: message, reason: data.reason }, status);
    }
    return json({ ok: true, version: data.version });
  } catch {
    return json({ error: 'The version was not published. Try again shortly.' }, 503);
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
