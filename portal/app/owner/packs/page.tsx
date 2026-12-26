import { ownerPage } from '@/lib/owner/scope';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { PacksContent, type PackAthleteOption } from './PacksContent';
import type { SessionPackRow } from '@/lib/sessionPacksUtils';

async function PacksPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  const [packsRes, typesRes, bookingsRes, athletesRes] = await Promise.all([
    supabase
      .from('memberships')
      .select(`
        id, kid_id, plan_name, plan_type, sessions_remaining, sessions_total, expires_at, status, amount_cents, created_at,
        kids!inner(first_name, last_name),
        families!inner(parent_first_name, parent_last_name, parent_email, parent_phone)
      `)
      .eq('tenant_id', tenantId)
      .eq('plan_type', 'otc')
      .in('status', ['active', 'pending_enrollment', 'expired', 'completed'])
      .order('created_at', { ascending: false })
      .limit(500),
    supabase
      .from('session_types')
      .select('id, name, type_category, duration_minutes, base_price_cents')
      .eq('tenant_id', tenantId)
      .eq('is_active', true),
    supabase
      .from('bookings')
      .select('kid_id, scheduled_start')
      .eq('tenant_id', tenantId)
      .eq('status', 'completed')
      .order('scheduled_start', { ascending: false })
      .limit(1000),
    supabase
      .from('kids')
      .select(`
        id, first_name, last_name, family_id,
        families!inner(parent_first_name, parent_last_name, parent_email, parent_phone, tenant_id)
      `)
      .eq('families.tenant_id', tenantId)
      .order('first_name', { ascending: true })
      .limit(1000),
  ]);

  type PackQueryRow = {
    id: string;
    kid_id: string | null;
    plan_name: string;
    plan_type: string;
    sessions_remaining: number | null;
    sessions_total: number | null;
    expires_at: string | null;
    status: string;
    amount_cents: number;
    created_at: string | null;
    kids: { first_name: string; last_name: string | null };
    families: { parent_first_name: string; parent_last_name: string | null; parent_email: string; parent_phone: string | null };
  };

  type TypeRow = { id: string; name: string; type_category: string; duration_minutes: number; base_price_cents: number };

  const lastUsedByKid: Record<string, string> = {};
  for (const b of (bookingsRes.data ?? []) as Array<{ kid_id: string | null; scheduled_start: string }>) {
    if (b.kid_id && !lastUsedByKid[b.kid_id]) {
      lastUsedByKid[b.kid_id] = b.scheduled_start;
    }
  }

  const packs: SessionPackRow[] = ((packsRes.data ?? []) as unknown as PackQueryRow[]).map(r => ({
    id: r.id,
    kidId: r.kid_id ?? null,
    planName: r.plan_name,
    kidName: [r.kids.first_name, r.kids.last_name].filter(Boolean).join(' '),
    parentName: [r.families.parent_first_name, r.families.parent_last_name].filter(Boolean).join(' '),
    parentEmail: r.families.parent_email,
    parentPhone: r.families.parent_phone ?? null,
    sessionsRemaining: r.sessions_remaining ?? 0,
    sessionsTotal: r.sessions_total ?? 0,
    purchasedAt: r.created_at ?? null,
    lastUsedAt: r.kid_id ? (lastUsedByKid[r.kid_id] ?? null) : null,
    expiresAt: r.expires_at,
    rawStatus: r.status,
    amountCents: r.amount_cents ?? 0,
  }));

  const sessionTypes = ((typesRes.data ?? []) as TypeRow[]).map(t => ({
    id: t.id, name: t.name, category: t.type_category,
    durationMinutes: t.duration_minutes, basePriceCents: t.base_price_cents,
  }));

  type AthleteQueryRow = {
    id: string;
    first_name: string;
    last_name: string | null;
    family_id: string;
    families: {
      parent_first_name: string;
      parent_last_name: string | null;
      parent_email: string;
      parent_phone: string | null;
    };
  };

  const athletes: PackAthleteOption[] = ((athletesRes.data ?? []) as unknown as AthleteQueryRow[]).map(a => ({
    kidId: a.id,
    familyId: a.family_id,
    athleteName: [a.first_name, a.last_name].filter(Boolean).join(' '),
    parentName: [a.families.parent_first_name, a.families.parent_last_name].filter(Boolean).join(' '),
    parentEmail: a.families.parent_email,
    parentPhone: a.families.parent_phone ?? null,
  }));

  const loadError = packsRes.error ? 'Unable to load session packs right now. Please retry.' : null;

  return <PacksContent packs={packs} sessionTypes={sessionTypes} athletes={athletes} tenantId={tenantId} initialError={loadError} />;
}

export default ownerPage(PacksPage);
