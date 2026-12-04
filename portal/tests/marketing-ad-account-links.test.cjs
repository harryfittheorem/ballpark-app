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
  AD_ACCOUNT_HELP,
  evaluateLinkWrite,
  isMissingAdAccountTable,
  resolveAdAccountMap,
  scopeReportingMap,
} = require('../lib/marketing/adAccountLinks.ts');
const { accountForLocation } = require('../lib/marketing/accounts.ts');
const { listVisibleAdAccounts } = require('../lib/marketing/meta/adAccounts.ts');

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const LOC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LOC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TOKEN = 'super-secret-token-value';

const owner = {
  role: 'owner',
  userId: '33333333-3333-4333-8333-333333333333',
  tenantId: TENANT,
  staffLocationIds: [LOC_A],
};
const admin = {
  role: 'admin',
  userId: '44444444-4444-4444-8444-444444444444',
  tenantId: TENANT,
  staffLocationIds: [],
};
const mine = { id: LOC_A, tenantId: TENANT, name: 'Mine' };
const other = { id: LOC_B, tenantId: TENANT, name: 'Other' };

let envChain = Promise.resolve();
function withEnv(run) {
  const next = envChain.then(run, run);
  envChain = next.then(() => undefined, () => undefined);
  return next;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('an owner cannot link another location or set allow_shared', () => {
  const elsewhere = evaluateLinkWrite({
    actor: owner,
    location: other,
    adAccountId: 'act_1',
    allowShared: false,
    visibleAccountIds: ['act_1'],
    existingLinks: [],
  });
  assert.equal(elsewhere.ok, false);
  assert.equal(elsewhere.status, 403);
  assert.equal(elsewhere.error, 'Location not authorized');

  const shared = evaluateLinkWrite({
    actor: owner,
    location: mine,
    adAccountId: 'act_1',
    allowShared: true,
    visibleAccountIds: ['act_1'],
    existingLinks: [],
  });
  assert.equal(shared.ok, false);
  assert.equal(shared.status, 403);
  assert.equal(shared.error, 'Only an admin can share an ad account');

  const tenantWide = evaluateLinkWrite({
    actor: { ...owner, staffLocationIds: [] },
    location: other,
    adAccountId: 'act_1',
    allowShared: false,
    visibleAccountIds: ['act_1'],
    existingLinks: [],
  });
  assert.equal(tenantWide.ok, true);

  const own = evaluateLinkWrite({
    actor: owner,
    location: mine,
    adAccountId: 'act_1',
    allowShared: false,
    visibleAccountIds: ['act_1'],
    existingLinks: [],
  });
  assert.equal(own.ok, true);
  assert.equal(own.adAccountId, 'act_1');

  const adminOther = evaluateLinkWrite({
    actor: admin,
    location: other,
    adAccountId: 'act_1',
    allowShared: true,
    visibleAccountIds: ['act_1'],
    existingLinks: [],
  });
  assert.equal(adminOther.ok, true);

  const adminOutside = evaluateLinkWrite({
    actor: admin,
    location: { id: LOC_B, tenantId: OTHER_TENANT, name: 'Foreign' },
    adAccountId: 'act_1',
    allowShared: false,
    visibleAccountIds: ['act_1'],
    existingLinks: [],
  });
  assert.equal(adminOutside.ok, false);
  assert.equal(adminOutside.status, 403);
});

test('an account already linked to another location is rejected unless every row is shared', () => {
  const exclusive = evaluateLinkWrite({
    actor: admin,
    location: other,
    adAccountId: 'act_5',
    allowShared: true,
    visibleAccountIds: ['act_5'],
    existingLinks: [{ locationId: LOC_A, adAccountId: 'act_5', allowShared: false }],
  });
  assert.equal(exclusive.ok, false);
  assert.equal(exclusive.status, 409);
  assert.equal(exclusive.error, 'This ad account is already linked to another location');

  const claimedShared = evaluateLinkWrite({
    actor: admin,
    location: other,
    adAccountId: 'act_5',
    allowShared: false,
    visibleAccountIds: ['act_5'],
    existingLinks: [{ locationId: LOC_A, adAccountId: 'act_5', allowShared: true }],
  });
  assert.equal(claimedShared.status, 409);

  const shared = evaluateLinkWrite({
    actor: admin,
    location: other,
    adAccountId: 'act_5',
    allowShared: true,
    visibleAccountIds: ['act_5'],
    existingLinks: [{ locationId: LOC_A, adAccountId: 'act_5', allowShared: true }],
  });
  assert.equal(shared.ok, true);

  const sameLocation = evaluateLinkWrite({
    actor: owner,
    location: mine,
    adAccountId: 'act_5',
    allowShared: false,
    visibleAccountIds: ['act_5'],
    existingLinks: [{ locationId: LOC_A, adAccountId: 'act_5', allowShared: false }],
  });
  assert.equal(sameLocation.ok, true);
});

test('an account the system user cannot see is rejected', () => {
  const hidden = evaluateLinkWrite({
    actor: admin,
    location: mine,
    adAccountId: '99',
    allowShared: false,
    visibleAccountIds: ['act_1'],
    existingLinks: [],
  });
  assert.equal(hidden.ok, false);
  assert.equal(hidden.status, 400);
  assert.equal(hidden.error, 'That ad account is not available to Clubhouse');

  const visible = evaluateLinkWrite({
    actor: admin,
    location: mine,
    adAccountId: '99',
    allowShared: false,
    visibleAccountIds: ['act_99'],
    existingLinks: [],
  });
  assert.equal(visible.ok, true);
  assert.equal(visible.adAccountId, 'act_99');
});

test('reporting uses the table first and the env map when a location has no row', () => {
  const envMap = { [LOC_A]: 'act_1', [LOC_B]: 'act_2' };
  const mixed = resolveAdAccountMap({
    tableRows: [{ locationId: LOC_A, adAccountId: 'act_9' }],
    tableError: null,
    envMap,
  });
  assert.equal(mixed.error, null);
  assert.equal(mixed.map[LOC_A], 'act_9');
  assert.equal(mixed.map[LOC_B], 'act_2');

  const rowWithoutAccount = resolveAdAccountMap({
    tableRows: [{ locationId: LOC_A, adAccountId: 'not-an-account' }],
    tableError: null,
    envMap,
  });
  assert.equal(rowWithoutAccount.map[LOC_A], undefined);
  assert.equal(rowWithoutAccount.map[LOC_B], 'act_2');
});

test('a missing links table falls back to the env map and other read errors do not', () => {
  const envMap = { [LOC_A]: 'act_1' };
  assert.equal(isMissingAdAccountTable({
    code: 'PGRST205',
    message: "Could not find the table 'public.marketing_ad_account_links' in the schema cache",
  }), true);
  assert.equal(isMissingAdAccountTable({
    code: '42P01',
    message: 'relation "public.marketing_ad_account_links" does not exist',
  }), true);
  assert.equal(isMissingAdAccountTable({
    message: 'Could not find the table public.marketing_ad_account_links in the schema cache',
  }), true);
  assert.equal(isMissingAdAccountTable({
    code: '42501',
    message: 'permission denied for table marketing_ad_account_links',
  }), false);

  const missing = resolveAdAccountMap({
    tableRows: null,
    tableError: { code: '42P01', message: 'relation "public.marketing_ad_account_links" does not exist' },
    envMap,
    envError: null,
  });
  assert.equal(missing.error, null);
  assert.equal(missing.map[LOC_A], 'act_1');

  const schemaCache = resolveAdAccountMap({
    tableRows: null,
    tableError: { code: 'PGRST205', message: 'Could not find the table public.marketing_ad_account_links in the schema cache' },
    envMap,
  });
  assert.equal(schemaCache.map[LOC_A], 'act_1');

  const denied = resolveAdAccountMap({
    tableRows: null,
    tableError: { code: '42501', message: 'permission denied for table marketing_ad_account_links' },
    envMap,
  });
  assert.deepEqual(denied.map, {});
  assert.equal(denied.error, 'Could not read ad account links');
});

const LOC_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('reporting uses the database link when the env map is empty', () => {
  const scoped = scopeReportingMap({
    tableRows: [{ locationId: LOC_A, adAccountId: 'act_111' }],
    tableError: null,
    envMap: {},
    authorizedLocationIds: [LOC_A],
  });
  assert.equal(scoped.error, null);
  assert.equal(accountForLocation(LOC_A, scoped.map), 'act_111');
});

test('reporting uses the env map when the location has no table row', () => {
  const scoped = scopeReportingMap({
    tableRows: [],
    tableError: null,
    envMap: { [LOC_A]: 'act_222' },
    authorizedLocationIds: [LOC_A],
  });
  assert.equal(scoped.error, null);
  assert.equal(accountForLocation(LOC_A, scoped.map), 'act_222');

  const missingTable = scopeReportingMap({
    tableRows: null,
    tableError: { code: '42P01', message: 'relation marketing_ad_account_links does not exist' },
    envMap: { [LOC_A]: 'act_222' },
    authorizedLocationIds: [LOC_A],
  });
  assert.equal(missingTable.error, null);
  assert.equal(accountForLocation(LOC_A, missingTable.map), 'act_222');
});

test('an authorized location with no link and no env entry stays unlinked', () => {
  const scoped = scopeReportingMap({
    tableRows: [],
    tableError: null,
    envMap: {},
    authorizedLocationIds: [LOC_A],
  });
  assert.equal(scoped.error, null);
  assert.equal(accountForLocation(LOC_A, scoped.map), null);
  assert.equal(Object.keys(scoped.map).length, 0);
});

test('one tenant never receives another tenant account', () => {
  const scoped = scopeReportingMap({
    tableRows: [
      { locationId: LOC_A, adAccountId: 'act_111' },
      { locationId: LOC_B, adAccountId: 'act_999' },
    ],
    tableError: null,
    envMap: {
      [LOC_A]: 'act_env_a',
      [LOC_B]: 'act_env_b',
      [LOC_C]: 'act_333',
    },
    authorizedLocationIds: [LOC_A, LOC_C],
  });
  assert.equal(scoped.error, null);
  assert.equal(scoped.map[LOC_A], 'act_111');
  assert.equal(scoped.map[LOC_C], 'act_333');
  assert.equal(scoped.map[LOC_B], undefined);
  assert.equal(Object.values(scoped.map).includes('act_999'), false);
  assert.equal(Object.values(scoped.map).includes('act_env_b'), false);
  assert.equal(accountForLocation(LOC_B, scoped.map), null);
});

test('the three meta routes share the scoped account lookup', () => {
  for (const file of [
    'app/api/owner/marketing/meta/route.ts',
    'app/api/owner/marketing/meta/ads/route.ts',
    'app/api/owner/marketing/meta/preview/route.ts',
  ]) {
    const source = fs.readFileSync(path.join(portalRoot, file), 'utf8');
    assert.equal(source.includes('requireMarketingReporting'), true, file);
    assert.equal(source.includes('META_AD_ACCOUNT_MAP'), false, file);
    assert.equal(source.includes('parseAdAccountMap'), false, file);
  }
});

test('the location help text tells owners how to share an account with FITT Coaching', () => {
  assert.equal(
    AD_ACCOUNT_HELP,
    "Don't see your account? Share your ad account with FITT Coaching as a partner (View performance access), then ask HQ to assign it to Clubhouse reporting. It will appear here once assigned.",
  );
});

test('visible ad accounts are cached, merged, and do not echo the token', async () => {
  await withEnv(async () => {
    process.env.META_SYSTEM_USER_TOKEN = TOKEN;
    process.env.META_GRAPH_API_VERSION = 'v27.0';
    let calls = 0;
    const fetchImpl = async (url) => {
      calls += 1;
      const value = String(url);
      if (value.includes('/me/adaccounts')) {
        return jsonResponse({
          data: [{ id: 'act_7', name: 'Cage', account_status: 1, access_token: TOKEN }],
        });
      }
      if (value.includes('/me/businesses')) return jsonResponse({ data: [{ id: '155' }] });
      if (value.includes('/owned_ad_accounts')) {
        return jsonResponse({ data: [{ id: 'act_8', name: 'Owned', account_status: '1' }] });
      }
      if (value.includes('/client_ad_accounts')) {
        return jsonResponse({ data: [{ id: '7', name: 'Duplicate', account_status: 2 }] });
      }
      return jsonResponse({ data: [] });
    };
    const fast = {
      minGapMs: 0,
      maxRetries: 0,
      timeoutMs: 1000,
      backoffMs: () => 0,
      sleepImpl: async () => {},
      fetchImpl,
    };
    try {
      const first = await listVisibleAdAccounts({ ...fast, refresh: true });
      const cachedCalls = calls;
      const second = await listVisibleAdAccounts({ ...fast });
      assert.equal(calls, cachedCalls);
      assert.deepEqual(second, first);
      const payload = JSON.stringify(first);
      assert.equal(payload.includes(TOKEN), false);
      assert.equal(payload.includes('access_token'), false);
      const cage = first.find((account) => account.id === 'act_7');
      const owned = first.find((account) => account.id === 'act_8');
      assert.equal(cage.name, 'Cage');
      assert.equal(cage.account_status, 1);
      assert.equal(owned.name, 'Owned');
      assert.equal(owned.account_status, 1);
      assert.equal(first.length, 2);
    } finally {
      delete process.env.META_SYSTEM_USER_TOKEN;
      delete process.env.META_GRAPH_API_VERSION;
    }
  });
});
