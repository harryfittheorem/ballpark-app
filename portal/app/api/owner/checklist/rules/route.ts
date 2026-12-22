import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { requireChecklistUser, resolveLocation } from '@/lib/checklist/access';
import { effectiveRules } from '@/lib/checklist/logic';
import { loadHqRules } from '@/lib/checklist/queries';
import { checklistDb } from '@/lib/checklist/access';
import { saveHqRule, saveLocationRule, type RuleInput } from '@/lib/checklist/store';
import { checklistError } from '@/lib/checklist/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onGET() {
  try {
    await requireChecklistUser('hq');
    const rules = effectiveRules(await loadHqRules(checklistDb()), '00000000-0000-0000-0000-000000000000');
    return NextResponse.json({
      scope: 'hq',
      rules: rules.map(rule => ({ ...rule, overridden: false, locationRuleId: null })),
    });
  } catch (error) {
    return checklistError(error);
  }
}

async function onPOST(request: Request) {
  try {
    const body = await request.json().catch(() => null) as Partial<RuleInput> & { scope?: unknown; locationId?: unknown; action?: unknown } | null;
    if (!body || typeof body.sourceKey !== 'string') return NextResponse.json({ error: 'sourceKey is required.' }, { status: 400 });
    const via = body.via === 'agent' ? 'agent' : 'ui';
    const input: RuleInput = {
      sourceKey: body.sourceKey,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      priority: typeof body.priority === 'string' ? body.priority : undefined,
      section: typeof body.section === 'string' ? body.section : undefined,
      params: body.params,
      locked: typeof body.locked === 'boolean' ? body.locked : undefined,
      via,
    };
    if (body.scope === 'hq') {
      const actor = await requireChecklistUser('hq');
      const saved = await saveHqRule(actor, input);
      return NextResponse.json({ ok: true, scope: 'hq', rule: saved });
    }
    const actor = await requireChecklistUser('edit');
    const location = await resolveLocation(actor, typeof body.locationId === 'string' ? body.locationId : null);
    const saved = await saveLocationRule(actor, location, input);
    return NextResponse.json({ ok: true, scope: 'location', locationId: location.id, rule: saved });
  } catch (error) {
    return checklistError(error);
  }
}

export const GET = ownerRoute(onGET);
export const POST = ownerRoute(onPOST);
