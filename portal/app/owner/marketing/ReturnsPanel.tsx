'use client';

import { useMemo, useState } from 'react';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { Chip, KPICard, OCard, SectionHeader } from '@/components/owner/ui';
import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import {
  formatCount,
  formatIsoDate,
  formatMinor,
  formatPercent,
  formatSyncedAt,
  inclusiveDayCount,
  minorExponent,
} from '@/lib/marketing/metrics';
import {
  computeBlendedMarketingSummary,
  computeEstimatedMarketingRoi,
  prorateMonthlyFeeMinor,
  type CohortMaturity,
  type RoasAdRow,
  type RoasAdSetRow,
  type RoasCampaignRow,
  type RoasMetricsBlock,
} from '@/lib/marketing/roas';
import type { MarketingReturnsResponse } from '@/lib/marketing/roasFixtures';
import { DollarSign, Percent, TrendingUp, Users } from 'lucide-react';

type ReturnsDrill =
  | { level: 'campaign' }
  | { level: 'adset'; campaignId: string; campaignName: string }
  | { level: 'ad'; campaignId: string; campaignName: string; adsetId: string; adsetName: string };

const controlStyle = {
  background: brand.surfaceAlt,
  color: brand.text,
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 13,
  fontFamily: fonts.body,
};

function formatRoas(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(2)}x`;
}

function formatCurrencyOrDash(amount: number | null, currency: string | null): string {
  if (amount === null || !Number.isFinite(amount)) return '—';
  const formatted = formatMinor(amount, currency);
  return formatted === 'unavailable' ? '—' : formatted;
}

function formatPercentOrDash(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—';
  const formatted = formatPercent(ratio);
  return formatted === 'unavailable' ? '—' : formatted;
}

function formatAuditKind(kind: string): string {
  if (kind === 'credited_family') return 'credited customer';
  if (kind === 'credited_lead_unconverted') return 'unconverted lead';
  if (kind === 'excluded_lead') return 'excluded lead';
  if (kind === 'unassigned_sale') return 'unassigned sale';
  return kind.replace(/_/g, ' ');
}

function formatSignedPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const pct = value * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function maturityChip(maturity: CohortMaturity): { label: string; color: 'success' | 'warning' | 'default' } {
  if (maturity === 'mature') return { label: 'Mature', color: 'success' };
  if (maturity === 'partial') return { label: 'Partially immature', color: 'warning' };
  return { label: 'Immature', color: 'warning' };
}

export function ReturnsPanel({
  data,
  loading,
  error,
  onRetry,
  onInspectAd,
}: {
  data: MarketingReturnsResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onInspectAd?: (adId: string, adName: string) => void;
}) {
  const [drill, setDrill] = useState<ReturnsDrill>({ level: 'campaign' });
  const [marginInput, setMarginInput] = useState<string>('');
  const [agencyFeeInput, setAgencyFeeInput] = useState<string>('');
  const [auditFilter, setAuditFilter] = useState<'all' | 'credited_family' | 'credited_lead_unconverted' | 'excluded_lead' | 'unassigned_sale'>('all');

  const marginPct = useMemo(() => {
    const trimmed = marginInput.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) return null;
    return parsed;
  }, [marginInput]);

  const monthlyAgencyFeeMajor = useMemo(() => {
    const trimmed = agencyFeeInput.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return parsed;
  }, [agencyFeeInput]);

  if (loading && !data) {
    return <GlassInlineLoading label="Calculating ROAS…" />;
  }

  if (error) {
    return (
      <OCard style={{ marginBottom: 16 }}>
        <div role="alert" style={{ fontSize: 13, color: brand.text }}>{error}</div>
        <button type="button" onClick={onRetry} style={{ ...controlStyle, marginTop: 10, cursor: 'pointer' }}>
          Retry
        </button>
      </OCard>
    );
  }

  if (!data) {
    return (
      <OCard>
        <SectionHeader title="ROAS report unavailable" />
        <div style={{ fontSize: 13, color: brand.textMuted }}>
          Select a connected location and lead date range to view return on ad spend.
        </div>
      </OCard>
    );
  }

  const currency = data.currency || data.payment_currency || 'USD';
  const totals = data.totals;
  const windowDays = Math.max(1, inclusiveDayCount(data.window.from, data.window.to));
  const currencyExp = minorExponent(currency) ?? 2;
  const monthlyAgencyFeeMinor =
    monthlyAgencyFeeMajor !== null ? Math.round(monthlyAgencyFeeMajor * 10 ** currencyExp) : null;
  const proratedAgencyFeeMinor = prorateMonthlyFeeMinor(monthlyAgencyFeeMinor, windowDays);
  const blended = computeBlendedMarketingSummary({
    netMinor: totals.cumulative_net_minor,
    spendMinor: totals.spend_minor,
    newCustomers: totals.new_paying_families,
    agencyFeeMinor: proratedAgencyFeeMinor,
  });
  const totalRoi = computeEstimatedMarketingRoi(
    totals.cumulative_net_minor,
    totals.spend_minor,
    marginPct,
    proratedAgencyFeeMinor
  );
  const cplMinor = totals.spend_minor !== null && totals.crm_leads > 0 ? totals.spend_minor / totals.crm_leads : null;
  const noPayingCustomers = totals.new_paying_families === 0;

  const activeCampaign: RoasCampaignRow | null =
    drill.level !== 'campaign' ? data.campaigns.find((c) => c.id === drill.campaignId) ?? null : null;
  const activeAdSet: RoasAdSetRow | null =
    drill.level === 'ad' && activeCampaign
      ? activeCampaign.adsets.find((a) => a.id === drill.adsetId) ?? null
      : null;

  const tableRows: Array<{ id: string; name: string; metrics: RoasMetricsBlock; level: 'campaign' | 'adset' | 'ad' }> =
    drill.level === 'campaign'
      ? data.campaigns.map((c) => ({ id: c.id, name: c.name, metrics: c, level: 'campaign' }))
      : drill.level === 'adset'
        ? (activeCampaign?.adsets ?? []).map((a) => ({ id: a.id, name: a.name, metrics: a, level: 'adset' }))
        : (activeAdSet?.ads ?? []).map((ad: RoasAdRow) => ({ id: ad.id, name: ad.name, metrics: ad, level: 'ad' }));

  const filteredAudit = data.audit.filter((row) => auditFilter === 'all' || row.kind === auditFilter);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {data.notes.length > 0 && (
        <div className="mkt-report-warnings" role="status">
          {data.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}

      <div>
        <SectionHeader
          title="Return on ad spend (ROAS)"
          subtitle={`Leads captured ${formatIsoDate(data.window.from)} – ${formatIsoDate(data.window.to)} (${data.timezone}) · Revenue tracked through ${formatIsoDate(data.as_of.slice(0, 10))}`}
        />
        <div className="mkt-kpis">
          <KPICard
            label="Ad Spend"
            value={formatCurrencyOrDash(totals.spend_minor, currency)}
            icon={DollarSign}
            color="gold"
            deltaLabel={data.incomplete_spend ? 'Incomplete spend coverage' : 'All active ads'}
          />
          <KPICard
            label="Leads"
            value={formatCount(totals.crm_leads)}
            icon={Users}
            deltaLabel={`Meta reported: ${formatCount(totals.meta_leads)} · Cost/lead: ${formatCurrencyOrDash(cplMinor, currency)}`}
          />
          <KPICard
            label="New Customers"
            value={formatCount(totals.new_paying_families)}
            icon={Users}
            deltaLabel={noPayingCustomers ? 'No paying customers yet' : 'Paying customers from this cohort'}
          />
          <KPICard
            label="Conversion Rate"
            value={formatPercentOrDash(totals.conversion_rate)}
            icon={Percent}
            deltaLabel="Leads to paying customers"
          />
        </div>
        <div className="mkt-kpis">
          <KPICard
            label="ROAS"
            value={formatRoas(totals.cumulative_roas)}
            icon={TrendingUp}
            color="gold"
            deltaLabel={`Total net revenue: ${formatCurrencyOrDash(totals.cumulative_net_minor, currency)}`}
          />
          <KPICard
            label="Initial Revenue"
            value={formatCurrencyOrDash(totals.upfront_net_minor, currency)}
            icon={DollarSign}
            deltaLabel={`Initial ROAS: ${formatRoas(totals.upfront_roas)}`}
          />
          <KPICard
            label="Revenue / Customer (LTV)"
            value={formatCurrencyOrDash(totals.realized_value_per_family_minor, currency)}
            icon={DollarSign}
            deltaLabel={noPayingCustomers ? 'No paying customers yet' : 'Net revenue per customer'}
          />
          <KPICard
            label="Acquisition Cost (CAC)"
            value={formatCurrencyOrDash(totals.cac_minor, currency)}
            icon={DollarSign}
            deltaLabel={noPayingCustomers ? 'No paying customers yet' : 'Ad spend per new customer'}
          />
        </div>
      </div>

      {/* Fixed-age cohort maturity comparison */}
      <OCard>
        <SectionHeader
          title="ROAS by cohort window"
          subtitle="Compare 30, 60, and 90-day returns from lead capture alongside lifetime to date. Leads stay in their capture cohort even when payments occur later."
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
          {([totals.windows.d30, totals.windows.d60, totals.windows.d90, totals.windows.lifetime] as const).map((w) => {
            const chip = maturityChip(w.maturity);
            return (
              <div
                key={w.label}
                style={{
                  padding: '12px 14px',
                  borderRadius: 10,
                  border: `1px solid ${brand.border}`,
                  background: brand.surfaceAlt,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <strong style={{ fontSize: 13, fontFamily: fonts.display, letterSpacing: 0.4 }}>{w.label}</strong>
                  {w.days !== null && <Chip size="sm" color={chip.color}>{chip.label}</Chip>}
                </div>
                <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.display, color: brand.gold }}>
                  {formatRoas(w.roas)}
                </div>
                <div style={{ fontSize: 12, color: brand.text }}>
                  Net revenue: <strong>{formatCurrencyOrDash(w.net_minor, currency)}</strong> · {formatCount(w.paying_families)} {w.paying_families === 1 ? 'customer' : 'customers'}
                </div>
                {w.maturity_note && (
                  <div style={{ fontSize: 11, color: brand.textMuted, lineHeight: 1.4 }}>{w.maturity_note}</div>
                )}
              </div>
            );
          })}
        </div>
      </OCard>

      {/* Optional agency fees & contribution margin before advertising */}
      <OCard>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
          <div style={{ flex: '1 1 280px' }}>
            <SectionHeader
              title="Optional agency fees & marketing ROI"
              subtitle="Add your monthly agency retainer (prorated to this date range) and/or contribution margin to see fully-loaded CAC, blended ROAS, and estimated ROI. Leave blank to hide."
            />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: brand.textMuted, fontWeight: 700 }}>
              Monthly agency fee ({currency})
              <input
                type="number"
                min={0}
                step={50}
                placeholder="e.g. 2000"
                aria-label={`Monthly agency fee (${currency})`}
                value={agencyFeeInput}
                onChange={(e) => setAgencyFeeInput(e.target.value)}
                style={{ ...controlStyle, width: 150 }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: brand.textMuted, fontWeight: 700 }}>
              Contribution margin before ads (%)
              <input
                type="number"
                min={1}
                max={100}
                step={1}
                placeholder="e.g. 65"
                aria-label="Contribution margin before ads (%)"
                value={marginInput}
                onChange={(e) => setMarginInput(e.target.value)}
                style={{ ...controlStyle, width: 140 }}
              />
            </label>
          </div>
        </div>
        {(proratedAgencyFeeMinor > 0 || totalRoi) && (
          <div
            style={{
              marginTop: 12,
              padding: '12px 14px',
              borderRadius: 10,
              border: `1px solid ${brand.goldDeep}`,
              background: brand.surfaceAlt,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 24,
              alignItems: 'center',
            }}
          >
            {proratedAgencyFeeMinor > 0 && (
              <>
                <div>
                  <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: brand.textMuted }}>
                    Total marketing cost
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.display, color: brand.text }}>
                    {formatCurrencyOrDash(blended.total_marketing_cost_minor, currency)}
                  </div>
                  <div style={{ fontSize: 11, color: brand.textMuted }}>
                    Ad spend + {formatCurrencyOrDash(proratedAgencyFeeMinor, currency)} agency ({windowDays}d of 30d)
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: brand.textMuted }}>
                    Blended ROAS
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.display, color: brand.gold }}>
                    {formatRoas(blended.blended_roas)}
                  </div>
                  <div style={{ fontSize: 11, color: brand.textMuted }}>
                    Net revenue ÷ total cost
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: brand.textMuted }}>
                    Fully-loaded CAC
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.display, color: brand.text }}>
                    {formatCurrencyOrDash(blended.fully_loaded_cac_minor, currency)}
                  </div>
                  <div style={{ fontSize: 11, color: brand.textMuted }}>
                    {noPayingCustomers ? 'No paying customers yet' : 'Total cost ÷ new customers'}
                  </div>
                </div>
              </>
            )}
            {totalRoi && (
              <>
                <div>
                  <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: brand.textMuted }}>
                    Estimated marketing ROI ({totalRoi.contribution_margin_pct}% margin)
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.display, color: brand.gold }}>
                    {formatSignedPercent(totalRoi.estimated_roi)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: brand.textMuted }}>
                    Break-even ROAS
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 700, fontFamily: fonts.display, color: brand.text }}>
                    {formatRoas(totalRoi.break_even_roas)}
                  </div>
                </div>
              </>
            )}
            <div style={{ fontSize: 12, color: brand.textMuted, flex: '1 1 240px', lineHeight: 1.45 }}>
              {totalRoi
                ? proratedAgencyFeeMinor > 0
                  ? `Formula: (Net revenue × ${totalRoi.contribution_margin_pct}% − Total marketing cost) / Total marketing cost. Headline ROAS above remains pure media spend.`
                  : `Formula: (Net revenue × ${totalRoi.contribution_margin_pct}% − Ad spend) / Ad spend. Estimate only — excludes fixed overhead and is not full accounting ROI.`
                : 'Agency fee is prorated across this date window on a 30-day month. Headline ROAS above remains pure media spend.'}
            </div>
          </div>
        )}
      </OCard>

      {/* Campaign -> Ad Set -> Ad drill-down table */}
      <div>
        <div className="mkt-crumb">
          <button
            type="button"
            onClick={() => setDrill({ level: 'campaign' })}
            style={{ color: drill.level === 'campaign' ? brand.gold : brand.textMuted, fontFamily: fonts.display, fontWeight: 700, fontSize: 13 }}
          >
            Campaigns
          </button>
          {drill.level !== 'campaign' && (
            <>
              <span style={{ color: brand.textMuted }}>/</span>
              <button
                type="button"
                onClick={() => setDrill({ level: 'adset', campaignId: drill.campaignId, campaignName: drill.campaignName })}
                style={{ color: drill.level === 'adset' ? brand.gold : brand.textMuted, fontFamily: fonts.display, fontWeight: 700, fontSize: 13 }}
              >
                {drill.campaignName}
              </button>
            </>
          )}
          {drill.level === 'ad' && (
            <>
              <span style={{ color: brand.textMuted }}>/</span>
              <span style={{ color: brand.gold, fontFamily: fonts.display, fontWeight: 700, fontSize: 13 }}>{drill.adsetName}</span>
            </>
          )}
        </div>

        <SectionHeader
          title={drill.level === 'campaign' ? 'Campaigns' : drill.level === 'adset' ? 'Ad sets' : 'Ads'}
          subtitle={drill.level === 'ad' ? 'Click an ad to inspect saved creative details' : 'Click a row to drill down'}
        />

        <div className="mkt-table-scroll gx-table-wrap">
          <table className="mkt-entity-table gx-table">
            <thead>
              <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                <th>Name</th>
                <th>Spend</th>
                <th>Meta leads</th>
                <th>CRM leads</th>
                <th>New customers</th>
                <th>Conv. rate</th>
                <th>CAC</th>
                <th>Initial rev.</th>
                <th>Total rev.</th>
                <th>LTV</th>
                <th>Initial ROAS</th>
                <th>ROAS</th>
                {marginPct !== null && <th>Est. ROI</th>}
              </tr>
            </thead>
            <tbody>
              {tableRows.length === 0 && (
                <tr>
                  <td colSpan={marginPct !== null ? 13 : 12} style={{ color: brand.textMuted }}>
                    No spend or credited leads in this range.
                  </td>
                </tr>
              )}
              {tableRows.map((row) => {
                const rowRoi = computeEstimatedMarketingRoi(row.metrics.cumulative_net_minor, row.metrics.spend_minor, marginPct);
                return (
                  <tr
                    key={row.id}
                    onClick={() => {
                      if (row.level === 'campaign') {
                        setDrill({ level: 'adset', campaignId: row.id, campaignName: row.name });
                      } else if (row.level === 'adset' && drill.level !== 'campaign') {
                        setDrill({
                          level: 'ad',
                          campaignId: drill.campaignId,
                          campaignName: drill.campaignName,
                          adsetId: row.id,
                          adsetName: row.name,
                        });
                      } else if (row.level === 'ad' && onInspectAd) {
                        onInspectAd(row.id, row.name);
                      }
                    }}
                    style={{ borderTop: `1px solid ${brand.border}`, cursor: 'pointer', color: brand.text }}
                  >
                    <td data-label="Name" style={{ fontWeight: 700 }}>
                      <span className="mkt-entity-name">{row.name}</span>
                    </td>
                    <td data-label="Spend">{formatCurrencyOrDash(row.metrics.spend_minor, currency)}</td>
                    <td data-label="Meta leads">{formatCount(row.metrics.meta_leads)}</td>
                    <td data-label="CRM leads">{formatCount(row.metrics.crm_leads)}</td>
                    <td data-label="New customers">{formatCount(row.metrics.new_paying_families)}</td>
                    <td data-label="Conv. rate">{formatPercentOrDash(row.metrics.conversion_rate)}</td>
                    <td data-label="CAC">{formatCurrencyOrDash(row.metrics.cac_minor, currency)}</td>
                    <td data-label="Initial rev.">{formatCurrencyOrDash(row.metrics.upfront_net_minor, currency)}</td>
                    <td data-label="Total rev.">{formatCurrencyOrDash(row.metrics.cumulative_net_minor, currency)}</td>
                    <td data-label="LTV">{formatCurrencyOrDash(row.metrics.realized_value_per_family_minor, currency)}</td>
                    <td data-label="Initial ROAS">{formatRoas(row.metrics.upfront_roas)}</td>
                    <td data-label="ROAS" style={{ fontWeight: 700, color: brand.gold }}>{formatRoas(row.metrics.cumulative_roas)}</td>
                    {marginPct !== null && (
                      <td data-label="Est. ROI">{formatSignedPercent(rowRoi?.estimated_roi ?? null)}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Coverage, Sync & Unmatched Diagnostics */}
      <OCard>
        <SectionHeader
          title="Data coverage, sync & unmatched records"
          subtitle={`Last Meta sync: ${data.last_sync_at ? formatSyncedAt(data.last_sync_at, data.timezone) : 'Unavailable'} · Spend coverage: ${data.spend_coverage ? `${formatIsoDate(data.spend_coverage.from)} – ${formatIsoDate(data.spend_coverage.to)}` : 'Unavailable'}`}
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, fontSize: 12 }}>
          <div style={{ padding: 10, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
            <div style={{ color: brand.textMuted }}>Organic Meta leads</div>
            <strong style={{ fontSize: 16 }}>{formatCount(data.unattributed.organic_leads)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
            <div style={{ color: brand.textMuted }}>Non-Meta leads</div>
            <strong style={{ fontSize: 16 }}>{formatCount(data.unattributed.non_meta_leads)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
            <div style={{ color: brand.textMuted }}>Missing / unscoped Meta IDs</div>
            <strong style={{ fontSize: 16 }}>{formatCount(data.unattributed.missing_or_unscoped_meta_leads)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
            <div style={{ color: brand.textMuted }}>Leads without customer link</div>
            <strong style={{ fontSize: 16 }}>{formatCount(data.unattributed.leads_without_family_link)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
            <div style={{ color: brand.textMuted }}>Pre-existing payers excluded</div>
            <strong style={{ fontSize: 16 }}>{formatCount(data.unattributed.pre_existing_payers_excluded)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
            <div style={{ color: brand.textMuted }}>Test submissions excluded</div>
            <strong style={{ fontSize: 16 }}>{formatCount(data.unattributed.test_submissions_excluded)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: brand.surfaceAlt, border: `1px solid ${brand.border}` }}>
            <div style={{ color: brand.textMuted }}>Unassigned new customers</div>
            <strong style={{ fontSize: 16 }}>{formatCount(data.unattributed.unassigned_new_paying_families)}</strong>
            <div style={{ color: brand.textMuted, fontSize: 11 }}>{formatCurrencyOrDash(data.unattributed.unassigned_net_minor, currency)} net</div>
          </div>
        </div>

        {/* Authorized Attribution & Payment Inspection */}
        <details style={{ marginTop: 14 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 700, color: brand.gold }}>
            Inspect underlying attribution &amp; payments ({data.audit.length})
          </summary>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
            {([
              ['all', 'All records'],
              ['credited_family', 'Credited customers'],
              ['credited_lead_unconverted', 'Credited leads (unconverted)'],
              ['excluded_lead', 'Excluded / unattributed leads'],
              ['unassigned_sale', 'Unassigned sales'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setAuditFilter(key)}
                style={{
                  ...controlStyle,
                  cursor: 'pointer',
                  borderColor: auditFilter === key ? brand.goldDeep : brand.border,
                  background: auditFilter === key ? brand.goldDeep : brand.surface,
                  color: auditFilter === key ? brand.dark : brand.textMuted,
                  fontSize: 12,
                  padding: '5px 10px',
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mkt-table-scroll gx-table-wrap">
            <table className="mkt-entity-table gx-table">
              <thead>
                <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                  <th>Status</th>
                  <th>Date</th>
                  <th>Source / Ad</th>
                  <th>Initial rev.</th>
                  <th>Total rev.</th>
                  <th>Payments &amp; Reason</th>
                </tr>
              </thead>
              <tbody>
                {filteredAudit.slice(0, 100).map((row, idx) => (
                  <tr key={`${row.submission_id || row.family_id || idx}`} style={{ borderTop: `1px solid ${brand.border}`, color: brand.text }}>
                    <td>
                      <Chip
                        size="sm"
                        color={row.kind === 'credited_family' ? 'success' : row.kind === 'credited_lead_unconverted' ? 'info' : 'warning'}
                      >
                        {formatAuditKind(row.kind)}
                      </Chip>
                    </td>
                    <td>{row.acquisition_date || '—'}</td>
                    <td>
                      <div>{row.ad_name || row.campaign_name || row.source_kind || '—'}</div>
                      {row.ad_id && <div style={{ fontSize: 11, color: brand.textMuted, fontFamily: 'monospace' }}>Ad {row.ad_id}</div>}
                    </td>
                    <td>{formatCurrencyOrDash(row.upfront_net_minor, currency)}</td>
                    <td>{formatCurrencyOrDash(row.cumulative_net_minor, currency)}</td>
                    <td style={{ fontSize: 12 }}>
                      {row.reason_label && <div style={{ color: brand.textMuted }}>{row.reason_label}</div>}
                      {row.payments.length > 0 && (
                        <div>
                          {row.payments.map((p) => (
                            <div key={p.payment_id}>
                              {p.payment_kind === 'upfront' ? 'Initial' : 'Renewal/Balance'}: {formatCurrencyOrDash(p.net_minor, currency)}
                              {p.refunded_minor > 0 ? ` (refunded ${formatCurrencyOrDash(p.refunded_minor, currency)})` : ''}
                              {p.disputed_minor > 0 ? ` (disputed ${formatCurrencyOrDash(p.disputed_minor, currency)})` : ''}
                              {' · '}day {Math.round(p.days_from_lead)}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredAudit.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ color: brand.textMuted }}>No records match this filter.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </details>
      </OCard>
    </div>
  );
}
