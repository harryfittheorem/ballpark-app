import { ownerPage } from '@/lib/owner/scope';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getTodayAtAGlanceData, getOwnerNotifications } from '@/lib/supabase/ownerQueries';
import { TodayDashboardContent } from './TodayDashboardContent';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { getRequestTenantName } from '@/lib/supabase/requestData';

export const metadata = {
  title: 'Today — Clubhouse by Infinite Hitting',
};

async function TodayDashboardPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  const [data, tenantName, notifications] = await Promise.all([
    getTodayAtAGlanceData(supabase, tenantId),
    getRequestTenantName(tenantId),
    getOwnerNotifications(supabase, tenantId),
  ]);

  return <TodayDashboardContent data={data} tenantName={tenantName} notifications={notifications} />;
}

export default ownerPage(TodayDashboardPage);
