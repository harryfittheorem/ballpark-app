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

  // Start under the same verified owner scope. Slow secondary charts must
  // not hold up KPIs, billing alerts or the member attention queue.
  const charts = Promise.all([
    getMonthlyRevenue(supabase, tenantId, true),
    getMembershipPackages(supabase, tenantId, true),
  ]).catch(() => null);
  const [members, kpis, tenantName, locationsStripe, cookieStore] = await Promise.all([
    getOwnerMembers(supabase, tenantId, true),
    getOwnerKPIs(supabase, tenantId, true),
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
      charts={charts}
      locationName={tenantName}
      tenantName={tenantName}
      stripeBanner={stripeBanner}
    />
  );
}

export default ownerPage(OwnerDashboardPage);
