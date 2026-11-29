'use client';

import { brand, fonts } from '@/lib/ownerBrandTokens';
import {
  PARTIAL_RANGE_LABEL,
  REPORT_RANGE_IDS,
  REPORT_RANGE_LABELS,
  rangeIsPartial,
  type ReportRangeId,
} from '@/lib/marketing/metrics';

const controlStyle = {
  background: brand.surfaceAlt,
  color: brand.text,
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 13,
  fontFamily: fonts.body,
  minHeight: 44,
};

export function ReportRangePicker({ rangeId, from, to, onChange }: {
  rangeId: ReportRangeId;
  from: string | null;
  to: string | null;
  onChange: (next: { id: ReportRangeId; from?: string | null; to?: string | null }) => void;
}) {
  return (
    <div className="mkt-filters" style={{ marginTop: 16 }}>
      <label style={{ color: brand.textMuted, fontSize: 11, fontWeight: 700, letterSpacing: 0.4 }}>
        Reporting dates
        <select
          aria-label="Reporting dates"
          value={rangeId}
          style={controlStyle}
          onChange={(event) => onChange({ id: event.target.value as ReportRangeId, from, to })}
        >
          {REPORT_RANGE_IDS.map((id) => (
            <option key={id} value={id}>{REPORT_RANGE_LABELS[id]}</option>
          ))}
        </select>
      </label>
      {rangeId === 'custom' && (
        <>
          <label style={{ color: brand.textMuted, fontSize: 11, fontWeight: 700 }}>
            From
            <input aria-label="From" type="date" value={from ?? ''} style={controlStyle} onChange={(event) => onChange({ id: 'custom', from: event.target.value, to })} />
          </label>
          <label style={{ color: brand.textMuted, fontSize: 11, fontWeight: 700 }}>
            To
            <input aria-label="To" type="date" value={to ?? ''} style={controlStyle} onChange={(event) => onChange({ id: 'custom', from, to: event.target.value })} />
          </label>
        </>
      )}
      {rangeIsPartial(rangeId) && (
        <span style={{ fontSize: 12, color: brand.warning, alignSelf: 'center' }}>{PARTIAL_RANGE_LABEL}</span>
      )}
    </div>
  );
}
