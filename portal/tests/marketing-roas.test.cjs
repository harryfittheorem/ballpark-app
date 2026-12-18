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

const {
  META_DYNAMIC_URL_PARAMS,
  buildHierarchyIndex,
  parseAllowlistedTrackingParams,
  resolveAttributionAgainstHierarchy,
  sanitizeLeadAttribution,
} = require('../lib/crm/attribution.ts');
const { buildMetaLeadIntake } = require('../lib/crm/meta-lead-ads-mapping.ts');
const { buildContactAttributionView } = require('../lib/crm/contact-attribution.ts');
const {
  calculateMembershipRoas,
  computeBlendedMarketingSummary,
  computeEstimatedMarketingRoi,
  prorateMonthlyFeeMinor,
} = require('../lib/marketing/roas.ts');
const { parseAdsManagerView, UTM_TEMPLATE } = require('../lib/marketing/adQuality.ts');

const SAVED_HIERARCHY = [
  {
    date: '2026-01-10',
    id: '3001',
    name: 'Exit Velo Reel',
    adset_id: '2001',
    adset_name: 'Parents 10mi',
    campaign_id: '1001',
    campaign_name: 'Free Eval Q1',
    spend_minor: 50_000,
    impressions: 10_000,
    inline_link_clicks: 200,
    leads: 8,
  },
  {
    date: '2026-01-15',
    id: '3002',
    name: 'Zero Conversion Static',
    adset_id: '2002',
    adset_name: 'Broad 15mi',
    campaign_id: '1002',
    campaign_name: 'Awareness Q1',
    spend_minor: 30_000,
    impressions: 15_000,
    inline_link_clicks: 90,
    leads: 2,
  },
  {
    date: '2026-02-05',
    id: '3001',
    name: 'Exit Velo Reel',
    adset_id: '2001',
    adset_name: 'Parents 10mi',
    campaign_id: '1001',
    campaign_name: 'Free Eval Q1',
    spend_minor: 40_000,
    impressions: 8_000,
    inline_link_clicks: 160,
    leads: 6,
  },
];

test('Meta dynamic URL parameters and Returns view parser are configured', () => {
  assert.match(META_DYNAMIC_URL_PARAMS, /fb_campaign_id=\{\{campaign\.id\}\}/);
  assert.match(META_DYNAMIC_URL_PARAMS, /fb_adset_id=\{\{adset\.id\}\}/);
  assert.match(META_DYNAMIC_URL_PARAMS, /fb_ad_id=\{\{ad\.id\}\}/);
  assert.equal(UTM_TEMPLATE, META_DYNAMIC_URL_PARAMS);
  assert.equal(parseAdsManagerView('returns'), 'returns');
});

test('attribution sanitization strips arbitrary query params, PII, and unresolved macros', () => {
  const parsed = parseAllowlistedTrackingParams(
    '?utm_source=meta&utm_medium=paid_social&utm_campaign=parent@example.com&utm_term=555-123-4567&fb_ad_id={{ad.id}}&fb_campaign_id=1001&secret_token=abc&email=leak@test.com'
  );
  assert.equal(parsed.utm_source, 'meta');
  assert.equal(parsed.utm_medium, 'paid_social');
  assert.equal(parsed.utm_campaign, undefined, 'email-like PII must be rejected');
  assert.equal(parsed.utm_term, undefined, 'phone-like PII must be rejected');
  assert.equal(parsed.fb_ad_id, undefined, 'unresolved macro must be rejected');
  assert.equal(parsed.fb_campaign_id, '1001');
  assert.match(parsed.missing_reason || '', /Unresolved Meta URL macro/i);

  const sanitized = sanitizeLeadAttribution({
    landing_page: 'https://facility.example.com/eval/?email=a@b.com&token=xyz#frag',
    referrer: 'https://l.facebook.com/l.php?u=secret',
    utm_source: 'meta',
    fb_ad_id: '3001',
  });
  assert.equal(sanitized.landing_page, 'https://facility.example.com/eval');
  assert.equal(sanitized.referrer, 'https://l.facebook.com/l.php');
});

test('hierarchy validation rejects name-only, unscoped, and conflicting Meta IDs', () => {
  const idx = buildHierarchyIndex(SAVED_HIERARCHY);

  // Name-only never matches paid Meta ad spend
  const nameOnly = resolveAttributionAgainstHierarchy(
    { utm_source: 'meta', utm_campaign: 'Free Eval Q1', utm_content: 'Exit Velo Reel' },
    idx,
    'website_form'
  );
  assert.equal(nameOnly.status, 'name_only');
  assert.equal(nameOnly.matched_campaign_id, null);

  // Unscoped ID (from another ad account) rejected
  const unscoped = resolveAttributionAgainstHierarchy(
    { utm_source: 'meta', fb_ad_id: '9999999' },
    idx,
    'website_form'
  );
  assert.equal(unscoped.status, 'unscoped_id');
  assert.equal(unscoped.matched_ad_id, null);

  // Conflicting ad + campaign IDs rejected
  const conflicting = resolveAttributionAgainstHierarchy(
    { utm_source: 'meta', fb_ad_id: '3001', fb_campaign_id: '1002' },
    idx,
    'website_form'
  );
  assert.equal(conflicting.status, 'conflicting_ids');
  assert.equal(conflicting.matched_ad_id, null);

  // Valid ad_id resolves missing parent adset/campaign IDs & names unambiguously
  const enriched = resolveAttributionAgainstHierarchy(
    { utm_source: 'meta', fb_ad_id: '3001' },
    idx,
    'website_form'
  );
  assert.equal(enriched.status, 'matched');
  assert.equal(enriched.matched_ad_id, '3001');
  assert.equal(enriched.matched_adset_id, '2001');
  assert.equal(enriched.matched_campaign_id, '1001');
  assert.equal(enriched.attribution.fb_ad, 'Exit Velo Reel');
  assert.equal(enriched.attribution.fb_adset, 'Parents 10mi');
  assert.equal(enriched.attribution.fb_campaign, 'Free Eval Q1');
});

test('native Meta lead intake preserves provider metadata independently of mappings and does not treat adgroup_id as adset_id', () => {
  const { intake } = buildMetaLeadIntake({
    lead: {
      id: '99001',
      created_time: '2026-01-12T15:30:00+0000',
      platform: 'ig',
      is_organic: false,
      ad_id: '3001',
      field_data: [
        { name: 'full_name', values: ['Alex Parent'] },
        { name: 'phone_number', values: ['+14695550101'] },
      ],
    },
    mappings: [
      { fb_key: 'full_name', fb_label: 'Name', target_kind: 'standard', target_key: 'adult_name', confidence: 'auto' },
      { fb_key: 'phone_number', fb_label: 'Phone', target_kind: 'standard', target_key: 'phone', confidence: 'auto' },
    ],
    customDefinitions: [],
    routing: {},
    pageId: '55501',
    pageName: 'Infinite Hitting Dallas',
    metaFormId: '77701',
    formName: 'IG Free Eval',
    webhookAdgroupId: '88888', // Not an adset_id!
    savedHierarchyRows: SAVED_HIERARCHY,
  });

  assert.equal(intake.attribution.submitted_at, '2026-01-12T15:30:00.000Z');
  assert.equal(intake.attribution.fb_leadgen_id, '99001');
  assert.equal(intake.attribution.fb_platform, 'ig');
  assert.equal(intake.attribution.fb_is_organic, false);
  assert.equal(intake.attribution.fb_page_id, '55501');
  assert.equal(intake.attribution.fb_page_name, 'Infinite Hitting Dallas');
  assert.equal(intake.attribution.fb_form_id, '77701');
  assert.equal(intake.attribution.fb_form_name, 'IG Free Eval');
  assert.equal(intake.attribution.fb_webhook_adgroup_id, '88888');
  assert.equal(intake.attribution.fb_ad_id, '3001');
  assert.equal(intake.attribution.fb_adset_id, '2001', 'resolved from saved hierarchy, NOT blindly set to webhook adgroup_id 88888');
  assert.equal(intake.attribution.fb_campaign_id, '1001');
});

test('contact attribution preserves immutable original acquisition and lists later touches + test submissions separately', () => {
  const idx = buildHierarchyIndex(SAVED_HIERARCHY);
  const view = buildContactAttributionView(
    [
      {
        id: 'sub-test',
        form_id: 'f-1',
        form_name: 'Eval Form',
        source_kind: 'website_form',
        dedupe_action: 'created',
        contact_id: 'thread:t1',
        thread_id: 't1',
        opportunity_id: null,
        attribution: { utm_source: 'meta', fb_ad_id: '3001', is_test: true, submitted_at: '2026-01-01T10:00:00Z' },
        created_at: '2026-01-01T10:00:00Z',
      },
      {
        id: 'sub-second',
        form_id: 'f-2',
        form_name: 'Camp Form',
        source_kind: 'website_form',
        dedupe_action: 'matched_phone',
        contact_id: 'thread:t1',
        thread_id: 't1',
        opportunity_id: null,
        attribution: { utm_source: 'google', utm_medium: 'cpc', submitted_at: '2026-01-20T10:00:00Z' },
        created_at: '2026-01-20T10:00:00Z',
      },
      {
        id: 'sub-first',
        form_id: null,
        form_name: 'IG Free Eval',
        source_kind: 'facebook_lead_ad',
        dedupe_action: 'created',
        contact_id: 'thread:t1',
        thread_id: 't1',
        opportunity_id: null,
        attribution: { fb_ad_id: '3001', fb_leadgen_id: '99001', submitted_at: '2026-01-10T12:00:00Z' },
        created_at: '2026-01-10T12:00:00Z',
      },
    ],
    idx,
    'loc-1'
  );

  assert.equal(view.original_acquisition.id, 'sub-first', 'earliest non-test submission is original acquisition');
  assert.equal(view.original_acquisition.ad_id, '3001');
  assert.equal(view.original_acquisition.campaign_name, 'Free Eval Q1');
  assert.match(view.original_acquisition.saved_ad_href || '', /ad_id=3001/);
  assert.equal(view.test_submissions_count, 1);
  assert.equal(view.later_submissions.length, 2);
});

test('cohort ROAS reconciles late conversions, siblings, deposit+balance, partial refunds, disputes, existing members, zero-conversion spend, and optional ROI', () => {
  const reportJan = calculateMembershipRoas({
    window: { from: '2026-01-01', to: '2026-01-31' },
    timezone: 'America/Chicago',
    asOf: new Date('2026-03-15T12:00:00Z'),
    spendCurrency: 'USD',
    paymentCurrency: 'USD',
    spendCoverage: { from: '2026-01-01', to: '2026-02-28' },
    spendRows: SAVED_HIERARCHY,
    submissions: [
      // Fam 1: Jan 10 Meta Ad 3001, later submits Google form Jan 18 (first-touch stays Meta Ad 3001),
      // enrolls 2 siblings in Feb (late conversion!) with deposit + balance + partial refund + won dispute
      {
        id: 's1',
        location_id: 'loc-1',
        source_kind: 'facebook_lead_ad',
        contact_id: 'family:fam-1',
        thread_id: 'thr-1',
        family_id: 'fam-1',
        attribution: { fb_ad_id: '3001', submitted_at: '2026-01-10T18:00:00Z' },
        created_at: '2026-01-10T18:00:00Z',
      },
      {
        id: 's1b',
        location_id: 'loc-1',
        source_kind: 'website_form',
        contact_id: 'family:fam-1',
        thread_id: 'thr-1b',
        family_id: 'fam-1',
        attribution: { utm_source: 'google', submitted_at: '2026-01-18T18:00:00Z' },
        created_at: '2026-01-18T18:00:00Z',
      },
      // Fam 2: Pre-existing member (paid in Dec 2025) clicks ad in Jan -> excluded!
      {
        id: 's2',
        location_id: 'loc-1',
        source_kind: 'facebook_lead_ad',
        contact_id: 'family:fam-2',
        thread_id: 'thr-2',
        family_id: 'fam-2',
        attribution: { fb_ad_id: '3001', submitted_at: '2026-01-12T18:00:00Z' },
        created_at: '2026-01-12T18:00:00Z',
      },
      // Lead 3: No family link yet -> counts as CRM lead on Ad 3001, 0 families
      {
        id: 's3',
        location_id: 'loc-1',
        source_kind: 'website_form',
        contact_id: 'thread:thr-3',
        thread_id: 'thr-3',
        family_id: null,
        attribution: { utm_source: 'meta', fb_ad_id: '3001', submitted_at: '2026-01-15T18:00:00Z' },
        created_at: '2026-01-15T18:00:00Z',
      },
      // Test submission -> excluded completely
      {
        id: 's-test',
        location_id: 'loc-1',
        source_kind: 'website_form',
        contact_id: 'thread:thr-test',
        thread_id: 'thr-test',
        family_id: null,
        attribution: { utm_source: 'meta', fb_ad_id: '3001', is_test: true, submitted_at: '2026-01-15T18:00:00Z' },
        created_at: '2026-01-15T18:00:00Z',
      },
      // Organic lead -> kept separate from paid Meta ROAS
      {
        id: 's-org',
        location_id: 'loc-1',
        source_kind: 'facebook_lead_ad',
        contact_id: 'thread:thr-org',
        thread_id: 'thr-org',
        family_id: null,
        attribution: { fb_is_organic: true, submitted_at: '2026-01-16T18:00:00Z' },
        created_at: '2026-01-16T18:00:00Z',
      },
    ],
    memberships: [
      { id: 'm1', family_id: 'fam-1', kid_id: 'kid-1a', plan_name: 'OTC Split Pack', plan_type: 'otc', status: 'active', started_at: '2026-02-05T18:00:00Z' },
      { id: 'm2', family_id: 'fam-1', kid_id: 'kid-1b', plan_name: 'Sibling EFT', plan_type: 'eft', status: 'active', started_at: '2026-02-05T18:05:00Z' },
      { id: 'm-old', family_id: 'fam-2', kid_id: 'kid-2', plan_name: 'Legacy EFT', plan_type: 'eft', status: 'active', started_at: '2025-12-01T18:00:00Z' },
    ],
    payments: [
      // Fam 1 upfront deposit on m1 (day 26 from Jan 10 lead): $300 gross, $50 partial refund -> $250 net
      { id: 'p1', family_id: 'fam-1', membership_id: 'm1', amount_cents: 30_000, status: 'paid', stripe_payment_intent_id: 'pi_1', created_at: '2026-02-05T18:00:00Z' },
      // Duplicate event for pi_1 -> must be deduplicated!
      { id: 'p1-dup', family_id: 'fam-1', membership_id: 'm1', amount_cents: 30_000, status: 'paid', stripe_payment_intent_id: 'pi_1', created_at: '2026-02-05T18:01:00Z' },
      // Fam 1 sibling m2 upfront (day 26): $200 gross, won dispute (no deduction!) -> $200 net
      { id: 'p2', family_id: 'fam-1', membership_id: 'm2', amount_cents: 20_000, status: 'paid', stripe_payment_intent_id: 'pi_2', created_at: '2026-02-05T18:05:00Z' },
      // Fam 1 m1 split balance (day 45 -> in 60d/90d/lifetime, NOT 30d!): $300 net
      { id: 'p3', family_id: 'fam-1', membership_id: 'm1', amount_cents: 30_000, status: 'paid', stripe_payment_intent_id: 'pi_3', created_at: '2026-02-24T18:00:00Z' },
      // Failed, waived, non-membership, and future payments -> all excluded!
      { id: 'p-fail', family_id: 'fam-1', membership_id: 'm2', amount_cents: 20_000, status: 'failed', created_at: '2026-03-05T18:00:00Z' },
      { id: 'p-waive', family_id: 'fam-1', membership_id: 'm2', amount_cents: 20_000, status: 'waived', created_at: '2026-03-05T18:00:00Z' },
      { id: 'p-retail', family_id: 'fam-1', membership_id: 'm2', amount_cents: 5_000, status: 'paid', revenue_category: 'retail', created_at: '2026-02-10T18:00:00Z' },
      { id: 'p-future', family_id: 'fam-1', membership_id: 'm2', amount_cents: 20_000, status: 'paid', created_at: '2026-04-05T18:00:00Z' },
      // Fam 2 pre-existing payment in Dec 2025 + renewal in Jan 2026 -> excluded as pre-existing payer
      { id: 'p-old-1', family_id: 'fam-2', membership_id: 'm-old', amount_cents: 25_000, status: 'paid', created_at: '2025-12-01T18:00:00Z' },
      { id: 'p-old-2', family_id: 'fam-2', membership_id: 'm-old', amount_cents: 25_000, status: 'paid', created_at: '2026-01-15T18:00:00Z' },
    ],
    adjustments: [
      { id: 'adj-1', tenant_id: 't1', payment_event_id: 'p1', stripe_account_id: 'acct_1', kind: 'refund', amount_cents: 5_000, reason: 'Partial refund', stripe_object_id: 're_1', state: 'succeeded', created_at: '2026-02-06T00:00:00Z', updated_at: '2026-02-06T00:00:00Z' },
      { id: 'adj-2', tenant_id: 't1', payment_event_id: 'p2', stripe_account_id: 'acct_1', kind: 'dispute', amount_cents: 20_000, reason: 'Won dispute', stripe_object_id: 'dp_1', state: 'won', created_at: '2026-02-07T00:00:00Z', updated_at: '2026-02-10T00:00:00Z' },
    ],
  });

  // Total spend includes both Ad 3001 ($500) + zero-conversion Ad 3002 ($300) = $800
  assert.equal(reportJan.totals.spend_minor, 80_000);
  assert.equal(reportJan.totals.meta_leads, 10); // 8 + 2 separate from CRM leads
  assert.equal(reportJan.totals.crm_leads, 2); // Fam 1 + Lead 3 (excludes test, organic, pre-existing)
  assert.equal(reportJan.totals.new_paying_families, 1);
  assert.equal(reportJan.totals.new_paid_athletes, 2); // 2 siblings counted separately!
  assert.equal(reportJan.totals.conversion_rate, 0.5);
  assert.equal(reportJan.totals.cac_minor, 80_000);
  // Upfront = $250 (p1 net) + $200 (p2 net) = $450
  assert.equal(reportJan.totals.upfront_net_minor, 45_000);
  // Cumulative = $450 upfront + $300 balance = $750 (upfront included ONCE)
  assert.equal(reportJan.totals.cumulative_net_minor, 75_000);
  assert.equal(reportJan.totals.windows.d30.net_minor, 45_000);
  assert.equal(reportJan.totals.windows.d60.net_minor, 75_000);
  assert.equal(reportJan.totals.windows.d30.maturity, 'mature');
  assert.equal(reportJan.totals.windows.d60.maturity, 'partial');
  assert.equal(reportJan.totals.windows.d90.maturity, 'immature');
  assert.equal(reportJan.totals.upfront_roas, 45_000 / 80_000);
  assert.equal(reportJan.totals.cumulative_roas, 75_000 / 80_000);
  assert.equal(reportJan.unattributed.test_submissions_excluded, 1);
  assert.equal(reportJan.unattributed.organic_leads, 1);
  assert.equal(reportJan.unattributed.pre_existing_payers_excluded, 1);
  assert.equal(reportJan.unattributed.leads_without_family_link, 1);

  // February cohort MUST NOT receive January lead Fam 1's February payments!
  const reportFeb = calculateMembershipRoas({
    window: { from: '2026-02-01', to: '2026-02-28' },
    timezone: 'America/Chicago',
    asOf: new Date('2026-03-15T12:00:00Z'),
    spendCurrency: 'USD',
    paymentCurrency: 'USD',
    spendCoverage: { from: '2026-01-01', to: '2026-02-28' },
    spendRows: SAVED_HIERARCHY,
    submissions: [
      {
        id: 's1',
        location_id: 'loc-1',
        source_kind: 'facebook_lead_ad',
        contact_id: 'family:fam-1',
        thread_id: 'thr-1',
        family_id: 'fam-1',
        attribution: { fb_ad_id: '3001', submitted_at: '2026-01-10T18:00:00Z' },
        created_at: '2026-01-10T18:00:00Z',
      },
    ],
    memberships: [
      { id: 'm1', family_id: 'fam-1', kid_id: 'kid-1a', plan_name: 'OTC Split Pack', plan_type: 'otc', status: 'active', started_at: '2026-02-05T18:00:00Z' },
    ],
    payments: [
      { id: 'p1', family_id: 'fam-1', membership_id: 'm1', amount_cents: 30_000, status: 'paid', created_at: '2026-02-05T18:00:00Z' },
    ],
  });
  assert.equal(reportFeb.totals.spend_minor, 40_000);
  assert.equal(reportFeb.totals.crm_leads, 0);
  assert.equal(reportFeb.totals.new_paying_families, 0);
  assert.equal(reportFeb.totals.cumulative_net_minor, 0);
  assert.equal(reportFeb.totals.cac_minor, null, 'zero paying families guards denominator');
  assert.equal(reportFeb.unattributed.unassigned_new_paying_families, 0, 'Fam 1 already credited to January lead, not unassigned');
});

test('mixed currencies withhold ROAS/CAC and optional contribution margin computes estimated ROI only when entered', () => {
  const mixed = calculateMembershipRoas({
    window: { from: '2026-01-01', to: '2026-01-31' },
    timezone: 'America/Chicago',
    asOf: new Date('2026-03-15T12:00:00Z'),
    spendCurrency: 'CAD',
    paymentCurrency: 'USD',
    spendRows: SAVED_HIERARCHY,
    submissions: [],
    memberships: [],
    payments: [],
  });
  assert.equal(mixed.currency_mismatch, true);
  assert.equal(mixed.totals.upfront_roas, null);
  assert.equal(mixed.totals.cumulative_roas, null);
  assert.equal(mixed.totals.cac_minor, null);

  assert.equal(computeEstimatedMarketingRoi(100_000, 50_000, null), null);
  assert.equal(computeEstimatedMarketingRoi(100_000, 50_000, 0), null);
  const roi = computeEstimatedMarketingRoi(100_000, 50_000, 60);
  assert.ok(roi);
  assert.equal(Number(roi.break_even_roas.toFixed(4)), Number((1 / 0.6).toFixed(4)));
  // (100000 * 0.6 - 50000) / 50000 = 10000 / 50000 = 0.2 (+20%)
  assert.equal(Number(roi.estimated_roi.toFixed(4)), 0.2);

  // Prorated monthly agency fee (15 days of 30d = 50% of $2,000 = $1,000 = 100,000 cents)
  assert.equal(prorateMonthlyFeeMinor(200_000, 15), 100_000);
  assert.equal(prorateMonthlyFeeMinor(null, 15), 0);
  assert.equal(prorateMonthlyFeeMinor(200_000, 0), 0);

  const blended = computeBlendedMarketingSummary({
    netMinor: 300_000,
    spendMinor: 100_000,
    newCustomers: 4,
    agencyFeeMinor: 50_000,
  });
  assert.equal(blended.total_marketing_cost_minor, 150_000);
  assert.equal(blended.blended_roas, 2);
  assert.equal(blended.fully_loaded_cac_minor, 37_500);

  const roiWithAgency = computeEstimatedMarketingRoi(300_000, 100_000, 60, 50_000);
  assert.ok(roiWithAgency);
  assert.equal(roiWithAgency.total_marketing_cost_minor, 150_000);
  // (300000 * 0.6 - 150000) / 150000 = 30000 / 150000 = 0.2 (+20%)
  assert.equal(Number(roiWithAgency.estimated_roi.toFixed(4)), 0.2);
  // Break-even ad ROAS needed to cover spend + agency fee: 150000 / (100000 * 0.6) = 2.5x
  assert.equal(Number(roiWithAgency.break_even_roas.toFixed(4)), 2.5);
});

test('Returns route and contact attribution never call Meta Graph API directly', () => {
  const returnsRoute = fs.readFileSync(
    path.join(portalRoot, 'app/api/owner/marketing/meta/returns/route.ts'),
    'utf8'
  );
  const contactAttr = fs.readFileSync(
    path.join(portalRoot, 'lib/crm/contact-attribution.ts'),
    'utf8'
  );
  for (const src of [returnsRoute, contactAttr]) {
    assert.doesNotMatch(src, /graph\.facebook\.com/);
    assert.doesNotMatch(src, /metaGraphFetch|fetchAccountSeries|fetchAdDaily/);
  }
});
