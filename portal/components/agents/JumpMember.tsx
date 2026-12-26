import { notFound } from 'next/navigation';
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { allowedRole } from '@/lib/agent/policy';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
export default async function JumpMember({ searchParams }: { searchParams: Promise<{ kid?: string }> }) {
  const ctx = await assistantContextFromCookies();
  const { kid } = await searchParams;
  if (!kid || !allowedRole(ctx, 'find_members')) notFound();
  const { data } = await createServiceClient()
    .from('kids')
    .select(
      'first_name,last_name,families!inner(tenant_id,primary_location_id,parent_first_name,parent_last_name)',
    )
    .eq('id', kid)
    .in('families.primary_location_id', ctx.effectiveLocationIds)
    .maybeSingle();
  const family = data?.families as unknown as {
    tenant_id: string;
    primary_location_id: string;
    parent_first_name: string;
    parent_last_name: string;
  };
  const site = ctx.allowedLocations.find(
    (l) => l.id === family?.primary_location_id && l.tenantId === family.tenant_id,
  );
  if (!data || !site) notFound();
  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow={site.name}
        title={[data.first_name, data.last_name].join(' ')}
        description={`Parent: ${family.parent_first_name} ${family.parent_last_name ?? ''}`}
      />
    </StaffPage>
  );
}
