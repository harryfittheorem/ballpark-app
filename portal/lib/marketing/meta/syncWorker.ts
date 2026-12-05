import 'server-only';
import { createServiceClient } from '../../supabase/serviceClient';
import { fetchAccountNode, fetchAccountSeries, fetchAdDaily, fetchAdAggregate, fetchChildEntities, fetchAudienceBreakdowns, type AccountSeries, type AdDailyRow } from './insights';
import { fetchAdCreatives, fetchAdImages, hashesForAds, presentCreative } from './creatives';
import { MetaGraphError, RETRYABLE_META_CODES, type GraphClientOptions } from './graphClient';
import { savedReportKey, type SavedPayload, type Snapshot } from './savedReports';
import { addIsoDays, formatDateInTimeZone } from '../metrics';
import { AD_HIERARCHY_VERSION, hasAdHierarchy } from './hierarchy';

type Rows = { rows: AdDailyRow[]; currency: string | null; incomplete: boolean };
const DAY = 86_400_000;

/** Meta expresses usage as percentages; BUC headers may also specify estimated
 * minutes until access recovers. Retry-After may be seconds or an HTTP date. */
export function providerCooldown(headers: Headers, now = Date.now()): number {
  const retry = headers.get('retry-after');
  let seconds = retry ? (/^\d+$/.test(retry) ? Number(retry) : Math.max(0, (Date.parse(retry) - now) / 1000)) : 0;
  function visit(value: unknown) {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== 'object') return;
    const row = value as Record<string, unknown>;
    if (['call_count', 'total_cputime', 'total_time', 'acc_id_util_pct'].some(key => Number(row[key]) >= 80)) seconds = Math.max(seconds, 900);
    const minutes = Number(row.estimated_time_to_regain_access);
    if (Number.isFinite(minutes) && minutes > 0) seconds = Math.max(seconds, minutes * 60);
    Object.values(row).forEach(visit);
  }
  for (const name of ['x-app-usage', 'x-ad-account-usage', 'x-business-use-case-usage']) {
    try { visit(JSON.parse(headers.get(name) ?? '{}')); } catch { /* Not valid usage metadata. */ }
  }
  return Number.isFinite(seconds) ? Math.min(86400, Math.ceil(seconds)) : 0;
}

/** Replace the refreshed dates, including deletions/zero-delivery days, not
 * just matching IDs. Never add a second copy of a provider row. */
export function replaceDays<T extends { date: string }>(previous: T[], incoming: T[], from: string, to: string): T[] {
  return [...previous.filter(row => row.date < from || row.date > to), ...incoming];
}

export function incrementalWindow(row: Snapshot, now = Date.now()): { from: string; to: string; full: boolean } {
  if (!row.range_from || !row.range_to) throw new Error('A reporting range is required');
  const prior = row.payload;
  const full = !prior?.from || !prior.to || row.range_from < prior.from
    || row.kind === 'ads-daily' && !hasAdHierarchy(prior.value)
    || now - Date.parse(prior.full_sync_at) >= DAY;
  return {
    from: full ? row.range_from : [row.range_from, addIsoDays(prior!.to!, -28)].sort().at(-1)!,
    to: row.range_to,
    full,
  };
}

/** Defense in depth: provider credentials/cursors must never enter snapshots. */
export function safeSnapshot(value: unknown): unknown {
  const token = process.env.META_SYSTEM_USER_TOKEN?.trim();
  if (typeof value === 'string') {
    if (token && value.includes(token)) return null;
    if (/access_token|appsecret_proof/i.test(value)) return null;
    return value;
  }
  if (Array.isArray(value)) return value.map(safeSnapshot);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) =>
      !/^(access_token|appsecret_proof|paging|cursors)$/i.test(key))
      .map(([key, item]) => [key, safeSnapshot(item)]));
  }
  return value;
}

async function allowedAccount(account: string): Promise<boolean> {
  // Recheck links before every job, so unlinking an account stops queued work.
  const db = createServiceClient();
  const { data, error } = await db.from('marketing_ad_account_links').select('location_id').eq('ad_account_id', account).limit(1);
  if (error) throw new Error('Could not verify reporting account');
  if (data?.length) return true;
  const { parseAdAccountMap } = await import('../accounts');
  return Object.values(parseAdAccountMap(process.env.META_AD_ACCOUNT_MAP).map).includes(account);
}

async function fetchJob(row: Snapshot): Promise<SavedPayload<unknown>> {
  const db = createServiceClient();
  const controller = new AbortController();
  // No immediate retry storm: the durable queue owns retries and cooldowns.
  const options: GraphClientOptions = {
    maxRetries: 0, minGapMs: 500, signal: controller.signal,
    beforeRequest: async () => {
      const control = await db.from('marketing_sync_control').select('pause_until').eq('id', true).single();
      if (control.error) throw new MetaGraphError('Reporting usage budget is unavailable');
      if (Date.parse(control.data.pause_until) > Date.now()) throw new MetaGraphError('Reporting is cooling down');
    },
    onResponse: async (response) => {
      let seconds = Math.max(providerCooldown(response.headers), response.status === 429 ? 900 : 0);
      if (!response.ok) {
        try {
          const body = await response.clone().json() as { error?: { code?: number } };
          if (body.error?.code && RETRYABLE_META_CODES.has(body.error.code)) seconds = Math.max(seconds, 900);
        } catch { /* A non-JSON response still uses the HTTP status and headers. */ }
      }
      if (seconds) {
        const paused = await db.rpc('pause_marketing_sync', { p_seconds: seconds });
        if (paused.error) throw new MetaGraphError('Could not persist reporting cooldown');
      }
    },
  };
  const now = new Date().toISOString();
  let value: unknown;
  let fullSyncAt = now;
  try {
  if (row.kind === 'profile') {
    value = await fetchAccountNode(row.account_id, options);
  } else if (row.kind === 'creatives') {
    const { data, error } = await db.from('marketing_report_snapshots').select('payload')
      .eq('account_id', row.account_id).in('kind', ['ads-daily','ads-range']).not('payload', 'is', null).limit(500);
    if (error) throw new Error('Could not load saved ad IDs');
    const prior = (data ?? []) as Array<{ payload: SavedPayload<Rows> | null }>;
    const ids = [...new Set(prior.flatMap(item => item.payload?.value.rows ?? []).map(item => item.id))];
    const fetched = ids.length ? await fetchAdCreatives(row.account_id, ids, options) : { ads: [], incomplete: false };
    const images = fetched.ads.length ? await fetchAdImages(row.account_id, hashesForAds(fetched.ads), options) : { images: {}, incomplete: false };
    if (images.incomplete) throw new Error('Creative import is incomplete');
    value = fetched.ads.map(node => presentCreative(node, images.images)).filter(Boolean);
  } else {
    if (!row.range_from || !row.range_to) throw new Error('A reporting range is required');
    if (row.kind === 'series' || row.kind === 'ads-daily') {
      // Expand canonical coverage through today without reimporting old days
      // every hour. A daily full reconciliation captures late attribution.
      const profileResult = await db.from('marketing_report_snapshots').select('payload')
        .eq('cache_key', savedReportKey(row.account_id, 'profile')).maybeSingle();
      if (profileResult.error) throw new Error('Could not load account timezone');
      const profile = profileResult.data?.payload as SavedPayload<{ timezone: string | null }> | null;
      const today = formatDateInTimeZone(new Date(), profile?.value.timezone ?? 'UTC');
      if (today && today > row.range_to) row.range_to = today;
      const window = incrementalWindow(row);
      const prior = row.payload?.value;
      if (!window.full) fullSyncAt = row.payload!.full_sync_at;
      if (row.kind === 'series') {
        const loaded = await fetchAccountSeries(row.account_id, window.from, window.to, options);
        if (loaded.incomplete) throw new Error('Reporting import is incomplete');
        const previous = prior as AccountSeries | undefined;
        value = {
          ...loaded,
          daily: replaceDays(previous?.daily ?? [], loaded.daily, window.from, window.to),
          campaignDaily: replaceDays(previous?.campaignDaily ?? [], loaded.campaignDaily, window.from, window.to),
          // Reach is non-additive. An incremental slice cannot describe the
          // full saved window; never label its reach as full-window reach.
          reach: window.full ? loaded.reach : null,
        };
      } else {
        const loaded = await fetchAdDaily(row.account_id, window.from, window.to, options);
        if (loaded.incomplete) throw new Error('Ad reporting import is incomplete');
        value = {
          ...loaded,
          rows: replaceDays((prior as Rows | undefined)?.rows ?? [], loaded.rows, window.from, window.to)
            .sort((a, b) => a.date.localeCompare(b.date)),
          hierarchy_version: AD_HIERARCHY_VERSION,
        };
        if (!hasAdHierarchy(value)) throw new Error('Ad hierarchy import is incomplete');
      }
    } else if (row.kind === 'ads-range') {
      value = await fetchAdAggregate(row.account_id, row.range_from, row.range_to, options);
    } else if (row.kind === 'audience') {
      value = await fetchAudienceBreakdowns(row.account_id, row.range_from, row.range_to, options);
    } else {
      value = await fetchChildEntities(row.account_id, row.range_from, row.range_to,
        row.kind === 'children-ad' ? 'ad' : 'adset', row.parent_id ?? '', options);
    }
  }
  if ((value as { incomplete?: boolean })?.incomplete) throw new Error('Reporting import is incomplete');
  return { value: safeSnapshot(value), from: row.range_from, to: row.range_to, full_sync_at: fullSyncAt };
  } finally {
    // Account-series loads multiple streams. Cancel siblings when any stream
    // fails so they cannot continue paging after the job releases its lease.
    controller.abort();
  }
}

export async function runReportingSync(): Promise<{ state: string; kind?: string }> {
  const db = createServiceClient();
  const queued = await db.rpc('queue_due_marketing_reports');
  if (queued.error) throw new Error('Reporting queue is not installed');
  const { data, error } = await db.rpc('claim_marketing_report');
  if (error) throw new Error('Could not claim reporting job');
  const row = (data as unknown as Snapshot[] | null)?.[0];
  if (!row) return { state: 'idle' };
  try {
    if (!(await allowedAccount(row.account_id))) throw new Error('Ad account is no longer linked');
    const payload = await fetchJob(row);
    const done = await db.rpc('finish_marketing_report', {
      p_key: row.cache_key, p_lease: row.lease_token, p_payload: payload, p_error: null,
    });
    if (done.error || !done.data) throw new Error('Could not finish reporting job');
    return { state: 'synced', kind: row.kind };
  } catch (cause) {
    // Fixed messages only: don't persist provider response bodies/URLs/tokens.
    const message = cause instanceof MetaGraphError
      ? 'Facebook sync was rate-limited or unavailable. Retrying with backoff.'
      : 'Reporting sync did not complete. Retrying with backoff.';
    const failed = await db.rpc('finish_marketing_report', {
      p_key: row.cache_key, p_lease: row.lease_token, p_payload: null, p_error: message,
    });
    if (failed.error) throw new Error('Could not record reporting retry');
    return { state: 'retry_scheduled', kind: row.kind };
  }
}
