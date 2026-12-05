import 'server-only';
import { createServiceClient } from '../../supabase/serviceClient';
import { graphApiVersion } from './graphClient';
import type { AdCreativeSummary, ReportSync } from '../types';
import { hasAdHierarchy, type SavedAdHierarchy } from './hierarchy';

export type ReportKind = 'profile' | 'series' | 'ads-daily' | 'ads-range' | 'children-ad' | 'children-adset' | 'audience' | 'creatives';
export interface SavedPayload<T> {
  value: T;
  from: string | null;
  to: string | null;
  full_sync_at: string;
}
export interface Snapshot<T = unknown> {
  cache_key: string;
  account_id: string;
  kind: ReportKind;
  parent_id: string | null;
  range_from: string | null;
  range_to: string | null;
  payload: SavedPayload<T> | null;
  last_success_at: string | null;
  next_attempt_at: string;
  state: 'queued' | 'running' | 'idle' | 'error';
  lease_token: string | null;
}

// Daily series share one durable coverage window across visits and dates.
// Non-additive period metrics retain exact-window keys, never daily sums.
export function savedReportKey(account: string, kind: ReportKind, from?: string, to?: string, parent?: string): string {
  const daily = kind === 'series' || kind === 'ads-daily' || kind === 'profile' || kind === 'creatives';
  return [graphApiVersion(), '7d_click,1d_view', account, kind, parent ?? '', ...(daily ? [] : [from ?? '', to ?? ''])].join('|');
}

export function reportSync(row: Snapshot, now = Date.now()): ReportSync {
  const historical = !['series','ads-daily'].includes(row.kind) && row.range_to
    && Date.parse(`${row.range_to}T00:00:00Z`) < now - 29 * 86_400_000;
  const ttl = ['profile', 'creatives'].includes(row.kind) || historical ? 86_400_000 : 3_600_000;
  return {
    state: !row.payload && row.state !== 'error' ? 'importing' : row.state === 'queued' || row.state === 'running' ? 'refreshing' : row.state === 'error' ? 'error' : 'ready',
    last_success_at: row.last_success_at,
    next_refresh_at: row.last_success_at ? new Date(Date.parse(row.last_success_at) + ttl).toISOString() : null,
    retry_at: row.state === 'error' ? row.next_attempt_at : null,
    stale: !row.last_success_at || now - Date.parse(row.last_success_at) >= ttl,
    message: row.state === 'error' ? 'Facebook sync is delayed. Saved results are still available; another attempt is scheduled.' : null,
  };
}

/** Called only after requireMarketingReporting has resolved the authorized account.
 * Never makes a Facebook request, including on cold start or force refresh. */
export async function loadSavedReport<T>(
  account: string, kind: ReportKind, input: { from?: string; to?: string; parent?: string; refresh?: boolean } = {},
): Promise<{ value: T | null; sync: ReportSync; coverage: { from: string; to: string } | null }> {
  const { data, error } = await createServiceClient().rpc('request_marketing_report', {
    p_key: savedReportKey(account, kind, input.from, input.to, input.parent),
    p_account: account, p_kind: kind, p_from: input.from ?? null, p_to: input.to ?? null,
    p_parent: input.parent ?? null, p_refresh: input.refresh ?? false,
  });
  if (error || !data) throw new Error('Stored Meta reporting is not available. The reporting storage migration and worker must be installed.');
  const row = (Array.isArray(data) ? data[0] : data) as unknown as Snapshot<T>;
  if (!row?.cache_key) throw new Error('Stored Meta reporting returned an invalid snapshot');
  return {
    value: row.payload?.value ?? null,
    sync: reportSync(row),
    coverage: row.payload?.from && row.payload.to ? { from: row.payload.from, to: row.payload.to } : null,
  };
}

/** Reuse the canonical ad import for every campaign, ad set and date range.
 * Legacy snapshots get one cooldown-protected enrichment, not one job per
 * parent. Range expansion uses the same durable key and queue protections. */
async function queueFormatUpgrade(account: string, kind: 'ads-daily' | 'creatives', lastSuccess: string | null) {
  const now = new Date().toISOString();
  const queued = await createServiceClient().from('marketing_report_snapshots')
    .update({ state: 'queued', last_requested_at: now })
    .eq('cache_key', savedReportKey(account, kind))
    .eq('account_id', account).eq('state', 'idle')
    .eq('last_success_at', lastSuccess)
    .lte('next_attempt_at', now);
  if (queued.error) throw new Error('Could not queue the saved reporting format upgrade');
}

export async function loadSavedCreatives(account: string) {
  let saved = await loadSavedReport<AdCreativeSummary[]>(account, 'creatives');
  if (saved.sync.state === 'ready' && saved.value?.some(ad => ad.details?.version !== 1)) {
    await queueFormatUpgrade(account, 'creatives', saved.sync.last_success_at);
    saved = await loadSavedReport<AdCreativeSummary[]>(account, 'creatives');
  }
  return saved;
}

export async function loadSavedAdHierarchy(
  account: string, input: { from: string; to: string; refresh?: boolean },
  initial?: Awaited<ReturnType<typeof loadSavedReport<SavedAdHierarchy>>>,
) {
  let saved = initial ?? await loadSavedReport<SavedAdHierarchy>(account, 'ads-daily', input);
  if (saved.value && !hasAdHierarchy(saved.value) && saved.sync.state === 'ready') {
    // A format upgrade must not wait for the manual-refresh cooldown. Compare
    // and swap only an idle legacy snapshot; never interrupt a lease or retry
    // backoff. Concurrent visits can queue this one-time import only once.
    await queueFormatUpgrade(account, 'ads-daily', saved.sync.last_success_at);
    saved = await loadSavedReport<SavedAdHierarchy>(account, 'ads-daily', input);
  }
  const covered = saved.coverage && saved.coverage.from <= input.from && saved.coverage.to >= input.to;
  if (hasAdHierarchy(saved.value) && covered) return saved;
  return {
    ...saved,
    value: null,
    sync: {
      ...saved.sync, state: saved.sync.state === 'error' ? 'error' as const : 'importing' as const,
      last_success_at: null, next_refresh_at: null, stale: true,
    },
  };
}
