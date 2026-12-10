'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { KPICard, OButton, PageHeader, SectionHeader, OCard, OTable, DonutChart, Chip, FlashToast } from '@/components/owner/ui';
import type { TableColumn } from '@/components/owner/ui';
import { DollarSign, CheckCircle2, Activity, AlertCircle, Download, FileText, TrendingUp, ShoppingBag } from 'lucide-react';
import type { BillingData, RecentTransaction, MembershipPackage } from '@/lib/supabase/ownerQueries';
import { exportCsv } from '@/lib/exportCsv';
import { PlayerLink } from '@/components/owner/PlayerLink';
import { BillingSafetyPanel } from './BillingSafetyPanel';

type Props = { data: BillingData };

// ── Helpers ────────────────────────────────────────────────────────────────

function formatFetchedAt(iso: string): string {
  const d = new Date(iso);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${months[d.getMonth()]} ${d.getDate()} at ${hour12}:${m} ${ampm}`;
}

// ── Demo data ──────────────────────────────────────────────────────────────

const DEMO_PACKAGES: MembershipPackage[] = [
  { name: 'Unlimited Monthly',   planType: 'eft', price: 280, activeCount: 147, mrr: 41160, pctRevenue: 51, ltv: 3368 },
  { name: 'Team Training',       planType: 'eft', price: 450, activeCount: 12,  mrr: 5400,  pctRevenue: 7,  ltv: 5480 },
  { name: 'Cage Rental Monthly', planType: 'eft', price: 120, activeCount: 31,  mrr: 3720,  pctRevenue: 5,  ltv: 1440 },
  { name: '8-Pack Lessons',      planType: 'otc', price: 320, activeCount: 42,  mrr: 13440, pctRevenue: 17, ltv: 968  },
  { name: '4-Pack Lessons',      planType: 'otc', price: 180, activeCount: 38,  mrr: 6840,  pctRevenue: 9,  ltv: 548  },
];

const DEMO_TRANSACTIONS: RecentTransaction[] = [
  { id: 't01', date: 'May 12, 2026', member: 'Jake Martinez',   package: 'Unlimited Monthly',   amount: 280, method: 'EFT',  status: 'paid'   },
  { id: 't02', date: 'May 12, 2026', member: 'Aiden Torres',    package: 'Team Training',        amount: 450, method: 'EFT',  status: 'paid'   },
  { id: 't03', date: 'May 12, 2026', member: 'Caleb Nguyen',    package: 'Unlimited Monthly',   amount: 280, method: 'EFT',  status: 'paid'   },
  { id: 't04', date: 'May 11, 2026', member: 'Marcus Williams', package: 'Unlimited Monthly',   amount: 280, method: 'EFT',  status: 'failed' },
  { id: 't05', date: 'May 11, 2026', member: 'Jaxon Rivera',    package: 'Cage Rental Monthly',  amount: 120, method: 'EFT',  status: 'paid'   },
  { id: 't06', date: 'May 11, 2026', member: 'Ryan Chen',       package: '8-Pack Lessons',       amount: 320, method: 'CARD', status: 'paid'   },
  { id: 't07', date: 'May 10, 2026', member: 'Ethan Brooks',    package: 'Cage Rental Monthly',  amount: 120, method: 'EFT',  status: 'paid'   },
  { id: 't08', date: 'May 10, 2026', member: 'Zane Harris',     package: 'Unlimited Monthly',   amount: 280, method: 'EFT',  status: 'paid'   },
  { id: 't09', date: 'May 10, 2026', member: 'Owen Murphy',     package: 'Team Training',        amount: 450, method: 'EFT',  status: 'failed' },
  { id: 't10', date: 'May 9, 2026',  member: 'Noah Patel',      package: 'Unlimited Monthly',   amount: 280, method: 'EFT',  status: 'paid'   },
];

const txColumns: TableColumn<RecentTransaction & Record<string, unknown>>[] = [
  { label: 'Date',    key: 'date' },
  {
    label: 'Member',
    key: 'member',
    render: (r) =>
      r.kidId || r.membershipId ? (
        <PlayerLink name={r.member} reference={r} section="payment-history" />
      ) : (
        <span style={{ fontWeight: 600 }}>{r.member as string}</span>
      ),
  },
  {
    label: 'Package',
    key: 'package',
    render: (r) => {
      const cat = r.revenueCategory as string | undefined;
      const isRetail = Boolean(r.posOrderId) || (cat != null && cat !== 'membership');
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {isRetail && (
            <Chip color="gold">{(cat ?? 'retail').toUpperCase().replace('_', '-')}</Chip>
          )}
          <span>{r.package as string}</span>
        </span>
      );
    },
  },
  { label: 'Amount',  key: 'amount',  align: 'right', render: (r) => <span style={{ fontFamily: fonts.mono, fontWeight: 700 }}>${(r.amount as number).toLocaleString()}</span> },
  { label: 'Method',  key: 'method' },
  { label: 'Status',  key: 'status',  render: (r) => <Chip color={r.status === 'paid' ? 'success' : r.status === 'refunded' ? 'warning' : 'danger'}>{r.status as string}</Chip> },
];

// ── Component ──────────────────────────────────────────────────────────────

export function BillingContent({ data }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [toast, setToast] = useState<string | null>(null);
  const [txRange, setTxRange] = useState<'all' | 'today' | 'mtd'>(() => {
    const r = searchParams.get('range');
    return r === 'today' || r === 'mtd' ? r : 'all';
  });
  const [txStatus, setTxStatus] = useState<'all' | 'paid' | 'failed'>(() => {
    const s = searchParams.get('status');
    return s === 'paid' || s === 'failed' ? s : 'all';
  });
  const [txMethod, setTxMethod] = useState<'all' | 'EFT'>(() => {
    return searchParams.get('method')?.toUpperCase() === 'EFT' ? 'EFT' : 'all';
  });

  useEffect(() => {
    const r = searchParams.get('range');
    const s = searchParams.get('status');
    const m = searchParams.get('method');
    if (r === 'today' || r === 'mtd') setTxRange(r);
    if (s === 'paid' || s === 'failed') setTxStatus(s);
    if (m?.toUpperCase() === 'EFT') setTxMethod('EFT');
  }, [searchParams]);

  useEffect(() => {
    if (toast) { const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); }
  }, [toast]);

  const hasLiveData = data.kpis.mrr > 0 || data.packages.length > 0 || data.recentTransactions.length > 0;

  const packages = data.packages;
  const allTransactions = data.recentTransactions;
  const now = new Date();
  const recentTransactions = allTransactions.filter(tx => {
    if (txStatus !== 'all' && tx.status !== txStatus) return false;
    if (txMethod === 'EFT' && !tx.method.toUpperCase().includes('EFT')) return false;
    if (txRange !== 'all') {
      const txDate = new Date(tx.createdAt ?? tx.date);
      if (Number.isNaN(txDate.getTime())) return false;
      if (txRange === 'today') {
        if (
          txDate.getFullYear() !== now.getFullYear() ||
          txDate.getMonth() !== now.getMonth() ||
          txDate.getDate() !== now.getDate()
        ) return false;
      } else if (txRange === 'mtd') {
        if (txDate.getFullYear() !== now.getFullYear() || txDate.getMonth() !== now.getMonth()) return false;
      }
    }
    return true;
  });
  const [txPageSize, setTxPageSize] = useState<10 | 20 | 50>(10);
  const [txPage, setTxPage] = useState(0);
  const txPageCount = Math.ceil(recentTransactions.length / txPageSize);
  const pagedTransactions = recentTransactions.slice(txPage * txPageSize, (txPage + 1) * txPageSize);
  const scrollToTransactions = () => {
    document.getElementById('transaction-history')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const paidCount = data.paidCount;
  const failedCount = data.failedCount;
  const kpis = data.kpis;

  const totalMrr       = packages.reduce((s, p) => s + p.mrr, 0) || kpis.mrr;
  const totalAttempted = paidCount + failedCount;
  const successRate    = totalAttempted > 0 ? Math.round((paidCount / totalAttempted) * 100) : 100;

  const handleExport = () => {
    exportCsv(`billing-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
      recentTransactions as unknown as Record<string, unknown>[],
      [
        { label: 'Date',    key: 'date' },
        { label: 'Member',  key: 'member' },
        { label: 'Package', key: 'package' },
        { label: 'Amount',  key: 'amount' },
        { label: 'Method',  key: 'method' },
        { label: 'Status',  key: 'status' },
      ],
    );
    setToast(`Exported ${recentTransactions.length} transactions as CSV`);
  };

  const handleGenerateStatement = () => {
    const rows = [
      { label: 'MRR',             value: `$${kpis.mrr.toLocaleString()}` },
      { label: 'Collected (MTD)', value: `$${kpis.collectedMtd.toLocaleString()}` },
      { label: 'Auto-Pay Rate',   value: `${kpis.autoPayRate}%` },
      { label: 'Past Due',        value: `$${kpis.pastDue.toLocaleString()}` },
      { label: 'Active Members',  value: String(kpis.activeMembers) },
      { label: 'Success Rate',    value: totalAttempted > 0 ? `${successRate}%` : 'Unavailable — no payment attempts recorded' },
      { label: 'Failed Payments', value: String(kpis.failedPaymentsCount) },
    ] as { label: string; value: string }[];

    exportCsv(`billing-statement-${new Date().toISOString().slice(0, 10)}.csv`,
      rows as unknown as Record<string, unknown>[],
      [{ label: 'Metric', key: 'label' }, { label: 'Value', key: 'value' }],
    );
    setToast('Statement downloaded as CSV');
  };

  return (
    <div>
      <PageHeader
        title="Billing Overview"
        subtitle="Revenue, auto-collect health, and payment status"
        actions={
          <>
            <OButton variant="secondary" icon={ShoppingBag} onClick={() => router.push('/owner/pos')}>Quick Sale (POS)</OButton>
            <OButton variant="secondary" icon={Download} onClick={handleExport}>Export</OButton>
            <OButton variant="gold" icon={FileText} onClick={handleGenerateStatement}>Generate Statement</OButton>
          </>
        }
      />

      <div style={{ padding: 24 }}>
        <BillingSafetyPanel />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 16, marginBottom: 24 }}>
          <KPICard label="MRR"                  value={`$${kpis.mrr.toLocaleString()}`}             icon={DollarSign}   color="gold"    href="/owner/revenue-reports" />
          <KPICard label="Annual Projection"    value={`$${(kpis.mrr * 12).toLocaleString()}`}       icon={TrendingUp}   color="gold"    href="/owner/revenue-reports" />
          <KPICard
            label="Collected (MTD)"
            value={`$${kpis.collectedMtd.toLocaleString()}`}
            icon={CheckCircle2}
            color="success"
            active={txRange === 'mtd' && txStatus === 'paid'}
            onClick={() => { setTxRange('mtd'); setTxStatus('paid'); setTxMethod('all'); setTxPage(0); scrollToTransactions(); }}
          />
          <KPICard
            label="Auto-Pay Rate"
            value={`${kpis.autoPayRate}%`}
            icon={Activity}
            color="success"
            active={txMethod === 'EFT'}
            onClick={() => { setTxRange('all'); setTxStatus('all'); setTxMethod('EFT'); setTxPage(0); scrollToTransactions(); }}
          />
          <KPICard label="Past Due"             value={`$${kpis.pastDue.toLocaleString()}`}           icon={AlertCircle}  color="danger"  href="/owner/failed-payments" />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 20 }}>
          {/* Package breakdown */}
          <div>
            <SectionHeader title="Revenue by Package" subtitle="Monthly recurring revenue breakdown" />
            <OCard>
              {packages.map((p, i) => (
                <div key={i} style={{ padding: '12px 0', borderBottom: i < packages.length - 1 ? `1px solid ${brand.border}` : 'none' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{p.name}</div>
                      <div style={{ fontSize: 11, color: brand.textMuted, marginTop: 2 }}>{p.activeCount} active · ${p.price}/mo · LTV ${p.ltv.toLocaleString()}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 15, fontWeight: 700, fontFamily: fonts.display }}>${p.mrr.toLocaleString()}</div>
                      <div style={{ fontSize: 11, color: brand.textMuted, fontWeight: 600 }}>{p.pctRevenue}%</div>
                    </div>
                  </div>
                  <div style={{ height: 4, background: brand.border, borderRadius: 2, overflow: 'hidden' }}>
                    <div className="gx-grow-x" style={{ width: `${p.pctRevenue}%`, height: '100%', background: brand.goldDeep }} />
                  </div>
                </div>
              ))}
            </OCard>
          </div>

          {/* Auto-collect + MRR summary */}
          <div>
            <SectionHeader title="Auto-Collect Health" />
            <OCard>
              <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginBottom: 16 }}>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {totalAttempted > 0 && <DonutChart data={[
                    { value: Math.max(paidCount, 1), color: brand.success },
                    { value: Math.max(failedCount, 0.01), color: brand.danger },
                  ]} size={120} />}
                  <div style={{ position: totalAttempted > 0 ? 'absolute' : 'relative', textAlign: 'center' }}>
                    <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.display, color: totalAttempted > 0 ? brand.success : brand.textMuted }}>{totalAttempted > 0 ? `${successRate}%` : 'Unavailable'}</div>
                    <div style={{ fontSize: 11, color: brand.textMuted, fontWeight: 700, letterSpacing: 0.5 }}>{totalAttempted > 0 ? 'SUCCESS' : 'No payment attempts recorded'}</div>
                  </div>
                </div>
                <div style={{ flex: 1 }}>
                  {[
                    { color: brand.success, label: 'Charged successfully', value: paidCount },
                    { color: brand.danger,  label: 'Failed',               value: failedCount },
                  ].map((row, i) => (
                    <div key={i} style={{ padding: '8px 0', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div style={{ width: 8, height: 8, borderRadius: 4, background: row.color }} />
                      <div style={{ fontSize: 12, flex: 1 }}>{row.label}</div>
                      <div style={{ fontSize: 13, fontWeight: 700, fontFamily: fonts.mono }}>{row.value}</div>
                    </div>
                  ))}
                </div>
              </div>
              {kpis.failedPaymentsCount > 0 && (
                <OButton
                  variant="secondary" size="sm" icon={AlertCircle}
                  onClick={() => router.push('/owner/failed-payments')}
                  style={{ width: '100%', justifyContent: 'center' }}
                >
                  Review {kpis.failedPaymentsCount} Failed Payment{kpis.failedPaymentsCount !== 1 ? 's' : ''} →
                </OButton>
              )}
            </OCard>

            <div style={{ marginTop: 20 }}>
              <SectionHeader title="MRR Summary" />
              <OCard>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
                  <div>
                    <div style={{ fontSize: 26, fontWeight: 700, fontFamily: fonts.display }}>${totalMrr.toLocaleString()}</div>
                    <div style={{ fontSize: 11, color: brand.textMuted }}>Active monthly recurring revenue</div>
                  </div>
                  <Chip color="success">LIVE</Chip>
                </div>
                <div style={{ padding: 12, background: brand.surfaceAlt, borderRadius: 8 }}>
                  {([
                    { label: 'Collected (MTD)', value: `$${kpis.collectedMtd.toLocaleString()}`, color: brand.success },
                    { label: 'Past due',         value: `$${kpis.pastDue.toLocaleString()}`,      color: kpis.pastDue > 0 ? brand.danger : undefined },
                    { label: 'Active members',   value: String(kpis.activeMembers),              color: undefined },
                  ] as Array<{ label: string; value: string; color?: string }>).map((row, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, padding: '4px 0' }}>
                      <span style={{ color: brand.textMuted }}>{row.label}</span>
                      <span style={{ fontWeight: 700, fontFamily: fonts.mono, color: row.color }}>{row.value}</span>
                    </div>
                  ))}
                </div>
              </OCard>
            </div>
          </div>
        </div>

        <section id="transaction-history">
        <SectionHeader
          title="Recent Transactions"
          subtitle={data.fetchedAt ? `Refreshed ${formatFetchedAt(data.fetchedAt)}` : undefined}
          action={<OButton variant="ghost" size="sm" onClick={() => router.push('/owner/revenue-reports')}>All transactions →</OButton>}
        />
        {/* Transaction filters & rows-per-page selector */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, color: brand.textMuted, fontWeight: 600 }}>Filter:</span>
          {([
            { id: 'all', label: 'All Dates' },
            { id: 'today', label: 'Today' },
            { id: 'mtd', label: 'This Month (MTD)' },
          ] as const).map(opt => (
            <button key={opt.id} type="button" onClick={() => { setTxRange(opt.id); setTxPage(0); }} style={{
              padding: '3px 10px', borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: 'pointer',
              background: txRange === opt.id ? brand.goldDeep : brand.surface,
              color: txRange === opt.id ? brand.white : brand.text,
              border: `1px solid ${txRange === opt.id ? brand.goldDeep : brand.border}`,
            }}>{opt.label}</button>
          ))}
          {txStatus !== 'all' && (
            <button type="button" onClick={() => { setTxStatus('all'); setTxPage(0); }} style={{
              padding: '3px 10px', borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: 'pointer',
              background: brand.dark, color: brand.gold, border: `1px solid ${brand.goldDeep}`,
            }}>Status: {txStatus} ×</button>
          )}
          {txMethod !== 'all' && (
            <button type="button" onClick={() => { setTxMethod('all'); setTxPage(0); }} style={{
              padding: '3px 10px', borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: 'pointer',
              background: brand.dark, color: brand.gold, border: `1px solid ${brand.goldDeep}`,
            }}>Method: {txMethod} ×</button>
          )}
          {(txRange !== 'all' || txStatus !== 'all' || txMethod !== 'all') && (
            <button type="button" onClick={() => { setTxRange('all'); setTxStatus('all'); setTxMethod('all'); setTxPage(0); }} style={{
              padding: '3px 8px', borderRadius: 5, fontSize: 11, fontWeight: 600, cursor: 'pointer',
              background: 'transparent', color: brand.textMuted, border: `1px solid ${brand.border}`,
            }}>Reset</button>
          )}
          <span style={{ fontSize: 11, color: brand.textMuted, fontWeight: 600, marginLeft: 8 }}>Rows:</span>
          {([10, 20, 50] as const).map(n => (
            <button key={n} type="button" onClick={() => { setTxPageSize(n); setTxPage(0); }} style={{
              padding: '3px 10px', borderRadius: 5, fontSize: 11, fontWeight: 700, cursor: 'pointer',
              background: txPageSize === n ? brand.goldDeep : brand.surface,
              color: txPageSize === n ? brand.white : brand.text,
              border: `1px solid ${txPageSize === n ? brand.goldDeep : brand.border}`,
            }}>{n}</button>
          ))}
          <span style={{ fontSize: 11, color: brand.textMuted, marginLeft: 'auto' }}>
            {recentTransactions.length} {recentTransactions.length === 1 ? 'transaction' : 'transactions'}
          </span>
        </div>
        <OTable
          columns={txColumns as TableColumn<Record<string, unknown>>[]}
          rows={pagedTransactions as unknown as Record<string, unknown>[]}
        />
        {recentTransactions.length === 0 && <p role="status">No recorded transactions. Live payments will appear here when available.</p>}
        {/* Pagination controls */}
        {txPageCount > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12 }}>
            <button type="button" disabled={txPage === 0} onClick={() => setTxPage(p => p - 1)} style={{ padding: '4px 12px', borderRadius: 5, fontSize: 12, fontWeight: 600, cursor: txPage === 0 ? 'not-allowed' : 'pointer', border: `1px solid ${brand.border}`, background: brand.surface, color: txPage === 0 ? brand.textMuted : brand.text, opacity: txPage === 0 ? 0.5 : 1 }}>← Prev</button>
            <span style={{ fontSize: 11, color: brand.textMuted, fontWeight: 600 }}>Page {txPage + 1} of {txPageCount}</span>
            <button type="button" disabled={txPage >= txPageCount - 1} onClick={() => setTxPage(p => p + 1)} style={{ padding: '4px 12px', borderRadius: 5, fontSize: 12, fontWeight: 600, cursor: txPage >= txPageCount - 1 ? 'not-allowed' : 'pointer', border: `1px solid ${brand.border}`, background: brand.surface, color: txPage >= txPageCount - 1 ? brand.textMuted : brand.text, opacity: txPage >= txPageCount - 1 ? 0.5 : 1 }}>Next →</button>
          </div>
        )}
        </section>
      </div>

      <FlashToast message={toast} />
    </div>
  );
}
