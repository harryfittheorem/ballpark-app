import type { ReactNode } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { navigationEnabledForRole } from '@/lib/navigationFlags';
import { calendarHubEnabled } from '@/lib/calendar/flags';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getPaymentPausedCount } from '@/lib/supabase/ownerQueries';
import { getSessionHint } from '@/lib/supabase/requestAuth';
import { getRequestTenantName } from '@/lib/supabase/requestData';
import { cookies } from 'next/headers';
import { pickPortalLocation, PORTAL_LOCATION_COOKIE } from '@/lib/portalLocation';
import { fetchActiveTenantLocations } from '@/lib/portalLocations';

export const metadata = { title: 'Owner Portal — Clubhouse by Infinite Hitting' };

function shellData(tenantId: string) {
  const service = createServiceClient();
  return Promise.all([
    getRequestTenantName(tenantId),
    getPaymentPausedCount(service, tenantId),
    fetchActiveTenantLocations(service, tenantId).catch(() => []),
  ]);
}

export default async function OwnerLayout({ children }: { children: ReactNode }) {
  // Start the shell reads alongside identity verification, keyed by the
  // session's tenant claim. Nothing is rendered from them unless the verified
  // owner context below resolves to the same tenant; otherwise they are
  // discarded and the verified tenant is read instead.
  const hint = await getSessionHint();
  const early = hint.tenantId ? shellData(hint.tenantId) : null;
  early?.catch(() => {});
  const { user, tenantId } = await requireOwnerContext();
  const [locationName, paymentPausedCount, locations] = await (early && hint.tenantId === tenantId ? early : shellData(tenantId));
  const selectedLocation = pickPortalLocation(locations, (await cookies()).get(PORTAL_LOCATION_COOKIE)?.value);
  const fullName = user.user_metadata?.full_name;
  const userName = typeof fullName === 'string' && fullName ? fullName : user.email ?? 'Owner';
  return <PortalShell role="owner" email={user.email ?? null} userName={userName}
    locationName={locationName} locations={locations} locationId={selectedLocation} paymentPausedCount={paymentPausedCount} enableGroupedNavigation={navigationEnabledForRole('owner')} calendarHub={calendarHubEnabled()}>
    <div className="owner-responsive-content" style={{ color: 'var(--ui-text)' }}>{children}</div>
  </PortalShell>;
}
