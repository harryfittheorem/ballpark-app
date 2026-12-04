/**
 * Client-side CSV for the marketing view already on screen.
 * Numbers have no currency symbol and no thousands separator.
 * A null CPL is an empty cell. Reach is not included.
 */
import { minorExponent } from './metrics';
import type { AudienceSegmentGroup, MetricBlock } from './types';

export const METRIC_HEADERS = ['spend', 'impressions', 'clicks', 'leads', 'link_ctr', 'cpc', 'cpl'] as const;

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(headers: string[], rows: Array<Array<string | number | null>>): string {
  const lines = [headers.map((header) => csvCell(header)).join(',')];
  for (const row of rows) lines.push(row.map((cell) => csvCell(cell)).join(','));
  return `${lines.join('\n')}\n`;
}

/** Major units for a minor-unit amount. Blank when the amount is null. */
export function plainMoney(amount: number | null, currency: string | null): string {
  if (amount === null) return '';
  const exp = minorExponent(currency);
  if (exp === null) return String(amount);
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(amount));
  const factor = 10 ** exp;
  const whole = Math.floor(abs / factor);
  if (exp === 0) return `${sign}${whole}`;
  const frac = String(abs % factor).padStart(exp, '0');
  return `${sign}${whole}.${frac}`;
}

export function plainCount(value: number | null): string {
  if (value === null) return '';
  return String(value);
}

/** A ratio such as link CTR, as a plain decimal. Blank when null. */
export function plainRatio(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return String(rounded);
}

export function metricCells(row: Pick<MetricBlock, 'spend_minor' | 'impressions' | 'inline_link_clicks' | 'leads' | 'link_ctr' | 'cpc_minor' | 'cpl_minor'>, currency: string | null): string[] {
  return [
    plainMoney(row.spend_minor, currency),
    plainCount(row.impressions),
    plainCount(row.inline_link_clicks),
    plainCount(row.leads),
    plainRatio(row.link_ctr),
    plainMoney(row.cpc_minor, currency),
    row.cpl_minor === null ? '' : plainMoney(row.cpl_minor, currency),
  ];
}

export function dailyCsv(rows: Array<MetricBlock & { date: string }>, currency: string | null): string {
  return toCsv(
    ['date', ...METRIC_HEADERS],
    rows.map((row) => [row.date, ...metricCells(row, currency)]),
  );
}

export function entityCsv(rows: Array<MetricBlock & { name: string; id: string }>, currency: string | null): string {
  return toCsv(
    ['name', 'id', ...METRIC_HEADERS],
    rows.map((row) => [row.name, row.id, ...metricCells(row, currency)]),
  );
}

export function topAdsCsv(
  rows: Array<MetricBlock & { name: string; id: string; status: string | null; format: string | null }>,
  currency: string | null,
): string {
  return toCsv(
    ['name', 'id', 'status', 'format', ...METRIC_HEADERS],
    rows.map((row) => [row.name, row.id, row.status, row.format, ...metricCells(row, currency)]),
  );
}

/** One file for every audience breakdown. Reach is not a column. */
export function audienceCsv(groups: readonly AudienceSegmentGroup[], currency: string | null): string {
  const rows: Array<Array<string | number | null>> = [];
  for (const group of groups) {
    for (const row of group.rows) {
      rows.push([group.title, row.label, ...metricCells(row, currency)]);
    }
  }
  return toCsv(['breakdown', 'segment', ...METRIC_HEADERS], rows);
}

export function exportFilename(locationName: string, from: string, to: string, kind: string): string {
  const slug = locationName
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'location';
  const safeKind = kind.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'export';
  return `${slug}-${from}-to-${to}-${safeKind}.csv`;
}

export function downloadCsv(filename: string, csv: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
