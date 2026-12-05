'use client';

import Link from 'next/link';
import { UTM_TEMPLATE } from '@/lib/marketing/adQuality';
import { formatIsoDate, formatSyncedAt } from '@/lib/marketing/metrics';
import type { MarketingAdsResponse, MarketingMetaResponse } from '@/lib/marketing/types';
import { brand } from '@/lib/ownerBrandTokens';

type Props = {
  report: MarketingMetaResponse;
  ads: MarketingAdsResponse | null;
  adAccountSettingsPath: string;
  loading: boolean;
  partial: boolean;
  utmCopied: boolean;
  onRefresh: () => void;
  onCopyUtm: () => void;
};

export function ReportDetails({
  report,
  ads,
  adAccountSettingsPath,
  loading,
  partial,
  utmCopied,
  onRefresh,
  onCopyUtm,
}: Props) {
  const sync = report.sync;
  const isLiveConnected = report.mode === 'live' && report.connection === 'connected';
  const isStale = Boolean(sync?.stale && sync.last_success_at);
  const isImporting = sync?.state === 'importing' || sync?.state === 'refreshing';
  const formatTime = (iso: string) => formatSyncedAt(iso, report.timezone)
    .replace(/^Synced from Meta(?: at)?\s*/, '') || 'Time unavailable';
  const updatedLabel = sync?.last_success_at ? `Updated ${formatTime(sync.last_success_at)}` : null;
  const syncError = sync?.state === 'error';
  const hasWarnings = Boolean(
    syncError
      || isStale
      || report.incomplete
      || partial
      || report.timezone_note
      || report.note
      || ads?.sync?.state === 'error',
  );
  const statusTitle = report.mode === 'sample'
    ? 'Sample results'
    : report.connection === 'not_connected'
      ? 'Ad account not connected'
      : sync?.state === 'importing'
      ? 'Importing reporting history'
      : sync?.state === 'refreshing'
        ? 'Refreshing saved results'
        : syncError || isStale
          ? 'Report update delayed'
          : updatedLabel ?? 'Waiting for saved results';

  const warningLines = [
    syncError ? sync.message || 'The latest report sync did not complete.' : null,
    isStale && !syncError ? 'Saved results may be out of date.' : null,
    report.incomplete ? 'This response is incomplete; totals may be short.' : null,
    partial ? 'Today is still updating; current-day results may be partial.' : null,
    report.timezone_note,
    report.mode === 'sample' ? null : report.note,
    ads?.sync?.state === 'error'
      ? ads.sync.message || 'Ad details could not be refreshed.'
      : null,
  ].filter((line): line is string => Boolean(line));

  return (
    <section className="mkt-report-meta" aria-label="Report status and details">
      <div className={`mkt-report-status${hasWarnings ? ' is-warning' : ''}${isImporting ? ' is-busy' : ''}`}>
        <div className="mkt-report-status-copy" role="status" aria-live="polite">
          <span className="mkt-report-status-mark" aria-hidden="true" />
          <div>
            <strong>{statusTitle}</strong>
            <span>
              {report.mode === 'sample'
                ? 'Sample data · not provider-verified'
                : report.connection === 'not_connected'
                  ? 'Link an account to view reporting.'
                  : updatedLabel
                    ? statusTitle === updatedLabel ? null : updatedLabel
                  : sync?.state === 'importing'
                    ? 'Waiting for the first saved report; this is not zero performance.'
                    : 'No successful saved report yet.'}
            </span>
          </div>
        </div>
        {isLiveConnected && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="mkt-report-refresh"
            style={{ color: brand.text, borderColor: brand.border }}
          >
            {loading ? 'Requesting…' : 'Refresh'}
          </button>
        )}
      </div>

      {warningLines.length > 0 && (
        <div className="mkt-report-warnings" role="status" aria-live="polite">
          {warningLines.map((line) => <p key={line}>{line}</p>)}
        </div>
      )}

      <details className="mkt-report-details">
        <summary>
          <span>Report details</span>
        </summary>
        <div className="mkt-report-details-body">
          <div className="mkt-report-detail-grid">
            <div>
              <strong>Ad account</strong>
              <span>{report.ad_account_label}</span>
              {report.connection !== 'not_connected' && report.mode !== 'sample' && (
                <Link href={adAccountSettingsPath}>Manage ad account</Link>
              )}
            </div>
            <div><strong>Currency</strong><span>{report.currency ?? 'Unavailable'}</span></div>
            <div><strong>Timezone</strong><span>{report.timezone ?? 'Unavailable'}</span></div>
            <div><strong>Attribution</strong><span>{report.attribution_label}</span></div>
            <div><strong>Last complete day</strong><span>{formatIsoDate(report.last_complete_date)}</span></div>
            <div><strong>Incomplete response</strong><span>{report.incomplete ? 'Yes' : 'No'}</span></div>
            {report.graph_version && <div><strong>Graph version</strong><span>{report.graph_version}</span></div>}
            {sync?.next_refresh_at && <div><strong>Next refresh eligible</strong><span>{formatTime(sync.next_refresh_at)}</span></div>}
            {sync?.retry_at && <div><strong>Retry eligible</strong><span>{formatTime(sync.retry_at)}</span></div>}
            {ads?.sync?.state === 'importing' && <div><strong>Ad details</strong><span>Thumbnails and creative details are importing separately.</span></div>}
            {ads?.sync?.state !== 'error' && ads?.sync?.message && <div><strong>Ad details</strong><span>{ads.sync.message}</span></div>}
          </div>
          {isLiveConnected && (
            <p className="mkt-report-policy">
              Date filters use saved results. Refresh requests are combined and subject to a five-minute cooldown. Meta may restate the last three days.
            </p>
          )}
          <div className="mkt-report-utm">
            <div><strong>UTM template</strong><code>{UTM_TEMPLATE}</code></div>
            <button type="button" onClick={onCopyUtm} className="mkt-report-copy">
              {utmCopied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      </details>
    </section>
  );
}
