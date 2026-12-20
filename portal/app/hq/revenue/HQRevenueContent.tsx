'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { HQPageHeader } from '@/components/hq/HQPageHeader';
import { Button } from '@/components/ui';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { DollarSign, MapPin, TrendingUp, AlertCircle, CheckCircle2, Clock, XCircle, Download, ArrowUpRight, ShieldAlert } from 'lucide-react';
import type { HQNetworkKPIs, HQLocationRevenue, HQRecentTransaction } from '@/lib/supabase/hqQueries';
import { exportCsv } from '@/lib/exportCsv';

interface Props {
  kpis: HQNetworkKPIs;
  locationRevenue: HQLocationRevenue[];
  recentTransactions: HQRecentTransaction[];
}

function fmt(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
}

function fmtSmall(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);
}

function fmtDate(ts: string) {
  const d = new Date(ts);
  return `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]} ${d.getDate()}`;
}

function fmtDateFull(ts: string) {
  const d = new Date(ts);
  return d.toISOString().slice(0, 10);
}

function stripeIcon(status: string) {
  if (status === 'connected') return <CheckCircle2 size={14} color={brand.success} />;
  if (status === 'pending') return <Clock size={14} color={brand.warning} />;
  if (status === 'not_connected') return <XCircle size={14} color={brand.textMuted} />;
  return <AlertCircle size={14} color={brand.danger} />;
}

interface KPICardProps {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
  accent?: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
}
function KPICard({ label, value, sub, icon: Icon, accent = brand.goldDeep, href, onClick, active = false }: KPICardProps) {
  const router = useRouter();
  const interactive = Boolean(href || onClick);
  const activate = () => {
    if (onClick) onClick();
    else if (href) router.push(href);
  };
  return (
    <div
      role={interactive ? (href ? 'link' : 'button') : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={interactive ? activate : undefined}
      onKeyDown={interactive ? (e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          activate();
        }
      } : undefined}
      style={{
        background: brand.surface, borderRadius: 12,
        border: `1px solid ${active ? accent : brand.border}`,
        padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 8,
        cursor: interactive ? 'pointer' : undefined,
        boxShadow: active ? `0 0 0 1px ${withAlpha(accent, '55')}` : undefined,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', fontFamily: fonts.display }}>
          {label}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: withAlpha(accent, '18'), display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon size={16} color={accent} />
          </div>
          {interactive && <ArrowUpRight size={14} color={brand.textMuted} aria-hidden="true" />}
        </div>
      </div>
      <div style={{ fontSize: 28, fontWeight: 800, color: brand.text, fontFamily: fonts.display, lineHeight: 1 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: brand.textMuted }}>{sub}</div>}
    </div>
  );
}

export function HQRevenueContent({ kpis, locationRevenue, recentTransactions }: Props) {
  const [stripePendingOnly, setStripePendingOnly] = useState(false);
  const alertedLocations = locationRevenue.filter(
    l => (l.payoutAlertStatus && l.payoutAlertStatus !== 'none') || (l.openDisputeCount ?? 0) > 0 || l.stripeStatus === 'restricted',
  );
  const visibleLocations = stripePendingOnly
    ? locationRevenue.filter(l => l.stripeStatus !== 'connected')
    : locationRevenue;
  function handleExportCsv() {
    exportCsv(
      `ballpark-transactions-30d-${new Date().toISOString().slice(0, 10)}.csv`,
      recentTransactions.map(tx => ({
        date: fmtDateFull(tx.createdAt),
        tenant: tx.tenantName,
        location: tx.locationName ?? '',
        family: tx.familyName ?? '',
        amount: fmtSmall(tx.amount),
        type: tx.status,
      })),
      [
        { label: 'Date',      key: 'date' },
        { label: 'Tenant',    key: 'tenant' },
        { label: 'Location',  key: 'location' },
        { label: 'Family',    key: 'family' },
        { label: 'Amount',    key: 'amount' },
        { label: 'Type',      key: 'type' },
      ],
    );
  }

  return (
    <div style={{ padding: 28 }}>
      <HQPageHeader
        title="Network Revenue"
        subtitle="Cross-location financial overview · 30-day window"
        actions={<Button variant="secondary" icon={<Download size={14} />} onClick={handleExportCsv}>Export CSV</Button>}
      />

      {/* Payout & Dispute Alerts */}
      {alertedLocations.length > 0 && (
        <div
          role="alert"
          style={{
            marginBottom: 20,
            padding: '14px 18px',
            borderRadius: 12,
            background: brand.dangerBg,
            border: `1px solid ${withAlpha(brand.danger, '40')}`,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <ShieldAlert size={18} color={brand.danger} style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, color: brand.danger, fontSize: 13 }}>
              Payout &amp; Dispute Alerts ({alertedLocations.length} location{alertedLocations.length === 1 ? '' : 's'})
            </div>
            <div style={{ fontSize: 12, color: brand.text, marginTop: 4, lineHeight: 1.5 }}>
              {alertedLocations.map(loc => (
                <div key={loc.locationId}>
                  <strong>{loc.locationName}:</strong>{' '}
                  {loc.payoutAlertMessage ||
                    ((loc.openDisputeCount ?? 0) > 0
                      ? `${loc.openDisputeCount} open card dispute${loc.openDisputeCount === 1 ? '' : 's'}.`
                      : 'Stripe verification or payout action required.')}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* KPI Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16, marginBottom: 28 }}>
        <KPICard
          label="Network MRR"
          value={fmt(kpis.networkMRR)}
          sub={`${kpis.totalMembers.toLocaleString()} active members`}
          icon={TrendingUp}
          onClick={() => { setStripePendingOnly(false); document.getElementById('hq-location-mrr')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
        />
        <KPICard
          label="Royalties (30d)"
          value={fmtSmall(kpis.royaltiesCollected)}
          sub="2.5% of transactions"
          icon={DollarSign}
          accent={brand.success}
          onClick={() => document.getElementById('hq-recent-transactions')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        />
        <KPICard label="Locations" value={String(kpis.totalLocations)} sub={`${kpis.locationsNotConnected} not connected`} icon={MapPin} accent={brand.info} href="/hq/locations" />
        {kpis.locationsNotConnected > 0 && (
          <KPICard
            label="Stripe Action Items"
            value={String(kpis.locationsNotConnected)}
            sub={stripePendingOnly ? 'Showing unconnected · click to show all' : 'Locations need Stripe setup'}
            icon={AlertCircle}
            accent={brand.danger}
            active={stripePendingOnly}
            onClick={() => { setStripePendingOnly(v => !v); document.getElementById('hq-location-mrr')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
          />
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        {/* Per-location breakdown */}
        <div id="hq-location-mrr" style={{ background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: `1px solid ${brand.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: brand.text, fontFamily: fonts.display }}>
              {stripePendingOnly ? 'Locations Needing Stripe Setup' : 'Per-Location MRR'}
            </div>
            {stripePendingOnly && (
              <button type="button" onClick={() => setStripePendingOnly(false)} style={{ fontSize: 12, color: brand.goldDeep, background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}>
                Show all
              </button>
            )}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: brand.surfaceAlt }}>
                  {['Location', 'MRR', 'Members', 'Royalty', 'Stripe'].map(h => (
                    <th key={h} style={{
                      padding: '9px 14px', textAlign: 'left',
                      fontSize: 12, fontWeight: 700, color: brand.textMuted,
                      letterSpacing: 0.8, textTransform: 'uppercase',
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleLocations.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 24, textAlign: 'center', color: brand.textMuted, fontSize: 12 }}>
                      No data yet
                    </td>
                  </tr>
                ) : (
                  visibleLocations.map((loc, i) => (
                    <tr key={loc.locationId} style={{ borderTop: i > 0 ? `1px solid ${brand.border}` : 'none' }}>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ fontWeight: 600, color: brand.text, fontSize: 12 }}>{loc.locationName}</div>
                        <div style={{ fontSize: 12, color: brand.textMuted }}>{loc.tenantName}</div>
                      </td>
                      <td style={{ padding: '10px 14px', fontWeight: 700, color: brand.text }}>{fmt(loc.mrr)}</td>
                      <td style={{ padding: '10px 14px', color: brand.textMuted }}>{loc.memberCount}</td>
                      <td style={{ padding: '10px 14px', color: brand.success, fontWeight: 600 }}>{fmtSmall(loc.royalty)}</td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {stripeIcon(loc.stripeStatus)}
                          {((loc.payoutAlertStatus && loc.payoutAlertStatus !== 'none') || (loc.openDisputeCount ?? 0) > 0) && (
                            <span title={loc.payoutAlertMessage ?? 'Payout or dispute alert'}>
                              <ShieldAlert size={13} color={brand.danger} />
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent large transactions */}
        <div id="hq-recent-transactions" style={{ background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, overflow: 'hidden' }}>
          <div style={{
            padding: '16px 20px', borderBottom: `1px solid ${brand.border}`,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: brand.text, fontFamily: fonts.display }}>Recent Transactions</div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: brand.surfaceAlt }}>
                  {['Franchise', 'Amount', 'Date'].map(h => (
                    <th key={h} style={{
                      padding: '9px 14px', textAlign: 'left',
                      fontSize: 12, fontWeight: 700, color: brand.textMuted,
                      letterSpacing: 0.8, textTransform: 'uppercase',
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recentTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ padding: 24, textAlign: 'center', color: brand.textMuted, fontSize: 12 }}>
                      No transactions yet
                    </td>
                  </tr>
                ) : (
                  recentTransactions.map((tx, i) => (
                    <tr key={tx.id} style={{ borderTop: i > 0 ? `1px solid ${brand.border}` : 'none' }}>
                      <td style={{ padding: '10px 14px', color: brand.text, fontWeight: 500 }}>{tx.tenantName}</td>
                      <td style={{ padding: '10px 14px', fontWeight: 700, color: brand.text }}>{fmtSmall(tx.amount)}</td>
                      <td style={{ padding: '10px 14px', color: brand.textMuted }}>{fmtDate(tx.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Stripe Action Items */}
      {kpis.locationsNotConnected > 0 && (
        <div style={{
          marginTop: 20, padding: '16px 20px', borderRadius: 12,
          background: brand.warningBg, border: `1px solid ${withAlpha(brand.warning, '30')}`,
          display: 'flex', alignItems: 'center', gap: 12,
        }}>
          <AlertCircle size={18} color={brand.warning} style={{ flexShrink: 0 }} />
          <div>
            <div style={{ fontWeight: 700, color: brand.warning, fontSize: 13 }}>
              {kpis.locationsNotConnected} location{kpis.locationsNotConnected > 1 ? 's' : ''} need Stripe Connect setup
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
              Payments cannot be processed at these locations until Stripe onboarding is complete. Go to Locations to review.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
