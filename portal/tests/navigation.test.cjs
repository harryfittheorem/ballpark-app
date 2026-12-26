const { test } = require('node:test');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');

// Compile the actual TypeScript modules, with controlled boundaries and no network,
// credentials, live payment execution, or database writes.
function load(file, mocks = {}) {
  const filename = path.join(root, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  function scopedRequire(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (ownerScope[id]) return ownerScope[id];
    if (id.endsWith('.css')) return {};
    if (id.startsWith('@/') || id.startsWith('.')) {
      const target = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(filename), id);
      const found = [target, `${target}.ts`, `${target}.tsx`, path.join(target, 'index.ts'), path.join(target, 'index.tsx')].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (found) return load(path.relative(root, found), mocks);
    }
    return require(id);
  }
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(scopedRequire, mod, mod.exports);
  return mod.exports;
}
const kidId = '11111111-1111-4111-8111-111111111111';
const membershipId = '22222222-2222-4222-8222-222222222222';
const familyId = '33333333-3333-4333-8333-333333333333';
const locationId = '44444444-4444-4444-8444-444444444444';
const tenantId = '55555555-5555-4555-8555-555555555555';
const failRedirect = destination => { throw new Error(`redirect:${destination}`); };
const navigation = {
  redirect: failRedirect,
  notFound: () => { throw new Error('not-found'); },
  usePathname: () => '/owner',
  useRouter: () => ({ push() {}, refresh() {} }),
  useSearchParams: () => new URLSearchParams(),
};
const link = { __esModule: true, default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children) };

test('player links use IDs only and preserve the relevant history anchor', () => {
  const { playerHref } = load('lib/playerLinks.ts');
  assert.equal(playerHref({ kidId, membershipId }, 'payment-history'), `/owner/players/${kidId}?membership=${membershipId}#payment-history`);
  assert.equal(playerHref({ kidId }, 'package-history'), `/owner/players/${kidId}#package-history`);
  assert.equal(playerHref({ membershipId }), null);
  assert.equal(playerHref({ kidId: 'Same Name' }), null);
  assert.equal(playerHref({ kidId: '../other-tenant' }), null);
});

function ownerContext({ sessionUser = 'user', role = 'owner', tenant = tenantId, user = true, authError = null } = {}) {
  const token = Buffer.from(JSON.stringify({ app_role: role, tenant_id: tenant })).toString('base64url');
  const session = { user: { id: sessionUser }, access_token: `header.${token}.signature` };
  const calls = [];
  const client = { auth: {
    async getUser() { calls.push('getUser'); return { data: { user: user ? { id: 'user', app_metadata: {} } : null }, error: authError }; },
    async getSession() { calls.push('getSession'); return { data: { session } }; },
  } };
  const mod = load('lib/ownerAccess.ts', {
    react: { cache: fn => fn },
    'next/navigation': navigation,
    '@/lib/supabase/server': { createClient: async () => client },
  });
  return { ...mod, calls, client };
}

test('owner context validates identity before trusting tenant claims', async () => {
  const context = ownerContext();
  assert.equal((await context.requireOwnerContext()).tenantId, tenantId);
  assert.deepEqual(context.calls, ['getUser', 'getSession']);
});

for (const [label, options, destination] of [
  ['identity mismatch', { sessionUser: 'other' }, '/login?reason=unauthenticated'],
  ['anonymous', { user: false }, '/login?reason=unauthenticated'],
  ['unverified session', { authError: { message: 'invalid token' } }, '/login?reason=unauthenticated'],
  ['missing tenant', { tenant: null }, '/login?reason=missing-tenant'],
  ['parent', { role: 'parent' }, '/logout?reason=parent'],
  ['coach', { role: 'coach' }, '/coach/inbox'],
  ['admin', { role: 'admin' }, '/admin'],
  ['network administrator', { role: 'super_admin' }, '/hq'],
]) test(`owner context denies ${label}`, async () => {
  await assert.rejects(ownerContext(options).requireOwnerContext(), e => e.message === `redirect:${destination}`);
});

function database(overrides = {}) {
  const calls = [];
  const rows = {
    kids: { id: kidId, family_id: familyId, first_name: 'Same', last_name: 'Name' },
    families: { id: familyId, primary_location_id: locationId },
    locations: { id: locationId },
    memberships: [{ id: membershipId, kid_id: kidId, family_id: familyId, plan_name: 'Pack' }],
    ...overrides,
  };
  const client = { from(table) {
    const filters = {};
    calls.push({ table, filters });
    const query = {
      select() { return query; },
      eq(key, value) { filters[key] = value; return query; },
      order() { return query; },
      maybeSingle() { return Promise.resolve({ data: rows[table], error: overrides.error ?? null }); },
      then(resolve, reject) { return Promise.resolve({ data: rows[table], error: overrides.error ?? null }).then(resolve, reject); },
    };
    return query;
  } };
  return { client, calls };
}

test('player reads pin kid, family, memberships and location to the authorized tenant', async () => {
  const { getScopedPlayer } = load('lib/supabase/playerProfile.ts');
  const db = database();
  const result = await getScopedPlayer(db.client, tenantId, kidId);
  assert.equal(result.kid.id, kidId);
  assert.equal(db.calls.length, 4);
  for (const call of db.calls) assert.equal(call.filters[call.table === 'kids' ? 'families.tenant_id' : 'tenant_id'], tenantId);
  assert.equal(db.calls[1].filters.id, familyId);
  assert.equal(db.calls[2].filters.id, locationId);
  assert.equal(db.calls[3].filters.kid_id, kidId);
  assert.equal(db.calls[3].filters.family_id, familyId);
});

for (const table of ['kids', 'families', 'locations']) test(`unavailable or cross-tenant ${table} denies player access`, async () => {
  const { getScopedPlayer } = load('lib/supabase/playerProfile.ts');
  const db = database({ [table]: null });
  assert.equal(await getScopedPlayer(db.client, tenantId, kidId), null);
  assert.ok(!db.calls.some(c => c.table === 'memberships'));
});

test('missing scope and malformed player IDs never query the database', async () => {
  const { getScopedPlayer } = load('lib/supabase/playerProfile.ts');
  const db = database();
  assert.equal(await getScopedPlayer(db.client, '', kidId), null);
  assert.equal(await getScopedPlayer(db.client, tenantId, 'Same Name'), null);
  assert.equal(db.calls.length, 0);
});

test('database errors are not shown as successful empty player history', async () => {
  const { getScopedPlayer } = load('lib/supabase/playerProfile.ts');
  await assert.rejects(getScopedPlayer(database({ error: { message: 'offline' } }).client, tenantId, kidId), /Unable to load player/);
});

test('a legacy membership link redirects to the same player with its selected package', async () => {
  const db = database({ memberships: { id: membershipId, kid_id: kidId } });
  const { default: page } = load('app/owner/members/[id]/page.tsx', {
    'next/navigation': navigation,
    '@/lib/ownerAccess': { requireOwnerContext: async () => ({ client: db.client, tenantId }) },
    '@/lib/supabase/playerProfile': { getScopedPlayer: async () => ({ memberships: [{ id: membershipId }] }) },
  });
  await assert.rejects(page({ params: Promise.resolve({ id: membershipId }) }),
    e => e.message === `redirect:/owner/players/${kidId}?membership=${membershipId}`);
});

test('foreign membership selection cannot open another player through a valid profile', async () => {
  const { default: page } = load('app/owner/players/[id]/page.tsx', {
    'next/navigation': navigation,
    'next/link': link,
    '@/lib/ownerAccess': { requireOwnerContext: async () => ({ client: {}, tenantId }) },
    '@/lib/supabase/playerProfile': { getScopedPlayer: async () => ({ memberships: [{ id: membershipId }] }) },
    '@/lib/supabase/ownerQueries': {},
    '../../members/[id]/MemberDetailContent': {},
  });
  await assert.rejects(page({ params: Promise.resolve({ id: kidId }), searchParams: Promise.resolve({ membership: locationId }) }), /not-found/);
});

test('Home exposes separate Dashboard and Today screens with independent active states', () => {
  for (const pathname of ['/owner', '/owner/dashboard', '/owner/members', `/owner/players/${kidId}`]) {
    const { PortalShell } = load('components/PortalShell.tsx', {
      'next/navigation': { ...navigation, usePathname: () => pathname },
      'next/link': link,
      '@/app/login/actions': { signOut: () => {} },
    });
    const html = renderToStaticMarkup(React.createElement(PortalShell, { role: 'owner', enableGroupedNavigation: true }, 'Content'));
    assert.match(html, /Clubhouse/);
    assert.match(html, /by Infinite Hitting/i);
    assert.match(html, /href="\/owner"/);
    if (pathname === '/owner' || pathname === '/owner/dashboard') {
      assert.match(html, />Dashboard<\//);
      assert.match(html, />Today<\//);
      const activeLabel = pathname === '/owner' ? 'Dashboard' : 'Today';
      assert.match(html, new RegExp(`aria-current="page"[^>]*><i aria-hidden="true"></i><span>${activeLabel}</span>`));
    }
    assert.match(html, /aria-label="Home"/);
    assert.match(html, /aria-label="Members"/);
    if (pathname.includes('/members') || pathname.includes('/players')) assert.match(html, /Member Directory/);
    assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
    assert.match(html, /Skip to main content/);
  }
});

test('facility roles share grouped navigation while coach flag behavior stays unchanged', () => {
  const filename = path.join(root, 'lib/navigationFlags.ts');
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const isolated = { exports: {}, process: { env: {} } };
  vm.runInNewContext(source, isolated, { filename });
  const enabled = isolated.exports.groupedNavigationEnabled;
  assert.equal(enabled(), false);
  for (const value of ['', 'false', '0', '1', 'TRUE', ' true ']) assert.equal(enabled(value), false);
  assert.equal(enabled('true'), true);
  assert.equal(isolated.exports.navigationEnabledForRole('owner'), true);
  for (const role of ['admin', 'super_admin']) assert.equal(isolated.exports.navigationEnabledForRole(role), true);
  assert.equal(isolated.exports.navigationEnabledForRole('coach'), false);
  isolated.process.env.PORTAL_GROUPED_NAVIGATION_ENABLED = 'true';
  assert.equal(enabled(), true);
  assert.equal(isolated.exports.navigationEnabledForRole('admin'), true);
  for (const layout of ['owner', 'admin', 'training']) {
    const code = fs.readFileSync(path.join(root, `app/${layout}/layout.tsx`), 'utf8');
    assert.match(code, /enableGroupedNavigation=\{navigationEnabledForRole\((?:'owner'|role|ctx\.role)\)\}/);
  }
});

test('flag-off restores established owner and admin sidebars while flag-on remains available', () => {
  for (const role of ['owner', 'admin']) {
    const { PortalShell } = load('components/PortalShell.tsx', {
      'next/navigation': { ...navigation, usePathname: () => `/${role}/marketing` },
      'next/link': link,
      '@/app/login/actions': { signOut() {} },
    });
    const original = renderToStaticMarkup(React.createElement(PortalShell, { role, paymentPausedCount: 7 }, 'Existing page'));
    assert.doesNotMatch(original, /aria-label="Leads"/);
    for (const label of ['Marketing', 'Staff CRM', 'Schedule', 'Training Playbook', 'Settings']) assert.match(original, new RegExp(`>${label}<`));
    if (role === 'owner') {
      for (const label of ['Dashboard', 'Today', 'Members', 'Failed Payments', 'Low Balance Packs', 'Billing']) assert.match(original, new RegExp(`>${label}<`));
      assert.match(original, /href="\/owner\/failed-payments"[^]*?>7<\/em>/);
    } else {
      assert.doesNotMatch(original, /href="\/owner/);
      assert.match(original, /href="\/admin\/training-videos"/);
    }
    const grouped = renderToStaticMarkup(React.createElement(PortalShell, { role, enableGroupedNavigation: true }, 'Existing page'));
    assert.match(grouped, /Ask or jump/);
    assert.doesNotMatch(grouped, /aria-label="Marketing"/);
    assert.match(grouped, />Marketing</);
    assert.doesNotMatch(grouped, />Staff CRM</);
    assert.equal((grouped.match(/aria-current="page"/g) ?? []).length, 1);
  }
});

test('Marketing has one canonical Reports destination for all existing local tabs', () => {
  const { portalDestinations, activeDestination } = load('components/navigation/portalNavigation.ts');
  for (const role of ['owner', 'admin']) {
    const items = portalDestinations(role);
    const marketing = items.filter(item => item.href.startsWith(`/${role}/marketing`));
    assert.equal(marketing.length, 1);
    assert.equal(marketing[0].section, 'Reports');
    assert.equal(activeDestination(items, `/${role}/marketing`, '').label, 'Marketing');
    assert.equal(activeDestination(items, `/${role}/marketing`, '?tab=calendar').label, 'Marketing');
    assert.equal(activeDestination(items, `/${role}/marketing`, '?tab=ads').section, 'Reports');
    assert.equal(activeDestination(items, `/${role}/marketing`, '?tab=resources&nav_section=Marketing').section, 'Reports');
    assert.equal(activeDestination(items, `/${role}/marketing`, '?tab=ads&nav_section=Reports').section, 'Reports');
  }
});

test('MarketingContent defaults to ads and keeps explicit tabs and URL history working for owners and admins', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><div id="marketing-root"></div>', { url: 'https://portal.example.test/owner/marketing' });
  const prior = {};
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    prior[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = require('react-dom/client');
  const { act } = React;
  let clientRoot;
  try {
    const { MarketingContent } = load('app/owner/marketing/MarketingContent.tsx', {
      'next/navigation': {
        ...navigation,
        usePathname: () => dom.window.location.pathname,
        useSearchParams: () => new URLSearchParams(dom.window.location.search),
      },
      './AdsTab': { AdsTab: props => React.createElement('div', { 'data-performance-hub': true, 'data-preview': String(props.preview), 'data-hq': String(props.hq) }, 'Existing Meta ads Performance Hub') },
    });
    clientRoot = createRoot(dom.window.document.getElementById('marketing-root'));
    for (const role of ['owner', 'admin']) {
      dom.window.history.replaceState(null, '', `/${role}/marketing`);
      await act(async () => {
        clientRoot.render(React.createElement(MarketingContent));
        dom.window.dispatchEvent(new dom.window.Event('popstate'));
      });
      const hub = dom.window.document.querySelector('[data-performance-hub]');
      assert.ok(hub, 'No URL tab must open the ads hub, not the calendar');
      assert.equal(hub.getAttribute('data-preview'), 'false');
      assert.equal(hub.getAttribute('data-hq'), String(role === 'admin'));
      for (const [tab, expected] of [['calendar', 'Corporate Marketing Calendar'], ['resources', 'Marketing Resources'], ['ads', 'Existing Meta ads Performance Hub']]) {
        await act(async () => {
          dom.window.history.pushState(null, '', `/${role}/marketing?tab=${tab}`);
          dom.window.dispatchEvent(new dom.window.Event('popstate'));
        });
        assert.match(dom.window.document.body.textContent, new RegExp(expected));
      }
      await act(async () => {
        dom.window.history.replaceState(null, '', `/${role}/marketing?range=last_30&nav_section=Reports`);
        dom.window.dispatchEvent(new dom.window.Event('popstate'));
      });
      const calendar = [...dom.window.document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Campaign Calendar');
      await act(async () => calendar.click());
      assert.equal(dom.window.location.pathname, `/${role}/marketing`);
      assert.equal(new URLSearchParams(dom.window.location.search).get('tab'), 'calendar');
      assert.equal(new URLSearchParams(dom.window.location.search).get('range'), 'last_30');
      assert.equal(new URLSearchParams(dom.window.location.search).has('nav_section'), false);
    }
  } finally {
    if (clientRoot) await act(async () => clientRoot.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(prior)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('approved portal navigation retains original owner destinations and newer screens', () => {
  const { portalDestinations } = load('components/navigation/portalNavigation.ts');
  const items = portalDestinations('owner');
  const paths = new Set(items.map(item => item.href.split('?')[0]));
  assert.deepEqual(items.filter(item => item.section === 'Home').map(item => [item.label, item.href]), [['Dashboard', '/owner'], ['Today', '/owner/dashboard']]);
  // '/coach-hours' and '/churn-analysis' are hidden from the menu for now; add them back here when restored.
  for (const route of ['','/members','/billing','/failed-payments','/packs','/calendar','/coaches','/revenue-reports','/retention','/missing-in-action','/at-risk','/cancellations','/expiring-packs','/low-balance-packs','/marketing','/engagement','/points-rewards','/payments','/settings','/crm']) {
    assert.ok(paths.has(`/owner${route}`), `missing owner route ${route}`);
  }
  for (const route of ['/training','/admin/memberships/plans','/admin/promo-codes']) assert.ok(paths.has(route));
  for (const route of ['/admin/redemptions','/admin/waivers','/admin/messages','/admin/training-videos','/admin/check-in']) assert.equal(paths.has(route), false, `Do not link an owner to restricted admin tooling: ${route}`);
  assert.deepEqual(items.filter(item => item.section === 'Front Desk' && !item.secondary).map(item => item.label), ['Today','Conversations','Calendar','Quick Sale (POS)','Contacts','Lead Capture','Google reviews','Pipeline']);
  assert.equal(items.find(item => item.label === 'Lead Capture').href, '/owner/crm?view=forms');
  assert.equal(items.find(item => item.label === 'Google reviews').href, '/owner/crm?view=reviews');
  assert.deepEqual(items.filter(item => item.group === 'Automations').map(item => item.label), ['Workflows','Tags & audiences','AI Bots']);
  assert.equal(items.some(item => item.label === 'Journey builder' || item.href.includes('view=journeys')), false);
  assert.deepEqual(items.filter(item => item.section === 'Members' && !item.secondary).map(item => item.label), ['Member Directory','Memberships & Billing','Follow-up','Session Packs']);
  assert.equal(items.find(item => item.label === 'Training Playbook').section, 'Training Playbook');
  assert.equal(items.find(item => item.label === 'Membership Plans').section, 'Settings');
  for (const label of ['Session Schedule', 'Appointments', 'Check-In', 'Evaluations Due', 'Lead Calendars']) {
    assert.equal(items.find(item => item.label === label && !item.secondary), undefined, `${label} leaves the rail`);
    assert.equal(items.find(item => item.label === label)?.section, 'Front Desk');
  }
  const parked = portalDestinations('owner', { hub: false });
  for (const label of ['Appointments', 'Evaluations Due', 'Lead Calendars', 'Session Schedule']) assert.equal(parked.find(item => item.label === label).section, 'Operations');
  assert.equal(parked.find(item => item.label === 'Check-In').href, '/admin/check-in');
});

test('manager navigation does not grant owner-only destinations and retains existing admin tools', () => {
  const { portalDestinations } = load('components/navigation/portalNavigation.ts');
  const items = portalDestinations('admin');
  assert.ok(items.every(item => !item.href.startsWith('/owner')));
  const paths = new Set(items.map(item => item.href.split('?')[0]));
  for (const route of ['/training','/admin','/admin/calendar','/admin/marketing','/admin/redemptions','/admin/training-videos','/admin/messages','/admin/crm','/admin/promo-codes','/admin/settings']) assert.ok(paths.has(route), route);
  assert.equal(paths.has('/admin/check-in'), false);
  assert.equal(paths.has('/admin/schedule'), false);
  assert.deepEqual(items.filter(item => item.group === 'Automations').map(item => item.label), ['Workflows','Tags & audiences','AI Bots']);
  assert.equal(items.some(item => item.label === 'Journey builder' || item.href.includes('view=journeys')), false);
});

test('Settings navigation omits Journey builder and keeps Workflows as the automations builder', () => {
  const { portalDestinations } = load('components/navigation/portalNavigation.ts');
  for (const role of ['owner', 'admin']) {
    const items = portalDestinations(role);
    const settings = items.filter(item => item.section === 'Settings');
    assert.equal(settings.some(item => item.label === 'Journey builder'), false, `${role} Settings still lists Journey builder`);
    assert.equal(items.some(item => item.href.includes('view=journeys')), false, `${role} navigation still links to view=journeys`);
    assert.equal(settings.find(item => item.label === 'Workflows')?.href, `/${role}/crm?view=workflows`);
  }
  const workspace = fs.readFileSync(path.join(root, 'components/crm/CRMWorkspace.tsx'), 'utf8');
  assert.equal(workspace.includes('{ id: "journeys", label: "Journey builder" }'), false);
  assert.match(workspace, /canonicalCRMView/);
  assert.match(workspace, /params\.set\("view", "workflows"\)/);
  const { canonicalCRMView } = load('lib/crm/crm-view.ts');
  assert.equal(canonicalCRMView('journeys'), 'workflows');
  assert.equal(canonicalCRMView('workflows'), 'workflows');
  assert.equal(canonicalCRMView('inbox'), 'inbox');
});

test('active sections follow CRM views, marketing tabs, legacy Home and player links', () => {
  const { portalDestinations, activeDestination } = load('components/navigation/portalNavigation.ts');
  const items = portalDestinations('owner');
  for (const [pathname, query, section, label] of [
    ['/owner', '', 'Home', 'Dashboard'],
    ['/owner/dashboard', '', 'Home', 'Today'],
    ['/owner/today', '', 'Home', 'Today'],
    ['/owner/crm', '', 'Front Desk', 'Today'],
    ['/owner/crm', '?view=contacts', 'Front Desk', 'Contacts'],
    ['/owner/crm', '?view=workflows', 'Settings', 'Workflows'],
    ['/owner/crm', '?view=reports', 'Reports', 'Lead Conversion'],
    ['/owner/marketing', '?tab=resources', 'Reports', 'Marketing'],
    ['/owner/marketing', '?tab=ads', 'Reports', 'Marketing'],
    ['/owner/marketing', '?tab=ads&nav_section=Reports', 'Reports', 'Marketing'],
    ['/owner/crm', '?view=calendars', 'Front Desk', 'Calendar'],
    ['/owner/crm', '?view=settings', 'Settings', 'Communication Channels'],
    ['/owner/crm', '?view=conversation-tools', 'Front Desk', 'Conversation tools'],
    ['/training/courses/example', '', 'Training Playbook', 'Training Playbook'],
    ['/owner/players/123', '', 'Members', 'Member Directory'],
  ]) {
    const current = activeDestination(items, pathname, query);
    assert.equal(current?.section, section, `${pathname}${query}`);
    assert.equal(current?.label, label);
  }
});

test('follow-up hub keeps all six original screens as secondary destinations', () => {
  const { portalDestinations } = load('components/navigation/portalNavigation.ts');
  const items = portalDestinations('owner');
  assert.equal(items.filter(item => item.group === 'Follow-up' && item.secondary).length, 6);
  assert.equal(items.filter(item => item.group === 'Follow-up' && !item.secondary).length, 1);
  assert.equal(items.some(item => item.label === 'Appointment Calendars'), false);
  assert.equal(items.some(item => item.href.startsWith('/crm-staging') || item.staging), false);
  assert.equal(portalDestinations('owner', { hub: false }).some(item => item.href.startsWith('/crm-staging') || item.staging), false);
});

test('every grouped menu destination is an existing page and a supported tab rather than a staging placeholder', () => {
  const { portalDestinations } = load('components/navigation/portalNavigation.ts');
  const workspace = fs.readFileSync(path.join(root, 'components/crm/CRMWorkspace.tsx'), 'utf8');
  const existingCRMViews = new Set([...workspace.matchAll(/\{ id: "([^"]+)", label:/g)].map(match => match[1]));
  existingCRMViews.add('conversation-tools');
  for (const role of ['owner', 'admin']) {
    for (const item of portalDestinations(role)) {
      const url = new URL(item.href, 'https://portal.example.test');
      assert.equal(url.origin, 'https://portal.example.test');
      assert.ok(fs.existsSync(path.join(root, 'app', url.pathname, 'page.tsx')), `Missing page: ${item.href}`);
      assert.equal(item.staging, undefined, `Staging item must be omitted: ${item.label}`);
      assert.equal(item.href.includes('/crm-staging'), false);
      assert.notEqual(url.pathname, '/crm-staging');
      if (url.pathname.endsWith('/crm')) {
        assert.ok(existingCRMViews.has(url.searchParams.get('view')), `Missing CRM tab: ${item.href}`);
      }
      if (url.pathname.endsWith('/marketing')) assert.ok([null, 'ads', 'calendar', 'resources'].includes(url.searchParams.get('tab')));
    }
  }
});

test('coaches and staff retain their existing permission-filtered menus even with the grouped rollout flag enabled', () => {
  for (const scenario of [
    { isStaff: false, config: null, operations: ['/training'] },
    { isStaff: true, config: null, operations: ['/coach/schedule', '/coach/check-in', '/coach/families', '/coach/redemptions', '/training'] },
    { isStaff: false, config: { instructor: [] }, operations: [] },
    { isStaff: true, config: { staff: ['schedule', 'playbook'] }, operations: ['/coach/schedule', '/training'] },
    { isStaff: true, config: { staff: ['unknown', 'families'] }, operations: ['/coach/families'] },
  ]) {
    const { PortalShell } = load('components/PortalShell.tsx', {
      'next/navigation': { ...navigation, usePathname: () => '/coach/inbox' },
      'next/link': link,
      '@/app/login/actions': { signOut() {} },
    });
    const props = { role: 'coach', isStaff: scenario.isStaff, staffAccessConfig: scenario.config };
    const normal = renderToStaticMarkup(React.createElement(PortalShell, props, 'Existing screen'));
    const flagged = renderToStaticMarkup(React.createElement(PortalShell, { ...props, enableGroupedNavigation: true }, 'Existing screen'));
    const routes = html => [...new Set([...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]).filter(href => href.startsWith('/')))].sort();
    const expected = ['/coach/agents', '/coach/inbox', '/coach/sessions', '/coach/assignments', ...scenario.operations].sort();
    assert.deepEqual(routes(normal), expected);
    assert.deepEqual(routes(flagged), expected);
    assert.doesNotMatch(flagged, /href="\/(?:owner|admin)/);
  }
});

test('Agent Connectors sits under Settings for every role, in the grouped and classic menus', () => {
  const { JSDOM } = require('jsdom');
  const at = (pathname, file, name, props) => {
    const mod = load(file, {
      'next/navigation': { ...navigation, usePathname: () => pathname }, 'next/link': link,
      '@/app/login/actions': { signOut() {} },
    });
    return new JSDOM(renderToStaticMarkup(React.createElement(mod[name], props, 'Page'))).window.document;
  };
  const configs = [null, {}, { instructor: [], staff: [] }, { instructor: ['playbook'], staff: ['schedule'] }, { staff: ['schedule', 'checkin', 'families', 'redemptions', 'playbook'] }];
  for (const isStaff of [false, true]) for (const staffAccessConfig of configs) {
    const doc = at('/coach/agents', 'components/PortalShell.tsx', 'PortalShell', { role: 'coach', isStaff, staffAccessConfig });
    const shelf = [...doc.querySelectorAll('.gx-shelf:not([hidden]) a')].map(a => a.getAttribute('href'));
    assert.deepEqual(shelf, ['/coach/agents'], 'the open Settings section holds only Agent Connectors');
    assert.match(doc.body.textContent, /Settings/);
  }
  const coaching = at('/coach/inbox', 'components/PortalShell.tsx', 'PortalShell', { role: 'coach' });
  assert.ok(![...coaching.querySelectorAll('.gx-shelf:not([hidden]) a')].some(a => a.getAttribute('href') === '/coach/agents'));
  const crumbs = doc => doc.querySelector('[aria-label="Breadcrumb"]')?.textContent ?? '';
  for (const role of ['owner', 'admin']) for (const enableGroupedNavigation of [true, false]) {
    const doc = at(`/${role}/agents`, 'components/PortalShell.tsx', 'PortalShell', { role, enableGroupedNavigation });
    assert.match(crumbs(doc), /Settings.*Agent Connectors/);
    assert.doesNotMatch(crumbs(doc), /Config|Workspace/);
  }
  assert.match(crumbs(at('/coach/agents', 'components/PortalShell.tsx', 'PortalShell', { role: 'coach' })), /Settings.*Agent Connectors/);
  assert.match(crumbs(at('/hq/agents', 'components/hq/HQShell.tsx', 'HQShell', { email: 'hq@example.test' })), /Settings.*Agent Connectors/);
  const { legacyPortalNavigation } = load('components/navigation/legacyPortalNavigation.ts');
  for (const role of ['owner', 'admin']) {
    const groups = legacyPortalNavigation(role).filter(g => g.items.some(i => i.href === `/${role}/agents`));
    assert.deepEqual(groups.map(g => g.label), ['Settings']);
  }
});

test('the coach Settings address opens Agent Connectors', () => {
  const { default: page } = load('app/coach/settings/page.tsx', { 'next/navigation': navigation });
  assert.throws(page, e => e.message === 'redirect:/coach/agents');
  assert.ok(fs.existsSync(path.join(root, 'app/coach/agents/page.tsx')));
});

test('a parent session leaves every protected area through logout before any page runs', async () => {
  const { NextRequest } = require('next/server');
  const run = async (pathname, claims, app_metadata = {}) => {
    const token = `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
    const { updateSession } = load('lib/supabase/middleware.ts', {
      '@supabase/ssr': { createServerClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: token, user: { id: 'u', app_metadata } } } }) } }) },
    });
    const response = await updateSession(new NextRequest(`https://club.example${pathname}`));
    const location = response.headers.get('location');
    return location && new URL(location).pathname + new URL(location).search;
  };
  for (const pathname of ['/coach/sessions', '/admin/settings', '/owner', '/hq/assistant?x=1', '/training', '/owner/enroll', '/staff/crm']) {
    assert.equal(await run(pathname, { app_role: 'parent' }), '/logout?reason=parent', pathname);
    assert.equal(await run(pathname, {}), '/logout?reason=parent', pathname);
    for (const app_role of ['owner', 'admin', 'coach', 'super_admin']) assert.equal(await run(pathname, { app_role }), null);
    assert.equal(await run(pathname, {}, { app_role: 'admin' }), null, 'a stale staff token is left to the layouts');
  }
  assert.equal(await run('/login', { app_role: 'parent' }), null);
});

test('logout always reaches the login page and clears cookies, whatever the proxy sends or the auth server does', async () => {
  const { NextRequest } = require('next/server');
  for (const signOut of [async () => ({ error: null }), async () => ({ error: { name: 'AuthRetryableFetchError' } }), async () => { throw new Error('offline'); }]) {
    for (const headers of [{}, { 'x-forwarded-host': 'club.example, inner', 'x-forwarded-proto': 'https,http' }, { 'x-forwarded-host': '0.0.0.0:5000' }, { 'x-forwarded-host': 'not a host' }]) {
      const jar = new Set(['sb-ref-auth-token.0', 'sb-ref-auth-token.1', 'theme']);
      const { GET } = load('app/logout/route.ts', {
        'next/headers': { cookies: async () => ({ getAll: () => [...jar].map(name => ({ name, value: 'x' })), delete: name => jar.delete(name) }) },
        '@/lib/supabase/server': { createClient: async () => ({ auth: { signOut } }) },
      });
      const response = await GET(new NextRequest('http://0.0.0.0:5000/logout?reason=parent', { headers }));
      assert.equal(response.status, 303);
      assert.equal(response.headers.get('location'), '/login?reason=parent');
      assert.deepEqual([...jar], ['theme']);
    }
  }
});

test('owners can expand all seven sections and see every existing owner destination, including follow-up links', () => {
  const { JSDOM } = require('jsdom');
  const { portalSections, portalDestinations } = load('components/navigation/portalNavigation.ts');
  assert.deepEqual(portalSections, ['Home', 'Members', 'Front Desk', 'Reports', 'Operations', 'Training Playbook', 'Settings']);
  const items = portalDestinations('owner');
  for (const section of portalSections) {
    const pages = items.filter(item => item.section === section && !item.secondary);
    assert.ok(pages.length > 0);
    const pathname = pages[0].href.split('?')[0];
    const { PortalShell } = load('components/PortalShell.tsx', {
      'next/navigation': { ...navigation, usePathname: () => pathname },
      'next/link': link,
      '@/app/login/actions': { signOut() {} },
    });
    const html = renderToStaticMarkup(React.createElement(PortalShell, { role: 'owner', enableGroupedNavigation: true }, 'Existing page'));
    const dom = new JSDOM(html);
    try {
      const labels = [...dom.window.document.querySelectorAll('nav[aria-label="Primary navigation"] button span, .gx-shelf a span')].map(element => element.textContent.trim());
      for (const name of portalSections) assert.ok(labels.includes(name), `Missing section: ${name}`);
      for (const page of pages) assert.ok(labels.includes(page.label), `Hidden owner item: ${section} / ${page.label}`);
    } finally { dom.window.close(); }
  }
  const { PortalShell } = load('components/PortalShell.tsx', {
    'next/navigation': { ...navigation, usePathname: () => '/owner/franchisor' },
    'next/link': link,
    '@/app/login/actions': { signOut() {} },
  });
  const network = renderToStaticMarkup(React.createElement(PortalShell, { role: 'owner', enableGroupedNavigation: true }, 'Existing network page'));
  assert.doesNotMatch(network, /aria-label="Home"|aria-label="Members"/);
  assert.match(network, /href="\/owner\/franchisor"/);
  assert.match(network, /Franchisor/);
});

test('section shortcuts, history and feature search use the actual navigation components', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><div id="navigation-root"></div>', { url: 'https://portal.example.test/owner/crm?view=inbox' });
  const prior = {};
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    prior[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = require('react-dom/client');
  const { act } = React;
  let clientRoot;
  try {
    const { PortalSectionNavigation, PortalFeatureSearch } = load('components/navigation/PortalSectionNavigation.tsx', {
      'next/navigation': { ...navigation, usePathname: () => dom.window.location.pathname },
    });
    clientRoot = createRoot(dom.window.document.getElementById('navigation-root'));
    await act(async () => clientRoot.render(React.createElement(React.Fragment, null,
      React.createElement(PortalSectionNavigation, { role: 'owner', collapsed: false, onExpand() {} }),
      React.createElement(PortalFeatureSearch, { role: 'owner' }),
    )));
    const button = text => [...dom.window.document.querySelectorAll('button')].find(element => element.textContent.trim() === text);
    assert.equal(button('Conversations').getAttribute('aria-current'), 'page');
    await act(async () => button('Contacts').click());
    assert.equal(dom.window.location.search, '?view=contacts');
    assert.equal(button('Contacts').getAttribute('aria-current'), 'page');
    await act(async () => button('Settings').click());
    await act(async () => button('Workflows').click());
    assert.equal(dom.window.location.search, '?view=workflows');
    assert.equal(button('Settings').getAttribute('aria-current'), 'location');
    assert.equal(button('Workflows').getAttribute('aria-current'), 'page');
    await act(async () => {
      await new Promise(resolve => {
        dom.window.addEventListener('popstate', resolve, { once: true });
        dom.window.history.back();
      });
    });
    assert.equal(dom.window.location.search, '?view=contacts');
    assert.equal(button('Contacts').getAttribute('aria-current'), 'page');
    await act(async () => button('Home').click());
    assert.ok(button('Dashboard'));
    assert.ok(button('Today'));
    assert.equal(dom.window.location.search, '?view=contacts');
    await act(async () => button('All features').click());
    assert.ok(dom.window.document.querySelector('[role="dialog"]'));
    assert.equal(dom.window.document.activeElement.getAttribute('aria-label'), 'Search features');
    const catalogText = dom.window.document.querySelector('[role="dialog"]').textContent;
    assert.match(catalogText, /Dashboard/);
    assert.match(catalogText, /Today/);
    assert.equal(dom.window.document.querySelectorAll('button[aria-haspopup="dialog"]').length, 1);
    await act(async () => dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null);
    assert.equal(dom.window.document.activeElement, button('All features'));
  } finally {
    if (clientRoot) await act(async () => clientRoot.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(prior)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('coach navigation stays unchanged and manager navigation does not pretend to be owner access', () => {
  const { PortalShell } = load('components/PortalShell.tsx', {
    'next/navigation': { ...navigation, usePathname: () => '/coach/inbox' },
    'next/link': link,
    '@/app/login/actions': { signOut() {} },
  });
  const coach = renderToStaticMarkup(React.createElement(PortalShell, { role: 'coach', isStaff: true }, 'Content'));
  for (const href of ['/coach/inbox', '/coach/sessions', '/coach/assignments', '/coach/schedule', '/coach/check-in', '/coach/families', '/coach/redemptions', '/training']) assert.match(coach, new RegExp(`href="${href}"`));
  const admin = renderToStaticMarkup(React.createElement(PortalShell, { role: 'admin', enableGroupedNavigation: true }, 'Content'));
  assert.doesNotMatch(admin, /Franchisor|href="\/owner/);
  assert.match(admin, /Ask or jump/);
});

test('staff staging login is removed and old calendar urls are not granted new access by themselves', () => {
  assert.equal(fs.existsSync(path.join(root, 'app/crm-staging/page.tsx')), false);
  assert.equal(fs.existsSync(path.join(root, 'app/api/crm/staging-auth/route.ts')), false);
  assert.equal(fs.existsSync(path.join(root, 'lib/crm/staging.ts')), false);
});

test('unlinked players have an explicit unavailable state rather than a name lookup', () => {
  const { PlayerLink } = load('components/owner/PlayerLink.tsx', { 'next/link': link });
  const html = renderToStaticMarkup(React.createElement(PlayerLink, { name: 'Same Name', reference: {} }));
  assert.match(html, /Profile unavailable/);
  assert.doesNotMatch(html, /href=/);
});

test('empty Billing never substitutes demo transactions or packages', () => {
  const { BillingContent } = load('app/owner/billing/BillingContent.tsx', {
    'next/navigation': navigation, 'next/link': link,
  });
  const kpis = { mrr: 0, collectedMtd: 0, autoPayRate: 0, pastDue: 0, failedPaymentsCount: 0, activeMembers: 0 };
  const html = renderToStaticMarkup(React.createElement(BillingContent, {
    data: { kpis, packages: [], recentTransactions: [], paidCount: 0, failedCount: 0, fetchedAt: '' },
  }));
  assert.match(html, /No recorded transactions/);
  assert.doesNotMatch(html, /Jake Martinez|80400|Unlimited Monthly/);
});

test('Home puts verified daily work before trends without demo figures or assumed forecasts', () => {
  const { DashboardContent } = load('app/owner/DashboardContent.tsx', { 'next/navigation': navigation, 'next/link': link });
  const html = renderToStaticMarkup(React.createElement(DashboardContent, {
    tenantName: 'Test facility', locationName: 'Test facility', members: [], charts: Object.assign(Promise.resolve([[], []]), {status:"fulfilled", value:[[], []]}),
    kpis: { mrr: 0, activeMembers: 0, failedPaymentsCount: 0, collectedMtd: 0, autoPayRate: 100, pastDue: 0, retentionRate: null, sessionsToday: 0, utilizationPct: 90, paidToday: 0, paidTodayCount: 0, newSignupsMtd: 0, newSignupsDelta: 0, churnedMtd: 0, churnedMrrImpact: 0 },
  }));
  for (const [first, last] of [['PAYMENT FOLLOW-UP', 'Today at a Glance'], ['Retention &amp; Pack Alerts', 'Today at a Glance'], ['Today at a Glance', 'Useful shortcuts.'], ['Useful shortcuts.', 'Revenue, in perspective.']]) {
    assert.ok(html.includes(first) && html.indexOf(first) < html.indexOf(last), `${first} before ${last}`);
  }
  assert.match(html, /Unavailable/);
  assert.doesNotMatch(html, /Forecast scenario|util|80400|Marcus Williams|Auto-pay rate/);
});

test('Home source failures are explicit while other callers retain their existing fallback behavior', async () => {
  const queries = load('lib/supabase/ownerQueries.ts', {
    '@/lib/retention/queries': { getRetentionDataset() { throw new Error('Should not read retention after another source failed'); } },
  });
  const builder = new Proxy({}, {
    get(_target, key) {
      if (key === 'then') return resolve => resolve({ data: null, error: { message: 'Unavailable source' } });
      return () => builder;
    },
  });
  const client = { from: () => builder };
  for (const getter of ['getOwnerKPIs', 'getOwnerMembers', 'getMonthlyRevenue', 'getMembershipPackages']) {
    await assert.rejects(queries[getter](client, tenantId, true), /unavailable/i, getter);
  }
  assert.deepEqual(await queries.getMonthlyRevenue(client, tenantId), []);
  assert.deepEqual(await queries.getMembershipPackages(client, tenantId), []);
});

test('Today omits Coaches Today and provides keyboard/touch metric descriptions', () => {
  const { TodayDashboardContent } = load('app/owner/dashboard/TodayDashboardContent.tsx', { 'next/navigation': navigation, 'next/link': link });
  const html = renderToStaticMarkup(React.createElement(TodayDashboardContent, {
    tenantName: 'Test location',
    data: { stats: { sessionsToday: 0, revenueToday: 0, activeMembers: 0, coachesToday: 0 }, todayBookings: [], upcomingBookings: [] },
  }));
  assert.doesNotMatch(html, /Coaches On Today|Coaches Today/);
  assert.match(html, /<details/);
  assert.match(html, /<summary/);
  assert.match(html, /not collected payments/);
});

test('Payments has history/action navigation and truthful merchant and empty states', () => {
  const { PaymentsContent } = load('app/owner/payments/PaymentsContent.tsx', { 'next/navigation': navigation, 'next/link': link });
  const html = renderToStaticMarkup(React.createElement(PaymentsContent, { locations: [] }));
  assert.match(html, /No locations found/);
  assert.match(html, /\/owner\/billing#transaction-history/);
  assert.match(html, /\/owner\/failed-payments/);
  assert.match(html, /does not change the connected merchant/);
  assert.doesNotMatch(html, /97\.5%|Ballpark|account connected and verified!/);
});

test('root and password sign-in send authorized owners to Dashboard, not Today', async () => {
  const context = ownerContext();
  const client = context.client;
  const session = (await client.auth.getSession()).data.session;
  client.auth.signInWithPassword = async () => ({ data: { session, user: { user_metadata: {} } }, error: null });
  const mocks = {
    'next/navigation': navigation,
    '@/lib/supabase/server': { createClient: async () => client },
  };
  const { default: rootPage } = load('app/page.tsx', mocks);
  await assert.rejects(rootPage(), e => e.message === 'redirect:/owner');
  const { signIn } = load('app/login/actions.ts', mocks);
  const form = new FormData();
  form.set('email', 'fixture@example.test');
  form.set('password', 'local-test-only');
  await assert.rejects(signIn(form), e => e.message === 'redirect:/owner');
});

test('Today alternate URL preserves the established legacy destination', () => {
  const { default: alias } = load('app/owner/today/page.tsx', { 'next/navigation': navigation });
  assert.throws(alias, e => e.message === 'redirect:/owner/dashboard');
});

test('member filters are keyboard buttons and empty lists contain no demo players', () => {
  const { MembersContent } = load('app/owner/members/MembersContent.tsx', { 'next/navigation': navigation, 'next/link': link });
  const html = renderToStaticMarkup(React.createElement(MembersContent, { members: [] }));
  assert.match(html, /<button[^>]*aria-pressed="true"/);
  assert.match(html, /portal-sticky-controls/);
  assert.doesNotMatch(html, /Alex Owner Jr.|Jake Martinez/);
});

test('report drilldowns distinguish duplicate names and reject ambiguous joins', async () => {
  const { getRevenueTransactions } = load('lib/supabase/ownerQueries.ts');
  const secondKid = '66666666-6666-4666-8666-666666666666';
  const mem = kid => ({ id: membershipId, kid_id: kid, tenant_id: tenantId, plan_name: 'Pack', plan_type: 'otc',
    kids: { first_name: 'Same', last_name: 'Name' } });
  const rows = [mem(kidId), mem(secondKid), { ...mem(kidId), kids: [{ first_name: 'One' }, { first_name: 'Two' }] }, null]
    .map((membership, i) => ({ id: `event-${i}`, created_at: '2026-01-01T10:00:00Z', amount_cents: 1000,
      payment_method: 'card', status: 'paid', memberships: membership }));
  const filters = {};
  const query = {
    select() { return query; }, eq(key, value) { filters[key] = value; return query; },
    in() { return query; },
    gte() { return query; }, lt() { return query; }, order() { return query; },
    range: async () => ({ data: rows, error: null }),
    then(resolve) { resolve({ data: [], error: null }); },
  };
  const records = await getRevenueTransactions({ from: () => query }, tenantId, '2026-01-01', '2026-01-31');
  assert.equal(records[0].memberName, records[1].memberName);
  assert.equal(records[0].kidId, kidId);
  assert.equal(records[1].kidId, secondKid);
  assert.equal(records[2].kidId, null);
  assert.equal(records[3].kidId, null);
  assert.equal(filters['memberships.tenant_id'], tenantId);
  assert.equal(filters['memberships.kids.families.tenant_id'], tenantId);
  query.range = async () => ({ data: null, error: { message: 'offline' } });
  await assert.rejects(getRevenueTransactions({ from: () => query }, tenantId, '2026-01-01', '2026-01-31'), /Unable to load transaction history/);
});

test('authorized profile renders all linked packages and scoped payment history', async () => {
  const filters = {};
  const packages = [
    { id: membershipId, plan_name: 'Old Pack', plan_type: 'otc', status: 'cancelled', started_at: '2025-01-01', sessions_remaining: 1, sessions_total: 4 },
    { id: locationId, plan_name: 'Current Pack', plan_type: 'otc', status: 'active', started_at: '2026-01-01', sessions_remaining: 3, sessions_total: 8 },
  ];
  const client = { from(table) {
    const q = {
      select() { return q; }, eq(key, value) { filters[`${table}.${key}`] = value; return q; },
      in(key, value) { filters[`${table}.${key}`] = value; return q; },
      order() { return q; },
      range: async (from, to) => {
        assert.equal(from, 0); assert.equal(to, 49);
        return { data: [{ id: 'payment', membership_id: membershipId, amount_cents: 2500, payment_method: 'card',
          created_at: '2026-01-01', status: 'paid' }], error: null, count: 1 };
      },
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return q;
  } };
  const { default: page } = load('app/owner/players/[id]/page.tsx', {
    'next/navigation': navigation, 'next/link': link,
    '@/lib/supabase/serviceClient': { createServiceClient: () => client },
    '@/lib/ownerAccess': { requireOwnerContext: async () => ({ client, tenantId }) },
    '@/lib/supabase/playerProfile': { getScopedPlayer: async () => ({
      kid: { id: kidId, family_id: familyId, first_name: 'Same', last_name: 'Name' }, memberships: packages,
    }) },
    '@/lib/supabase/ownerQueries': {
      getMemberDetail: async () => ({ id: membershipId }), getBookingFormOptions: async () => ({}),
      getPlayerCoachingHistory: async (authenticatedClient, athlete, page) => {
        assert.equal(authenticatedClient, client); assert.equal(athlete, kidId); assert.equal(page, 1);
        return { total: 1, rows: [{ id: 'lesson', kid_name: 'Same Name', scheduled_start: '2026-01-01T12:00:00Z',
          scheduled_end: '2026-01-01T13:00:00Z', actual_coach_name: null, type_name: 'Hitting Lesson',
          status: 'completed', rating: 4 }] };
      },
    },
    '../../members/[id]/MemberDetailContent': { MemberDetailContent: () => React.createElement('div', null, 'Profile detail') },
  });
  const element = await page({ params: Promise.resolve({ id: kidId }), searchParams: Promise.resolve({ membership: membershipId }) });
  const html = renderToStaticMarkup(element);
  assert.match(html, /id="payment-history"/);
  assert.match(html, /id="package-history"/);
  assert.match(html, /id="lesson-history"/);
  assert.match(html, /Not recorded/);
  assert.match(html, /Hitting Lesson/);
  assert.match(html, /Old Pack/);
  assert.match(html, /Current Pack/);
  assert.match(html, /25\.00/);
  assert.equal(filters['payment_events.tenant_id'], tenantId);
  assert.deepEqual(filters['payment_events.membership_id'], packages.map(p => p.id));
});

test('store-order failures use a verified player ID even without a membership link', () => {
  const { FailedPaymentsContent } = load('app/owner/failed-payments/FailedPaymentsContent.tsx', {
    'next/navigation': navigation, 'next/link': link,
  });
  const html = renderToStaticMarkup(React.createElement(FailedPaymentsContent, { payments: [{
    id: 'order-failure', kidId, membershipId: null, member: 'Same Name', parent: 'Parent',
    amount: 10, package: 'Store item', failedDate: 'Jan 1', failedAt: '2026-01-01',
    reason: 'Declined', attempts: 1, nextAttempt: 'Unavailable', source: 'store_order',
    failureCount: 0, isPaused: false,
  }] }));
  assert.match(html, new RegExp(`/owner/players/${kidId}#payment-history`));
  assert.doesNotMatch(html, /Profile unavailable/);
});

test('client-side package navigation resets balances and sends overrides only to the selected package', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><main id="portal-main"><div id="root"></div></main>', {
    url: `https://portal.example.test/owner/players/${kidId}?membership=${membershipId}`,
  });
  const prior = {};
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement,
    Event: dom.window.Event, MouseEvent: dom.window.MouseEvent,
    ResizeObserver: class { observe() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    prior[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const originalFetch = globalThis.fetch;
  const payloads = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/memberships/sessions');
    const payload = JSON.parse(options.body);
    payloads.push(payload);
    return { ok: true, json: async () => ({ ok: true, sessions_remaining: payload.sessions_remaining }) };
  };
  const { createRoot } = require('react-dom/client');
  const { act } = React;
  let clientRoot;
  try {
    const baseMember = {
      kidId, name: 'Package switch fixture', age: '12U', parent: 'Fixture Parent', parentEmail: '',
      parentPhone: null, parentFirstName: 'Fixture', parentLastName: 'Parent', familyId,
      planType: 'otc', status: 'active', engagementScore: 50, churnRisk: 'low', lastSession: 'Never',
      nextCharge: '—', mrr: 0, lifetime: 100, joinedDate: 'Jan 2026',
      cardLast4: null, cardBrand: null, cardExpMonth: null, cardExpYear: null,
      bookingCount: 0, hittraxSessionCount: 0, pointsBalance: 0, timeline: [], recentPayments: [],
      stripeSubscriptionId: null, subscriptionStatus: 'none', nextBillingAt: null, cancelAt: null,
      pauseStart: null, pauseEnd: null, pausedAt: null, weeklySessionsUsed: null, weeklyTotal: null,
      weeklyPeriodStart: null, billingAnchorDay: null, scheduledCharges: [], sessionsTotal: 10,
    };
    const packA = { ...baseMember, id: membershipId, program: 'Pack A fixture', sessionsRemaining: 2 };
    const packB = { ...baseMember, id: locationId, program: 'Pack B fixture', sessionsRemaining: 7 };
    const members = new Map([[packA.id, packA], [packB.id, packB]]);
    let page;
    let pendingNavigation;
    function ClientLink({ href, children, onClick, ...props }) {
      return React.createElement('a', { ...props, href, onClick(event) {
        event.preventDefault();
        onClick?.(event);
        const selected = new URL(href, dom.window.location.href).searchParams.get('membership');
        if (selected && members.has(selected)) {
          // Mimic Next's query-only client navigation: keep the existing root,
          // replace only the server-rendered tree. React keys come from the
          // actual PlayerPage, not from a duplicate test-only wrapper.
          pendingNavigation = page({
            params: Promise.resolve({ id: kidId }), searchParams: Promise.resolve({ membership: selected }),
          }).then(tree => clientRoot.render(tree));
        }
      } }, children);
    }
    const mocks = {
      'next/navigation': navigation,
      'next/link': { __esModule: true, default: ClientLink },
    };
    const detailModule = load('app/owner/members/[id]/MemberDetailContent.tsx', mocks);
    const historyClient = { from() {
      const q = {
        select() { return q; }, eq() { return q; }, in() { return q; }, order() { return q; },
        range: async () => ({ data: [], error: null, count: 0 }),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    } };
    page = load('app/owner/players/[id]/page.tsx', {
      ...mocks,
      '@/lib/ownerAccess': { requireOwnerContext: async () => ({ client: historyClient, tenantId }) },
      '@/lib/supabase/serviceClient': { createServiceClient: () => historyClient },
      '@/lib/supabase/playerProfile': { getScopedPlayer: async () => ({
        kid: { id: kidId, family_id: familyId, first_name: 'Package', last_name: 'fixture' },
        memberships: [...members.values()].map(m => ({
          id: m.id, plan_name: m.program, plan_type: m.planType, status: m.status,
          sessions_remaining: m.sessionsRemaining, sessions_total: m.sessionsTotal, started_at: '2026-01-01',
        })),
      }) },
      '@/lib/supabase/ownerQueries': {
        getMemberDetail: async (_client, _tenant, id) => members.get(id),
        getBookingFormOptions: async () => ({ coaches: [], sessionTypes: [], locations: [] }),
        getPlayerCoachingHistory: async () => ({ rows: [], total: 0 }),
      },
      '../../members/[id]/MemberDetailContent': detailModule,
    }).default;
    clientRoot = createRoot(dom.window.document.getElementById('root'));
    await act(async () => {
      const tree = await page({ params: Promise.resolve({ id: kidId }), searchParams: Promise.resolve({ membership: packA.id }) });
      clientRoot.render(tree);
    });
    const button = text => [...dom.window.document.querySelectorAll('button')].find(b => b.textContent.trim() === text);
    const numberInput = () => dom.window.document.querySelector('input[type="number"]');
    await act(async () => button('Override sessions remaining').click());
    assert.equal(numberInput().value, '2');

    // Leave A's override open while navigating. B must not retain either
    // the open editor, A's balance, or A's pending submission state.
    await act(async () => {
      const packageLink = [...dom.window.document.querySelectorAll('#package-history a')]
        .find(a => a.textContent.includes('Pack B fixture'));
      packageLink.click();
      await pendingNavigation;
    });
    assert.equal(numberInput(), null, 'A’s open override must close when B is selected');
    assert.match(dom.window.document.querySelector('h1').textContent, /Package switch fixture/);
    const override = button('Override sessions remaining');
    assert.match(override.parentElement.textContent, /7of 10 remaining/);
    await act(async () => override.click());
    assert.equal(numberInput().value, '7', 'B’s editor must start from B’s remaining sessions');
    await act(async () => button('Save').click());
    assert.deepEqual(payloads, [{ membership_id: packB.id, sessions_remaining: 7 }]);

    // Switching back must remount A with its original recorded balance.
    await act(async () => {
      [...dom.window.document.querySelectorAll('#package-history a')]
        .find(a => a.textContent.includes('Pack A fixture')).click();
      await pendingNavigation;
    });
    assert.match(button('Override sessions remaining').parentElement.textContent, /2of 10 remaining/);
  } finally {
    if (clientRoot) await act(async () => clientRoot.unmount());
    dom.window.close();
    globalThis.fetch = originalFetch;
    for (const [key, descriptor] of Object.entries(prior)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('command palette search ranks label matches first and tolerates scattered letters', () => {
  const { fuzzyScore, rankByQuery } = load('components/navigation/commandSearch.ts');
  assert.equal(fuzzyScore('zzq', 'Session Schedule'), 0);
  assert.ok(fuzzyScore('sched', 'Session Schedule') > fuzzyScore('sched', 'Something scattered here'));
  assert.ok(fuzzyScore('ssch', 'Session Schedule') > 0);
  const ranked = rankByQuery([{ label: 'Coach Hours' }, { label: 'Session Schedule' }, { label: 'Schedule' }], 'schedule', item => ({ label: item.label }));
  assert.deepEqual(ranked.map(item => item.label), ['Schedule', 'Session Schedule']);
});

test('HQ shell uses the shared glass frame and only HQ destinations', () => {
  const { HQShell } = load('components/hq/HQShell.tsx', {
    'next/navigation': { ...navigation, usePathname: () => '/hq/revenue' },
    'next/link': link,
  });
  const html = renderToStaticMarkup(React.createElement(HQShell, { email: 'hq@example.test' }, 'HQ page'));
  assert.match(html, /gx-shell/);
  assert.match(html, /Ask or jump/);
  assert.match(html, /Skip to main content/);
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
  assert.match(html, /aria-current="page"[^>]*><i aria-hidden="true"><\/i><span>Revenue<\/span>/);
  const routes = [...new Set([...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]).filter(href => href.startsWith('/') && !href.startsWith('/#')))];
  for (const href of routes) assert.match(href, /^\/(hq|admin\/marketing$)/);
  assert.doesNotMatch(html, /href="\/owner/);
});
