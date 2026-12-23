import PortalVitals from '@/components/PortalVitals';
import '@/app/glass-dashboard.css';
import '@/app/glass-owner.css';
import { requireOwnerPageScope } from '@/lib/owner/scope';
import { runInOwnerScope } from '@/lib/owner/scopeStore';
import type { ReactNode } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { navigationEnabledForRole } from '@/lib/navigationFlags';
import { calendarHubEnabled } from '@/lib/calendar/flags';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getPaymentPausedCount } from '@/lib/supabase/ownerQueries';
import { getRequestTenantName } from '@/lib/supabase/requestData';
import { cookies } from 'next/headers';
import { pickPortalLocation, PORTAL_LOCATION_COOKIE } from '@/lib/portalLocation';
import { listPortalLocations } from '@/lib/portalLocations';

export const metadata = { title: 'Owner Portal — Clubhouse by Infinite Hitting' };

function shellData(tenantId: string) {
  const service = createServiceClient();
  return Promise.all([
    getRequestTenantName(tenantId),
    getPaymentPausedCount(service, tenantId),
    listPortalLocations(),
  ]);
}

export default async function OwnerLayout({ children }: { children: ReactNode }) {
  // Location access decides what the badge may count, so it is settled first.
  // It resolves alongside identity verification and is shared with the page.
  const scope = await requireOwnerPageScope();
  const { user, tenantId } = await requireOwnerContext();
  const [locationName, paymentPausedCount, locations] = await (scope
    ? runInOwnerScope(scope, () => shellData(tenantId))
    : shellData(tenantId));
  const selectedLocation = pickPortalLocation(locations, (await cookies()).get(PORTAL_LOCATION_COOKIE)?.value);
  const fullName = user.user_metadata?.full_name;
  const userName = typeof fullName === 'string' && fullName ? fullName : user.email ?? 'Owner';
  return <PortalShell role="owner" email={user.email ?? null} userName={userName}
    locationName={locationName} locations={locations} locationId={selectedLocation} paymentPausedCount={paymentPausedCount} enableGroupedNavigation={navigationEnabledForRole('owner')} calendarHub={calendarHubEnabled()}>
    <div className="owner-responsive-content" style={{ color: 'var(--ui-text)' }}>{process.env.REPLIT_DEPLOYMENT==='1' && <PortalVitals/>}{children}</div>
  </PortalShell>;
}
