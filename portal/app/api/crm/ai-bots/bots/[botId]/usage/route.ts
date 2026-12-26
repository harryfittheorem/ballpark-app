import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { json, loadBot, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { routeReasonLabel } from '@/lib/crm/ai-bots/routing';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET ?days=7|30|90 -> AI cost and tokens for one bot from the cost ledger
 * (crm_ai_usage), by day, model, purpose and routing reason (why that model). Text-message (SMS) costs are not
 * included; they are recorded separately. Full analytics arrive in Phase 7.
 */

const MAX_ROWS = 5000;
const days = z.coerce.number().int().refine((n) => n === 7 || n === 30 || n === 90);

interface Totals { calls: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cost_usd: number }
const zero = (): Totals => ({ calls: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cost_usd: 0 });

const PURPOSE_LABEL: Record<string, string> = {
  reply: 'Replies', max_tokens_retry: 'Replies (retries)', classifier: 'Routing', eval: 'Checks before publishing', smoke: 'Setup tests',
};

async function onGET(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  const range = days.safeParse(new URL(request.url).searchParams.get('days') ?? '30');
  if (!range.success) return json({ error: 'days must be 7, 30 or 90.' }, 400);
  try {
    const db = createServiceClient();
    const bot = await loadBot(ctx, botId.data, db);
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    const since = new Date(Date.now() - range.data * 86_400_000).toISOString();
    const { data, error } = await db.from('crm_ai_usage')
      .select('created_at, model_id, purpose, input_tokens, output_tokens, cache_read_tokens, cache_write_5m_tokens, cache_write_1h_tokens, cost_usd, latency_ms, bot_version_id, route_reason')
      .eq('bot_id', bot.id).gte('created_at', since).order('created_at', { ascending: false }).limit(MAX_ROWS);
    if (error) throw new Error('usage failed');
    const rows = data ?? [];
    const total = zero();
    const byDay = new Map<string, Totals>();
    const byModel = new Map<string, Totals>();
    const byPurpose = new Map<string, Totals>();
    const byRoute = new Map<string, Totals>();
    let latency = 0;
    const add = (map: Map<string, Totals>, key: string, row: (typeof rows)[number]) => {
      const t = map.get(key) ?? zero();
      t.calls += 1;
      t.input_tokens += row.input_tokens + row.cache_write_5m_tokens + row.cache_write_1h_tokens;
      t.output_tokens += row.output_tokens;
      t.cache_read_tokens += row.cache_read_tokens;
      t.cost_usd += Number(row.cost_usd);
      map.set(key, t);
    };
    for (const row of rows) {
      add(byDay, row.created_at.slice(0, 10), row);
      add(byModel, row.model_id, row);
      add(byPurpose, PURPOSE_LABEL[row.purpose] ?? row.purpose, row);
      add(byRoute, routeReasonLabel(row.route_reason), row);
      total.calls += 1;
      total.input_tokens += row.input_tokens + row.cache_write_5m_tokens + row.cache_write_1h_tokens;
      total.output_tokens += row.output_tokens;
      total.cache_read_tokens += row.cache_read_tokens;
      total.cost_usd += Number(row.cost_usd);
      latency += row.latency_ms;
    }
    const list = (map: Map<string, Totals>) => [...map.entries()].map(([key, t]) => ({ key, ...t })).sort((a, b) => b.cost_usd - a.cost_usd);
    return json({
      days: range.data,
      truncated: rows.length === MAX_ROWS,
      total: { ...total, avg_latency_ms: total.calls ? Math.round(latency / total.calls) : 0 },
      by_day: [...byDay.entries()].map(([key, t]) => ({ key, ...t })).sort((a, b) => a.key.localeCompare(b.key)),
      by_model: list(byModel),
      by_purpose: list(byPurpose),
      by_route: list(byRoute),
    });
  } catch {
    return json({ error: 'Usage could not be loaded. Try again shortly.' }, 503);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
