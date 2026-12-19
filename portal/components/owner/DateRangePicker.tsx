'use client';

import { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton } from '@/components/owner/ui';
import {
  REVENUE_RANGE_IDS,
  REVENUE_RANGE_LABELS,
  formatRangeDay,
  resolveRevenueRange,
  type RevenueRange,
  type RevenueRangeId,
} from '@/lib/reports/dateRange';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const inputStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderRadius: 6,
  border: `1px solid ${brand.border}`,
  background: brand.surfaceAlt,
  color: brand.text,
  fontSize: 13,
  fontFamily: fonts.mono,
};

const arrowStyle: React.CSSProperties = {
  background: 'transparent', border: `1px solid ${brand.border}`, borderRadius: 6,
  color: brand.text, cursor: 'pointer', width: 32, height: 32,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
};

function shiftMonth(month: string, delta: number): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** Google Analytics style picker: presets, start/end boxes and a month calendar. */
export function DateRangePicker({ value, today, onApply, loading = false }: {
  value: RevenueRange;
  /** Local calendar day; later days cannot be picked. */
  today: string;
  onApply: (next: RevenueRange) => void;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<RevenueRange>(value);
  const [month, setMonth] = useState(value.to.slice(0, 7));
  const [pickingEnd, setPickingEnd] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function toggle() {
    if (!open) {
      setDraft(value);
      setMonth(value.to.slice(0, 7));
      setPickingEnd(false);
    }
    setOpen(!open);
  }

  function choosePreset(id: RevenueRangeId) {
    setPickingEnd(false);
    if (id === 'custom') {
      setDraft({ ...draft, id });
      return;
    }
    const next = resolveRevenueRange(id, today);
    if ('error' in next) return;
    setDraft(next);
    setMonth(next.to.slice(0, 7));
  }

  function chooseDay(day: string) {
    if (pickingEnd && day >= draft.from) {
      setDraft({ id: 'custom', from: draft.from, to: day });
      setPickingEnd(false);
    } else {
      setDraft({ id: 'custom', from: day, to: day });
      setPickingEnd(true);
    }
  }

  const check = resolveRevenueRange('custom', today, draft);
  const error = 'error' in check ? check.error : draft.to > today ? 'Dates cannot be in the future' : null;

  const [year, monthNumber] = month.split('-').map(Number);
  const leading = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();

  return (
    <div ref={root} style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        disabled={loading}
        style={{ ...inputStyle, display: 'inline-flex', alignItems: 'center', gap: 10, fontFamily: fonts.body, fontWeight: 700, cursor: 'pointer', flexWrap: 'wrap' }}
      >
        <Calendar size={15} aria-hidden="true" />
        <span>{REVENUE_RANGE_LABELS[value.id]}</span>
        <span style={{ color: brand.textMuted, fontWeight: 500 }}>
          {loading ? 'Loading…' : `${formatRangeDay(value.from)} – ${formatRangeDay(value.to)}`}
        </span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose report dates"
          style={{ position: 'absolute', zIndex: 40, top: 'calc(100% + 6px)', left: 0, width: 'min(540px, calc(100vw - 48px))', background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 10, boxShadow: '0 18px 48px rgba(0,0,0,0.45)', overflow: 'hidden' }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 190px', maxHeight: 380, overflowY: 'auto', borderRight: `1px solid ${brand.border}`, padding: '6px 0' }}>
              {REVENUE_RANGE_IDS.map(id => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={draft.id === id}
                  onClick={() => choosePreset(id)}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 16px', border: 'none', cursor: 'pointer', fontSize: 13, fontFamily: fonts.body, fontWeight: draft.id === id ? 700 : 500, color: draft.id === id ? brand.gold : brand.text, background: draft.id === id ? withAlpha(brand.gold, '18') : 'transparent' }}
                >
                  {REVENUE_RANGE_LABELS[id]}
                </button>
              ))}
            </div>

            <div style={{ flex: '2 1 270px', padding: 14 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                {(['from', 'to'] as const).map(field => (
                  <label key={field} style={{ flex: '1 1 120px', fontSize: 12, fontWeight: 700, color: brand.textMuted, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {field === 'from' ? 'Start date' : 'End date'}
                    <input
                      type="date"
                      max={today}
                      value={draft[field]}
                      onChange={event => {
                        const day = event.target.value;
                        setDraft({ ...draft, id: 'custom', [field]: day });
                        setPickingEnd(false);
                        if (day) setMonth(day.slice(0, 7));
                      }}
                      style={inputStyle}
                    />
                  </label>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <button type="button" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))} style={arrowStyle}><ChevronLeft size={16} /></button>
                <span style={{ fontSize: 13, fontWeight: 700 }}>{MONTH_NAMES[monthNumber - 1]} {year}</span>
                <button type="button" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= today.slice(0, 7)} style={{ ...arrowStyle, opacity: month >= today.slice(0, 7) ? 0.35 : 1 }}><ChevronRight size={16} /></button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', rowGap: 2, textAlign: 'center' }}>
                {WEEKDAYS.map((label, i) => <span key={i} style={{ fontSize: 12,color: brand.textMuted, fontWeight: 700 }}>{label}</span>)}
                {Array.from({ length: leading }, (_, i) => <span key={`blank-${i}`} />)}
                {Array.from({ length }, (_, i) => {
                  const day = `${month}-${String(i + 1).padStart(2, '0')}`;
                  const edge = day === draft.from || day === draft.to;
                  const inside = day > draft.from && day < draft.to;
                  const future = day > today;
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-label={formatRangeDay(day)}
                      aria-pressed={edge || inside}
                      disabled={future}
                      onClick={() => chooseDay(day)}
                      style={{ height: 30, border: day === today ? `1px solid ${brand.gold}` : '1px solid transparent', borderRadius: edge ? 15 : 4, cursor: future ? 'default' : 'pointer', fontSize: 12, fontFamily: fonts.mono, fontWeight: edge ? 800 : 500, color: edge ? brand.surface : future ? brand.textMuted : brand.text, opacity: future ? 0.4 : 1, background: edge ? brand.gold : inside ? withAlpha(brand.gold, '22') : 'transparent' }}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, padding: 12, borderTop: `1px solid ${brand.border}` }}>
            {error && <span role="alert" style={{ marginRight: 'auto', fontSize: 12, color: brand.danger }}>{error}</span>}
            <OButton variant="secondary" size="sm" onClick={() => setOpen(false)}>Cancel</OButton>
            <OButton variant="gold" size="sm" disabled={!!error} onClick={() => { setOpen(false); onApply(draft); }}>Apply</OButton>
          </div>
        </div>
      )}
    </div>
  );
}
