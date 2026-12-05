import './_group.css';

// The connected account blocks extracted from AdsTab.tsx. Only routing,
// callbacks and report inputs are stubbed; markup/styles retain their source.
const brand = {
  text: 'var(--ui-text)', textMuted: 'var(--ui-text-2)', gold: 'var(--ui-accent)',
  surfaceAlt: 'var(--ui-surface-1)', border: 'var(--ui-border)',
};
const controlStyle = { background: brand.surfaceAlt, color: brand.text, border: `1px solid ${brand.border}`, borderRadius: 8, padding: '8px 10px', fontSize: 13, minHeight: 36, cursor: 'pointer' } as const;
const report = {
  ad_account_label: 'act_2518609828437860', currency: 'USD', timezone: 'America/New_York',
  attribution_label: '7-day click, 1-day view', graph_version: 'v27.0',
};

export function Current() {
  return <div className="meta-report-preview">
    <div className="gx-card" style={{ padding: 20, marginBottom: 16 }}>
      <div role="status" aria-live="polite" style={{ fontSize: 13, color: brand.textMuted }}>
        <strong style={{ color: brand.text }}>Showing saved Facebook results</strong>
        <div>Last successful sync: Synced from Meta at Dec 5, 12:03 PM EST</div>
        <div>Next automatic refresh eligible: Synced from Meta at Dec 5, 1:03 PM EST</div>
        <div>Visits and date filters use stored results. Refresh requests are combined and have a five-minute cooldown.</div>
        <div>Ad thumbnails are importing separately.</div>
      </div>
    </div>
    <div className="mkt-quality" style={{ fontSize: 12, color: brand.textMuted }}>
      <div>
        <strong style={{ color: brand.text }}>Account</strong>
        <div>{report.ad_account_label}</div>
        <a href="#" style={{ color: brand.gold, textDecoration: 'underline' }}>Manage ad account</a>
      </div>
      <div><strong style={{ color: brand.text }}>Currency</strong><div>{report.currency}</div></div>
      <div><strong style={{ color: brand.text }}>Timezone</strong><div>{report.timezone}</div></div>
      <div><strong style={{ color: brand.text }}>Attribution</strong><div>{report.attribution_label}</div></div>
      <div><strong style={{ color: brand.text }}>Last complete day</strong><div>Dec 4, 2026</div></div>
      <div><strong style={{ color: brand.text }}>Incomplete</strong><div>No</div></div>
      <div><strong style={{ color: brand.text }}>Graph</strong><div>{report.graph_version}</div></div>
    </div>
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12, fontSize: 12, color: brand.textMuted }}>
      <span>Synced from Meta at Dec 5, 12:03 PM EST</span>
      <button type="button" style={controlStyle}>Refresh</button>
      <span>Meta can restate the last 3 days.</span>
    </div>
    <div className="mkt-utm">
      <div><strong style={{ color: brand.text }}>UTM template</strong><code>utm_source=meta&amp;utm_medium=paid_social&amp;utm_campaign={'{{campaign.name}}'}&amp;utm_content={'{{ad.name}}'}&amp;utm_term={'{{adset.name}}'}</code></div>
      <button type="button" style={controlStyle}>Copy</button>
    </div>
  </div>;
}
