/**
 * GET /api/owner/enroll/catalog
 *
 * Returns the authoritative multi-offering enrollment catalog for the web
 * portal kiosk, along with any available tenant camp sessions so staff can
 * associate Camps & Clinics purchases with an existing camp session.
 *
 * Legacy GET /api/owner/membership-plans and GET /api/mobile/enroll remain
 * unchanged for backwards compatibility.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import {
  ENROLLMENT_CATALOG,
  OFFERING_TYPES,
  type CampSessionOption,
} from '@/lib/enrollmentCatalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RawCampEvent = {
  id: string;
  name: string;
  offering_category: string | null;
  location_id: string | null;
  price_cents: number | null;
  status: string;
  camp_event_days?: Array<{ starts_at: string; ends_at: string; day_number: number }> | null;
};

export async function GET(req: NextRequest) {
  const { session } = await enrollmentAuth(req);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && role !== 'super_admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const tenantId = readTenantId(session);
  if (!tenantId) return NextResponse.json({ error: 'No tenant in session' }, { status: 401 });

  let campSessions: CampSessionOption[] = [];
  try {
    const serviceClient = createServiceClient();
    const { data: campRows, error: campErr } = await serviceClient
      .from('camp_events')
      .select('id, name, offering_category, location_id, price_cents, status, camp_event_days(starts_at, ends_at, day_number)')
      .eq('tenant_id', tenantId)
      .neq('status', 'archived')
      .order('created_at', { ascending: false })
      .limit(50);

    if (!campErr && Array.isArray(campRows)) {
      campSessions = (campRows as RawCampEvent[]).map((row) => {
        const days = Array.isArray(row.camp_event_days)
          ? [...row.camp_event_days].sort((a, b) => a.day_number - b.day_number)
          : [];
        return {
          id: row.id,
          name: row.name,
          offeringCategory: row.offering_category ?? 'camp',
          locationId: row.location_id ?? null,
          startsAt: days[0]?.starts_at ?? null,
          endsAt: days[days.length - 1]?.ends_at ?? null,
          priceCents: row.price_cents ?? null,
          status: row.status,
        };
      });
    }
  } catch {
    // Non-fatal: catalog still loads even if camp_events table is unavailable
    campSessions = [];
  }

  return NextResponse.json(
    {
      offeringTypes: OFFERING_TYPES,
      offerings: ENROLLMENT_CATALOG,
      campSessions,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
