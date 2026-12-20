'use client';

import { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton } from '@/components/owner/ui';
import { shiftMonth } from '@/lib/retention/engine';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The retention report accepts at most this many months. */
const MAX_MONTHS = 36;

const PRESETS = [
  { id: 'last_1', label: 'Last completed month', months: 1 },
  { id: 'last_3', label: 'Last 3 months', months: 3 },
  { id: 'last_6', label: 'Last 6 months', months: 6 },
  { id: 'last_12', label: 'Last 12 months', months: 12 },
  { id: 'custom', label: 'Custom', months: 0 },
] as const;

/** `from` and `to` are YYYY-MM. */
export type MonthRange = { id: (typeof PRESETS)[number]['id']; from: string; to: string };

export function lastMonths(id: MonthRange['id'], lastMonth: string): MonthRange {
  const months = PRESETS.find(preset => preset.id === id)?.months || 1;
  return { id, from: shiftMonth(lastMonth, -(months - 1)), to: lastMonth };
}

function monthText(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1] ?? '?'} ${year}`;
}

const boxStyle: React.CSSProperties = {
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

/** The date picker's month-only form, for reports that count complete months. */
export function MonthRangePicker({ value, lastMonth, onApply }: {
  value: MonthRange;
  /** Latest complete month; later months cannot be picked. */
  lastMonth: string;
  onApply: (next: MonthRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<MonthRange>(value);
  const [year, setYear] = useState(Number(value.to.slice(0, 4)));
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
      setYear(Number(value.to.slice(0, 4)));
      setPickingEnd(false);
    }
    setOpen(!open);
  }

  function chooseMonth(month: string) {
    if (pickingEnd && month >= draft.from) {
      setDraft({ id: 'custom', from: draft.from, to: month });
      setPickingEnd(false);
    } else {
      setDraft({ id: 'custom', from: month, to: month });
      setPickingEnd(true);
    }
  }

  const valid = (month: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const error = !valid(draft.from) || !valid(draft.to) ? 'Choose both months'
    : draft.from > draft.to ? 'The start month must be on or before the end month'
    : draft.to > lastMonth ? 'Only complete months can be reported'
    : draft.to > shiftMonth(draft.from, MAX_MONTHS - 1) ? `Choose at most ${MAX_MONTHS} months`
    : null;

  return (
    <div ref={root} style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        style={{ ...boxStyle, display: 'inline-flex', alignItems: 'center', gap: 10, fontFamily: fonts.body, fontWeight: 700, cursor: 'pointer', flexWrap: 'wrap' }}
      >
        <Calendar size={15} aria-hidden="true" />
        <span>{PRESETS.find(preset => preset.id === value.id)?.label}</span>
        <span style={{ color: brand.textMuted, fontWeight: 500 }}>
          {value.from === value.to ? monthText(value.to) : `${monthText(value.from)} – ${monthText(value.to)}`}
        </span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose report months"
          style={{ position: 'absolute', zIndex: 40, top: 'calc(100% + 6px)', left: 0, width: 'min(500px, calc(100vw - 72px))', background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 10, boxShadow: '0 18px 48px rgba(0,0,0,0.45)', overflow: 'hidden' }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 180px', borderRight: `1px solid ${brand.border}`, padding: '6px 0' }}>
              {PRESETS.map(preset => (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={draft.id === preset.id}
                  onClick={() => {
                    setPickingEnd(false);
                    const next = preset.id === 'custom' ? { ...draft, id: preset.id } : lastMonths(preset.id, lastMonth);
                    setDraft(next);
                    setYear(Number(next.to.slice(0, 4)));
                  }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 16px', border: 'none', cursor: 'pointer', fontSize: 13, fontFamily: fonts.body, fontWeight: draft.id === preset.id ? 700 : 500, color: draft.id === preset.id ? brand.gold : brand.text, background: draft.id === preset.id ? withAlpha(brand.gold, '18') : 'transparent' }}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div style={{ flex: '2 1 260px', padding: 14 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                {(['from', 'to'] as const).map(field => (
                  <label key={field} style={{ flex: '1 1 110px', fontSize: 12, fontWeight: 700, color: brand.textMuted, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {field === 'from' ? 'Start month' : 'End month'}
                    <input
                      type="month"
                      max={lastMonth}
                      value={draft[field]}
                      onChange={event => {
                        setDraft({ ...draft, id: 'custom', [field]: event.target.value });
                        setPickingEnd(false);
                        if (event.target.value) setYear(Number(event.target.value.slice(0, 4)));
                      }}
                      style={boxStyle}
                    />
                  </label>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <button type="button" aria-label="Previous year" onClick={() => setYear(year - 1)} style={arrowStyle}><ChevronLeft size={16} /></button>
                <span style={{ fontSize: 13, fontWeight: 700 }}>{year}</span>
                <button type="button" aria-label="Next year" onClick={() => setYear(year + 1)} disabled={year >= Number(lastMonth.slice(0, 4))} style={{ ...arrowStyle, opacity: year >= Number(lastMonth.slice(0, 4)) ? 0.35 : 1 }}><ChevronRight size={16} /></button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                {MONTHS.map((label, i) => {
                  const month = `${year}-${String(i + 1).padStart(2, '0')}`;
                  const edge = month === draft.from || month === draft.to;
                  const inside = month > draft.from && month < draft.to;
                  const unavailable = month > lastMonth;
                  return (
                    <button
                      key={month}
                      type="button"
                      aria-label={monthText(month)}
                      aria-pressed={edge || inside}
                      disabled={unavailable}
                      onClick={() => chooseMonth(month)}
                      style={{ height: 34, border: '1px solid transparent', borderRadius: 6, cursor: unavailable ? 'default' : 'pointer', fontSize: 12, fontWeight: edge ? 800 : 500, color: edge ? brand.surface : unavailable ? brand.textMuted : brand.text, opacity: unavailable ? 0.4 : 1, background: edge ? brand.gold : inside ? withAlpha(brand.gold, '22') : 'transparent' }}
                    >
                      {label}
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
