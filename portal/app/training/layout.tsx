import { requireOwnerPageScope } from '@/lib/owner/scope';
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { PortalShell } from '@/components/PortalShell';
import { navigationEnabledForRole } from '@/lib/navigationFlags';
import { calendarHubEnabled } from '@/lib/calendar/flags';
import { trainingContext } from '@/lib/training/server';
import { TrainingError } from '@/lib/training/validation';
import { TrainingCacheScope } from '@/components/training/TrainingCacheScope';

export const metadata={title:'Training Playbook · Clubhouse'};
export const dynamic='force-dynamic';
export default async function TrainingLayout({children}:{children:ReactNode}) {
  await requireOwnerPageScope();
  let ctx;
  try {ctx=await trainingContext();} catch(error) {
    if(error instanceof TrainingError)redirect('/login?reason=unauthenticated');
    throw error;
  }
  const {data:tenant}=await ctx.db.from('tenants').select('name').eq('id',ctx.tenantId).single();
  return <PortalShell role={ctx.role} email={ctx.email} locationName={tenant?.name ?? 'Training'} isStaff={ctx.isStaff} enableGroupedNavigation={navigationEnabledForRole(ctx.role)} calendarHub={calendarHubEnabled()}><TrainingCacheScope/>{children}</PortalShell>;
}
