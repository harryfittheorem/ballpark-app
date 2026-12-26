import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireStaffPosAuth } from '@/lib/pos/staffAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type PointsRuleRow = {
  id: string;
  tenant_id: string;
  rule_key: string | null;
  action: string;
  points: number;
  is_active: boolean;
  sort_order: number;
};

function toClientRule(r: PointsRuleRow) {
  return {
    id: r.id,
    ruleKey: r.rule_key,
    action: r.action,
    points: r.points,
    active: r.is_active,
  };
}

async function onGET() {
  const auth = await requireStaffPosAuth();
  if (!auth.ok) return auth.response;

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('points_rules')
    .select('id, tenant_id, rule_key, action, points, is_active, sort_order')
    .eq('tenant_id', auth.tenantId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    rules: ((data ?? []) as PointsRuleRow[]).map(toClientRule),
  });
}

async function onPOST(req: NextRequest) {
  const auth = await requireStaffPosAuth();
  if (!auth.ok) return auth.response;

  let body: { action?: string; points?: number; active?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const action = (body.action ?? '').trim();
  const points = Number(body.points);
  if (!action) {
    return NextResponse.json({ error: 'Action is required' }, { status: 400 });
  }
  if (!Number.isInteger(points) || points < 1) {
    return NextResponse.json({ error: 'Points must be a positive integer' }, { status: 400 });
  }

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('points_rules')
    .insert({
      tenant_id: auth.tenantId,
      action,
      points,
      is_active: body.active ?? true,
      sort_order: 100,
    })
    .select('id, tenant_id, rule_key, action, points, is_active, sort_order')
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Failed to create rule' }, { status: 500 });
  }

  return NextResponse.json({ rule: toClientRule(data as PointsRuleRow) }, { status: 201 });
}

async function onPATCH(req: NextRequest) {
  const auth = await requireStaffPosAuth();
  if (!auth.ok) return auth.response;

  let body: { id?: string; action?: string; points?: number; active?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const id = (body.id ?? '').trim();
  if (!id) {
    return NextResponse.json({ error: 'Rule id is required' }, { status: 400 });
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.action !== undefined) {
    const action = body.action.trim();
    if (!action) return NextResponse.json({ error: 'Action cannot be empty' }, { status: 400 });
    patch.action = action;
  }
  if (body.points !== undefined) {
    const points = Number(body.points);
    if (!Number.isInteger(points) || points < 1) {
      return NextResponse.json({ error: 'Points must be a positive integer' }, { status: 400 });
    }
    patch.points = points;
  }
  if (body.active !== undefined) {
    patch.is_active = Boolean(body.active);
  }

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('points_rules')
    .update(patch)
    .eq('id', id)
    .eq('tenant_id', auth.tenantId)
    .select('id, tenant_id, rule_key, action, points, is_active, sort_order')
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Rule not found' }, { status: 404 });
  }

  return NextResponse.json({ rule: toClientRule(data as PointsRuleRow) });
}

export const GET = ownerRoute(onGET, { tenantWide: 'write' });
export const POST = ownerRoute(onPOST, { tenantWide: 'write' });
export const PATCH = ownerRoute(onPATCH, { tenantWide: 'write' });
