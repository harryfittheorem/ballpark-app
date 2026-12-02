import './_group.css';
import { PortalShell } from './_shared/ExtractedPortalShell';
import { PreviewRouter } from './_shared/PreviewRouter';
import {
  DashboardContent, DEMO_KPIS, DEMO_MEMBERS, DEMO_REVENUE, DEMO_PACKAGES,
} from './_shared/DashboardContent';

export function CurrentDashboard() {
  return <div className="futuristic-baseline min-h-screen">
    <PreviewRouter initialPath="/owner">
      <PortalShell role="owner" userName="Clubhouse Owner" email="owner@infinitehitting.example" locationName="Infinite Hitting · Frisco">
        <DashboardContent kpis={DEMO_KPIS} members={DEMO_MEMBERS} revenueMonthly={DEMO_REVENUE}
          packages={DEMO_PACKAGES} tenantName="Infinite Hitting" locationName="Frisco" stripeConnected />
      </PortalShell>
    </PreviewRouter>
  </div>;
}
