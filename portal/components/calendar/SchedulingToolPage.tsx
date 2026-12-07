'use client';

import { useRouter } from 'next/navigation';
import { StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import { CapacitySettings } from '@/app/owner/schedule/CapacitySettings';
import { ResourceSettings } from '@/app/owner/schedule/ResourceSettings';

export function SchedulingToolPage({ tool, roleBase }: {
  tool: 'cages' | 'capacity';
  roleBase: '/owner' | '/admin';
}) {
  const router = useRouter();
  const back = `${roleBase}/settings`;
  const title = tool === 'cages' ? 'Cages' : 'Capacity';
  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Settings"
        title={title}
        description={tool === 'cages' ? 'Location resources used by scheduling.' : 'Booking limits for this location.'}
        back={{ href: back, label: 'Settings' }}
      />
      {tool === 'cages'
        ? <ResourceSettings onClose={() => router.push(back)} onChanged={() => undefined} />
        : <CapacitySettings onClose={() => router.push(back)} onSaved={() => router.push(back)} />}
    </StaffPage>
  );
}
