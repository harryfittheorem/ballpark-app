'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { brand } from '@/lib/ownerBrandTokens';
import { KPICard, OButton, PageHeader } from '@/components/owner/ui';
import { AttentionPanel, FinancialOverview, GlanceRow, LifecycleLink, RevenueByProgram, RevenueHistory } from './DashboardWidgets';
import {
  DollarSign, Users, TrendingUp, AlertTriangle, AlertCircle,
  Download, Plus, Calendar, CheckCircle2, XCircle, CreditCard, X, Clock, Battery,
} from 'lucide-react';
import { exportCsv } from '@/lib/exportCsv';
import type { OwnerKPIs, OwnerMember, RevenueMonth, MembershipPackage } from '@/lib/supabase/ownerQueries';

type Props = {
  kpis: OwnerKPIs;
  members: OwnerMember[];
  revenueMonthly: RevenueMonth[];
  packages: MembershipPackage[];
  locationName: string;
  tenantName: string;
  stripeConnected?: boolean;
};

// ── Demo data (shown when no live DB data exists) ──────────────────────────

const DEMO_KPIS: OwnerKPIs = {
  mrr: 80400, activeMembers: 147, totalMembers: 162,
  failedPaymentsCount: 3, atRiskCount: 8,
  collectedMtd: 75800, autoPayRate: 94.7, pastDue: 1240,
  retentionRate: 91.2, sessionsToday: 20, utilizationPct: 78,
  paidToday: 4200, paidTodayCount: 14,
  newSignupsMtd: 7, newSignupsDelta: 3,
  churnedMtd: 2, churnedMrrImpact: 560,
};

const DEMO_MEMBERS: OwnerMember[] = [
  { id: 'd1', kidId: 'k1', name: 'Marcus Williams', age: '10U', parent: 'Darius Williams',  parentEmail: 'darius@example.com',   parentPhone: null, program: 'Unlimited Monthly',   planType: 'eft', status: 'active', engagementScore: 41, churnRisk: 'high',   lastSession: '28d ago', nextCharge: 'Overdue', mrr: 280, lifetime: 1680, joinedDate: 'Sep 2024', riskReason: '28 days without a session plus one failed payment. High churn probability.', cardLast4: null,   cardBrand: null,         cardExpMonth: null, cardExpYear: null },
  { id: 'd2', kidId: 'k2', name: 'Tyler Johnson',   age: '14U', parent: 'Brad Johnson',      parentEmail: 'brad@example.com',     parentPhone: null, program: 'Team Training',        planType: 'eft', status: 'active', engagementScore: 60, churnRisk: 'high',   lastSession: '23d ago', nextCharge: 'Jun 5',   mrr: 450, lifetime: 5480, joinedDate: 'Mar 2024', riskReason: '23 days since last session. Coach should call within 48 hours.',            cardLast4: '5555', cardBrand: 'Mastercard', cardExpMonth: 6,    cardExpYear: 2028 },
  { id: 'd3', kidId: 'k3', name: 'Ethan Brooks',    age: '13U', parent: 'Kevin Brooks',      parentEmail: 'kevin@example.com',    parentPhone: null, program: 'Cage Rental Monthly',  planType: 'eft', status: 'active', engagementScore: 63, churnRisk: 'medium', lastSession: '16d ago', nextCharge: 'Jun 3',   mrr: 120, lifetime: 960,  joinedDate: 'Jul 2024', riskReason: 'Attendance dropped significantly vs prior months.',                           cardLast4: '4444', cardBrand: 'Mastercard', cardExpMonth: 8,    cardExpYear: 2027 },
  { id: 'd4', kidId: 'k4', name: 'Noah Patel',      age: '11U', parent: 'Raj Patel',         parentEmail: 'raj@example.com',      parentPhone: null, program: 'Unlimited Monthly',   planType: 'eft', status: 'active', engagementScore: 55, churnRisk: 'medium', lastSession: '15d ago', nextCharge: 'Jun 8',   mrr: 280, lifetime: 2240, joinedDate: 'Jun 2024', riskReason: 'Missed last 3 scheduled sessions without notice.',                           cardLast4: '1234', cardBrand: 'Visa',       cardExpMonth: 11,   cardExpYear: 2026 },
  { id: 'd5', kidId: 'k5', name: 'Jake Martinez',   age: '12U', parent: 'Carlos Martinez',   parentEmail: 'carlos@example.com',   parentPhone: null, program: 'Unlimited Monthly',   planType: 'eft', status: 'active', engagementScore: 92, churnRisk: 'low',    lastSession: '2d ago',  nextCharge: 'Jun 1',   mrr: 280, lifetime: 3920, joinedDate: 'Jan 2025',                                                                                                    cardLast4: '4242', cardBrand: 'Visa',       cardExpMonth: 12,   cardExpYear: 2029 },
  { id: 'd6', kidId: 'k6', name: 'Ryan Chen',       age: '11U', parent: 'David Chen',        parentEmail: 'david@example.com',    parentPhone: null, program: '8-Pack Lessons',       planType: 'otc', status: 'active', engagementScore: 85, churnRisk: 'low',    lastSession: '5d ago',  nextCharge: '—',        mrr: 0,   lifetime: 1280, joinedDate: 'Feb 2025',                                                                                                    cardLast4: null,   cardBrand: null,         cardExpMonth: null, cardExpYear: null },
];

const DEMO_REVENUE: RevenueMonth[] = [
  { month: 'Nov', eft: 52000, otc: 10000, total: 62000 },
  { month: 'Dec', eft: 53000, otc: 11000, total: 64000 },
  { month: 'Jan', eft: 54000, otc: 12000, total: 66000 },
  { month: 'Feb', eft: 57000, otc: 14000, total: 71000 },
  { month: 'Mar', eft: 55000, otc: 14000, total: 69000 },
  { month: 'Apr', eft: 57000, otc: 15000, total: 72000 },
  { month: 'May', eft: 58000, otc: 16000, total: 74000 },
  { month: 'Jun', eft: 55000, otc: 16000, total: 71000 },
  { month: 'Jul', eft: 57000, otc: 16000, total: 73000 },
  { month: 'Aug', eft: 60000, otc: 16000, total: 76000 },
  { month: 'Sep', eft: 58000, otc: 16000, total: 74000 },
  { month: 'Oct', eft: 63000, otc: 17400, total: 80400 },
];

const DEMO_PACKAGES: MembershipPackage[] = [
  { name: 'Unlimited Monthly',   planType: 'eft', price: 280, activeCount: 147, mrr: 41160, pctRevenue: 51, ltv: 3368 },
  { name: 'Team Training',       planType: 'eft', price: 450, activeCount: 12,  mrr: 5400,  pctRevenue: 7,  ltv: 5480 },
  { name: 'Cage Rental Monthly', planType: 'eft', price: 120, activeCount: 31,  mrr: 3720,  pctRevenue: 5,  ltv: 1440 },
  { name: '8-Pack Lessons',      planType: 'otc', price: 320, activeCount: 42,  mrr: 13440, pctRevenue: 17, ltv: 968  },
  { name: '4-Pack Lessons',      planType: 'otc', price: 180, activeCount: 38,  mrr: 6840,  pctRevenue: 9,  ltv: 548  },
];

// ── Component ──────────────────────────────────────────────────────────────

export function DashboardContent({ kpis: rawKpis, members: rawMembers, revenueMonthly: rawRevenue, packages: rawPackages, tenantName, stripeConnected }: Props) {
  const router = useRouter();
  const [stripeBannerDismissed, setStripeBannerDismissed] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (toast) { const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }
  }, [toast]);

  const hasLiveData    = rawKpis.mrr > 0 || rawKpis.activeMembers > 0;
  const kpis = rawKpis;
  const members = rawMembers;
  const revenueMonthly = rawRevenue;
  const packages = rawPackages;

  const atRisk    = members.filter(m => m.status === 'active' && (m.churnRisk === 'high' || m.churnRisk === 'medium'));
  const atRiskMrr = atRisk.reduce((s, m) => s + m.mrr, 0);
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

      {stripeConnected === false && !stripeBannerDismissed && (
        <div style={{
          margin: '0 24px',
          padding: '12px 16px',
          borderRadius: 8,
          background: brand.warningBg,
          border: `1px solid ${brand.warning}`,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
        }}>
          <CreditCard size={16} color={brand.warning} style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, fontSize: 13, color: brand.text }}>
            <strong>Card payments are not yet enabled.</strong>
            {' '}Connect a Stripe account to allow parents to pay by card.
          </div>
          <OButton
            variant="secondary"
            size="sm"
            onClick={() => router.push('/owner/payments')}
          >
            Set Up Payments →
          </OButton>
          <button
            onClick={() => setStripeBannerDismissed(true)}
            aria-label="Dismiss"
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 4,
              display: 'flex',
              alignItems: 'center',
              color: brand.textMuted,
              flexShrink: 0,
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      <div className="gx-dashboard">
        <div className="gx-kpis">
          <KPICard label="MRR"             value={`$${totalMrr.toLocaleString()}`}       icon={DollarSign}    color="gold"
            deltaLabel={new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date())} />
          <KPICard label="Active Members"  value={kpis.activeMembers}                     icon={Users} />
          <KPICard label={`Retention · ${kpis.retentionPeriod ?? 'last completed month'}`}
            value={kpis.retentionRate === null ? 'Unavailable' : `${kpis.retentionRate}%`}
            icon={TrendingUp} color={kpis.retentionRate !== null && kpis.retentionRate >= 85 ? 'success' : 'warning'} />
          <KPICard label="At Risk"         value={atRisk.length}                          icon={AlertTriangle} color="warning" />
          <KPICard label="Failed Payments" value={kpis.failedPaymentsCount}               icon={AlertCircle}   color="danger" />
        </div>

        <div className="gx-dashboard-grid">
          <RevenueHistory revenueMonthly={revenueMonthly} totalMrr={totalMrr} />
          <AttentionPanel atRisk={atRisk} atRiskMrr={atRiskMrr} />
        </div>

        <FinancialOverview kpis={kpis} totalMrr={totalMrr} atRiskMrr={atRiskMrr} />
        <RevenueByProgram packages={packages} totalMrr={totalMrr} />

        <div className="gx-dashboard-grid gx-dashboard-grid--even">
          <section className="gx-card gx-panel" aria-labelledby="gx-glance-heading">
            <div className="gx-panelhead"><div><p className="gx-eyebrow">Today at a Glance</p><h2 id="gx-glance-heading">The day, so far.</h2></div></div>
            <GlanceRow icon={Calendar} label="Sessions Today" value={String(kpis.sessionsToday)} badge={`${kpis.utilizationPct}% util`} ok />
            <GlanceRow icon={CheckCircle2} label="Paid Today" value={`$${kpis.paidToday.toLocaleString()}`} badge={`${kpis.paidTodayCount} txns`} ok />
            <GlanceRow icon={Users} label="New Signups MTD" value={String(kpis.newSignupsMtd)} badge={`${kpis.newSignupsDelta >= 0 ? '+' : ''}${kpis.newSignupsDelta} vs last mo`} ok={kpis.newSignupsDelta >= 0} />
            <GlanceRow icon={XCircle} label="Churned MTD" value={String(kpis.churnedMtd)} badge={kpis.churnedMrrImpact > 0 ? `-$${kpis.churnedMrrImpact.toLocaleString()} MRR` : 'No churn'} ok={kpis.churnedMrrImpact === 0} />
          </section>
          <section aria-labelledby="gx-lifecycle-heading">
            <div className="gx-section-heading gx-section-heading--compact"><div><p className="gx-eyebrow">Pack Lifecycle</p><h2 id="gx-lifecycle-heading">OTC membership health</h2></div></div>
            <div className="gx-lifecycle-list">
              <LifecycleLink icon={XCircle} label="Cancellations" sub="Recent cancellations & lost MRR" href="/owner/cancellations" tone="danger" />
              <LifecycleLink icon={Clock} label="Expiring Packs" sub="Packs expiring in the next 60 days" href="/owner/expiring-packs" tone="warning" />
              <LifecycleLink icon={Battery} label="Low Balance Packs" sub="Packs running low — renewal opps" href="/owner/low-balance-packs" tone="gold" />
            </div>
          </section>
        </div>
      </div>
    </div>
    {/* Toast */}
    {toast && (
      <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 500, background: brand.dark, color: brand.gold, padding: '12px 20px', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.24)', fontSize: 13, fontWeight: 600, maxWidth: 380 }}>
        {toast}
      </div>
    )}
    </>
  );
}
