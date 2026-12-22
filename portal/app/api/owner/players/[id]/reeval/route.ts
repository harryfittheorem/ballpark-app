import { ownerRoute } from '@/lib/owner/scope';
/**
 * POST /api/owner/players/[id]/reeval
 *
 * Staff action: log a manual re-evaluation (exit velocity & optional distance)
 * directly from the member detail screen. Stored in `public.sessions` with
 * `capture_source = 'manual'` so it carries average EV, peak EV, max distance,
 * and notes without requiring a completed booking_id.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { authenticateStaffRequest, hasAuthorizationHeader } from '@/lib/mobileStaffAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clientErr(status: number, message: string, field?: string) {
  return NextResponse.json(field ? { error: message, field } : { error: message }, { status });
}

async function onPOST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: kidId } = await params;
  if (!kidId || !/^[0-9a-f-]{36}$/i.test(kidId)) {
    return clientErr(400, 'Invalid player id');
  }

  const session = hasAuthorizationHeader(req)
    ? await authenticateStaffRequest(req)
    : (await (await createClient()).auth.getSession()).data.session;
  if (!session) return clientErr(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return clientErr(403, 'Forbidden');
  }

  const tenantId = readTenantId(session) ?? process.env.PORTAL_TENANT_ID ?? '';
  if (!tenantId) return clientErr(403, 'No tenant in token — re-authenticate');

  const body = await req.json().catch(() => ({})) as {
    recorded_on?: unknown;
    average_ev?: unknown;
    peak_ev?: unknown;
    unit?: unknown;
    source?: unknown;
    max_distance_ft?: unknown;
    notes?: unknown;
  };

  const recordedOn = typeof body.recorded_on === 'string' ? body.recorded_on.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(recordedOn)) {
    return clientErr(422, 'Enter a valid date (YYYY-MM-DD).', 'recorded_on');
  }
  const parsedDate = new Date(`${recordedOn}T12:00:00Z`);
  if (Number.isNaN(parsedDate.getTime())) {
    return clientErr(422, 'Enter a valid date.', 'recorded_on');
  }
  const todayIso = new Date().toISOString().slice(0, 10);
  if (recordedOn > todayIso) {
    return clientErr(422, 'Re-evaluation date cannot be in the future.', 'recorded_on');
  }

  const unit = body.unit === undefined || body.unit === null || body.unit === '' ? 'mph' : body.unit;
  if (unit !== 'mph' && unit !== 'km/h') {
    return clientErr(422, 'Unit must be mph or km/h.', 'unit');
  }

  const source = body.source === undefined || body.source === null || body.source === '' ? 'manual' : body.source;
  if (source !== 'manual') {
    return clientErr(422, 'Source must be manual.', 'source');
  }

  const maxVelo = unit === 'km/h' ? 320 : 200;
  const avgEv = typeof body.average_ev === 'number' ? body.average_ev : Number(body.average_ev);
  if (!Number.isFinite(avgEv) || avgEv <= 0 || avgEv > maxVelo) {
    return clientErr(422, `Average EV must be between 1 and ${maxVelo} ${unit}.`, 'average_ev');
  }

  const peakEv = typeof body.peak_ev === 'number' ? body.peak_ev : Number(body.peak_ev);
  if (!Number.isFinite(peakEv) || peakEv <= 0 || peakEv > maxVelo) {
    return clientErr(422, `Peak EV must be between 1 and ${maxVelo} ${unit}.`, 'peak_ev');
  }
  if (peakEv < avgEv) {
    return clientErr(422, 'Peak EV cannot be less than Average EV.', 'peak_ev');
  }

  const toMph = (v: number) => (unit === 'km/h' ? v / 1.60934 : v);

  let maxDistanceFt: number | null = null;
  if (body.max_distance_ft !== undefined && body.max_distance_ft !== null && body.max_distance_ft !== '') {
    const dist = typeof body.max_distance_ft === 'number'
      ? body.max_distance_ft
      : Number(body.max_distance_ft);
    if (!Number.isFinite(dist) || dist < 0 || dist > 1000) {
      return clientErr(422, 'Distance must be between 0 and 1000 ft.', 'max_distance_ft');
    }
    maxDistanceFt = Math.round(dist);
  }

  const notes = typeof body.notes === 'string' && body.notes.trim()
    ? body.notes.trim().slice(0, 500)
    : null;

  const supabase = createServiceClient();

  const { data: kid, error: kidErr } = await supabase
    .from('kids')
    .select('id, families!inner(tenant_id)')
    .eq('id', kidId)
    .eq('families.tenant_id', tenantId)
    .maybeSingle();

  if (kidErr || !kid) {
    return clientErr(404, 'Player not found or access denied');
  }

  const roundedAvg = Math.round(toMph(avgEv) * 10) / 10;
  const roundedPeak = Math.round(toMph(peakEv) * 10) / 10;

  const { data: inserted, error: insertErr } = await supabase
    .from('sessions')
    .insert({
      tenant_id: tenantId,
      kid_id: kidId,
      capture_source: 'manual',
      started_at: `${recordedOn}T12:00:00Z`,
      swing_count: 0,
      avg_exit_velocity_mph: roundedAvg,
      best_exit_velocity_mph: roundedPeak,
      max_distance_ft: maxDistanceFt,
      notes,
    })
    .select('id, started_at, avg_exit_velocity_mph, best_exit_velocity_mph, max_distance_ft, capture_source')
    .single();

  if (insertErr || !inserted) {
    return clientErr(500, `Failed to save re-evaluation: ${insertErr?.message ?? 'Unknown error'}`);
  }

  return NextResponse.json({
    ok: true,
    measurement: {
      id: inserted.id as string,
      recordedOn,
      averageEv: inserted.avg_exit_velocity_mph != null ? Number(inserted.avg_exit_velocity_mph) : roundedAvg,
      peakEv: inserted.best_exit_velocity_mph != null ? Number(inserted.best_exit_velocity_mph) : roundedPeak,
      avgDistanceFt: inserted.max_distance_ft != null ? Number(inserted.max_distance_ft) : maxDistanceFt,
      unit: 'mph',
      source: 'manual',
    },
  });
}

export const POST = ownerRoute(onPOST, { ids: { id: 'kid' } });
