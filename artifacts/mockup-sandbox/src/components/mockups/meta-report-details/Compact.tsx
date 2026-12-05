import './_group.css';

const brand = {
  text: 'var(--ui-text)',
  textMuted: 'var(--ui-text-2)',
  gold: 'var(--ui-accent)',
  surfaceAlt: 'var(--ui-surface-1)',
  border: 'var(--ui-border)',
  warning: 'var(--ui-warning)',
};

const controlStyle = {
  background: brand.surfaceAlt,
  color: brand.text,
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 13,
  minHeight: 36,
  cursor: 'pointer',
} as const;

const report = {
  ad_account_label: 'act_2518609828437860',
  currency: 'USD',
  timezone: 'America/New_York',
  attribution_label: '7-day click, 1-day view',
  graph_version: 'v27.0',
};

export function Compact() {
  return (
    <div className="meta-report-preview">
      <section className="meta-compact-status" aria-label="Report status">
        <div className="meta-compact-copy" role="status" aria-live="polite">
          <span className="meta-compact-dot" aria-hidden="true" />
          <div>
            <strong>Updated Dec 5, 12:03 PM EST</strong>
          </div>
        </div>
        <button type="button" style={controlStyle}>Refresh</button>
      </section>

      <details className="meta-report-details">
        <summary>
          <span>Report details</span>
        </summary>
        <div className="meta-details-content">
          <div className="meta-details-grid">
            <div><strong>Ad account</strong><span>{report.ad_account_label}</span><a href="#" style={{ color: brand.gold }}>Manage ad account</a></div>
            <div><strong>Currency</strong><span>{report.currency}</span></div>
            <div><strong>Timezone</strong><span>{report.timezone}</span></div>
            <div><strong>Attribution</strong><span>{report.attribution_label}</span></div>
            <div><strong>Last complete day</strong><span>Dec 4, 2026</span></div>
            <div><strong>Incomplete response</strong><span>No</span></div>
            <div><strong>Graph version</strong><span>{report.graph_version}</span></div>
            <div><strong>Refresh policy</strong><span>Requests combine; five-minute cooldown</span></div>
            <div><strong>Next refresh eligible</strong><span>Dec 5, 1:03 PM EST</span></div>
          </div>
          <div className="meta-details-utm">
            <div>
              <strong>UTM template</strong>
              <code>utm_source=meta&amp;utm_medium=paid_social&amp;utm_campaign={'{{campaign.name}}'}&amp;utm_content={'{{ad.name}}'}&amp;utm_term={'{{adset.name}}'}</code>
            </div>
            <button type="button" style={controlStyle}>Copy</button>
          </div>
          <p className="meta-details-footnote">Ad thumbnails are importing separately.</p>
        </div>
      </details>
    </div>
  );
}
