import type { ReactNode } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { navigationEnabledForRole } from '@/lib/navigationFlags';
import { calendarHubEnabled } from '@/lib/calendar/flags';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getPaymentPausedCount } from '@/lib/supabase/ownerQueries';
import { getSessionHint } from '@/lib/supabase/requestAuth';
import { getRequestTenantName } from '@/lib/supabase/requestData';

export const metadata = { title: 'Owner Portal — Clubhouse by Infinite Hitting' };

function shellData(tenantId: string) {
  return Promise.all([
    getRequestTenantName(tenantId),
    getPaymentPausedCount(createServiceClient(), tenantId),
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
  const [locationName, paymentPausedCount] = await (early && hint.tenantId === tenantId ? early : shellData(tenantId));
  const fullName = user.user_metadata?.full_name;
  const userName = typeof fullName === 'string' && fullName ? fullName : user.email ?? 'Owner';
  return <PortalShell role="owner" email={user.email ?? null} userName={userName}
    locationName={locationName} paymentPausedCount={paymentPausedCount} enableGroupedNavigation={navigationEnabledForRole('owner')} calendarHub={calendarHubEnabled()}>
    <div className="owner-responsive-content" style={{ color: 'var(--ui-text)' }}>{children}</div>
  </PortalShell>;
}
