'use client';

import { useState } from 'react';
import { Chip, SectionHeader } from '@/components/owner/ui';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { roundedPercent } from '@/lib/marketing/compare';
import { formatCount, formatCpl, formatMinor, formatPercent, formatSyncedAt } from '@/lib/marketing/metrics';
import {
  ATTENTION_LABELS,
  CPL_ATTENTION_MULTIPLE,
  buildPortfolioRows,
  sortPortfolioRows,
  type AttentionFlag,
  type PortfolioLocation,
  type PortfolioReport,
  type PortfolioRow,
  type PortfolioSortKey,
} from '@/lib/marketing/portfolio';

const controlStyle = {
  background: brand.surfaceAlt,
  color: brand.text,
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 13,
  fontFamily: fonts.body,
};

const SORTS: Array<{ key: PortfolioSortKey; dir: 'asc' | 'desc'; label: string }> = [
  { key: 'location', dir: 'asc', label: 'Location' },
  { key: 'spend', dir: 'desc', label: 'Spend' },
  { key: 'leads', dir: 'desc', label: 'Leads' },
  { key: 'cpl', dir: 'asc', label: 'CPL' },
  { key: 'ctr', dir: 'desc', label: 'CTR' },
  { key: 'cpc', dir: 'asc', label: 'CPC' },
  { key: 'synced', dir: 'desc', label: 'Last synced' },
];

function flagColor(flag: AttentionFlag): 'danger' | 'warning' | 'default' {
  if (flag === 'high_cpl' || flag === 'spend_no_leads' || flag === 'sync_error') return 'danger';
  if (flag === 'no_recent_delivery') return 'warning';
  return 'default';
}

function DeltaMark({ value, invert = false }: { value: number | null; invert?: boolean }) {
  const rounded = roundedPercent(value);
  if (rounded === null) return null;
  const up = rounded > 0;
  const flat = rounded === 0;
  const good = invert ? rounded <= 0 : rounded >= 0;
  const arrow = up ? '▲' : flat ? '–' : '▼';
  const text = flat ? '0%' : `${up ? '+' : ''}${rounded}%`;
  return (
    <span style={{ color: flat ? brand.textMuted : good ? brand.success : brand.danger, fontWeight: 700, fontSize: 11 }}>
      {` ${arrow} ${text}`}
    </span>
  );
}

function metricText(row: PortfolioRow, pending: boolean, kind: 'spend' | 'leads' | 'cpl' | 'ctr' | 'cpc'): string {
  if (!row.linked) return kind === 'spend' ? 'Not linked' : '—';
  if (row.error) return kind === 'spend' ? 'Sync error' : '—';
  if (pending && row.spend_minor === null && row.leads === null) return 'Loading…';
  if (kind === 'spend') return formatMinor(row.spend_minor, row.currency);
  if (kind === 'leads') return formatCount(row.leads);
  if (kind === 'cpl') return formatCpl(row.spend_minor, row.leads, row.currency);
  if (kind === 'ctr') return formatPercent(row.link_ctr);
  return formatMinor(row.cpc_minor, row.currency);
}

export function PortfolioSection({
  locations,
  reports,
  errors,
  pending,
  from,
  to,
  now,
  onOpen,
}: {
  locations: PortfolioLocation[];
  reports: Record<string, PortfolioReport | undefined>;
  errors: Record<string, string | undefined>;
  pending: string[];
  from: string;
  to: string;
  now?: Date;
  onOpen: (locationId: string) => void;
}) {
  const [sortKey, setSortKey] = useState<PortfolioSortKey>('spend');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  if (locations.length === 0) return null;
  const built = buildPortfolioRows({ locations, reports, errors, from, to, now });
  const rows = sortPortfolioRows(built.rows, sortKey, sortDir);
  const currencies = [...new Set(rows.map((row) => row.currency).filter((currency): currency is string => Boolean(currency)))];
  const currency = currencies.length === 1 ? currencies[0] : null;
  const portfolioCpl = built.portfolioCpl === null || !currency
    ? 'Portfolio CPL unavailable'
    : `Portfolio CPL ${formatMinor(built.portfolioCpl, currency)}`;

  function chooseSort(key: PortfolioSortKey, dir: 'asc' | 'desc') {
    if (sortKey === key) {
      setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    setSortDir(dir);
  }

  return (
    <section className="mkt-portfolio" aria-label="Location portfolio" style={{ marginBottom: 22 }}>
      <SectionHeader
        title="Locations"
        subtitle={`${portfolioCpl}. CPL above ${CPL_ATTENTION_MULTIPLE}× that figure, spend with no leads, a quiet 7 days, or a sync problem needs attention.`}
        action={(
          <label style={{ color: brand.textMuted, fontSize: 11, fontWeight: 700, letterSpacing: 0.4 }}>
            Sort
            <select
              aria-label="Sort locations"
              value={sortKey}
              style={{ ...controlStyle, marginLeft: 8 }}
              onChange={(event) => {
                const option = SORTS.find((item) => item.key === event.target.value);
                if (!option) return;
                setSortKey(option.key);
                setSortDir(option.dir);
              }}
            >
              {SORTS.map((option) => (
                <option key={option.key} value={option.key}>{option.label}</option>
              ))}
            </select>
          </label>
        )}
      />
      <div className="mkt-table-scroll" style={{ background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 12 }}>
        <table className="mkt-entity-table">
          <thead>
            <tr style={{ background: brand.surfaceAlt, color: brand.textMuted, fontFamily: fonts.display }}>
              {SORTS.map((column) => (
                <th key={column.key} aria-sort={sortKey === column.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => chooseSort(column.key, column.dir)} style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', letterSpacing: '0.08em' }}>
                    {column.label}{sortKey === column.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
              <th>Attention</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const waiting = pending.includes(row.locationId);
              const synced = !row.linked
                ? 'Not linked'
                : row.mode === 'live' && row.fetchedAt
                  ? formatSyncedAt(row.fetchedAt, reports[row.locationId]?.timezone ?? null)
                  : row.mode === 'sample'
                    ? 'Sample'
                    : '—';
              return (
                <tr
                  key={row.locationId}
                  onClick={() => onOpen(row.locationId)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onOpen(row.locationId);
                    }
                  }}
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                >
                  <td data-label="Location" style={{ textAlign: 'left' }}>
                    <div style={{ fontWeight: 700 }}>{row.locationName}</div>
                    {row.tenantName && <div style={{ fontSize: 11, color: brand.textMuted }}>{row.tenantName}</div>}
                    {row.error && <div style={{ fontSize: 11, color: brand.danger, whiteSpace: 'normal' }}>{row.error}</div>}
                  </td>
                  <td data-label="Spend">{metricText(row, waiting, 'spend')}<DeltaMark value={row.deltas.spend} /></td>
                  <td data-label="Leads">{metricText(row, waiting, 'leads')}<DeltaMark value={row.deltas.leads} /></td>
                  <td data-label="CPL">{metricText(row, waiting, 'cpl')}<DeltaMark value={row.deltas.cpl} invert /></td>
                  <td data-label="CTR">{metricText(row, waiting, 'ctr')}<DeltaMark value={row.deltas.ctr} /></td>
                  <td data-label="CPC">{metricText(row, waiting, 'cpc')}<DeltaMark value={row.deltas.cpc} invert /></td>
                  <td data-label="Last synced">{synced}</td>
                  <td data-label="Attention">
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
                      {row.flags.length === 0 && <span style={{ color: brand.textMuted }}>—</span>}
                      {row.flags.map((flag) => (
                        <Chip key={flag} size="sm" color={flagColor(flag)}>{ATTENTION_LABELS[flag]}</Chip>
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
