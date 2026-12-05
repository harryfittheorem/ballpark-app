const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
const originalResolve = Module._resolveFilename;
const oldTs = require.extensions['.ts'];
const oldTsx = require.extensions['.tsx'];
Module._load = function (request) {
  if (request.endsWith('.css')) return {};
  if (request === 'next/link') return ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children);
  return originalLoad.apply(this, arguments);
};
Module._resolveFilename = function (request, parent, ...rest) {
  const base = request.startsWith('@/') ? path.join(root, request.slice(2))
    : request.startsWith('.') ? path.resolve(path.dirname(parent.filename), request) : null;
  if (base) {
    for (const extension of ['.ts', '.tsx']) {
      if (fs.existsSync(base + extension)) return originalResolve.call(this, base + extension, parent, ...rest);
    }
  }
  return originalResolve.call(this, request, parent, ...rest);
};
const compile = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  },
}).outputText, filename);
require.extensions['.ts'] = compile;
require.extensions['.tsx'] = compile;
let ReportDetails, SavedAdDetails;
try {
  ({ ReportDetails } = require('../app/owner/marketing/ReportDetails.tsx'));
  ({ SavedAdDetails } = require('../app/owner/marketing/SavedAdDetails.tsx'));
} finally {
  Module._load = originalLoad;
  Module._resolveFilename = originalResolve;
  if (oldTs) require.extensions['.ts'] = oldTs;
  else delete require.extensions['.ts'];
  if (oldTsx) require.extensions['.tsx'] = oldTsx;
  else delete require.extensions['.tsx'];
}

function renderAd(creative, extra = {}) {
  return renderToStaticMarkup(React.createElement(SavedAdDetails, {
    creative, metrics: null, currency: 'USD', from: '2026-12-01', to: '2026-12-04',
    savedAt: '2026-12-05T17:00:00Z', importing: false, error: null, ...extra,
  }));
}

test('saved ad details render creative variants, carousel, safe links and video metadata without embeds', () => {
  const html = renderAd({
    name: 'Winter baseball', format: 'carousel', status: 'ACTIVE', copy: 'Come train',
    image_url: 'https://images.example/main.jpg', details: {
      version: 1, primary_texts: ['Come train', 'Alternative text'], headlines: ['Book your assessment'],
      descriptions: ['Winter season'], call_to_actions: ['SIGN_UP'], destination_urls: ['https://example.com/book'],
      images: ['https://images.example/main.jpg'], videos: [{ id: '987', thumbnail_url: null }],
      carousel: [{ headline: 'First card', description: 'More batting', image_url: null, destination_url: 'https://example.com/card', video_id: null }],
    },
  });
  for (const text of ['Alternative text', 'Book your assessment', 'Winter season', 'SIGN_UP', 'First card', '987', 'Playback available in Live Meta preview']) assert.ok(html.includes(text));
  assert.ok(html.includes('rel="noopener noreferrer"'));
  assert.doesNotMatch(html, /<iframe|<video|src="javascript:/);
});

test('legacy saved creative data stays useful while rich details are importing', () => {
  const html = renderAd({ name: 'Legacy', copy: 'Previously saved copy', image_url: null, format: null }, { importing: true });
  assert.ok(html.includes('Previously saved copy'));
  assert.ok(html.includes('still being imported'));
  assert.ok(html.includes('No image saved'));
  assert.doesNotMatch(html, /<iframe/);
});

test('saved ad details reject executable and credential-bearing destinations', () => {
  const html = renderAd({ name: 'Safety', details: {
    destination_urls: ['javascript:alert(1)', 'https://u:p@example.com/', 'https://example.com/?access_token=private'],
  } });
  assert.doesNotMatch(html, /href=/);
  assert.doesNotMatch(html, /access_token|javascript:|u:p/);
});

const sync = {
  state: 'ready', last_success_at: '2026-12-05T17:03:00Z',
  next_refresh_at: '2026-12-05T18:03:00Z', retry_at: null, stale: false, message: null,
};
const base = {
  mode: 'live', connection: 'connected', sync,
  ad_account_label: 'act_123456789', currency: 'USD', timezone: 'America/New_York',
  attribution_label: '7-day click, 1-day view', last_complete_date: '2026-12-04',
  incomplete: false, graph_version: 'v27.0', timezone_note: null, note: null,
  // A database response time is NOT a provider sync time.
  fetched_at: '1999-01-01T00:00:00Z',
};
function render(report = base, extra = {}) {
  return renderToStaticMarkup(React.createElement(ReportDetails, {
    report, ads: null, adAccountSettingsPath: '/owner/settings/ad-account',
    loading: false, partial: false, utmCopied: false, onRefresh() {}, onCopyUtm() {},
    ...extra,
  }));
}
function outsideDetails(html) {
  return html.replace(/<details\b[\s\S]*?<\/details>/g, '');
}

test('healthy reports show one updated line while technical details start collapsed', () => {
  const html = render();
  const visible = outsideDetails(html);
  assert.match(visible, /Updated Dec 5, 12:03 PM EST/);
  assert.doesNotMatch(html, /Updated Synced|Next refresh eligible<\/strong><span>Synced/);
  assert.doesNotMatch(html, /1999/);
  assert.match(html, /<details class="mkt-report-details">/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
  assert.match(html, /<summary>[\s\S]*Report details[\s\S]*<\/summary>/);
  for (const text of ['act_123456789', 'Currency', 'Attribution', 'Graph version', 'Next refresh eligible', 'UTM template', 'five-minute cooldown']) {
    assert.ok(html.includes(text));
    assert.ok(!visible.includes(text), `${text} should be inside the disclosure`);
  }
});

test('routine thumbnail progress remains inside report details, not a warning', () => {
  const html = render(base, { ads: { sync: { ...sync, state: 'refreshing', message: 'Ad thumbnails are importing separately.' } } });
  assert.match(html, /Ad thumbnails are importing separately/);
  assert.doesNotMatch(outsideDetails(html), /thumbnails|mkt-report-warnings|is-warning/);
});

test('first imports do not claim a successful sync or warn about stale nonexistent results', () => {
  const html = render({ ...base, sync: { ...sync, state: 'importing', last_success_at: null, next_refresh_at: null, stale: true } });
  assert.match(outsideDetails(html), /Importing reporting history/);
  assert.doesNotMatch(outsideDetails(html), /Updated |Saved results may be out of date/);
});

test('delays, incomplete data, timezone and shared-account warnings stay visible', () => {
  const html = render({
    ...base, incomplete: true,
    sync: { ...sync, state: 'error', stale: true, message: 'Sync delayed. Saved results remain available.' },
    timezone_note: 'Account timezone is unavailable.',
    note: 'Figures are the full account and are not split.',
  }, { partial: true, ads: { sync: { ...sync, state: 'error', message: 'Ad details could not be refreshed.' } } });
  const visible = outsideDetails(html);
  for (const text of ['Sync delayed', 'totals may be short', 'Today is still updating', 'timezone is unavailable', 'full account', 'Ad details could not be refreshed']) {
    assert.ok(visible.includes(text), `${text} should remain visible`);
  }
});

test('sample and disconnected reports never claim a successful live update', () => {
  const sample = outsideDetails(render({ ...base, mode: 'sample', connection: 'sample', sync: undefined }));
  assert.match(sample, /Sample results/);
  assert.doesNotMatch(sample, /Updated |Refresh<\/button>/);
  const disconnected = outsideDetails(render({ ...base, connection: 'not_connected', sync: undefined }));
  assert.match(disconnected, /Ad account not connected/);
  assert.doesNotMatch(disconnected, /Showing saved results|Updated |Refresh<\/button>/);
});

test('owner, admin and HQ settings links and the UTM copy action remain available', () => {
  for (const settings of ['/owner/settings/ad-account', '/admin/settings/ad-account', '/hq/settings/ad-accounts']) {
    assert.ok(render(base, { adAccountSettingsPath: settings }).includes(`href="${settings}"`));
  }
  assert.match(render(base, { utmCopied: true }), />Copied<\/button>/);
  assert.match(render(base, { loading: true }), /disabled=""[^>]*>Requesting…<\/button>/);
});
