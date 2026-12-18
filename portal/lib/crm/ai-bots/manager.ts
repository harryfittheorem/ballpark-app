import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { crmContext } from '@/lib/crm/context';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { botPermission, canEditBots } from './access';
import { aiBotsAnthropicConfigured } from './env';
import { aiBotsEnabled } from './server';
import { DEFAULT_TIMEZONE } from './time';
import { hasBotSpendLimit } from './go-live';

/**
 * Shared server helpers for the AI Bots manager routes. Identity comes from
 * the signed-in cookie (crmContext); data access uses the service client only
 * after the person's role, tenant and location have been checked here.
 */

export type StaffCtx = Awaited<ReturnType<typeof crmContext>>;

const NO_STORE = { 'Cache-Control': 'no-store' };
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

export const EDIT_DENIED = 'Only owners and location admins can change AI Bots.';

/**
 * The signed-in staff member, or the response to send instead.
 * `needsModel`: the route calls Claude, so the AI Bots key must be set.
 */
export async function staffContext(request: Request, options: { needsModel?: boolean } = {}): Promise<StaffCtx | Response> {
  if (!aiBotsEnabled()) return json({ error: 'AI Bots is not switched on for this portal.' }, 404);
  if (options.needsModel && !aiBotsAnthropicConfigured()) {
    return json({ error: 'AI Bots needs its Anthropic key (AI_BOTS_ANTHROPIC_API_KEY) on the server before it can answer.' }, 503);
  }
  let ctx: StaffCtx;
  try {
    ctx = await crmContext(request);
  } catch {
    return json({ error: 'Staff sign-in required.' }, 401);
  }
  if (ctx.preview) return json({ error: 'AI Bots is not available in isolated staging.' }, 400);
  if (!botPermission(ctx.role, 'view')) return json({ error: 'Your role cannot open AI Bots.' }, 403);
  return ctx;
}

export function canEdit(ctx: StaffCtx): boolean {
  return canEditBots(ctx.role);
}

export function hasLocation(ctx: StaffCtx, locationId: string): boolean {
  return ctx.locations.some((l) => l.id === locationId);
}

export interface BotRow {
  id: string;
  tenant_id: string;
  location_id: string;
  name: string;
  description: string | null;
  status: 'draft' | 'active' | 'paused' | 'archived';
  live_version_id: string | null;
  /** Phase 6: may it reply to real texts (needs the bot on, a spending limit and live texting). */
  real_texts: boolean;
  router_mode: string;
  created_at: string;
  updated_at: string;
}

const BOT_COLUMNS = 'id, tenant_id, location_id, name, description, status, live_version_id, real_texts, router_mode, created_at, updated_at';

/** What going live and real texts depend on (go-live.ts gives the reasons). */
export async function goLiveFacts(bot: Pick<BotRow, 'id' | 'location_id'>, db: SupabaseClient): Promise<{ hasSpendLimit: boolean; smsLive: boolean }> {
  const [caps, channel] = await Promise.all([
    db.from('crm_ai_spend_caps').select('scope, period, active').eq('bot_id', bot.id),
    db.from('crm_messaging_channels').select('mode').eq('location_id', bot.location_id).eq('channel', 'sms').maybeSingle(),
  ]);
  if (caps.error || channel.error) throw new Error('go-live facts failed');
  return { hasSpendLimit: hasBotSpendLimit(caps.data ?? []), smsLive: channel.data?.mode === 'live' };
}

/** The bot, if it exists in the caller's tenant and one of their locations. */
export async function loadBot(ctx: StaffCtx, botId: string, db: SupabaseClient = createServiceClient()): Promise<BotRow | null> {
  const { data, error } = await db.from('crm_ai_bots').select(BOT_COLUMNS).eq('id', botId).maybeSingle();
  if (error) throw new Error('bot lookup failed');
  if (!data || data.tenant_id !== ctx.tenantId || !hasLocation(ctx, data.location_id)) return null;
  return data as BotRow;
}

export async function listBots(locationId: string, db: SupabaseClient = createServiceClient()): Promise<BotRow[]> {
  const { data, error } = await db.from('crm_ai_bots').select(BOT_COLUMNS).eq('location_id', locationId).order('created_at');
  if (error) throw new Error('bot list failed');
  return (data ?? []) as BotRow[];
}

export async function locationInfo(locationId: string, db: SupabaseClient = createServiceClient()): Promise<{ timezone: string; name: string }> {
  const [crm, loc] = await Promise.all([
    db.from('crm_locations').select('timezone').eq('location_id', locationId).maybeSingle(),
    db.from('locations').select('name').eq('id', locationId).maybeSingle(),
  ]);
  if (crm.error || loc.error) throw new Error('location lookup failed');
  return { timezone: crm.data?.timezone || DEFAULT_TIMEZONE, name: loc.data?.name || 'our facility' };
}

/** Postgres error code from a Supabase error, without exposing its message. */
export function pgCode(error: unknown): string | null {
  return error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string'
    ? (error as { code: string }).code
    : null;
}

/** Route params (Next 15 passes them as a promise). */
export type BotParams = { params: Promise<{ botId: string }> };
