import { ownerPage } from '@/lib/owner/scope';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  getOwnerMembers,
  getOwnerKPIs,
  getMonthlyRevenue,
  getMembershipPackages,
  getLocationsStripeStatus,
} from '@/lib/supabase/ownerQueries';
import { DashboardContent } from './DashboardContent';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getRequestTenantName } from '@/lib/supabase/requestData';
import { cookies } from 'next/headers';
import { PORTAL_LOCATION_COOKIE } from '@/lib/portalLocation';
import { buildStripeBanner } from '@/lib/stripeLocationBanner';

async function OwnerDashboardPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  const [members, kpis, revenueMonthly, packages, tenantName, locationsStripe, cookieStore] = await Promise.all([
    getOwnerMembers(supabase, tenantId, true),
    getOwnerKPIs(supabase, tenantId, true),
    getMonthlyRevenue(supabase, tenantId, true),
    getMembershipPackages(supabase, tenantId, true),
    getRequestTenantName(tenantId),
    getLocationsStripeStatus(supabase, tenantId),
    cookies(),
  ]);

  // Every location's status, not just the first by name: a restricted location
  // must not hide that another location already takes card payments.
  const stripeBanner = buildStripeBanner(locationsStripe, cookieStore.get(PORTAL_LOCATION_COOKIE)?.value ?? null);

  return (
    <DashboardContent
      kpis={kpis}
      members={members}
      revenueMonthly={revenueMonthly}
      packages={packages}
      locationName={tenantName}
      tenantName={tenantName}
      stripeBanner={stripeBanner}
    />
  );
}

export default ownerPage(OwnerDashboardPage);
