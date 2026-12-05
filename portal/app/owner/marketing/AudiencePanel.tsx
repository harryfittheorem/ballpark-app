'use client';

import { Chip, OCard, SectionHeader } from '@/components/owner/ui';
import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { formatCount, formatCpl, formatMinor, formatPercent } from '@/lib/marketing/metrics';
import type { MarketingAudienceResponse } from '@/lib/marketing/types';

const controlStyle = {
  background: brand.surfaceAlt,
  color: brand.text,
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 13,
  fontFamily: fonts.body,
  cursor: 'pointer',
  minHeight: 36,
};

export function AudiencePanel({
  audience,
  loading,
  error,
  currency,
  onRetry,
  onExport,
}: {
  audience: MarketingAudienceResponse | null;
  loading: boolean;
  error: string | null;
  currency: string | null;
  onRetry: () => void;
  onExport: () => void;
}) {
  return (
    <section className="mkt-audience" aria-label="Audience">
      <SectionHeader
        title="Audience"
        subtitle="Breakdowns for this range. Reach is not added across rows."
        action={audience && audience.groups.some((group) => group.rows.length > 0) ? (
          <button type="button" onClick={onExport} style={controlStyle}>Export audience CSV</button>
        ) : undefined}
      />
      <div className="mkt-note">
        <Chip size="sm" color="gold">Reach stays per row</Chip>
        <span>These splits do not roll up into one reach number.</span>
      </div>
      {error && (
        <OCard style={{ marginBottom: 16 }}>
          <div role="alert" style={{ fontSize: 13, color: brand.text }}>{error}</div>
          <button type="button" onClick={onRetry} style={{ ...controlStyle, marginTop: 10 }}>Retry</button>
        </OCard>
      )}
      {loading && (!audience || audience.sync?.state === 'importing') && <GlassInlineLoading label="Importing saved audience results…" />}
      {audience && audience.connection === 'not_connected' && !error && (
        <div style={{ fontSize: 13, color: brand.text }}>This location is not connected to an ad account, so audience breakdowns are unavailable.</div>
      )}
      {audience?.config_error && !error && (
        <div style={{ fontSize: 13, color: brand.text, marginBottom: 12 }}>{audience.config_error}</div>
      )}
      {audience && audience.sync?.state !== 'importing' && audience.connection !== 'not_connected' && audience.groups.every((group) => group.rows.length === 0) && !error && (
        <div style={{ fontSize: 13, color: brand.textMuted }}>No audience rows in this range.</div>
      )}
      {audience?.groups.map((group) => (
        <div key={group.id} style={{ marginBottom: 18 }}>
          <h3 style={{ margin: '0 0 8px', fontFamily: fonts.display, fontSize: 16, letterSpacing: 0.3 }}>{group.title}</h3>
          <div className="mkt-table-scroll gx-table-wrap">
            <table className="mkt-entity-table gx-table">
              <thead>
                <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
                  {['Segment', 'Spend', 'Leads', 'Meta CPL', 'Link CTR', 'Impressions'].map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {group.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ color: brand.textMuted }}>No rows.</td>
                  </tr>
                )}
                {group.rows.map((row) => (
                  <tr key={`${group.id}-${row.label}`} style={{ borderTop: `1px solid ${brand.border}`, color: brand.text }}>
                    <td data-label="Segment" style={{ fontWeight: 700 }}>{row.label}</td>
                    <td data-label="Spend">{formatMinor(row.spend_minor, currency)}</td>
                    <td data-label="Leads">{formatCount(row.leads)}</td>
                    <td data-label="Meta CPL">{formatCpl(row.spend_minor, row.leads, currency)}</td>
                    <td data-label="Link CTR">{formatPercent(row.link_ctr)}</td>
                    <td data-label="Impressions">{formatCount(row.impressions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}
