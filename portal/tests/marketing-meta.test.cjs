const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('module');
const ts = require('typescript');

const portalRoot = path.resolve(__dirname, '..');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'server-only') return {};
  return originalLoad.apply(this, arguments);
};
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('.')) {
    const base = path.resolve(path.dirname(parent.filename), request);
    if (fs.existsSync(`${base}.ts`)) return originalResolve.call(this, `${base}.ts`, parent, isMain, options);
  }
  return originalResolve.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = (module, filename) => {
  if (!filename.startsWith(portalRoot)) return;
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename);
};

const { graphGetAll, metaGraphFetch, RETRYABLE_META_CODES } = require('../lib/marketing/meta/graphClient.ts');
const { parseInsightRow, buildAccountReport, extractLeads, toMetricBlock, fetchAccountSeries, fetchAdDaily, fetchAdAggregate } = require('../lib/marketing/meta/insights.ts');
const { parseAdAccountMap, accountForLocation, connectionForAccount, reportingMode, listAuthorizedLocations, listTenantLocations, listNetworkLocations } = require('../lib/marketing/accounts.ts');
const { marketingRole, locationGroups } = require('../lib/marketing/access.ts');
const { fixtureResponse, canonicalDailyReachSum, fixtureAdsResponse, fixtureAdAllowed } = require('../lib/marketing/meta/fixtures.ts');
const { toMinorUnits, ratioFromSums, resolveWindow, resolveReportRange, coverageWindow, needsSeriesFetch, needsAdDailyFetch, adDailyCoverage, adRangeOutsideDaily, isNoDelivery, formatCpl, AD_RANGE_NOTE } = require('../lib/marketing/metrics.ts');
const { aggregateDailyRows, aggregateAdDaily, viewForRange, loadMarketingSeries, sortAdSlices, SHOW_REACH_FREQUENCY } = require('../lib/marketing/series.ts');
const { previousWindow, percentChange, comparePeriods, dailyCpl, roundedPercent } = require('../lib/marketing/compare.ts');
const { dailyCsv, entityCsv, topAdsCsv, exportFilename, csvCell } = require('../lib/marketing/csv.ts');
const {
  CPL_ATTENTION_MULTIPLE,
  attentionFlags,
  portfolioTotals,
  buildPortfolioRows,
  locationsToFetch,
  loadLocationReports,
  mapWithConcurrency,
  seriesRequestUrl,
  recentDeliveryWindow,
} = require('../lib/marketing/portfolio.ts');
const { pickDisplayImage, classifyFormat, isFlexible, variationCount, adCopy, fetchAdCreatives, fetchAdImages, presentCreative, safeAdDestination, collectImageHashes } = require('../lib/marketing/meta/creatives.ts');
const { resolvePreviewAccess, safePreviewSrc, fetchAdPreview, previewAdFormat, previewAllowed } = require('../lib/marketing/meta/preview.ts');
const { listVisibleAdAccounts } = require('../lib/marketing/meta/adAccounts.ts');
const { fetchAudienceBreakdowns } = require('../lib/marketing/meta/insights.ts');
const { toAudienceRow, audienceTotals } = require('../lib/marketing/audience.ts');
const { cplStanding, isCreativeFatigue, isSparseDelivery, topAdsEmptyMessage, UTM_TEMPLATE } = require('../lib/marketing/adQuality.ts');
const { audienceCsv } = require('../lib/marketing/csv.ts');
const { PREVIEW_CACHE_TTL_MS } = require('../lib/marketing/meta/responseCache.ts');

const TOKEN = 'super-secret-token-value';
let envChain = Promise.resolve();
function withEnv(run) {
  const next = envChain.then(run, run);
  envChain = next.then(() => undefined, () => undefined);
  return next;
}
const fast = { minGapMs: 0, maxRetries: 0, timeoutMs: 1000, backoffMs: () => 0, sleepImpl: async () => {} };

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('saved creatives include text variants, links, all carousel images and video metadata', () => {
  const creative = {
    title: 'Direct headline', body: 'Direct text', call_to_action_type: 'SIGN_UP',
    object_story_spec: { link_data: {
      message: 'Primary text', name: 'Main headline', description: 'Main description',
      link: 'https://example.com/book', call_to_action: { type: 'LEARN_MORE' },
      child_attachments: [
        { name: 'Card one', image_hash: 'hash-one', link: 'https://example.com/one' },
        { name: 'Card two', image_hash: 'hash-two', description: 'Second card', video_id: '456' },
      ],
    } },
    asset_feed_spec: {
      bodies: [{ text: 'Alternative text' }], titles: [{ text: 'Alternative headline' }],
      descriptions: [{ text: 'Alternative description' }],
      images: [{ hash: 'hash-three' }], videos: [{ video_id: '789', thumbnail_hash: 'hash-four' }],
      link_urls: [{ website_url: 'https://example.com/alternate' }], call_to_action_types: ['CONTACT_US'],
    },
  };
  const ad = presentCreative({ id: '123', name: 'Training', creative }, {
    'hash-one': 'https://images.example/one.jpg', 'hash-two': 'https://images.example/two.jpg',
    'hash-three': 'https://images.example/three.jpg', 'hash-four': 'https://images.example/four.jpg',
  });
  assert.equal(ad.details.version, 1);
  assert.deepEqual(collectImageHashes(creative), ['hash-one', 'hash-two', 'hash-three', 'hash-four']);
  assert.ok(ad.details.primary_texts.includes('Primary text'));
  assert.ok(ad.details.primary_texts.includes('Alternative text'));
  assert.ok(ad.details.headlines.includes('Alternative headline'));
  assert.ok(ad.details.descriptions.includes('Main description'));
  assert.ok(ad.details.destination_urls.includes('https://example.com/book'));
  assert.ok(ad.details.destination_urls.includes('https://example.com/alternate'));
  assert.ok(ad.details.call_to_actions.includes('CONTACT_US'));
  assert.equal(ad.details.carousel[1].image_url, 'https://images.example/two.jpg');
  assert.equal(ad.details.videos.find(video => video.id === '789').thumbnail_url, 'https://images.example/four.jpg');
  assert.equal(ad.details.videos.find(video => video.id === '456').thumbnail_url, 'https://images.example/two.jpg');
});

test('saved creative destinations reject credentials and missing fields remain explicitly empty', () => {
  for (const value of [
    'javascript:alert(1)', 'data:text/html,test', 'https://u:p@example.com/',
    'https://example.com/?access_token=private', 'https://example.com/?access%5Ftoken=private',
  ]) assert.equal(safeAdDestination(value), null);
  assert.equal(safeAdDestination('https://example.com/?utm_source=facebook'), 'https://example.com/?utm_source=facebook');
  const ad = presentCreative({ id: '123', name: 'Missing creative' });
  assert.equal(ad.details.version, 1);
  assert.deepEqual(ad.details.headlines, []);
  assert.deepEqual(ad.details.carousel, []);
  assert.deepEqual(ad.details.videos, []);
});

test('pagination that still has a next cursor is incomplete', async () => {
  const pages = [
    { data: [{ id: 1 }], paging: { cursors: { after: 'cursor-1' }, next: 'https://graph.facebook.com/v27.0/act_1/insights?page=2' } },
    { data: [{ id: 2 }], paging: { cursors: { after: 'cursor-2' }, next: 'https://graph.facebook.com/v27.0/act_1/insights?page=3' } },
  ];
  let calls = 0;
  const result = await graphGetAll('https://graph.facebook.com/v27.0/act_1/insights', {
    ...fast,
    maxPages: 1,
    fetchImpl: async () => jsonResponse(pages[calls++]),
  });
  assert.equal(calls, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(result.incomplete, true);
});

test('a final page cursor without a next URL is complete', async () => {
  const result = await graphGetAll('https://graph.facebook.com/v27.0/act_1/insights', {
    ...fast,
    fetchImpl: async () => jsonResponse({ data: [{ id: 1 }], paging: { cursors: { after: 'last' } } }),
  });
  assert.equal(result.incomplete, false);
  assert.equal(result.rows.length, 1);
});

test('the client is GET only and does not log the token', async () => {
  let called = 0;
  await assert.rejects(
    () => metaGraphFetch('https://graph.facebook.com/v27.0/act_1/insights', { method: 'POST' }, { ...fast, fetchImpl: async () => { called += 1; return jsonResponse({}); } }),
    /GET only/,
  );
  assert.equal(called, 0);

  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const logs = [];
    const previous = console.error;
    console.error = (...parts) => logs.push(parts.join(' '));
    try {
      await assert.rejects(
        () => graphGetAll(`https://graph.facebook.com/v27.0/act_1/insights?access_token=${TOKEN}`, {
          ...fast,
          fetchImpl: async () => { throw new Error('network down'); },
        }),
      );
    } finally {
      console.error = previous;
      delete process.env.META_SYSTEM_USER_TOKEN;
    }
    const text = logs.join('\n');
    assert.equal(text.includes(TOKEN), false);
    assert.equal(text.includes('access_token'), false);
  });
});

test('retryable Meta codes include the ads throttles', () => {
  for (const code of [4, 17, 613, 80004]) assert.equal(RETRYABLE_META_CODES.has(code), true);
});

test('temporary Meta errors retry with bounded backoff and can recover', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    for (const [status, error] of [
      [500, { code: 1 }],
      [503, {}],
      [400, { code: 2 }],
      [400, { code: 999, is_transient: true }],
      [429, { code: 80004 }],
    ]) {
      let calls = 0;
      const waits = [];
      const response = await metaGraphFetch('https://graph.facebook.com/v27.0/act_1/insights', {}, {
        ...fast,
        maxRetries: 2,
        backoffMs: (attempt) => attempt * 100,
        sleepImpl: async (ms) => { waits.push(ms); },
        fetchImpl: async () => ++calls < 3 ? jsonResponse({ error }, status) : jsonResponse({ data: [] }),
      });
      assert.equal(response.ok, true);
      assert.equal(calls, 3);
      assert.deepEqual(waits, [100, 200]);
    }
  } finally {
    console.warn = originalWarn;
  }
});

test('exhausted Meta retries show actionable guidance and log only safe diagnostics', async () => {
  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const logs = [];
    const originalWarn = console.warn;
    const originalError = console.error;
    console.warn = console.error = (...parts) => logs.push(parts.join(' '));
    let calls = 0;
    try {
      const params = new URLSearchParams({
        access_token: TOKEN,
        after: 'private-paging-cursor',
        arbitrary: 'private-query-value',
        level: 'account',
        time_range: JSON.stringify({ since: '2026-12-01', until: '2026-12-03' }),
      });
      await assert.rejects(() => metaGraphFetch(`https://graph.facebook.com/v27.0/act_1/insights?${params}`, {}, {
        ...fast,
        maxRetries: 2,
        fetchImpl: async () => {
          calls += 1;
          return jsonResponse({ error: { code: 1, fbtrace_id: 'safe_trace-123', message: `Never log raw body ${TOKEN}` } }, 500);
        },
      }), (error) => {
        assert.match(error.message, /temporarily unavailable/);
        assert.match(error.message, /do not need to reconnect/);
        assert.equal(error.status, 500);
        assert.equal(error.code, 1);
        assert.equal(error.fbtraceId, 'safe_trace-123');
        return true;
      });
    } finally {
      console.warn = originalWarn;
      console.error = originalError;
    }
    assert.equal(calls, 3);
    const text = logs.join('\n');
    for (const secret of [TOKEN, 'access_token', 'private-paging-cursor', 'private-query-value', 'Never log raw body']) {
      assert.equal(text.includes(secret), false);
    }
    assert.match(text, /safe_trace-123/);
    assert.match(text, /2026-12-01/);
    assert.match(text, /"attempt":3/);
  });
});

test('permission, expired-token, and invalid-query errors are not retried', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    for (const [status, code] of [[400, 100], [400, 190], [400, 10], [403, 1], [401, 2], [400, 200]]) {
      let calls = 0;
      await assert.rejects(() => metaGraphFetch('https://graph.facebook.com/v27.0/act_1/insights', {}, {
        ...fast,
        maxRetries: 3,
        fetchImpl: async () => {
          calls += 1;
          return jsonResponse({ error: { code, is_transient: true } }, status);
        },
      }));
      assert.equal(calls, 1);
    }
  } finally {
    console.error = originalError;
  }
});

test('timeouts retry within the limit and include safe date diagnostics', async () => {
  const originalWarn = console.warn;
  const originalError = console.error;
  const logs = [];
  console.warn = console.error = (...parts) => logs.push(parts.join(' '));
  let calls = 0;
  try {
    const params = new URLSearchParams({
      level: 'campaign', time_increment: '1',
      time_range: JSON.stringify({ since: '2026-11-01', until: '2026-11-30' }),
      access_token: TOKEN,
    });
    await assert.rejects(() => metaGraphFetch(`https://graph.facebook.com/v27.0/act_1/insights?${params}`, {}, {
      ...fast, maxRetries: 1, timeoutMs: 5,
      fetchImpl: async (_url, { signal }) => {
        calls += 1;
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          }, { once: true });
        });
      },
    }), /took too long.*retry shortly/);
    assert.equal(calls, 2);
    const text = logs.join('\n');
    assert.match(text, /timed out after 5ms/);
    assert.match(text, /"attempt":2/);
    assert.match(text, /2026-11-01/);
    assert.equal(text.includes(TOKEN), false);
    assert.equal(text.includes('access_token'), false);
  } finally {
    console.warn = originalWarn;
    console.error = originalError;
  }
});

test('full daily history uses contiguous small windows without summing unique reach', async () => {
  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const windows = { account: [], campaign: [] };
    let aggregateCalls = 0;
    const report = await fetchAccountSeries('act_42', '2025-11-04', '2026-12-04', {
      ...fast,
      fetchImpl: async (url) => {
        const params = new URL(url).searchParams;
        const level = params.get('level');
        const range = JSON.parse(params.get('time_range'));
        if (!params.get('time_increment')) {
          aggregateCalls += 1;
          assert.deepEqual(range, { since: '2025-11-04', until: '2026-12-04' });
          return jsonResponse({ data: [{ reach: '1234', account_currency: 'USD' }] });
        }
        const span = (Date.parse(range.until) - Date.parse(range.since)) / 86400000 + 1;
        assert.ok(span >= 1 && span <= 31);
        windows[level].push(range);
        return jsonResponse({ data: [{
          date_start: range.since, spend: '1.00', impressions: '10',
          inline_link_clicks: '1', actions: [{ action_type: 'lead', value: '1' }],
          account_currency: 'USD', campaign_id: 'campaign-1', campaign_name: 'Campaign',
        }] });
      },
    });
    for (const ranges of Object.values(windows)) {
      assert.equal(ranges.length, 13);
      assert.equal(ranges[0].since, '2025-11-04');
      assert.equal(ranges.at(-1).until, '2026-12-04');
      for (let i = 1; i < ranges.length; i += 1) {
        assert.equal(Date.parse(ranges[i].since) - Date.parse(ranges[i - 1].until), 86400000);
      }
    }
    assert.equal(aggregateCalls, 1);
    assert.equal(report.reach, 1234);
    assert.equal(report.daily.length, 13);
    assert.equal(report.campaignDaily.length, 13);
    assert.equal(report.daily.reduce((sum, day) => sum + day.spend_minor, 0), 1300);
    assert.equal(report.incomplete, false);
  });
});

test('a failed history window rejects the report rather than presenting partial totals', async () => {
  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    let calls = 0;
    const originalError = console.error;
    console.error = () => {};
    try {
      await assert.rejects(() => fetchAccountSeries('act_42', '2026-01-01', '2026-03-01', {
        ...fast,
        fetchImpl: async (url) => {
          calls += 1;
          const params = new URL(url).searchParams;
          const range = JSON.parse(params.get('time_range'));
          if (range.since > '2026-01-01') return jsonResponse({ error: { code: 1 } }, 500);
          return jsonResponse({ data: [] });
        },
      }), /temporarily unavailable/);
      assert.ok(calls >= 3);
    } finally {
      console.error = originalError;
    }
  });
});

test('a delivered row with no lead action is 0, and conversions are not a fallback', () => {
  const missing = parseInsightRow({
    spend: '10.00',
    account_currency: 'USD',
    impressions: '100',
    inline_link_clicks: '4',
    conversions: '9',
    actions: [{ action_type: 'offsite_conversion.fb_pixel_lead', value: '4' }],
  }, 'account');
  assert.equal(missing.leads, 0);
  assert.equal(toMetricBlock(missing).cpl_minor, null);
  const unread = parseInsightRow({ conversions: '9', actions: [{ action_type: 'link_click', value: 'nope' }] }, 'account');
  assert.equal(unread.leads, null);
  assert.equal(extractLeads([{ action_type: 'purchase', value: '3' }]), null);

  const both = parseInsightRow({
    spend: '10.00',
    account_currency: 'USD',
    actions: [
      { action_type: 'lead', value: '5' },
      { action_type: 'onsite_conversion.lead_grouped', value: '5' },
      { action_type: 'offsite_conversion.fb_pixel_purchase', value: '20' },
    ],
    conversions: '20',
  }, 'account');
  assert.equal(both.leads, 5);

  const explicitZero = parseInsightRow({
    spend: '10.00',
    account_currency: 'USD',
    actions: [{ action_type: 'lead', value: '0' }],
    conversions: '8',
  }, 'account');
  assert.equal(explicitZero.leads, 0);
});

test('reach is not summed across days, and CTR CPC CPL come from sums', () => {
  const daily = [
    { date_start: '2026-11-01', spend: '10.00', impressions: '100', inline_link_clicks: '10', reach: '80', account_currency: 'USD', actions: [{ action_type: 'lead', value: '2' }], ctr: '10', cpc: '1' },
    { date_start: '2026-11-02', spend: '30.00', impressions: '1000', inline_link_clicks: '10', reach: '90', account_currency: 'USD', actions: [{ action_type: 'lead', value: '2' }], ctr: '1', cpc: '3' },
  ].map((row) => parseInsightRow(row, 'account'));
  const withoutAggregate = buildAccountReport({
    daily, aggregate: [], campaigns: [], dailyIncomplete: false, aggregateIncomplete: false, campaignsIncomplete: false,
  });
  assert.equal(withoutAggregate.summary.reach, null);
  assert.equal(withoutAggregate.summary.link_ctr, 20 / 1100);
  assert.notEqual(withoutAggregate.summary.link_ctr, (0.10 + 0.01) / 2);
  assert.equal(withoutAggregate.summary.spend_minor, 4000);
  assert.equal(withoutAggregate.summary.cpc_minor, 4000 / 20);
  assert.equal(withoutAggregate.summary.cpl_minor, 4000 / 4);
  assert.equal(withoutAggregate.currency, 'USD');

  const aggregate = parseInsightRow({
    spend: '40.00', impressions: '1100', inline_link_clicks: '20', reach: '150', account_currency: 'USD',
    actions: [{ action_type: 'onsite_conversion.lead_grouped', value: '4' }],
    frequency: '9.99', ctr: '50',
  }, 'account');
  const campaigns = [
    parseInsightRow({ campaign_id: '1', campaign_name: 'A', spend: '25.00', impressions: '700', inline_link_clicks: '12', reach: '100', account_currency: 'USD', actions: [{ action_type: 'lead', value: '3' }] }, 'campaign'),
    parseInsightRow({ campaign_id: '2', campaign_name: 'B', spend: '15.00', impressions: '400', inline_link_clicks: '8', reach: '80', account_currency: 'USD', actions: [{ action_type: 'lead', value: '1' }] }, 'campaign'),
  ];
  const withAggregate = buildAccountReport({
    daily, aggregate: [aggregate], campaigns, dailyIncomplete: false, aggregateIncomplete: false, campaignsIncomplete: false,
  });
  assert.equal(withAggregate.summary.reach, 150);
  assert.notEqual(withAggregate.summary.reach, 80 + 90);
  assert.notEqual(withAggregate.summary.reach, 100 + 80);
  assert.equal(withAggregate.entities[0].reach, 100);
  assert.equal(withAggregate.entities[1].reach, 80);
  assert.equal(withAggregate.summary.frequency, 1100 / 150);
});

test('zero spend stays zero and a zero denominator is unavailable', () => {
  const row = parseInsightRow({
    spend: '0.00', impressions: '50', inline_link_clicks: '0', reach: '40', account_currency: 'USD',
    actions: [{ action_type: 'lead', value: '0' }],
  }, 'account');
  const metrics = toMetricBlock(row);
  assert.equal(row.spend_minor, 0);
  assert.equal(row.leads, 0);
  assert.equal(metrics.link_ctr, 0);
  assert.equal(metrics.cpc_minor, null);
  assert.equal(metrics.cpl_minor, null);

  const withClicks = toMetricBlock(parseInsightRow({
    spend: '0.00', impressions: '10', inline_link_clicks: '4', account_currency: 'USD',
    actions: [{ action_type: 'lead', value: '2' }],
  }, 'account'));
  assert.equal(withClicks.cpc_minor, 0);
  assert.equal(withClicks.cpl_minor, 0);
  assert.equal(parseInsightRow({ impressions: '10', account_currency: 'USD' }, 'account').spend_minor, null);
});

test('currency is carried through integer minor units', () => {
  assert.equal(toMinorUnits('12.34', 'USD'), 1234);
  assert.equal(toMinorUnits('0.02', 'USD'), 2);
  assert.equal(toMinorUnits('19.99', 'USD') + toMinorUnits('0.02', 'USD'), 2001);
  assert.equal(toMinorUnits('1500', 'JPY'), 1500);
  assert.equal(toMinorUnits('12.34', null), null);
  const row = parseInsightRow({ spend: '12.34', impressions: '1', inline_link_clicks: '1', account_currency: 'USD' }, 'account');
  assert.equal(row.spend_minor, 1234);
  assert.equal(row.currency, 'USD');
  assert.equal(ratioFromSums(0, 4), 0);
  assert.equal(ratioFromSums(4, 0), null);
  assert.equal(ratioFromSums(null, 4), null);
});

test('a location without a mapping is not connected, and preview never uses the token', async () => {
  const { map, error } = parseAdAccountMap(JSON.stringify({
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa': 'act_42',
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb': '99',
    'cccccccc-cccc-cccc-cccc-cccccccccccc': 'not-an-account',
  }));
  assert.equal(error, null);
  assert.equal(accountForLocation('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', map), 'act_42');
  assert.equal(accountForLocation('BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB', map), 'act_99');
  assert.equal(map['cccccccc-cccc-cccc-cccc-cccccccccccc'], undefined);
  const unmapped = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  assert.equal(accountForLocation(unmapped, map), null);
  assert.equal(connectionForAccount(null), 'not_connected');
  assert.equal(connectionForAccount('act_42'), 'connected');
  assert.equal(parseAdAccountMap('{').error.length > 0, true);

  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    assert.equal(reportingMode(true), 'sample');
    delete process.env.META_SYSTEM_USER_TOKEN;
    assert.equal(reportingMode(false), 'sample');
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    assert.equal(reportingMode(false), 'live');
    delete process.env.META_SYSTEM_USER_TOKEN;
  });
});

test('fixture week keeps currency, recomputes ratios, and does not sum reach', () => {
  const report = fixtureResponse({
    locations: [{ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Frisco Academy', ad_account_id: 'act_999', connection: 'connected' }],
    locationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    from: '2026-11-19',
    to: '2026-11-25',
    level: 'campaign',
    parent: null,
    now: new Date('2026-11-26T18:00:00Z'),
  });
  assert.equal(report.mode, 'sample');
  assert.equal(report.ad_account_id, null);
  assert.equal(report.currency, 'USD');
  assert.equal(report.summary.spend_minor, 30000);
  assert.equal(report.summary.impressions, 21500);
  assert.equal(report.summary.inline_link_clicks, 400);
  assert.equal(report.summary.leads, 32);
  assert.equal(report.summary.reach, 12800);
  assert.notEqual(report.summary.reach, canonicalDailyReachSum());
  assert.equal(report.summary.link_ctr, 400 / 21500);
  assert.equal(report.summary.cpc_minor, 75);
  assert.equal(report.summary.cpl_minor, 30000 / 32);
  const entityReach = report.entities.reduce((sum, row) => sum + row.reach, 0);
  assert.notEqual(entityReach, report.summary.reach);
  assert.equal(report.locations[0].connection, 'sample');
  assert.equal(report.note, 'Sample data, not provider-verified');
});

test('a zero-lead day does not blank the fallback period total', () => {
  const withLead = parseInsightRow({
    date_start: '2026-11-01', spend: '10.00', impressions: '100', inline_link_clicks: '4', account_currency: 'USD',
    actions: [{ action_type: 'lead', value: '2' }],
  }, 'account');
  const zeroLead = parseInsightRow({
    date_start: '2026-11-02', spend: '5.00', impressions: '40', inline_link_clicks: '1', account_currency: 'USD',
  }, 'account');
  assert.equal(zeroLead.leads, 0);
  const report = buildAccountReport({
    daily: [withLead, zeroLead], aggregate: [], campaigns: [],
    dailyIncomplete: false, aggregateIncomplete: false, campaignsIncomplete: false,
  });
  assert.equal(report.summary.leads, 2);
  assert.equal(report.summary.spend_minor, 1500);
  assert.equal(formatCpl(report.summary.spend_minor, 0, 'USD'), '\u2014');
});

test('no delivery is spend 0 and impressions 0, including an empty result', () => {
  const empty = buildAccountReport({
    daily: [], aggregate: [], campaigns: [],
    dailyIncomplete: false, aggregateIncomplete: false, campaignsIncomplete: false,
  });
  assert.equal(isNoDelivery(empty.summary), true);
  const quiet = parseInsightRow({ spend: '0.00', impressions: '0', account_currency: 'USD' }, 'account');
  const report = buildAccountReport({
    daily: [quiet], aggregate: [quiet], campaigns: [],
    dailyIncomplete: false, aggregateIncomplete: false, campaignsIncomplete: false,
  });
  assert.equal(report.summary.spend_minor, 0);
  assert.equal(report.summary.impressions, 0);
  assert.equal(report.summary.leads, 0);
  assert.equal(isNoDelivery(report.summary), true);
  assert.equal(isNoDelivery({ spend_minor: null, impressions: null }), false);
});

test('reporting presets end yesterday except today and to-date ranges', () => {
  const chicago = new Date('2026-11-26T18:00:00Z');
  const last7 = resolveReportRange('last_7', 'America/Chicago', chicago);
  assert.equal(last7.from, '2026-11-19');
  assert.equal(last7.to, '2026-11-25');
  assert.equal(last7.partial, false);
  const last30 = resolveReportRange('last_30', 'America/Chicago', chicago);
  assert.equal(last30.to, '2026-11-25');
  assert.equal(last30.from, '2026-10-27');
  const monthStart = new Date('2026-03-01T06:30:00Z');
  const mtd = resolveReportRange('mtd', 'America/Chicago', monthStart);
  assert.equal(mtd.from, '2026-03-01');
  assert.equal(mtd.to, '2026-03-01');
  assert.equal(mtd.partial, true);
  const edge = new Date('2026-03-01T05:30:00Z');
  const chicagoYesterday = resolveReportRange('yesterday', 'America/Chicago', edge);
  const utcYesterday = resolveReportRange('yesterday', 'UTC', edge);
  assert.equal(chicagoYesterday.from, '2026-02-27');
  assert.equal(utcYesterday.from, '2026-02-28');
  const lastMonth = resolveReportRange('last_month', 'America/Chicago', monthStart);
  assert.equal(lastMonth.from, '2026-02-01');
  assert.equal(lastMonth.to, '2026-02-28');
  assert.equal(lastMonth.partial, false);
  const qtd = resolveReportRange('qtd', 'UTC', monthStart);
  assert.equal(qtd.from, '2026-01-01');
  assert.equal(qtd.partial, true);
  const ytd = resolveReportRange('ytd', 'UTC', monthStart);
  assert.equal(ytd.from, '2026-01-01');
  assert.equal(ytd.to, '2026-03-01');
  const covered = coverageWindow('America/Chicago', chicago);
  assert.equal(covered.to, '2026-11-26');
  assert.equal(covered.from, '2025-10-26');
});

test('daily rows aggregate to the account total and presets do not refetch', async () => {
  const daily = [
    { date: '2026-11-01', spend_minor: 1000, impressions: 100, inline_link_clicks: 10, leads: 2, reach: 80, frequency: null, link_ctr: null, cpc_minor: null, cpl_minor: null },
    { date: '2026-11-02', spend_minor: 500, impressions: 40, inline_link_clicks: 0, leads: 0, reach: 30, frequency: null, link_ctr: null, cpc_minor: null, cpl_minor: null },
  ];
  const summed = aggregateDailyRows(daily, '2026-11-01', '2026-11-02');
  assert.equal(summed.spend_minor, 1500);
  assert.equal(summed.impressions, 140);
  assert.equal(summed.inline_link_clicks, 10);
  assert.equal(summed.leads, 2);
  assert.equal(summed.link_ctr, 10 / 140);
  assert.equal(summed.reach, null);
  const series = {
    daily,
    campaign_daily: [],
    reach_window: { from: '2026-11-01', to: '2026-11-02', reach: 90 },
  };
  const matched = viewForRange(series, '2026-11-01', '2026-11-02');
  assert.equal(matched.reachAvailable, true);
  assert.equal(matched.summary.reach, 90);
  assert.notEqual(matched.summary.reach, 110);
  const sliced = viewForRange(series, '2026-11-01', '2026-11-01');
  assert.equal(sliced.reachAvailable, false);
  assert.equal(sliced.summary.reach, null);
  assert.equal(needsSeriesFetch({ from: '2025-10-26', to: '2026-11-26' }, { rangeId: 'last_30', from: null, to: null, refresh: false }), false);
  assert.equal(needsSeriesFetch({ from: '2025-10-26', to: '2026-11-26' }, { rangeId: 'custom', from: '2024-01-01', to: '2026-11-26', refresh: false }), true);

  let calls = 0;
  const payload = { ...series, error: undefined };
  await loadMarketingSeries(async () => {
    calls += 1;
    return { ok: true, json: async () => payload };
  }, '/api/owner/marketing/meta');
  viewForRange(series, '2026-11-01', '2026-11-01');
  viewForRange(series, '2026-11-02', '2026-11-02');
  assert.equal(calls, 1);
});

test('display image follows hash, url, thumbnail, carousel, story, then asset feed', () => {
  const full = 'https://cdn.example/full.jpg';
  const image = 'https://cdn.example/image.jpg';
  const thumb = 'https://cdn.example/thumb.jpg';
  const child = 'https://cdn.example/child.jpg';
  const link = 'https://cdn.example/link.jpg';
  const poster = 'https://cdn.example/poster.jpg';
  const feed = 'https://cdn.example/feed.jpg';
  const feedThumb = 'https://cdn.example/feed-thumb.jpg';
  const creative = {
    image_hash: 'hash-1',
    image_url: image,
    thumbnail_url: thumb,
    object_story_spec: {
      link_data: {
        picture: link,
        child_attachments: [{ picture: child, image_hash: 'child-hash' }, { picture: 'https://cdn.example/other.jpg' }],
      },
      video_data: { image_url: poster },
    },
    asset_feed_spec: {
      images: [{ hash: 'feed-hash', url: feed }],
      videos: [{ thumbnail_url: feedThumb }],
    },
  };
  assert.equal(pickDisplayImage(creative, { 'hash-1': full }), full);
  const withoutHash = { ...creative, image_hash: undefined };
  assert.equal(pickDisplayImage(withoutHash, {}), image);
  assert.equal(pickDisplayImage({ ...withoutHash, image_url: undefined }, {}), thumb);
  const carousel = {
    object_story_spec: {
      link_data: {
        picture: link,
        message: 'Swipe the cage.',
        child_attachments: [{ picture: child }, { picture: 'https://cdn.example/other.jpg' }],
      },
    },
  };
  assert.equal(pickDisplayImage(carousel), child);
  assert.equal(classifyFormat(carousel), 'carousel');
  assert.equal(adCopy(carousel), 'Swipe the cage.');
  assert.equal(pickDisplayImage({ object_story_spec: { link_data: { picture: link }, video_data: { image_url: poster } } }), link);
  assert.equal(pickDisplayImage({ object_story_spec: { video_data: { image_url: poster, message: 'Watch the swing.', video_id: '99' } }, video_id: '99' }), poster);
  const flexible = {
    asset_feed_spec: {
      images: [{ hash: 'feed-hash', url: feed }],
      videos: [{ thumbnail_url: feedThumb, video_id: '55' }],
      bodies: [{ text: 'Summer skills, your pace.' }],
    },
  };
  assert.equal(classifyFormat(flexible), 'video');
  assert.equal(isFlexible(flexible), true);
  assert.equal(variationCount(flexible), 1);
  assert.equal(variationCount({ asset_feed_spec: { images: [{ url: feed }, { url: feed }], bodies: [{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }] } }), 4);
  assert.equal(variationCount(carousel), 0);
  assert.equal(classifyFormat({ asset_feed_spec: { images: [{ url: feed }], bodies: [{ text: 'Still image feed' }] } }), 'image');
  assert.equal(isFlexible({ asset_feed_spec: { images: [{ url: feed }] } }), true);
  assert.equal(isFlexible(carousel), false);
  assert.equal(classifyFormat({
    video_id: '9',
    object_story_spec: { link_data: { child_attachments: [{ picture: child }, { picture: child }] } },
  }), 'video');
  assert.equal(pickDisplayImage(flexible, { 'feed-hash': full }), full);
  assert.equal(pickDisplayImage(flexible), feed);
  assert.equal(pickDisplayImage({ asset_feed_spec: { videos: [{ thumbnail_url: feedThumb }] } }), feedThumb);
  assert.equal(adCopy(flexible), 'Summer skills, your pace.');
  assert.equal(classifyFormat({ video_id: '99', thumbnail_url: thumb }), 'video');
  assert.equal(classifyFormat({ image_url: image }), 'image');
  assert.equal(pickDisplayImage({ image_url: `https://cdn.example/a.jpg?access_token=${TOKEN}` }), null);
});

test('each ad counts typed leads only, and a missing action is not zero', () => {
  const delivered = parseInsightRow({
    date_start: '2026-11-19',
    ad_id: '23853000000000001',
    ad_name: 'Cage session video',
    spend: '12.00',
    impressions: '200',
    inline_link_clicks: '8',
    account_currency: 'USD',
    actions: [{ action_type: 'offsite_conversion.fb_pixel_lead', value: '6' }],
    conversions: '6',
  }, 'ad');
  assert.equal(delivered.leads, 0);
  assert.equal(delivered.entity_id, '23853000000000001');
  const unread = parseInsightRow({
    ad_id: '23853000000000009',
    ad_name: 'Broken',
    actions: [{ action_type: 'lead', value: 'n/a' }],
  }, 'ad');
  assert.equal(unread.leads, null);
  const typed = parseInsightRow({
    date_start: '2026-11-20',
    ad_id: '23853000000000001',
    ad_name: 'Cage session video',
    spend: '4.00',
    impressions: '40',
    inline_link_clicks: '2',
    account_currency: 'USD',
    actions: [
      { action_type: 'lead', value: '1' },
      { action_type: 'onsite_conversion.lead_grouped', value: '1' },
      { action_type: 'offsite_conversion.fb_pixel_purchase', value: '9' },
    ],
  }, 'ad');
  assert.equal(typed.leads, 1);
  const summed = aggregateAdDaily([
    { date: '2026-11-19', id: delivered.entity_id, name: delivered.entity_name, spend_minor: delivered.spend_minor, impressions: delivered.impressions, inline_link_clicks: delivered.inline_link_clicks, leads: delivered.leads },
    { date: '2026-11-20', id: typed.entity_id, name: typed.entity_name, spend_minor: typed.spend_minor, impressions: typed.impressions, inline_link_clicks: typed.inline_link_clicks, leads: typed.leads },
  ], '2026-11-19', '2026-11-20');
  assert.equal(summed[0].leads, 1);
  assert.equal(summed[0].spend_minor, 1600);
  const missingOnly = aggregateAdDaily([{
    date: '2026-11-19', id: '1', name: 'Quiet', spend_minor: null, impressions: null, inline_link_clicks: null, leads: null,
  }], '2026-11-19', '2026-11-19');
  assert.equal(missingOnly[0].leads, null);
  assert.equal(sortAdSlices(summed, 'cpl')[0].cpl_minor, 1600);
});

test('preview access rejects an ad outside the owner accounts', () => {
  assert.equal(previewAllowed('999', ['act_42']), false);
  assert.equal(previewAllowed('act_42', ['act_42']), true);
  const foreign = resolvePreviewAccess({
    mode: 'live',
    adId: '23853000000000001',
    adAccountId: '999',
    authorizedAccountIds: ['act_42'],
  });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.status, 403);
  const owned = resolvePreviewAccess({
    mode: 'live',
    adId: '23853000000000001',
    adAccountId: '42',
    authorizedAccountIds: ['act_42'],
  });
  assert.equal(owned.ok, true);
  const outsideSample = resolvePreviewAccess({
    mode: 'sample',
    adId: '999',
    adAccountId: null,
    authorizedAccountIds: [],
  });
  assert.equal(outsideSample.status, 403);
  assert.equal(fixtureAdAllowed('23853000000000001'), true);
  assert.equal(resolvePreviewAccess({
    mode: 'sample',
    adId: '23853000000000001',
    adAccountId: null,
    authorizedAccountIds: [],
  }).ok, true);
});

test('creative responses and logs never include the token', async () => {
  assert.equal(PREVIEW_CACHE_TTL_MS, 10 * 60 * 1000);
  const leaked = `<iframe src="https://www.facebook.com/ads/api/preview_iframe.php?d=abc&amp;access_token=${TOKEN}"></iframe>`;
  const src = safePreviewSrc(leaked, TOKEN);
  assert.equal(src, 'https://www.facebook.com/ads/api/preview_iframe.php?d=abc');
  assert.equal(src.includes(TOKEN), false);
  assert.equal(src.includes('access_token'), false);
  const route = fs.readFileSync(path.join(portalRoot, 'app/api/owner/marketing/meta/preview/route.ts'), 'utf8');
  assert.equal(route.includes('resolvePreviewAccess'), true);
  assert.equal(route.includes('access.status'), true);
  const clean = safePreviewSrc('<iframe src="https://www.facebook.com/ads/api/preview_iframe.php?d=abc"></iframe>', TOKEN);
  assert.equal(clean.includes(TOKEN), false);
  assert.equal(clean.includes('access_token'), false);

  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const logs = [];
    const previous = { error: console.error, warn: console.warn, log: console.log, info: console.info };
    console.error = (...parts) => logs.push(parts.join(' '));
    console.warn = (...parts) => logs.push(parts.join(' '));
    console.log = (...parts) => logs.push(parts.join(' '));
    console.info = (...parts) => logs.push(parts.join(' '));
    try {
      const ids = Array.from({ length: 51 }, (_, index) => String(1000 + index));
      let calls = 0;
      const ads = await fetchAdCreatives('act_42', ids, {
        ...fast,
        fetchImpl: async (url) => {
          calls += 1;
          const parsed = new URL(url);
          assert.equal(parsed.searchParams.get('access_token'), TOKEN);
          assert.equal(parsed.searchParams.has('ids'), false);
          assert.equal(parsed.pathname.endsWith('/ads'), true);
          const filtering = JSON.parse(parsed.searchParams.get('filtering'));
          const idFilter = filtering.find((item) => item.field === 'ad.id');
          const statusFilter = filtering.find((item) => item.field === 'effective_status');
          assert.equal(idFilter.operator, 'IN');
          assert.equal(statusFilter.value.includes('ARCHIVED'), true);
          assert.equal(statusFilter.value.includes('DELETED'), true);
          const requested = idFilter.value;
          assert.ok(requested.length <= 50);
          return jsonResponse({
            data: requested.map((id) => ({
              id,
              name: 'Ad',
              effective_status: 'ACTIVE',
              account_id: id === '1050' ? '99' : '42',
              creative: { image_hash: 'abc', image_url: 'https://scontent.example/secret-image.jpg' },
            })),
          });
        },
      });
      assert.equal(calls, 2);
      assert.equal(ads.ads.some((ad) => ad.account_id === '99'), false);
      const images = await fetchAdImages('act_42', ['abc'], {
        ...fast,
        fetchImpl: async () => jsonResponse({ data: [{ hash: 'abc', url: 'https://scontent.example/full-size.jpg', permalink_url: 'https://scontent.example/perma.jpg' }] }),
      });
      assert.equal(images.images.abc, 'https://scontent.example/full-size.jpg');
      const failed = await fetchAdCreatives('act_42', ['1000'], {
        ...fast,
        fetchImpl: async (url) => {
          assert.equal(new URL(url).searchParams.has('ids'), false);
          return jsonResponse({ error: { message: 'The ids query parameter is deprecated in v26.0+', code: 100 } }, 400);
        },
      });
      assert.equal(failed.ads.length, 0);
      const preview = await fetchAdPreview('23853000000000001', {
        ...fast,
        fetchImpl: async () => jsonResponse({ data: [{ body: leaked }] }),
      });
      assert.equal(preview, 'https://www.facebook.com/ads/api/preview_iframe.php?d=abc');
      assert.equal(preview.includes(TOKEN), false);
      assert.equal(preview.includes('access_token'), false);
      await assert.rejects(
        () => fetchAdPreview('23853000000000001', {
          ...fast,
          fetchImpl: async () => { throw new Error('network down'); },
        }),
      );
    } finally {
      console.error = previous.error;
      console.warn = previous.warn;
      console.log = previous.log;
      console.info = previous.info;
      delete process.env.META_SYSTEM_USER_TOKEN;
    }
    const text = logs.join('\n');
    assert.equal(text.includes(TOKEN), false);
    assert.equal(text.includes('access_token'), false);
    assert.equal(text.includes('scontent.example'), false);
    assert.equal(text.includes('secret-image'), false);
  });
});

test('fixture ads show the sample chip and presets do not refetch', async () => {
  await withEnv(async () => {
    delete process.env.META_SYSTEM_USER_TOKEN;
    const ads = fixtureAdsResponse({
      locations: [{ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Frisco Academy', ad_account_id: 'act_999', connection: 'connected' }],
      locationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      from: '2026-11-19',
      to: '2026-11-25',
      now: new Date('2026-11-26T18:00:00Z'),
    });
    const text = JSON.stringify(ads);
    assert.equal(ads.mode, 'sample');
    assert.equal(ads.ad_account_id, null);
    assert.equal(ads.note, 'Sample data, not provider-verified');
    assert.equal(text.includes('access_token'), false);
    assert.equal(text.includes(TOKEN), false);
    assert.equal(ads.creatives.length, 4);
    const formats = ads.creatives.map((creative) => creative.format).sort();
    assert.deepEqual(formats, ['carousel', 'image', 'image', 'video']);
    assert.equal(ads.creatives.filter((creative) => creative.flexible).map((creative) => creative.name).join(','), 'Skills clinic');
    assert.equal(ads.aggregate, null);
    assert.equal(ads.range_note, null);
    let calls = 0;
    await loadMarketingSeries(async () => {
      calls += 1;
      return { ok: true, json: async () => ads };
    }, '/api/owner/marketing/meta/ads?preview=1');
    const week = aggregateAdDaily(ads.daily, '2026-11-19', '2026-11-25');
    const day = aggregateAdDaily(ads.daily, '2026-11-19', '2026-11-19');
    assert.notEqual(week[0].spend_minor, day.find((row) => row.id === week[0].id).spend_minor);
    assert.equal(needsSeriesFetch(ads.coverage, { rangeId: 'last_7', from: null, to: null, refresh: false }), false);
    assert.equal(needsSeriesFetch(ads.coverage, { rangeId: 'yesterday', from: null, to: null, refresh: false }), false);
    assert.equal(calls, 1);
  });
});

test('ad creatives never call the deprecated ids query', () => {
  const creativeSource = fs.readFileSync(path.join(portalRoot, 'lib/marketing/meta/creatives.ts'), 'utf8');
  const insightSource = fs.readFileSync(path.join(portalRoot, 'lib/marketing/meta/insights.ts'), 'utf8');
  const routeSource = fs.readFileSync(path.join(portalRoot, 'app/api/owner/marketing/meta/ads/route.ts'), 'utf8');
  const workerSource = fs.readFileSync(path.join(portalRoot, 'lib/marketing/meta/syncWorker.ts'), 'utf8');
  for (const source of [creativeSource, insightSource, routeSource, workerSource]) {
    assert.equal(source.includes('/?ids'), false);
    assert.equal(source.includes('?ids='), false);
    assert.equal(source.includes("searchParams.set('ids'"), false);
  }
  assert.equal(creativeSource.includes("field: 'ad.id'"), true);
  assert.equal(creativeSource.includes("field: 'effective_status'"), true);
  assert.equal(workerSource.includes('fetchAdAggregate'), true);
  assert.equal(routeSource.includes('incomplete: loaded.incomplete,'), true);
  assert.equal(routeSource.includes('loadSavedReport'), true);
  assert.equal(routeSource.includes('creatives.incomplete'), false);
  assert.equal(insightSource.includes("limit: '100'"), false);
  assert.equal(insightSource.includes("limit: '500'"), true);
});

test('an ad the edge omits is loaded one at a time and does not mark the numbers incomplete', async () => {
  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const paths = [];
    const result = await fetchAdCreatives('act_42', ['10', '11'], {
      ...fast,
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        paths.push(parsed.pathname);
        if (parsed.pathname.endsWith('/ads')) {
          const filtering = JSON.parse(parsed.searchParams.get('filtering'));
          const status = filtering.find((item) => item.field === 'effective_status');
          for (const value of ['ACTIVE', 'PAUSED', 'ARCHIVED', 'DELETED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES']) {
            assert.equal(status.value.includes(value), true);
          }
          return jsonResponse({
            data: [{ id: '10', name: 'Live', effective_status: 'ACTIVE', creative: { image_url: 'https://cdn.example/live.jpg' } }],
          });
        }
        assert.equal(parsed.pathname.endsWith('/11'), true);
        return jsonResponse({ id: '11', name: 'Old', effective_status: 'ARCHIVED', creative: { image_url: 'https://cdn.example/old.jpg' } });
      },
    });
    assert.deepEqual(result.ads.map((ad) => ad.id).sort(), ['10', '11']);
    assert.equal(result.ads.find((ad) => ad.id === '11').effective_status, 'ARCHIVED');
    assert.equal(paths.some((path) => path.endsWith('/11')), true);
    assert.equal('incomplete' in result, false);
    delete process.env.META_SYSTEM_USER_TOKEN;
  });
});

test('ad daily rows cover 90 days and older presets use one aggregate', async () => {
  const chicago = new Date('2026-11-26T18:00:00Z');
  const coverage = adDailyCoverage('America/Chicago', chicago);
  assert.equal(coverage.to, '2026-11-26');
  const last90 = resolveReportRange('last_90', 'America/Chicago', chicago);
  assert.equal(adRangeOutsideDaily(coverage, last90.from, last90.to), false);
  assert.equal(last90.from >= coverage.from, true);
  const ytd = resolveReportRange('ytd', 'America/Chicago', chicago);
  assert.equal(ytd.from, '2026-01-01');
  assert.equal(adRangeOutsideDaily(coverage, ytd.from, ytd.to), true);
  assert.equal(adRangeOutsideDaily(coverage, '2026-01-01', '2026-02-01'), true);
  assert.equal(needsAdDailyFetch(coverage, false), false);
  assert.equal(needsAdDailyFetch(coverage, true), true);
  assert.equal(needsAdDailyFetch(null, false), true);

  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const urls = [];
    const daily = await fetchAdDaily('act_42', coverage.from, coverage.to, {
      ...fast,
      fetchImpl: async (url) => {
        urls.push(String(url));
        const parsed = new URL(url);
        if (!parsed.searchParams.get('after') && parsed.pathname.endsWith('/insights')) {
          assert.equal(parsed.searchParams.has('ids'), false);
          assert.equal(parsed.searchParams.get('level'), 'ad');
          assert.equal(parsed.searchParams.get('time_increment'), '1');
          assert.equal(parsed.searchParams.get('limit'), '500');
          const fields = parsed.searchParams.get('fields') || '';
          assert.equal(fields.includes('reach'), false);
          assert.equal(fields.includes('ad_id'), true);
          assert.equal(fields.includes('actions'), true);
          assert.match(String(url), /Meta|act_42/);
          return jsonResponse({
            data: [{ ad_id: '1', ad_name: 'A', spend: '1.00', impressions: '10', inline_link_clicks: '1', date_start: '2026-11-01', account_currency: 'USD' }],
            paging: { next: 'https://graph.facebook.com/v27.0/act_42/insights?after=cursor' },
          });
        }
        return jsonResponse({
          data: [{ ad_id: '1', ad_name: 'A', spend: '2.00', impressions: '4', inline_link_clicks: '0', date_start: '2026-11-02', account_currency: 'USD', actions: [{ action_type: 'lead', value: '1' }] }],
        });
      },
    });
    assert.equal(urls.length, 2);
    assert.equal(daily.rows.length, 2);
    assert.equal(daily.incomplete, false);
    assert.equal(urls.some((url) => url.includes('ids=')), false);

    let aggregateUrl = '';
    const aggregate = await fetchAdAggregate('act_42', ytd.from, ytd.to, {
      ...fast,
      fetchImpl: async (url) => {
        aggregateUrl = String(url);
        const parsed = new URL(url);
        assert.equal(parsed.searchParams.get('level'), 'ad');
        assert.equal(parsed.searchParams.get('time_increment'), null);
        assert.equal(parsed.searchParams.get('limit'), '500');
        assert.equal(parsed.searchParams.has('ids'), false);
        return jsonResponse({
          data: [{ ad_id: '5', ad_name: 'Year', spend: '10.00', impressions: '80', inline_link_clicks: '4', account_currency: 'USD', actions: [{ action_type: 'lead', value: '2' }, { action_type: 'offsite_conversion.fb_pixel_lead', value: '9' }] }],
        });
      },
    });
    assert.equal(aggregate.rows.length, 1);
    assert.equal(aggregate.rows[0].leads, 2);
    assert.equal(aggregate.rows[0].spend_minor, 1000);
    const timeRange = JSON.parse(new URL(aggregateUrl).searchParams.get('time_range'));
    assert.equal(timeRange.since, ytd.from);
    assert.equal(timeRange.until, ytd.to);

    const accountUrls = [];
    await fetchAccountSeries('act_42', '2025-10-26', '2026-11-26', {
      ...fast,
      fetchImpl: async (url) => {
        accountUrls.push(String(url));
        const parsed = new URL(url);
        const level = parsed.searchParams.get('level');
        const increment = parsed.searchParams.get('time_increment');
        if ((level === 'account' || level === 'campaign') && !parsed.searchParams.get('after')) {
          assert.equal(parsed.searchParams.get('limit'), '500');
        }
        if (level === 'account' && increment === '1' && !parsed.searchParams.get('after')) {
          assert.equal(parsed.searchParams.get('limit'), '500');
          return jsonResponse({
            data: [{ spend: '1.00', impressions: '10', date_start: '2026-11-01', account_currency: 'USD' }],
            paging: { next: 'https://graph.facebook.com/v27.0/act_42/insights?after=account-2' },
          });
        }
        return jsonResponse({ data: level === 'account' && !increment ? [{ spend: '3.00', impressions: '20', reach: '15', account_currency: 'USD' }] : [] });
      },
    });
    const accountDaily = accountUrls.filter((url) => {
      const parsed = new URL(url);
      return parsed.searchParams.get('level') === 'account' && parsed.searchParams.get('time_increment') === '1';
    });
    assert.equal(accountDaily.length >= 1, true);
    assert.equal(accountUrls.some((url) => url.includes('after=account-2') || url.includes('after%3Daccount-2') || url.endsWith('after=account-2')), true);

    let labeled = null;
    await assert.rejects(
      () => fetchAdPreview('23853000000000001', {
        ...fast,
        fetchImpl: async () => jsonResponse({ error: { code: 100, message: `token ${TOKEN}` } }, 400),
      }),
      (error) => {
        labeled = error;
        return true;
      },
    );
    assert.match(labeled.message, /Meta preview request failed/);
    assert.equal(labeled.message.includes(TOKEN), false);
    assert.equal(labeled.message.includes('access_token'), false);
    delete process.env.META_SYSTEM_USER_TOKEN;
  });

  const ranged = fixtureAdsResponse({
    locations: [],
    locationId: null,
    from: '2026-01-01',
    to: '2026-11-26',
    aggregate: true,
    now: chicago,
  });
  assert.equal(ranged.range_note, AD_RANGE_NOTE);
  assert.equal(ranged.daily.length, 0);
  assert.equal(ranged.aggregate.length, 4);
  assert.equal(needsAdDailyFetch(coverage, false), false);
});

function fakeClient(tables) {
  return {
    from(table) {
      const filters = {};
      const api = {
        select() { return api; },
        eq(col, val) { filters[col] = val; return api; },
        in(col, vals) { filters[col] = vals; return api; },
        order() { return Promise.resolve(api._run()); },
        then(resolve, reject) { return Promise.resolve(api._run()).then(resolve, reject); },
        _run() {
          let data = (tables[table] || []).map((row) => ({ ...row }));
          for (const [col, val] of Object.entries(filters)) {
            data = Array.isArray(val) ? data.filter((row) => val.includes(row[col])) : data.filter((row) => row[col] === val);
          }
          return { data, error: null };
        },
      };
      return api;
    },
  };
}

test('a missing business_management permission skips businesses and is not a failure', async () => {
  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const logs = [];
    const previous = { error: console.error, warn: console.warn, info: console.info };
    console.error = (...parts) => logs.push(`error ${parts.join(' ')}`);
    console.warn = (...parts) => logs.push(`warn ${parts.join(' ')}`);
    console.info = (...parts) => logs.push(`info ${parts.join(' ')}`);
    const paths = [];
    try {
      const accounts = await listVisibleAdAccounts({
        ...fast,
        refresh: true,
        fetchImpl: async (url) => {
          const value = String(url);
          paths.push(new URL(value).pathname);
          if (value.includes('/me/adaccounts')) {
            return jsonResponse({ data: [{ id: 'act_7', name: 'Cage', account_status: 1 }] });
          }
          if (value.includes('/me/businesses')) {
            return jsonResponse({ error: { code: 100, message: `(#100) business_management permission ${TOKEN}` } }, 400);
          }
          return jsonResponse({ data: [] });
        },
      });
      assert.equal(accounts.length, 1);
      assert.equal(accounts[0].id, 'act_7');
      assert.equal(paths.some((path) => path.includes('owned_ad_accounts')), false);
      const text = logs.join('\n');
      assert.match(text, /skipped GET \/me\/businesses \(code 100\)/);
      assert.equal(text.includes('error '), false);
      assert.equal(text.includes(TOKEN), false);
      assert.equal(text.includes('business_management permission'), false);
    } finally {
      console.error = previous.error;
      console.warn = previous.warn;
      console.info = previous.info;
      delete process.env.META_SYSTEM_USER_TOKEN;
    }
  });
});

test('previews use the ad preview edge and a placement, never a video node', async () => {
  assert.equal(previewAdFormat(null), 'MOBILE_FEED_STANDARD');
  assert.equal(previewAdFormat('instagram_feed'), 'INSTAGRAM_STANDARD');
  assert.equal(previewAdFormat('reels'), 'INSTAGRAM_REELS');
  assert.equal(previewAdFormat('stories'), 'INSTAGRAM_STORY');
  assert.equal(previewAdFormat('video'), null);
  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    let previewUrl = '';
    try {
      await fetchAdPreview('23853000000000001', {
        ...fast,
        adFormat: 'INSTAGRAM_REELS',
        fetchImpl: async (url) => {
          previewUrl = String(url);
          return jsonResponse({ data: [{ body: '<iframe src="https://www.facebook.com/ads/api/preview_iframe.php?d=reel"></iframe>' }] });
        },
      });
    } finally {
      delete process.env.META_SYSTEM_USER_TOKEN;
    }
    const parsed = new URL(previewUrl);
    assert.equal(parsed.pathname.endsWith('/23853000000000001/previews'), true);
    assert.equal(parsed.pathname.includes('/videos'), false);
    assert.equal(parsed.searchParams.get('ad_format'), 'INSTAGRAM_REELS');
  });
});

test('audience breakdowns do not request or sum reach', async () => {
  const row = toAudienceRow({
    label: 'Texas',
    spend_minor: 100,
    impressions: 10,
    inline_link_clicks: 1,
    leads: 1,
    reach: 999,
  });
  assert.equal('reach' in row, false);
  const totals = audienceTotals([
    row,
    toAudienceRow({ label: 'Oklahoma', spend_minor: 50, impressions: 5, inline_link_clicks: 0, leads: 0, reach: 400 }),
  ]);
  assert.deepEqual(Object.keys(totals).sort(), ['impressions', 'inline_link_clicks', 'leads', 'spend_minor']);
  assert.equal(totals.impressions, 15);
  assert.equal(JSON.stringify(totals).includes('reach'), false);
  const csv = audienceCsv([{ id: 'region', title: 'Region', rows: [row] }], 'USD');
  assert.equal(csv.includes('reach'), false);
  assert.match(csv, /^breakdown,segment,/);

  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    const breakdowns = [];
    try {
      const result = await fetchAudienceBreakdowns('act_42', '2026-11-19', '2026-11-25', {
        ...fast,
        fetchImpl: async (url) => {
          const parsed = new URL(url);
          breakdowns.push(parsed.searchParams.get('breakdowns'));
          const fields = parsed.searchParams.get('fields') || '';
          assert.equal(fields.includes('reach'), false);
          assert.equal(parsed.searchParams.get('level'), 'account');
          return jsonResponse({
            data: [{
              spend: '1.00',
              impressions: '10',
              inline_link_clicks: '1',
              account_currency: 'USD',
              age: '25-34',
              gender: 'female',
              region: 'Texas',
              publisher_platform: 'instagram',
              platform_position: 'feed',
              impression_device: 'mobile',
              reach: '999',
              actions: [{ action_type: 'lead', value: '1' }],
            }],
          });
        },
      });
      assert.deepEqual(breakdowns.sort(), ['age,gender', 'impression_device', 'publisher_platform,platform_position', 'region']);
      const encoded = JSON.stringify(result);
      assert.equal(encoded.includes('reach'), false);
      assert.equal(encoded.includes('999'), false);
      assert.equal(result.groups.length, 4);
    } finally {
      delete process.env.META_SYSTEM_USER_TOKEN;
    }
  });
});

test('ad status uses CPL against the location average and flags fatigue over 3', () => {
  assert.equal(cplStanding(80, 1, 100), 'strong');
  assert.equal(cplStanding(100, 1, 100), 'average');
  assert.equal(cplStanding(120, 1, 100), 'weak');
  assert.equal(cplStanding(null, 0, 100), 'no_leads');
  assert.equal(cplStanding(50, null, 100), 'no_leads');
  assert.equal(isCreativeFatigue(3), false);
  assert.equal(isCreativeFatigue(3.01), true);
  assert.equal(isCreativeFatigue(null), false);
  assert.equal(isSparseDelivery({ spend_minor: 0, impressions: 0 }), false);
  assert.equal(isSparseDelivery({ spend_minor: 100, impressions: 5000 }), true);
  assert.equal(isSparseDelivery({ spend_minor: 20000, impressions: 5000 }), false);
  assert.equal(topAdsEmptyMessage({ error: 'Meta ads could not be loaded', connected: false, configError: null, count: 0, cplSort: false }), null);
  assert.equal(topAdsEmptyMessage({ error: null, connected: true, configError: null, count: 0, cplSort: false }), 'No ads in this range.');
  assert.equal(topAdsEmptyMessage({ error: null, connected: false, configError: null, count: 0, cplSort: false }), null);
  assert.match(UTM_TEMPLATE, /utm_source=meta/);
  assert.match(UTM_TEMPLATE, /\{\{ad\.name\}\}/);
});

test('reach and frequency stay in the payload and off the marketing cards', () => {
  assert.equal(SHOW_REACH_FREQUENCY, false);
  const ads = fs.readFileSync(path.resolve(__dirname, '../app/owner/marketing/AdsTab.tsx'), 'utf8');
  assert.equal((ads.match(/<KPICard label="Reach"/g) || []).length, 1);
  assert.match(ads, /SHOW_REACH_FREQUENCY && \([\s\S]*<KPICard label="Reach"/);
  assert.match(ads, /SHOW_REACH_FREQUENCY && \([\s\S]*data-label="Frequency"/);
});

test('marketing roles allow owners, tenant admins, and super admins only', async () => {
  assert.equal(marketingRole('owner', null), 'owner');
  assert.equal(marketingRole('admin', null), 'admin');
  assert.equal(marketingRole('super_admin', null), 'super_admin');
  assert.equal(marketingRole('parent', 'admin'), 'admin');
  assert.equal(marketingRole('coach', null), null);
  assert.equal(marketingRole('parent', null), null);
  assert.equal(marketingRole('parent', 'coach'), null);

  const db = fakeClient({
    staff_locations: [{ user_id: 'owner-1', location_id: 'loc-a' }],
    locations: [
      { id: 'loc-a', name: 'Frisco', timezone: 'America/Chicago', tenant_id: 't1' },
      { id: 'loc-b', name: 'Austin', timezone: 'America/Chicago', tenant_id: 't1' },
      { id: 'loc-c', name: 'Other', timezone: 'America/New_York', tenant_id: 't2' },
    ],
    tenants: [
      { id: 't1', name: 'Infinite Hitting' },
      { id: 't2', name: 'Other Franchise' },
    ],
  });
  const ownerRows = await listAuthorizedLocations(db, 'owner-1', 't1');
  assert.deepEqual(ownerRows.map((row) => row.id), ['loc-a']);
  const adminRows = await listTenantLocations(db, 't1');
  assert.deepEqual(adminRows.map((row) => row.id), ['loc-a', 'loc-b']);
  const network = await listNetworkLocations(db);
  assert.equal(network.length, 3);
  assert.equal(network.find((row) => row.id === 'loc-a').tenant_name, 'Infinite Hitting');
  assert.equal(network.find((row) => row.id === 'loc-c').tenant_name, 'Other Franchise');
  const groups = locationGroups(network.map((row) => ({ id: row.id, name: row.name, tenant_name: row.tenant_name })));
  assert.deepEqual(groups.map((group) => group.tenant), ['Infinite Hitting', 'Other Franchise']);
  assert.equal(locationGroups(adminRows), null);

  const shell = fs.readFileSync(path.resolve(__dirname, '../components/PortalShell.tsx'), 'utf8');
  const coachNav = shell.slice(shell.indexOf('const COACH_BASE_NAV'), shell.indexOf('function buildCoachNav'));
  assert.equal(coachNav.includes('marketing'), false);
  const legacy = fs.readFileSync(path.resolve(__dirname, '../components/navigation/legacyPortalNavigation.ts'), 'utf8');
  const grouped = fs.readFileSync(path.resolve(__dirname, '../components/navigation/portalNavigation.ts'), 'utf8');
  assert.match(legacy, /href: '\/admin\/marketing'/);
  assert.match(grouped, /page\('Settings', 'Ad account', '\/settings\/ad-account'\)/);
  const { portalDestinations } = require('../components/navigation/portalNavigation.ts');
  for (const role of ['owner', 'admin']) {
    const marketing = portalDestinations(role).filter(item => item.label === 'Marketing');
    assert.equal(marketing.length, 1);
    assert.equal(marketing[0].section, 'Reports');
    assert.equal(marketing[0].href, `/${role}/marketing`);
  }
  const marketingContent = fs.readFileSync(path.resolve(__dirname, '../app/owner/marketing/MarketingContent.tsx'), 'utf8');
  assert.match(marketingContent, /useState<Tab>\('ads'\)/);
  const hq = fs.readFileSync(path.resolve(__dirname, '../components/hq/HQShell.tsx'), 'utf8');
  assert.match(hq, /href: '\/admin\/marketing'/);
  const page = fs.readFileSync(path.resolve(__dirname, '../app/admin/marketing/page.tsx'), 'utf8');
  assert.match(page, /MarketingContent/);
});

function point(date, spend, impressions, clicks, leads, reach = 9) {
  return {
    date,
    spend_minor: spend,
    impressions,
    inline_link_clicks: clicks,
    leads,
    reach,
    frequency: null,
    link_ctr: null,
    cpc_minor: null,
    cpl_minor: null,
  };
}

function block(spend, impressions, clicks, leads) {
  return toMetricBlock({
    spend_minor: spend,
    impressions,
    inline_link_clicks: clicks,
    leads,
    reach: null,
  });
}

test('previous period is the equal-length window and ratios come from sums', () => {
  assert.deepEqual(previousWindow('2026-11-19', '2026-11-25'), { from: '2026-11-12', to: '2026-11-18' });
  assert.deepEqual(previousWindow('2026-11-25', '2026-11-25'), { from: '2026-11-24', to: '2026-11-24' });
  assert.deepEqual(previousWindow('2026-03-01', '2026-03-31'), { from: '2026-01-29', to: '2026-02-28' });
  assert.equal(percentChange(200, 100), 100);
  assert.equal(percentChange(50, 100), -50);
  assert.equal(percentChange(null, 100), null);
  assert.equal(percentChange(40, 0), null);
  assert.equal(percentChange(0, 0), 0);
  assert.equal(roundedPercent(-49.6), -50);
  assert.equal(roundedPercent(null), null);

  const daily = [
    point('2026-11-01', 100, 100, 10, 1, 5),
    point('2026-11-02', 100, 10, 5, 3, 8),
    point('2026-11-03', 200, 40, 4, 1, 7),
    point('2026-11-04', 200, 40, 4, 1, 6),
  ];
  const compared = comparePeriods({
    daily,
    coverage: { from: '2025-10-26', to: '2026-11-26' },
    from: '2026-11-03',
    to: '2026-11-04',
  });
  assert.deepEqual(compared.previousWindow, { from: '2026-11-01', to: '2026-11-02' });
  assert.equal(compared.current.spend_minor, 400);
  assert.equal(compared.current.leads, 2);
  assert.equal(compared.current.cpl_minor, 200);
  assert.equal(compared.current.reach, null);
  assert.notEqual(compared.current.reach, 13);
  const averageDailyCpl = ((100 / 1) + (100 / 3)) / 2;
  assert.equal(compared.previous.cpl_minor, 50);
  assert.notEqual(compared.previous.cpl_minor, averageDailyCpl);
  assert.equal(compared.deltas.cpl, (200 - 50) / 50 * 100);
  assert.equal(compared.deltas.spend, 100);
  assert.equal(compared.deltas.leads, (2 - 4) / 4 * 100);
  assert.equal(compared.current.link_ctr, 8 / 80);
  assert.equal(compared.previous.link_ctr, 15 / 110);
  assert.notEqual(compared.previous.link_ctr, ((10 / 100) + (5 / 10)) / 2);

  const outside = comparePeriods({
    daily,
    coverage: { from: '2026-11-01', to: '2026-11-04' },
    from: '2026-11-01',
    to: '2026-11-02',
  });
  assert.equal(outside.previous, null);
  assert.deepEqual(outside.deltas, {
    spend: null, leads: null, cpl: null, ctr: null, cpc: null, clicks: null, impressions: null,
  });
  assert.equal(dailyCpl({ spend_minor: 100, leads: 0 }), null);
  assert.equal(dailyCpl({ spend_minor: 100, leads: null }), null);
  assert.equal(dailyCpl({ spend_minor: 100, leads: 2 }), 50);
  assert.notEqual(dailyCpl({ spend_minor: 100, leads: 0 }), 0);
});

test('csv export leaves nulls blank and escapes names', () => {
  const quiet = {
    ...block(4200, 3100, 62, 0),
    date: '2026-11-19',
  };
  const csv = dailyCsv([quiet], 'USD');
  assert.equal(csv.includes('$'), false);
  assert.equal(csv.includes('4,200'), false);
  assert.equal(csv.includes('reach'), false);
  const line = csv.trim().split('\n')[1];
  assert.equal(line, '2026-11-19,42.00,3100,62,0,0.02,0.67,');
  assert.equal(line.endsWith(','), true);

  const named = entityCsv([{
    ...block(100, 10, 1, null),
    name: 'Say "hello", friend\nnext',
    id: 'ad-1',
  }], 'USD');
  assert.match(named, /"Say ""hello"", friend\nnext"/);
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell(null), '');
  const ads = topAdsCsv([{
    ...block(250, 100, 5, 1),
    name: 'Cage, session',
    id: '23853000000000001',
    status: 'ACTIVE',
    format: 'video',
  }], 'USD');
  assert.match(ads, /"Cage, session",23853000000000001,ACTIVE,video,2.50,100,5,1,/);
  assert.equal(ads.trim().split('\n')[1].endsWith(','), false);
  assert.equal(exportFilename('Austin, TX', '2026-11-19', '2026-11-25', 'daily'), 'austin-tx-2026-11-19-to-2026-11-25-daily.csv');
});

test('attention flags and portfolio totals follow the reporting rules', () => {
  assert.equal(CPL_ATTENTION_MULTIPLE, 1.5);
  const expensive = block(151, 10, 1, 1);
  const borderline = block(150, 10, 1, 1);
  assert.equal(expensive.cpl_minor, 151);
  assert.ok(attentionFlags({
    linked: true, error: null, summary: expensive, portfolioCpl: 100, recentNoDelivery: false,
  }).includes('high_cpl'));
  assert.equal(attentionFlags({
    linked: true, error: null, summary: borderline, portfolioCpl: 100, recentNoDelivery: false,
  }).includes('high_cpl'), false);
  assert.ok(attentionFlags({
    linked: true, error: null, summary: block(500, 20, 2, 0), portfolioCpl: 100, recentNoDelivery: false,
  }).includes('spend_no_leads'));
  assert.equal(attentionFlags({
    linked: true, error: null, summary: block(500, 20, 2, null), portfolioCpl: 100, recentNoDelivery: false,
  }).includes('spend_no_leads'), false);
  assert.deepEqual(attentionFlags({
    linked: false, error: 'nope', summary: block(500, 20, 2, 0), portfolioCpl: 100, recentNoDelivery: true,
  }), ['not_linked']);
  assert.deepEqual(attentionFlags({
    linked: true, error: 'Meta insights request failed', summary: block(500, 20, 2, 0), portfolioCpl: 100, recentNoDelivery: true,
  }), ['sync_error']);
  assert.ok(attentionFlags({
    linked: true, error: null, summary: block(0, 0, 0, 0), portfolioCpl: 100, recentNoDelivery: true,
  }).includes('no_recent_delivery'));

  const totals = portfolioTotals([
    { ...block(100, 10, 1, 1), currency: 'USD', reach: 10 },
    { ...block(100, 30, 3, 3), currency: 'USD', reach: 20 },
  ]);
  assert.equal(totals.reach, null);
  assert.equal(totals.spend_minor, 200);
  assert.equal(totals.leads, 4);
  assert.equal(totals.cpl_minor, 50);
  assert.notEqual(totals.cpl_minor, ((100 / 1) + (100 / 3)) / 2);
  assert.equal(totals.impressions, 40);
  assert.equal(totals.inline_link_clicks, 4);
  const mixed = portfolioTotals([
    { ...block(100, 10, 1, 1), currency: 'USD' },
    { ...block(100, 10, 1, 1), currency: 'EUR' },
  ]);
  assert.equal(mixed.spend_minor, null);
  assert.equal(mixed.cpl_minor, null);
  assert.equal(mixed.leads, 2);
  assert.equal(mixed.reach, null);

  const now = new Date('2026-11-26T18:00:00Z');
  assert.deepEqual(recentDeliveryWindow('America/Chicago', now), { from: '2026-11-20', to: '2026-11-26' });
  const coverage = { from: '2025-10-26', to: '2026-11-26' };
  const quietDaily = [point('2026-10-01', 800, 40, 4, 0, 12)];
  const activeDaily = [
    point('2026-09-29', 200, 20, 2, 1, 4),
    point('2026-09-30', 200, 20, 2, 1, 4),
    point('2026-10-01', 100, 10, 1, 1, 4),
    point('2026-10-02', 300, 20, 2, 1, 5),
    point('2026-11-25', 50, 10, 1, 1, 3),
  ];
  const built = buildPortfolioRows({
    now,
    from: '2026-10-01',
    to: '2026-10-02',
    errors: { 'loc-bad': 'Meta insights request failed' },
    locations: [
      { id: 'loc-quiet', name: 'Quiet', connection: 'connected' },
      { id: 'loc-active', name: 'Active', connection: 'connected' },
      { id: 'loc-open', name: 'Unmapped', connection: 'not_connected' },
      { id: 'loc-bad', name: 'Broken', connection: 'connected' },
    ],
    reports: {
      'loc-quiet': { mode: 'live', currency: 'USD', timezone: 'America/Chicago', fetched_at: '2026-11-26T18:00:00Z', coverage, daily: quietDaily },
      'loc-active': { mode: 'live', currency: 'USD', timezone: 'America/Chicago', fetched_at: '2026-11-26T18:05:00Z', coverage, daily: activeDaily },
      'loc-bad': { mode: 'live', currency: 'USD', timezone: 'America/Chicago', fetched_at: '2026-11-26T18:00:00Z', coverage, daily: activeDaily },
    },
  });
  const quiet = built.rows.find((row) => row.locationId === 'loc-quiet');
  const active = built.rows.find((row) => row.locationId === 'loc-active');
  const open = built.rows.find((row) => row.locationId === 'loc-open');
  const bad = built.rows.find((row) => row.locationId === 'loc-bad');
  assert.ok(quiet.flags.includes('no_recent_delivery'));
  assert.ok(quiet.flags.includes('spend_no_leads'));
  assert.equal(active.flags.includes('no_recent_delivery'), false);
  assert.equal(active.spend_minor, 400);
  assert.equal(active.leads, 2);
  assert.equal(active.cpl_minor, 200);
  assert.equal(active.deltas.spend, 0);
  assert.equal(active.deltas.cpl, 0);
  assert.equal(active.deltas.leads, 0);
  assert.equal(open.flags.includes('not_linked'), true);
  assert.equal(open.spend_minor, null);
  assert.deepEqual(bad.flags, ['sync_error']);
  assert.equal(bad.spend_minor, null);
  assert.equal(built.totals.reach, null);
  assert.equal(built.totals.spend_minor, quiet.spend_minor + active.spend_minor);
  assert.equal(built.totals.leads, 2);
  assert.equal(built.portfolioCpl, built.totals.spend_minor / built.totals.leads);
  assert.equal(built.rows.length, 4);
});

test('portfolio fetches stay inside the cache when the date filter changes', async () => {
  const locations = [
    { id: 'loc-a', connection: 'connected' },
    { id: 'loc-b', connection: 'connected' },
    { id: 'loc-c', connection: 'not_connected' },
  ];
  const coverage = { from: '2025-10-26', to: '2026-11-26' };
  const cache = new Map([
    ['loc-a', { coverage }],
    ['loc-b', { coverage }],
  ]);
  assert.deepEqual(locationsToFetch(locations, cache, { rangeId: 'last_7', from: null, to: null, refresh: false }), []);
  assert.deepEqual(locationsToFetch(locations, cache, { rangeId: 'last_30', from: null, to: null, refresh: false }), []);
  assert.deepEqual(
    locationsToFetch(locations, cache, { rangeId: 'custom', from: '2024-01-01', to: '2026-11-01', refresh: false }),
    ['loc-a', 'loc-b'],
  );
  assert.deepEqual(locationsToFetch([{ id: 'loc-c', connection: 'not_connected' }], new Map(), {
    rangeId: 'last_7', from: null, to: null, refresh: false,
  }), []);
  const last7 = seriesRequestUrl({ locationId: 'loc-a', preview: true, refresh: false, rangeId: 'last_7', from: null, to: null });
  const last30 = seriesRequestUrl({ locationId: 'loc-a', preview: true, refresh: false, rangeId: 'last_30', from: null, to: null });
  assert.equal(last7, last30);
  assert.equal(last7.includes('from='), false);

  let calls = 0;
  const warm = new Map([
    ['loc-a', { coverage, daily: [] }],
    ['loc-b', { coverage, daily: [] }],
  ]);
  await loadLocationReports({
    locations,
    cache: warm,
    request: { rangeId: 'last_14', from: null, to: null, refresh: false },
    fetchReport: async () => {
      calls += 1;
      throw new Error('filter change must not call the API');
    },
  });
  await loadLocationReports({
    locations,
    cache: warm,
    request: { rangeId: 'ytd', from: null, to: null, refresh: false },
    fetchReport: async () => {
      calls += 1;
      throw new Error('filter change must not call the API');
    },
  });
  assert.equal(calls, 0);

  let active = 0;
  let maxActive = 0;
  const loaded = await mapWithConcurrency(['1', '2', '3', '4', '5', '6'], 4, async (id) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 20));
    active -= 1;
    return id;
  });
  assert.equal(maxActive <= 4, true);
  assert.equal(maxActive > 1, true);
  assert.deepEqual(loaded, ['1', '2', '3', '4', '5', '6']);

  const cold = new Map();
  const outcome = await loadLocationReports({
    locations: [
      { id: 'ok', connection: 'connected' },
      { id: 'bad', connection: 'connected' },
    ],
    cache: cold,
    request: { rangeId: 'last_7', from: null, to: null, refresh: false },
    concurrency: 4,
    fetchReport: async (id) => {
      if (id === 'bad') throw new Error('Meta insights request failed');
      return { location_id: id, coverage, daily: [] };
    },
  });
  assert.equal(outcome.find((row) => row.id === 'bad').error, 'Meta insights request failed');
  assert.equal(outcome.find((row) => row.id === 'ok').report.location_id, 'ok');
  assert.equal(cold.has('bad'), false);
  assert.equal(cold.has('ok'), true);
});

test('top ads sort by CTR and leave zero-lead ads out of CPL order', () => {
  const rows = [
    { id: 'a', name: 'A', spend_minor: 100, impressions: 100, inline_link_clicks: 1, leads: 0, link_ctr: 0.01, cpl_minor: null },
    { id: 'b', name: 'B', spend_minor: 100, impressions: 100, inline_link_clicks: 5, leads: 2, link_ctr: 0.05, cpl_minor: 50 },
    { id: 'c', name: 'C', spend_minor: 80, impressions: 100, inline_link_clicks: 2, leads: 1, link_ctr: 0.02, cpl_minor: 80 },
  ];
  assert.deepEqual(sortAdSlices(rows, 'cpl').map((row) => row.id), ['b', 'c']);
  assert.deepEqual(sortAdSlices(rows, 'ctr').map((row) => row.id), ['b', 'c', 'a']);
  assert.deepEqual(sortAdSlices(rows, 'spend').map((row) => row.id), ['a', 'b', 'c']);
  const ads = fs.readFileSync(path.resolve(__dirname, '../app/owner/marketing/AdsTab.tsx'), 'utf8');
  assert.match(ads, /label="Clicks"/);
  assert.match(ads, /Export daily CSV/);
  assert.match(ads, /PortfolioSection/);
  assert.match(ads, /value="ctr"/);
});

test('date presets end on yesterday in the account timezone', () => {
  const window = resolveWindow({
    preset: '7', from: null, to: null, timeZone: 'America/Chicago', now: new Date('2026-11-26T18:00:00Z'),
  });
  assert.equal(window.from, '2026-11-19');
  assert.equal(window.to, '2026-11-25');
  assert.equal(window.usedUtcFallback, false);
  const bad = resolveWindow({ preset: null, from: '2026-02-31', to: '2026-03-01', timeZone: 'UTC' });
  assert.equal('error' in bad, true);
});
