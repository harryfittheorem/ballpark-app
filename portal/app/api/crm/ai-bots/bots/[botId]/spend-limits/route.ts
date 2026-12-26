import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { canManageAccountLimits } from '@/lib/crm/ai-bots/access';
import { canEdit, EDIT_DENIED, json, loadBot, locationInfo, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Spending limits for a bot and for the whole account.
 *   GET -> the limits that apply (this bot's and the account's), what has
 *          been spent in the current day or month, and recent alerts.
 *   PUT { scope: 'bot' | 'account', period: 'day' | 'month', limit_usd | null,
 *         on_limit, warn_percent } -> set, change or remove (null) a limit.
 * Owners and location admins set this bot's limits; only owners set account
 * limits (they cover every location). Every change is audited in the database.
 *
 * Limits are hard: each AI call reserves its worst-case cost first, so a
 * "pause and hand over" limit can never be passed. "Alert only" lets calls
 * through and records an alert.
 */

const ALERT_DAYS = 31;
const ACCOUNT_DENIED = 'Only the account owner can change account-wide limits.';

const putSchema = z.object({
  scope: z.enum(['bot', 'account']),
  period: z.enum(['day', 'month']),
  limit_usd: z.number().positive('The limit must be above $0').max(100_000, 'Keep the limit at or under $100,000')
    .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'Use dollars and cents').nullable(),
  on_limit: z.enum(['pause_handoff', 'alert_only']),
  warn_percent: z.number().int().min(50).max(95),
}).strict();

async function onGET(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    const since = new Date(Date.now() - ALERT_DAYS * 86_400_000).toISOString();
    const [overview, alerts, location] = await Promise.all([
      db.rpc('crm_ai_spend_overview', { p_tenant: ctx.tenantId, p_bot: bot.id }),
      db.from('crm_ai_spend_alerts')
        .select('kind, scope, period, period_start, limit_usd, spent_usd, created_at, bot_id')
        .eq('tenant_id', ctx.tenantId).in('scope', ['tenant', 'bot']).gte('created_at', since)
        .or(`bot_id.eq.${bot.id},scope.eq.tenant`)
        .order('created_at', { ascending: false }).limit(20),
      locationInfo(bot.location_id, db),
    ]);
    if (overview.error || alerts.error) throw new Error('spend limits failed');
    type Limit = { id: string; scope: 'tenant' | 'bot'; period: 'day' | 'month'; limit_usd: number; on_cap: string; warn_ratio: number; timezone: string; period_start: string; spent_usd: number; reserved_usd: number };
    const limits = ((overview.data ?? []) as Limit[]).filter((l) => l.period === 'day' || l.period === 'month').map((l) => ({
      scope: l.scope === 'tenant' ? 'account' : 'bot', period: l.period,
      limit_usd: Number(l.limit_usd), on_limit: l.on_cap, warn_percent: Math.round(Number(l.warn_ratio) * 100),
      timezone: l.timezone, period_start: l.period_start,
      spent_usd: Number(l.spent_usd), in_flight_usd: Number(l.reserved_usd),
    }));
    return json({
      can_edit_bot: canEdit(ctx),
      can_edit_account: canManageAccountLimits(ctx.role),
      timezone: location.timezone,
      limits,
      alerts: (alerts.data ?? []).map((a) => ({
        kind: a.kind, scope: a.scope === 'tenant' ? 'account' : 'bot', period: a.period, period_start: a.period_start,
        limit_usd: Number(a.limit_usd), spent_usd: Number(a.spent_usd), created_at: a.created_at,
      })),
    });
  } catch {
    return json({ error: 'Spending limits could not be loaded. Try again shortly.' }, 503);
  }
}

async function onPUT(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  if (!canEdit(ctx)) return json({ error: EDIT_DENIED }, 403);
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400);
  const input = parsed.data;
  if (input.scope === 'account' && !canManageAccountLimits(ctx.role)) return json({ error: ACCOUNT_DENIED }, 403);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    const location = await locationInfo(bot.location_id, db);
    const { data, error } = await db.rpc('crm_ai_set_spend_cap', {
      p_tenant: ctx.tenantId, p_scope: input.scope === 'account' ? 'tenant' : 'bot', p_bot: input.scope === 'bot' ? bot.id : null,
      p_period: input.period, p_limit: input.limit_usd, p_on_cap: input.on_limit, p_warn_ratio: input.warn_percent / 100,
      // A new limit's day or month follows this location's time zone.
      p_timezone: location.timezone, p_actor: ctx.userId,
    });
    if (error) throw new Error('set limit failed');
    return json({ ok: true, active: Boolean(data?.active) });
  } catch {
    return json({ error: 'The limit was not saved. Try again shortly.' }, 503);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
export const PUT = ownerRoute(onPUT, { crm: true });
