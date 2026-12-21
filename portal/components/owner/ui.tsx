'use client';

import { useState, useEffect, useRef } from 'react';
import type { ReactNode, CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { brand, withAlpha } from '@/lib/ownerBrandTokens';
import {
  ArrowUpRight,
  ArrowDownRight,
  Loader2,
  ChevronUp,
  ChevronDown,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';

// ── CountUp ────────────────────────────────────────────────────────────────

/** Splits "$12.4K" into a prefix, a number and a suffix so only the number animates. */
function splitNumeric(value: string | number): { prefix: string; target: number; decimals: number; suffix: string; grouped: boolean } | null {
  const text = String(value);
  const match = /^([^0-9-]*)(-?[0-9][0-9,]*(?:\.[0-9]+)?)(.*)$/.exec(text);
  if (!match) return null;
  const raw = match[2];
  const target = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(target)) return null;
  return { prefix: match[1], target, decimals: raw.includes('.') ? raw.split('.')[1].length : 0, suffix: match[3], grouped: raw.includes(',') };
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Animates the numeric part of a value from zero when it first appears and
 * whenever it changes. The server render (and reduced motion) shows the
 * final value immediately, so the figure is never wrong or missing.
 */
export function CountUp({ value, duration = 900 }: { value: string | number; duration?: number }) {
  const [shown, setShown] = useState<string>(String(value));
  useEffect(() => {
    const parts = splitNumeric(value);
    if (!parts || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') { setShown(String(value)); return; }
    const format = (n: number) => {
      const fixed = n.toFixed(parts.decimals);
      const body = parts.grouped
        ? Number(fixed).toLocaleString('en-US', { minimumFractionDigits: parts.decimals, maximumFractionDigits: parts.decimals })
        : fixed;
      return `${parts.prefix}${body}${parts.suffix}`;
    };
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(t >= 1 ? String(value) : format(parts.target * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return <>{shown}</>;
}

// ── KPICard ────────────────────────────────────────────────────────────────

type KPIColor = 'default' | 'gold' | 'danger' | 'success' | 'warning';

interface KPICardProps {
  label: string;
  value: string | number;
  unit?: string;
  delta?: number;
  deltaLabel?: string;
  deltaInvert?: boolean;
  icon?: React.ElementType;
  color?: KPIColor;
  href?: string;
  onClick?: () => void;
  active?: boolean;
}

const metricDescriptions: Record<string, string> = {
  'MRR': 'Monthly recurring revenue. Reporting period: current calendar month as of today. When Stripe is connected, this comes live from active Stripe subscriptions (EFT members only). When not connected, it is calculated from the most recent billing events in the database. Not a bank payout, cash balance, or guarantee of future collections.',
  'Collected Today': 'Recorded paid payments processed today. Click to inspect today’s transactions in Billing.',
  'Collected (MTD)': 'Gross recorded paid payments collected since the start of the current calendar month. Click to open the Collected Payments drawer.',
  'Refunded (MTD)': 'Total full and partial refunds recorded since the start of the current calendar month. Click to open the Refunded Transactions drawer.',
  'Net Collected (MTD)': 'Net collections for the current calendar month: Gross Collected (MTD) minus Refunds (MTD) and Active or Lost Disputes (MTD). Won disputes are excluded. Click to open the reconciliation breakdown.',
  'Auto-Pay Rate': 'Percentage of scheduled EFT (auto-pay) charges that collected successfully this month. Calculated as: successful charges ÷ total attempted charges × 100. A failed charge that is retried counts each attempt separately. Does not include one-time card charges or pack purchases.',
  'Past Due': 'Outstanding failed and overdue payment balances awaiting recovery. Click to open the Outstanding Payments drawer.',
  'Revenue Today': 'Scheduled base value of confirmed and completed sessions today, not cash collected today.',
  "Today's Sessions": "Bookings scheduled for today, including cancelled sessions and no-shows. Open the schedule for each booking's status.",
  'Active Members': 'Current active membership summary for this view; Today counts distinct families with active memberships.',
  'Total Cancelled': 'Recorded cancelled memberships within the selected cancellation-date period.',
  'Lost MRR (EFT)': 'Recurring monthly plan value of the cancelled EFT memberships in the selected period, not a refund total.',
  'Unused Sessions': 'Remaining pack sessions recorded on cancelled packages. Missing balances are not estimated.',
  'Revenue at Risk': 'Recorded failed payment amounts awaiting review. This is not a prediction of future collections.',
  'Accounts Affected': 'Failed payment records shown in this view. A family may have more than one failed payment.',
  'LTV': 'Lifetime value is based on actual billed and collected payments recorded in the system — not the face value of purchased packs. A pack sold at a discount shows the discounted amount, not list price.',
  'Lifetime': 'Total collected payments recorded for this member since their join date. Based on actual billed amounts, not the face value of packs purchased.',
  'Engagement': 'Engagement score (0–100) measures how recently a member attended. Decreases by 4 points per day since their last session, flooring at 0. Score of 100 = attended today; below 50 = declining engagement. Does not factor in app logins or non-session activity.',
  'At Risk': 'Members flagged based on attendance and account health. High risk: no session in 14+ days, account paused, or no re-evaluation in 30+ days. Medium risk: 7–13 days since last session. Click "View All" to see individual risk reasons.',
  'Sessions Done': 'Total completed (attended) sessions since the member joined. Click to scroll to the full session history below.',
  'Failed Payments': 'Count of payment events with a failed status recorded this month. Each retry attempt counts separately.',
  'Churn Rate': 'Percentage of members who cancelled or did not renew in the selected period. Losses ÷ opening count. See Retention page for full methodology.',
  'Ad spend': 'Media spend from Meta Insights for the selected account and dates, in the ad account currency. Missing spend is unavailable, not zero.',
  'Meta leads': 'Lead actions of type lead or onsite_conversion.lead_grouped only. Other conversions are not counted. If Meta omits the action, the value is unavailable.',
  'Meta CPL': 'Spend divided by Meta leads for the same window. Recomputed from those totals. Unavailable when leads are missing or zero.',
  'Link CTR': 'Inline link clicks divided by impressions. Recomputed from those totals, not an average of daily rates.',
  'CPC': 'Spend divided by inline link clicks. Recomputed from those totals.',
  'Impressions': 'Impressions reported by Meta for this account and window.',
  'Clicks': 'Inline link clicks reported by Meta for this account and window. Missing clicks are unavailable, not zero.',
  'Reach': 'Unique accounts reached for this exact window. Reach is never added across days, campaigns, or ads.',
  'Frequency': 'Impressions divided by reach for this same window. Unavailable when reach is unavailable.',
  'Ad Spend': 'Total Meta ad spend across all active ads in the selected date window, including ads with zero conversions.',
  'Leads': 'Unique CRM leads captured in the selected date window and attributed to Meta ads. Meta-reported lead actions are shown separately for comparison.',
  'New Customers': 'Distinct new paying customers acquired from leads captured in this date window. Pre-existing paying customers are excluded.',
  'Conversion Rate': 'Percentage of attributed CRM leads from this cohort that became paying customers.',
  'ROAS': 'Return on ad spend: total net revenue collected from this lead cohort divided by total ad spend. Initial revenue is counted once; leads stay in their capture cohort even when they pay later.',
  'Initial Revenue': 'Net upfront revenue collected on first payment from new customers in this lead cohort, after refunds and disputes.',
  'Revenue / Customer (LTV)': 'Realized lifetime value to date: total net revenue collected divided by new paying customers in this cohort.',
  'Acquisition Cost (CAC)': 'Customer acquisition cost: total ad spend divided by new paying customers in this cohort.',
  'Median Speed to Lead': 'Median time from lead capture to the first outbound phone call. Uses median so a single late call does not skew the number.',
  'Called in < 5 Min': 'Share of evaluated leads that received their first outbound call within 5 minutes of capture.',
  'First Human Touch': 'Median time from lead capture to the first outbound call or manual staff SMS, excluding automated workflow texts.',
  'First Automated SMS': 'Median time from lead capture to the first automated workflow SMS, tracked separately from human outreach.',
  'Leads Called': 'Percentage of leads in this cohort that received at least one outbound phone call.',
  'Answer Rate': 'Percentage of outbound calls where the lead answered and connected.',
  'Avg. Attempts (Unbooked)': 'Average number of outbound calls placed to leads that have not booked an appointment yet.',
  'Avg. Call Duration': 'Average duration of connected outbound calls with leads in this cohort.',
};

export function KPICard({ label, value, unit, delta, deltaLabel, deltaInvert = false, icon: Icon, color = 'default', href, onClick, active = false }: KPICardProps) {
  const router = useRouter();
  const rawPositive = (delta ?? 0) >= 0;
  const isGood = deltaInvert ? !rawPositive : rawPositive;
  const isPositive = rawPositive;
  const interactive = Boolean(href || onClick);

  const handleActivate = () => {
    if (onClick) {
      onClick();
    } else if (href) {
      router.push(href);
    }
  };

  return (
    <div
      className={`gx-kpi gx-kpi--${color}${interactive ? ' gx-kpi--interactive' : ''}${active ? ' is-active' : ''}`}
      role={interactive ? (href ? 'link' : 'button') : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-pressed={!href && onClick ? active : undefined}
      onClick={interactive ? handleActivate : undefined}
      onKeyDown={interactive ? (e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleActivate();
        }
      } : undefined}
    >
      <div className="gx-kpi-label">
        <span>{label}</span>
        <span className="gx-kpi-icons">
          {Icon && <Icon size={15} strokeWidth={1.8} aria-hidden="true" />}
          {interactive && <ArrowUpRight size={13} strokeWidth={2} className="gx-kpi-cue" aria-hidden="true" />}
        </span>
      </div>
      <div className="gx-kpi-value">
        <span className="gx-number"><CountUp value={value} /></span>
        {unit && <small>{unit}</small>}
      </div>
      {delta !== undefined && (
        <div className={`gx-kpi-foot gx-trend ${isGood ? 'gx-positive' : 'gx-negative'}`}>
          {isPositive ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
          {isPositive ? '+' : ''}{delta}%
          <span>{deltaLabel || 'vs last month'}</span>
        </div>
      )}
      {deltaLabel && delta === undefined && (
        <div className="gx-kpi-foot"><span>{deltaLabel}</span></div>
      )}
      <details
        className="portal-kpi-explanation"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <summary aria-label={`About ${label}`} title={`About ${label}`}>About this metric</summary>
        <p>{metricDescriptions[label] ?? `${label} summarizes the records shown in this view. Open the related list to inspect individual records.`}
          {deltaLabel ? ` ${deltaLabel}.` : ''}
          {delta !== undefined ? ` Change: ${isPositive ? 'up' : 'down'} ${Math.abs(delta)} percent ${deltaLabel || 'versus last month'}.` : ''}
        </p>
      </details>
    </div>
  );
}

// ── Chip ───────────────────────────────────────────────────────────────────

type ChipColor = 'default' | 'success' | 'warning' | 'danger' | 'info' | 'gold';
type ChipSize = 'md' | 'sm';

export function Chip({ children, color = 'default', size = 'md' }: { children: ReactNode; color?: ChipColor; size?: ChipSize }) {
  return <span className={`gx-chip gx-chip--${color} gx-chip--${size}`}>{children}</span>;
}

// ── OButton ────────────────────────────────────────────────────────────────

type OBtnVariant = 'primary' | 'gold' | 'secondary' | 'ghost';
type OBtnSize = 'sm' | 'md';

export function OButton({
  children,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  onClick,
  disabled = false,
  loading = false,
  style: extraStyle = {},
  type = 'button',
}: {
  children?: ReactNode;
  variant?: OBtnVariant;
  size?: OBtnSize;
  icon?: React.ElementType;
  /** May return a Promise; the button stays busy (and can't be clicked again) until it settles. */
  onClick?: () => unknown;
  disabled?: boolean;
  /** Shows the spinner and blocks clicks. */
  loading?: boolean;
  style?: CSSProperties;
  type?: 'button' | 'submit' | 'reset';
}) {
  const [clickPending, setClickPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const busy = loading || clickPending || Icon === Loader2;
  const spinner = <span className="gx-btn-spinner" aria-hidden="true"><span className="gx-spinner" style={{ width: size === 'sm' ? 12 : 14, height: size === 'sm' ? 12 : 14 }} /></span>;
  return (
    <button
      type={type}
      onClick={() => {
        const result = onClick?.();
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          setClickPending(true);
          void (result as Promise<unknown>).finally(() => { if (mounted.current) setClickPending(false); });
        }
      }}
      disabled={disabled || loading || clickPending}
      aria-busy={busy || undefined}
      className={`gx-btn gx-btn--${variant} gx-btn--${size}`}
      style={extraStyle}
    >
      {busy ? spinner : Icon && <Icon size={size === 'sm' ? 13 : 15} strokeWidth={2} />}
      {children}
    </button>
  );
}

// ── PageHeader ─────────────────────────────────────────────────────────────

export function PageHeader({ title, subtitle, actions, breadcrumb }: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  breadcrumb?: string;
}) {
  const headerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = headerRef.current;
    const main = header?.closest('main');
    if (!header || !main) return;
    const measure = () => main.style.setProperty('--portal-page-header-height', `${header.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => {
      observer.disconnect();
      main.style.removeProperty('--portal-page-header-height');
    };
  }, []);
  return (
    <div ref={headerRef} className="portal-page-header gx-pagehead">
      {breadcrumb && <div className="gx-pagehead-eyebrow">{breadcrumb}</div>}
      <div className="portal-page-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <div>
          <h1 className="gx-pagehead-title">{title}</h1>
          {subtitle && <div className="gx-pagehead-subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="portal-page-header-actions" style={{ display: 'flex', gap: 8, flexShrink: 0 }}>{actions}</div>}
      </div>
    </div>
  );
}

// ── SectionHeader ──────────────────────────────────────────────────────────

export function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="gx-section-head">
      <div>
        <div className="gx-section-title">{title}</div>
        {subtitle && <div className="gx-section-subtitle">{subtitle}</div>}
      </div>
      {action}
    </div>
  );
}

// ── OPageBody ──────────────────────────────────────────────────────────────

export function OPageBody({ children, className, style = {} }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={className ? `gx-page ${className}` : 'gx-page'} style={style}>
      {children}
    </div>
  );
}

// ── OCard ──────────────────────────────────────────────────────────────────

export function OCard({ children, padding = 20, style = {}, className }: { children: ReactNode; padding?: number; style?: CSSProperties; className?: string }) {
  return (
    <div className={className ? `gx-card ${className}` : 'gx-card'} style={{ padding, ...style }}>
      {children}
    </div>
  );
}

// ── OTable ─────────────────────────────────────────────────────────────────

export interface TableColumn<T> {
  label: string;
  key: keyof T | string;
  align?: 'left' | 'right' | 'center';
  render?: (row: T) => ReactNode;
  sortable?: boolean;
}

export function OTable<T extends Record<string, unknown>>({
  columns,
  rows,
  onRowClick,
  emptyTitle = 'Nothing to show yet',
  emptyMessage,
  ariaLabel = 'Data table. Scroll horizontally to view all columns.',
}: {
  columns: TableColumn<T>[];
  rows: T[];
  onRowClick?: (row: T) => void;
  /** Heading shown in the designed empty state when there are no rows. */
  emptyTitle?: string;
  emptyMessage?: ReactNode;
  ariaLabel?: string;
}) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const sorted = sortKey
    ? [...rows].sort((a, b) => {
        const av = a[sortKey as keyof T];
        const bv = b[sortKey as keyof T];
        if (av === undefined || av === null) return 1;
        if (bv === undefined || bv === null) return -1;
        const cmp = typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      })
    : rows;

  return (
    <div className="portal-table-scroll gx-table-wrap" role="region" aria-label={ariaLabel} tabIndex={0}>
      <table className="gx-table">
        <thead>
          <tr>
            {columns.map((col, i) => {
              const active = col.sortable && sortKey === String(col.key);
              return (
                <th
                  key={i}
                  aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                  className={`${col.align === 'right' ? 'is-right' : col.align === 'center' ? 'is-center' : ''} ${active ? 'is-sorted' : ''}`.trim() || undefined}
                >
                  {col.sortable ? (
                    <button type="button" className="portal-sort-button gx-sort" onClick={() => handleSort(String(col.key))}
                      aria-label={`Sort by ${col.label}${active ? `, currently ${sortDir === 'asc' ? 'ascending' : 'descending'}` : ''}`}>
                      {col.label}
                      <span className="gx-sort-icon" aria-hidden="true">
                        {active && sortDir === 'desc' ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
                      </span>
                    </button>
                  ) : col.label}
                </th>
              );
            })}
          </tr>
        </thead>
        {/* Re-keyed on sort so rows fade into their new order. */}
        <tbody key={`${sortKey ?? 'none'}-${sortDir}`} className={sortKey ? 'gx-sorted-body' : undefined}>
          {sorted.length === 0 ? (
            <tr className="gx-table-empty-row">
              <td colSpan={columns.length}>
                <div className="gx-table-empty">
                  <strong>{emptyTitle}</strong>
                  {emptyMessage ? <span>{emptyMessage}</span> : null}
                </div>
              </td>
            </tr>
          ) : sorted.map((row, i) => (
            <tr
              key={i}
              className={onRowClick ? 'is-clickable' : undefined}
              onClick={() => onRowClick?.(row)}
              tabIndex={onRowClick ? 0 : undefined}
              aria-label={onRowClick ? `Open row ${i + 1}` : undefined}
              onKeyDown={onRowClick ? (event) => {
                if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
                  event.preventDefault();
                  onRowClick(row);
                }
              } : undefined}
            >
              {columns.map((col, j) => (
                <td key={j} className={col.align === 'right' ? 'is-right' : col.align === 'center' ? 'is-center' : undefined}>
                  {col.render ? col.render(row) : String(row[col.key as keyof T] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── MiniLineChart ──────────────────────────────────────────────────────────

export function MiniLineChart({ data, color = brand.goldDeep, height = 60, fill = true }: { data: number[]; color?: string; height?: number; fill?: boolean }) {
  if (data.length < 2) return null;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const points = data.map((v, i) => ({ x: (i / (data.length - 1)) * 100, y: 100 - ((v - min) / range) * 100 }));
  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const fillD = fill ? `${pathD} L100,100 L0,100 Z` : '';
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: '100%', height }}>
      {fill && <path d={fillD} fill={`${withAlpha(color, '22')}`} />}
      <path d={pathD} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// ── BarChart ───────────────────────────────────────────────────────────────

export function BarChart({ data, color, height = 160 }: {
  data: Array<{ label: string; value: number; highlight?: boolean }>;
  color?: string;
  height?: number;
}) {
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <div className="gx-barchart" style={{ height }}>
      {data.map((d, i) => (
        <div key={i} className="gx-barchart-col">
          <div className="gx-barchart-value">{d.value}</div>
          <div className={`gx-bar ${d.highlight ? 'is-highlight' : ''}`} title={`${d.label}: ${d.value}`}
            style={{ height: `${(d.value / max) * 100}%`, animationDelay: `${Math.min(i, 16) * 35}ms`, ...(color ? { background: color } : {}) }} />
          <div className="gx-barchart-label">{d.label}</div>
        </div>
      ))}
    </div>
  );
}

// ── DonutChart ─────────────────────────────────────────────────────────────

export function DonutChart({ data, size = 140 }: { data: Array<{ value: number; color: string }>; size?: number }) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  let cumulative = 0;
  const radius = size / 2 - 10;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg className="gx-donut" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--gx-line)" strokeWidth={10} />
      {data.map((d, i) => {
        const pct = total > 0 ? d.value / total : 0;
        const strokeDasharray = `${pct * circumference} ${circumference}`;
        const strokeDashoffset = -cumulative * circumference;
        cumulative += pct;
        return (
          <circle key={i} cx={size / 2} cy={size / 2} r={radius} fill="none"
            stroke={d.color} strokeWidth={10} className="gx-donut-arc" style={{ animationDelay: `${i * 90}ms` }}
            strokeDasharray={strokeDasharray} strokeDashoffset={strokeDashoffset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        );
      })}
    </svg>
  );
}

// ── Notice (inline status banner) ──────────────────────────────────────────

type NoticeTone = 'info' | 'success' | 'warning' | 'danger';
const NOTICE_ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, danger: XCircle } as const;

/** Inline banner for page-level errors and results. Replaces ad-hoc coloured boxes. */
export function Notice({ tone = 'info', title, children, onDismiss, style }: {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  onDismiss?: () => void;
  style?: CSSProperties;
}) {
  const Icon = NOTICE_ICONS[tone];
  return (
    <div className={`gx-notice gx-notice--${tone}`} role={tone === 'danger' ? 'alert' : 'status'} style={style}>
      <Icon size={16} aria-hidden="true" />
      <div className="gx-notice-body">
        {title ? <strong>{title}</strong> : null}
        {children ? <div>{children}</div> : null}
      </div>
      {onDismiss ? (
        <button type="button" className="gx-notice-close" aria-label="Dismiss" onClick={onDismiss}><X size={14} /></button>
      ) : null}
    </div>
  );
}

// ── FlashToast ─────────────────────────────────────────────────────────────

/**
 * Floating toast for a page's existing single message state. Pass the
 * message (or null) and the page keeps its own timing; the toast slides in
 * and fades out using the shared toast styling.
 */
export function FlashToast({ message, tone, onDismiss }: {
  message: ReactNode | null | undefined;
  tone?: NoticeTone;
  onDismiss?: () => void;
}) {
  const [shown, setShown] = useState<ReactNode | null>(message ?? null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (message) { setShown(message); setLeaving(false); return; }
    if (!shown) return;
    setLeaving(true);
    const timer = setTimeout(() => { setShown(null); setLeaving(false); }, 200);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);
  if (!shown) return null;
  const text = typeof shown === 'string' ? shown : '';
  const resolved: NoticeTone = tone ?? (/fail|error|could not|couldn|unable|not sent|denied|invalid/i.test(text) ? 'danger'
    : /not configured|no email|no phone|skipped|warning/i.test(text) ? 'warning'
    : /sent|saved|copied|exported|logged|cancelled|created|updated|added|removed|deleted|success|✓|done|complete/i.test(text) ? 'success' : 'info');
  const Icon = NOTICE_ICONS[resolved];
  return (
    <div className="ui-toast-region gx-flash-region" aria-live="polite">
      <div className={`ui-toast ui-toast--${resolved} ${leaving ? 'is-leaving' : ''}`} role={resolved === 'danger' ? 'alert' : 'status'}>
        <Icon size={17} aria-hidden="true" />
        <div className="ui-toast-body"><strong>{shown}</strong></div>
        {onDismiss ? (
          <button type="button" className="ui-iconbtn ui-iconbtn--sm" style={{ width: 24, height: 24, marginTop: -2 }} aria-label="Dismiss" onClick={onDismiss}>
            <X size={14} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ── Avatar ─────────────────────────────────────────────────────────────────

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <span className="gx-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden="true">
      {(name || '?').trim().charAt(0).toUpperCase()}
    </span>
  );
}

// ── OOverlay ───────────────────────────────────────────────────────────────

/**
 * Backdrop for the owner pages' own dialogs. It fades and pops the dialog in,
 * and when `open` turns false it keeps the last content on screen for a
 * moment so it can animate out instead of vanishing.
 */
export function OOverlay({ open = true, children, zIndex = 200, variant = 'modal', onClick, ...rest }: {
  open?: boolean;
  children: ReactNode;
  zIndex?: number;
  variant?: 'modal' | 'drawer';
  onClick?: React.MouseEventHandler<HTMLDivElement>;
  role?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
  'aria-modal'?: boolean | 'true' | 'false';
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  const [mounted, setMounted] = useState(open);
  const lastChildren = useRef<ReactNode>(children);
  if (open) lastChildren.current = children;
  useEffect(() => {
    if (open) { setMounted(true); return; }
    if (prefersReducedMotion()) { setMounted(false); return; }
    const timer = setTimeout(() => setMounted(false), 180);
    return () => clearTimeout(timer);
  }, [open]);
  if (!open && !mounted) return null;
  return (
    <div
      {...rest}
      className={`gx-overlay gx-overlay--${variant}`}
      data-state={open ? 'open' : 'closing'}
      onClick={open ? onClick : undefined}
      style={{ zIndex }}
    >
      {open ? children : lastChildren.current}
    </div>
  );
}
