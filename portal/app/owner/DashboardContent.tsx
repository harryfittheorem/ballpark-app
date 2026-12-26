'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { FlashToast, KPICard, Notice, OButton, PageHeader } from '@/components/owner/ui';
import { AttentionPanel, FinancialOverview, GlanceRow, LifecycleLink, RevenueByProgram, RevenueHistory } from './DashboardWidgets';
import {
  DollarSign, Users, TrendingUp, AlertTriangle, AlertCircle,
  Download, Plus, Calendar, CheckCircle2, XCircle, CreditCard, Clock, Battery,
} from 'lucide-react';
import { exportCsv } from '@/lib/exportCsv';
import type { OwnerKPIs, OwnerMember, RevenueMonth, MembershipPackage } from '@/lib/supabase/ownerQueries';
import { getRecurringMemberMrr } from '@/lib/memberDirectoryUtils';
import { stripeStatusLabel, type StripeBanner } from '@/lib/stripeLocationBanner';

type Props = {
  kpis: OwnerKPIs;
  members: OwnerMember[];
  charts: Promise<[RevenueMonth[], MembershipPackage[]] | null>;
  locationName: string;
  tenantName: string;
  stripeBanner?: StripeBanner | null;
};

// ── Component ──────────────────────────────────────────────────────────────

export function DashboardContent({ kpis: rawKpis, members: rawMembers, charts, tenantName, stripeBanner }: Props) {
  const router = useRouter();
  const [stripeBannerDismissed, setStripeBannerDismissed] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (toast) { const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }
  }, [toast]);

  const kpis = rawKpis;
  const members = rawMembers;


  // Same rule as kpis.atRiskCount and the retention follow-up list.
  const atRisk    = members.filter(m => m.atRisk === true);
  // getOwnerMembers already reports paused, cancelled and pending rows at $0 MRR;
  // active at-risk rows have status 'at-risk', so do not filter on 'active'.
  const atRiskMrr = atRisk.reduce((s, m) => s + getRecurringMemberMrr(m), 0);
  const totalMrr  = kpis.mrr;
  const facilityMonth = new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date()).toUpperCase();

  return (
    <>
    <div>
      <PageHeader
        title="Dashboard"
        breadcrumb={`FACILITY OVERVIEW / ${facilityMonth}`}
        subtitle={`${tenantName} · ${kpis.activeMembers} active members`}
        actions={
          <>
            <OButton variant="secondary" icon={Download} onClick={() => {
              exportCsv(`members-${new Date().toISOString().slice(0, 10)}.csv`,
                members as unknown as Record<string, unknown>[],
                [
                  { label: 'Name', key: 'name' }, { label: 'Age', key: 'age' },
                  { label: 'Parent', key: 'parent' }, { label: 'Program', key: 'program' },
                  { label: 'Status', key: 'status' }, { label: 'MRR', key: 'mrr' },
                  { label: 'Lifetime', key: 'lifetime' }, { label: 'Joined', key: 'joinedDate' },
                ]);
              setToast(`Exported ${members.length} members as CSV`);
            }}>Export</OButton>
            <OButton variant="gold" icon={Plus} onClick={() => router.push('/owner/members')}>New Member</OButton>
          </>
        }
      />

      {stripeBanner && !stripeBannerDismissed && (
        <div style={{ margin: '0 24px' }}>
          <Notice tone="warning" title={stripeBanner.title} onDismiss={() => setStripeBannerDismissed(true)} style={{ alignItems: 'center', marginBottom: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'space-between' }}>
              <span>
                {stripeBanner.connected.length > 0 && <>Connected: {stripeBanner.connected.join(', ')}. </>}
                Needs attention: {stripeBanner.notReady.map(l => `${l.name} (${stripeStatusLabel(l.status)})`).join(', ')}.
                {stripeBanner.selected && <> The location in use, {stripeBanner.selected.name}, {stripeBanner.selected.connected ? 'takes card payments' : 'cannot take card payments yet'}.</>}
              </span>
              <OButton variant="secondary" size="sm" icon={CreditCard} onClick={() => router.push('/owner/payments')}>Set Up Payments →</OButton>
            </span>
          </Notice>
        </div>
      )}

      <div className="gx-dashboard">
        <FinancialOverview kpis={kpis} />

        <div className="gx-dashboard-grid gx-dashboard-grid--even">
          <AttentionPanel atRisk={atRisk} atRiskMrr={atRiskMrr} />
          <section aria-labelledby="gx-lifecycle-heading">
            <div className="gx-section-heading gx-section-heading--compact"><div><p className="gx-eyebrow">Retention &amp; Pack Alerts</p><h2 id="gx-lifecycle-heading">Follow the next signal.</h2></div></div>
            <div className="gx-lifecycle-list">
              <LifecycleLink icon={TrendingUp} label="Retention" sub={kpis.retentionRate === null
                ? `Unavailable · ${kpis.retentionPeriod ?? 'last completed month'}`
                : `${kpis.retentionRate}% · ${kpis.retentionPeriod ?? 'last completed month'}`} href="/owner/retention" tone="gold" />
              <LifecycleLink icon={XCircle} label="Cancellations" sub="Recent cancellations & lost MRR" href="/owner/cancellations" tone="danger" />
              <LifecycleLink icon={Clock} label="Expiring Packs" sub="Packs expiring in the next 60 days" href="/owner/expiring-packs" tone="warning" />
              <LifecycleLink icon={Battery} label="Low Balance Packs" sub="Packs running low — renewal opps" href="/owner/low-balance-packs" tone="gold" />
            </div>
          </section>
        </div>

        <section className="gx-card gx-panel" aria-labelledby="gx-glance-heading">
          <div className="gx-panelhead"><div><p className="gx-eyebrow">Today at a Glance</p><h2 id="gx-glance-heading">The day, so far.</h2></div></div>
          <GlanceRow icon={Calendar} label="Sessions Today" value={String(kpis.sessionsToday)} badge={`${kpis.sessionsToday} booked`} ok href="/owner/calendar" />
          <GlanceRow icon={CheckCircle2} label="Collected Today" value={`$${kpis.paidToday.toLocaleString()}`} badge={`${kpis.paidTodayCount} txns`} ok href="/owner/billing?range=today#transaction-history" />
        </section>

        <section className="gx-card gx-panel" aria-labelledby="gx-shortcuts-heading" style={{ marginTop: 24 }}>
          <div className="gx-panelhead">
            <div><p className="gx-eyebrow">Quick Access</p><h2 id="gx-shortcuts-heading">Useful shortcuts.</h2></div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <OButton variant="secondary" icon={Calendar} onClick={() => router.push('/owner/schedule')}>Schedule</OButton>
            <OButton variant="secondary" icon={Users} onClick={() => router.push('/owner/members')}>Members</OButton>
            <OButton variant="secondary" icon={CreditCard} onClick={() => router.push('/owner/payments')}>Payments</OButton>
            <OButton variant="secondary" icon={DollarSign} onClick={() => router.push('/owner/revenue-reports')}>Revenue reports</OButton>
          </div>
        </section>

        <div className="gx-kpis" style={{ marginTop: 34 }}>
          <KPICard label="MRR" value={`$${totalMrr.toLocaleString()}`} icon={DollarSign} color="gold"
            deltaLabel={new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date())}
            href="/owner/revenue-reports" />
          <KPICard label="Active Members" value={kpis.activeMembers} icon={Users} href="/owner/members?filter=active" />
          <KPICard label={`Retention · ${kpis.retentionPeriod ?? 'last completed month'}`}
            value={kpis.retentionRate === null ? 'Unavailable' : `${kpis.retentionRate}%`}
            icon={TrendingUp} color={kpis.retentionRate !== null && kpis.retentionRate >= 85 ? 'success' : 'warning'}
            href="/owner/retention" />
          <KPICard label="At Risk" value={atRisk.length} icon={AlertTriangle} color="warning" href="/owner/at-risk" />
          <KPICard label="Failed Payments · 30d" value={kpis.failedPaymentsCount} icon={AlertCircle} color="danger" href="/owner/failed-payments" />
          <KPICard label="New Signups MTD" value={kpis.newSignupsMtd} icon={Users}
            deltaLabel={`${kpis.newSignupsDelta >= 0 ? '+' : ''}${kpis.newSignupsDelta} vs last month`}
            href="/owner/members?filter=new-mtd" />
          <KPICard label="Churned MTD" value={kpis.churnedMtd} icon={XCircle} color={kpis.churnedMtd > 0 ? 'warning' : undefined}
            deltaLabel={kpis.churnedMrrImpact > 0 ? `−$${kpis.churnedMrrImpact.toLocaleString()} MRR` : 'No churn'}
            href="/owner/cancellations?preset=mtd" />
        </div>

        <React.Suspense fallback={<div className="gx-card gx-panel" role="status">Loading revenue history…</div>}>
          <RevenuePanels charts={charts} totalMrr={totalMrr} />
        </React.Suspense>
      </div>
    </div>
    <FlashToast message={toast} tone="success" onDismiss={() => setToast(null)} />
    </>
  );
}

function RevenuePanels({charts,totalMrr}: Pick<Props,'charts'> & {totalMrr:number}) {
  const data = React.use(charts);
  if (!data) return <p role="alert">Revenue panels could not load. Nothing changed. Refresh the page to retry.</p>;
  return <>
    <RevenueHistory revenueMonthly={data[0]} totalMrr={totalMrr} />
    <RevenueByProgram packages={data[1]} totalMrr={totalMrr} />
  </>;
}
