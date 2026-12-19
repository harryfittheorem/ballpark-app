'use client';

import { RetentionReportContent } from '@/components/owner/RetentionReportContent';
import type { RetentionDataset } from '@/lib/retention/types';
import type { CancellationDropOffData, LTVData, PauseAnalytics } from '@/lib/supabase/ownerQueries';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { TrendingUp, TrendingDown, Info, Pause, AlertTriangle } from 'lucide-react';
import { PageHeader, OCard, KPICard } from '@/components/owner/ui';

function PauseAnalyticsPanel({ pauseAnalytics }: { pauseAnalytics: PauseAnalytics | null }) {
  return (
    <section aria-labelledby="pause-analytics-heading" style={{ padding: '18px clamp(14px, 3vw, 30px) 0' }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12,
        color: brand.gold, fontFamily: fonts.display, fontWeight: 700, fontSize: 12,
        letterSpacing: 1, textTransform: 'uppercase',
      }}>
        <Pause size={15} />
        <h2 id="pause-analytics-heading" style={{ margin: 0, font: 'inherit' }}>Pause Analytics · current and last 90 days</h2>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16, marginBottom: 18 }}>
        <KPICard
          label="Currently Paused"
          value={pauseAnalytics ? String(pauseAnalytics.kpis.currentlyPaused) : '—'}
          icon={Pause}
          color="default"
          href="/owner/members?filter=paused"
        />
        <KPICard
          label="Pause → Cancel Rate"
          value={pauseAnalytics?.kpis.pauseToCancelRate != null ? `${pauseAnalytics.kpis.pauseToCancelRate}%` : '—'}
          icon={TrendingUp}
          color="warning"
          href="/owner/cancellations"
        />
        <KPICard
          label="Reactivation Rate"
          value={pauseAnalytics?.kpis.reactivationRate != null ? `${pauseAnalytics.kpis.reactivationRate}%` : '—'}
          icon={TrendingUp}
          color="success"
        />
        <KPICard
          label="Avg Pause Duration"
          value={pauseAnalytics?.kpis.avgPauseDurationDays != null ? `${pauseAnalytics.kpis.avgPauseDurationDays} days` : '—'}
          icon={Pause}
          color="default"
        />
      </div>
      <OCard style={{ padding: 24 }}>
        <div style={{ fontFamily: fonts.display, fontWeight: 700, fontSize: 15, color: brand.text, marginBottom: 16 }}>
          Pause Activity — Last 90 Days
        </div>
        {(!pauseAnalytics || pauseAnalytics.rows.length === 0) ? (
          <div style={{ fontSize: 13, color: brand.textMuted, textAlign: 'center', padding: '24px 0' }}>
            No pause activity in the last 90 days.
          </div>
        ) : (
          <div className="portal-table-scroll gx-table-wrap gx-table-wrap--bare">
            <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: `1px solid ${brand.border}` }}>
                  {['Month', 'New Pauses', 'Reactivated', 'Converted to Cancel', 'Avg Duration'].map(h => (
                    <th key={h} style={{ textAlign: 'left', padding: '8px 12px', fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pauseAnalytics.rows.map(r => (
                  <tr key={r.month} style={{ borderBottom: `1px solid ${brand.border}` }}>
                    <td style={{ padding: '10px 12px', fontWeight: 600 }}>{r.month}</td>
                    <td style={{ padding: '10px 12px' }}>{r.newPauses}</td>
                    <td style={{ padding: '10px 12px', color: brand.success }}>{r.reactivated}</td>
                    <td style={{ padding: '10px 12px', color: brand.danger }}>{r.convertedToCancel}</td>
                    <td style={{ padding: '10px 12px', color: brand.textMuted }}>{r.avgDurationDays != null ? `${r.avgDurationDays} days` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </OCard>
    </section>
  );
}

function LTVPanel({ ltv }: { ltv: LTVData }) {
  const fmtDollars = (cents: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(cents / 100);

  const tiles = [
    {
      label: 'Lifetime Value (LTV)',
      value: ltv.ltv != null ? `$${ltv.ltv.toLocaleString()}` : '—',
      sub: ltv.ltvSource === 'actual' ? 'Based on actual collected payments' : 'Avg tenure × avg MRR · cancelled members',
      accent: brand.goldDeep,
    },
    {
      label: 'Avg Tenure',
      value: ltv.avgTenureMonths != null ? `${ltv.avgTenureMonths} mo` : '—',
      sub: `Based on ${ltv.tenureSampleCount} of ${ltv.cancelledMemberCount} cancelled memberships`,
      accent: brand.info,
    },
    {
      label: 'Avg Monthly Revenue',
      value: ltv.avgMrrCents > 0 ? fmtDollars(ltv.avgMrrCents) : '—',
      sub: `Across ${ltv.activeMemberCount} active member${ltv.activeMemberCount !== 1 ? 's' : ''}`,
      accent: brand.success,
    },
  ];

  return (
    <section aria-labelledby="ltv-heading" style={{ padding: '22px clamp(14px, 3vw, 30px) 0' }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12,
        color: brand.gold, fontFamily: fonts.display, fontWeight: 700, fontSize: 12,
        letterSpacing: 1, textTransform: 'uppercase',
      }}>
        <TrendingUp size={15} />
        <h2 id="ltv-heading" style={{ margin: 0, font: 'inherit' }}>Lifetime Value · all time</h2>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginBottom: 8 }}>
        {tiles.map(t => (
          <div key={t.label} style={{
            background: brand.surface, border: `1px solid ${brand.border}`,
            borderTop: `2px solid ${t.accent}`, borderRadius: 12, padding: 18, minHeight: 110,
          }}>
            <div style={{ color: brand.textMuted, fontFamily: fonts.display, fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>{t.label}</div>
            <div style={{ color: brand.text, fontFamily: fonts.display, fontSize: 28, lineHeight: 1.15, fontWeight: 700, marginTop: 12 }}>{t.value}</div>
            <div style={{ color: brand.textMuted, fontSize: 12, marginTop: 6 }}>{t.sub}</div>
          </div>
        ))}
      </div>
      <div style={{
        display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, color: brand.textMuted,
        background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, padding: '8px 12px',
      }}>
        <Info size={13} color={brand.info} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>LTV is calculated as average completed membership tenure (months) × average active member MRR. Only memberships with a recorded cancellation date are used for tenure. This is a gross revenue estimate, not net of fees.</span>
      </div>
    </section>
  );
}

function formatPeakMonths(months: string[]): string {
  if (months.length === 0) return '';
  if (months.length === 1) return months[0];
  if (months.length === 2) return `${months[0]} and ${months[1]}`;
  return `${months.slice(0, -1).join(', ')}, and ${months[months.length - 1]}`;
}

function CancellationDropOffPanel({ dropOff }: { dropOff: CancellationDropOffData | null }) {
  const hasData = !!dropOff && dropOff.totalCancelled > 0 && dropOff.buckets.length > 0;
  const maxCount = hasData ? Math.max(...dropOff.buckets.map(b => b.count), 1) : 1;

  return (
    <section aria-labelledby="dropoff-heading" style={{ padding: '22px clamp(14px, 3vw, 30px) 0' }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12,
        color: brand.gold, fontFamily: fonts.display, fontWeight: 700, fontSize: 12,
        letterSpacing: 1, textTransform: 'uppercase',
      }}>
        <TrendingDown size={15} />
        <h2 id="dropoff-heading" style={{ margin: 0, font: 'inherit' }}>Cancellation Drop-Off by Membership Month · all time</h2>
      </div>
      <OCard style={{ padding: 24 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 14 }}>
          <div>
            <div style={{ fontFamily: fonts.display, fontWeight: 700, fontSize: 15, color: brand.text }}>
              When Members Cancel
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
              Tenure month at cancellation (from start date to effective cancellation date, falling back to cancelled date).
            </div>
          </div>
          {hasData && (
            <div style={{ fontSize: 12, color: brand.textMuted, fontFamily: fonts.mono }}>
              {dropOff.totalCancelled.toLocaleString()} cancelled membership{dropOff.totalCancelled !== 1 ? 's' : ''}
            </div>
          )}
        </div>

        {!hasData ? (
          <div style={{ fontSize: 13, color: brand.textMuted, textAlign: 'center', padding: '24px 0' }}>
            No completed cancellations with start and cancellation dates recorded yet.
          </div>
        ) : (
          <>
            <div style={{
              display: 'flex', alignItems: 'flex-start', gap: 10,
              background: brand.warningBg, border: `1px solid ${brand.warning}`,
              borderRadius: 8, padding: '10px 14px', marginBottom: 18, fontSize: 13, color: brand.text,
            }}>
              <AlertTriangle size={16} color={brand.warning} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                {dropOff.peakMonths.length === 1 ? (
                  <>
                    Peak drop-off occurs in <strong>{dropOff.peakMonths[0]}</strong> with{' '}
                    <strong>{dropOff.peakCount} cancellation{dropOff.peakCount !== 1 ? 's' : ''}</strong>{' '}
                    ({dropOff.peakPercentage.toFixed(1)}% of all cancellations).
                  </>
                ) : (
                  <>
                    Peak drop-off is tied across <strong>{formatPeakMonths(dropOff.peakMonths)}</strong> with{' '}
                    <strong>{dropOff.peakCount} cancellation{dropOff.peakCount !== 1 ? 's' : ''}</strong> each{' '}
                    ({dropOff.peakPercentage.toFixed(1)}% each).
                  </>
                )}
              </span>
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              {dropOff.buckets.map(bucket => {
                const widthPct = bucket.count > 0 ? Math.max(4, Math.round((bucket.count / maxCount) * 100)) : 0;
                return (
                  <div
                    key={bucket.month}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(88px, 110px) 1fr minmax(105px, 130px)',
                      alignItems: 'center',
                      gap: 12,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: bucket.isPeak ? brand.warningBg : 'transparent',
                      border: bucket.isPeak ? `1px solid ${brand.warning}` : '1px solid transparent',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: bucket.isPeak ? 700 : 600, color: brand.text }}>
                      <span>{bucket.label}</span>
                      {bucket.isPeak && (
                        <span style={{
                          fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5,
                          padding: '2px 6px', borderRadius: 999,
                          background: brand.warning, color: brand.dark, fontFamily: fonts.display,
                        }}>
                          Peak
                        </span>
                      )}
                    </div>
                    <div style={{ height: 14, borderRadius: 999, background: brand.surfaceAlt, overflow: 'hidden', border: `1px solid ${brand.border}` }}>
                      {widthPct > 0 && (
                        <div
                          style={{
                            width: `${widthPct}%`,
                            height: '100%',
                            borderRadius: 999,
                            background: bucket.isPeak ? brand.danger : brand.goldDeep,
                            transition: 'width 0.2s ease',
                          }}
                        />
                      )}
                    </div>
                    <div style={{ textAlign: 'right', fontSize: 12, fontFamily: fonts.mono, color: bucket.isPeak ? brand.text : brand.textMuted, fontWeight: bucket.isPeak ? 700 : 500 }}>
                      {bucket.count.toLocaleString()} ({bucket.percentage.toFixed(1)}%)
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </OCard>
    </section>
  );
}

type Props = {
  data: RetentionDataset;
  ltvData: LTVData;
  pauseAnalytics: PauseAnalytics | null;
  cancellationDropOff: CancellationDropOffData | null;
};

export function RetentionContent({ data, ltvData, pauseAnalytics, cancellationDropOff }: Props) {
  return (
    <div>
      <PageHeader title="Member Retention" subtitle="Evidence-led lifecycle reporting" />
      {/* The report comes first so its date picker is visible on opening the page. */}
      <RetentionReportContent data={data} mode="retention" showHeader={false} />
      <div style={{ paddingBottom: 42 }}>
        <PauseAnalyticsPanel pauseAnalytics={pauseAnalytics} />
        <LTVPanel ltv={ltvData} />
        <CancellationDropOffPanel dropOff={cancellationDropOff} />
      </div>
    </div>
  );
}
