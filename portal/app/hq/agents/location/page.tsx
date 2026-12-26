import { notFound } from 'next/navigation';
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { execution } from '@/lib/agent/requestScope';
import { getOwnerKPIs, getOwnerScheduleData } from '@/lib/supabase/ownerQueries';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
export default async function Location({
  searchParams,
}: {
  searchParams: Promise<{ location_id?: string }>;
}) {
  const { location_id } = await searchParams;
  const ctx = await assistantContextFromCookies(location_id);
  if (!location_id || ctx.role !== 'hq') notFound();
  const site = ctx.allowedLocations[0];
  const [kpis, schedule] = await execution.run(
    { ctx: { ...ctx, tenantId: site.tenantId }, name: 'get_location_overview', source: 'ask_or_jump' },
    () =>
      Promise.all([
        getOwnerKPIs(createServiceClient(), site.tenantId, true),
        getOwnerScheduleData(createServiceClient(), site.tenantId),
      ]),
  );
  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow={site.tenantName}
        title={site.name}
        description={`${kpis.activeMembers} active members`}
      />
      <h2>Today’s schedule</h2>
      {schedule.bookings.map((b) => (
        <p key={b.id}>
          {b.scheduledStart} · {b.kidName}
        </p>
      ))}
    </StaffPage>
  );
}
