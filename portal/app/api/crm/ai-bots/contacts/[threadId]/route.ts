import { ownerRoute } from '@/lib/owner/scope';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { contactGate, gateLabel, parseContactFacts } from '@/lib/crm/ai-bots/contact-gate';
import { watchedCalendars } from '@/lib/crm/ai-bots/go-live';
import { hasLocation, json, listBots, locationInfo, staffContext, type StaffCtx } from '@/lib/crm/ai-bots/manager';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The AI bot Enable/Disable button for one contact (inbox contact panel).
 *   GET               -> { on, label, reason, enabled, enabled_at, enabled_by_me, disabled_at, ... }
 *                        404 when AI Bots is off or the location has no bot (the button is hidden).
 *   POST { enabled }  -> the new state. Enable is refused while the contact is on DND.
 * New contacts are off. DND and bot opt-outs always win; a booking on a watched
 * calendar made after the last Enable turns it off until someone presses Enable again.
 * Who can press it: whoever can use the inbox at the contact's location. It is
 * the inbox's own check: crmContext (staff role, and for coaches and admins an
 * explicit CRM location grant) plus the contact being at one of those locations.
 * Every press is recorded and shown in the contact timeline.
 */

type Params = { params: Promise<{ threadId: string }> };
const bodySchema = z.object({ enabled: z.boolean() }).strict();

interface Scope { db: SupabaseClient; ctx: StaffCtx; thread: { id: string; tenant_id: string; location_id: string } ; watched: string[]; botOn: boolean }

async function scope(request: Request, params: Params['params']): Promise<Scope | Response> {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  const threadId = z.string().uuid().safeParse((await params).threadId);
  if (!threadId.success) return json({ error: 'Contact not found.' }, 404);
  const db = createServiceClient();
  const { data: thread, error } = await db.from('crm_threads').select('id, tenant_id, location_id').eq('id', threadId.data).maybeSingle();
  if (error) throw new Error('thread lookup failed');
  if (!thread || thread.tenant_id !== ctx.tenantId || !hasLocation(ctx, thread.location_id)) return json({ error: 'Contact not found.' }, 404);
  const bots = (await listBots(thread.location_id, db)).filter((b) => b.status !== 'archived');
  if (!bots.length) return json({ error: 'No AI bot at this location.' }, 404);
  // One bot can be on per location. While none is, show what their published versions watch.
  const active = bots.filter((b) => b.status === 'active');
  const liveIds = (active.length ? active : bots).map((b) => b.live_version_id).filter((id): id is string => Boolean(id));
  let watched: string[] = [];
  if (liveIds.length) {
    const { data: versions, error: versionError } = await db.from('crm_ai_bot_versions').select('settings').in('id', liveIds);
    if (versionError) throw new Error('version lookup failed');
    watched = [...new Set((versions ?? []).flatMap((v) => watchedCalendars(v.settings)))];
  }
  return { db, ctx, thread, watched, botOn: active.length > 0 };
}

async function state(s: Scope) {
  const [gate, info] = await Promise.all([
    s.db.rpc('crm_ai_contact_gate', { p_thread: s.thread.id, p_calendar_ids: s.watched }),
    locationInfo(s.thread.location_id, s.db),
  ]);
  if (gate.error) throw new Error('gate lookup failed');
  const facts = parseContactFacts(gate.data);
  const label = gateLabel(contactGate(facts, s.watched), info.timezone);
  return {
    ...label,
    bot_on: s.botOn,
    enabled: facts.enabled,
    dnd: facts.dnd,
    enabled_at: facts.enabledAt?.toISOString() ?? null,
    enabled_by_me: Boolean(facts.enabledBy && facts.enabledBy === s.ctx.userId),
    disabled_at: facts.disabledAt?.toISOString() ?? null,
    disabled_by_me: Boolean(facts.disabledBy && facts.disabledBy === s.ctx.userId),
    watching_calendars: s.watched.length,
  };
}

async function onGET(request: Request, { params }: Params) {
  try {
    const s = await scope(request, params);
    if (s instanceof Response) return s;
    return json(await state(s));
  } catch {
    return json({ error: 'The AI bot state could not be loaded.' }, 503);
  }
}

async function onPOST(request: Request, { params }: Params) {
  try {
    const s = await scope(request, params);
    if (s instanceof Response) return s;
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return json({ error: 'Invalid request' }, 400);
    const { data, error } = await s.db.rpc('crm_ai_set_contact_bot', {
      p_tenant: s.ctx.tenantId, p_thread: s.thread.id, p_enabled: body.data.enabled, p_actor: s.ctx.userId,
    });
    if (error) throw new Error('set failed');
    if (data?.ok === false) {
      if (data.reason === 'dnd') return json({ error: 'This contact is on DND. Turn DND off before enabling the AI bot.' }, 409);
      return json({ error: 'Contact not found.' }, 404);
    }
    return json(await state(s));
  } catch {
    return json({ error: 'The AI bot could not be changed. Try again shortly.' }, 503);
  }
}

export const GET = ownerRoute(onGET, { crm: true });
export const POST = ownerRoute(onPOST, { crm: true });
