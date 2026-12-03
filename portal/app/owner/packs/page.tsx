import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { PacksContent } from './PacksContent';

export default async function PacksPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  const [packsRes, typesRes] = await Promise.all([
    supabase
      .from('memberships')
      .select(`
        id, plan_name, plan_type, sessions_remaining, sessions_total, expires_at, status, amount_cents,
        kids!inner(first_name, last_name),
        families!inner(parent_first_name, parent_last_name, parent_email, parent_phone)
      `)
      .eq('tenant_id', tenantId)
      .eq('plan_type', 'otc')
      .in('status', ['active', 'pending_enrollment'])
      .order('expires_at', { ascending: true })
      .limit(200),
    supabase
      .from('session_types')
      .select('id, name, type_category, duration_minutes, base_price_cents')
      .eq('tenant_id', tenantId)
      .eq('is_active', true),
  ]);

  type PackRow = {
    id: string; plan_name: string; plan_type: string;
    sessions_remaining: number | null; sessions_total: number | null;
    expires_at: string | null; status: string; amount_cents: number;
    kids: { first_name: string; last_name: string | null };
    families: { parent_first_name: string; parent_last_name: string | null; parent_email: string; parent_phone: string | null };
  };

  type TypeRow = { id: string; name: string; type_category: string; duration_minutes: number; base_price_cents: number };

  const packs = ((packsRes.data ?? []) as unknown as PackRow[]).map(r => ({
    id: r.id,
    planName: r.plan_name,
    kidName: [r.kids.first_name, r.kids.last_name].filter(Boolean).join(' '),
    parentName: [r.families.parent_first_name, r.families.parent_last_name].filter(Boolean).join(' '),
    parentEmail: r.families.parent_email,
    parentPhone: r.families.parent_phone ?? null,
    sessionsRemaining: r.sessions_remaining ?? 0,
    sessionsTotal: r.sessions_total ?? 0,
    expiresAt: r.expires_at,
    status: r.status,
    amountCents: r.amount_cents,
  }));

  const sessionTypes = ((typesRes.data ?? []) as TypeRow[]).map(t => ({
    id: t.id, name: t.name, category: t.type_category,
    durationMinutes: t.duration_minutes, basePriceCents: t.base_price_cents,
  }));

  return <PacksContent packs={packs} sessionTypes={sessionTypes} tenantId={tenantId} />;
}
