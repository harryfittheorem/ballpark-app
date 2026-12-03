/**
 * Offline visual fixtures using the real portal components and production CSS.
 * No auth bypass, app route, credentials, database calls or provider requests.
 * Run after npm run build. Output is disposable and must remain gitignored.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { act } = React;
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const root = path.resolve(__dirname, '..');
const out = path.resolve(root, '../generated-artifacts/facility-navigation');
const cache = new Map();
let route;
const link = { __esModule: true, default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children) };
function load(file) {
  const filename = path.join(root, file);
  if (cache.has(filename)) return cache.get(filename).exports;
  const mod = { exports: {} };
  cache.set(filename, mod);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const mocks = {
    'next/navigation': {
      usePathname: () => route.pathname,
      useSearchParams: () => route.searchParams,
      useRouter: () => ({ push() {}, prefetch() {}, refresh() {} }),
    },
    'next/link': link,
    '@/app/login/actions': { signOut() {} },
    '@/lib/ownerAccess': { requireOwnerContext: async () => ({ tenantId: 'offline-fixture' }) },
    '@/components/theme/ThemeToggle': { ThemeToggle: () => null },
  };
  const scopedRequire = id => {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.endsWith('.css')) return {};
    if (id.startsWith('@/') || id.startsWith('.')) {
      const target = id.startsWith('@/') ? path.join(root, id.slice(2)) : path.resolve(path.dirname(filename), id);
      const found = [target, `${target}.ts`, `${target}.tsx`].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (found) return load(path.relative(root, found));
    }
    return require(id);
  };
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`, { filename })(scopedRequire, mod, mod.exports);
  return mod.exports;
}
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const cssDir = path.join(root, '.next-build/static/css');
  const css = fs.readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n');
  const fonts = ['inter', 'oswald'].map((font, index) => `@font-face{font-family:Fixture${index};src:url(data:font/woff2;base64,${fs.readFileSync(path.join(root, `app/fonts/${font}-latin-variable.woff2`)).toString('base64')})} `).join('');
  const state = {
    location: { id: 'offline-fixture', name: 'Offline layout fixture', timezone: 'UTC', sender: '', connection: 'missing', simulated: false },
    threads: [], slots: [], workflow: { enabled: false, version: 1, authority: 'draft', delay_minutes: 30, wording: '', knowledge: '', history: [] },
  };
  globalThis.fetch = async url => ({
    ok: true, json: async () => String(url).includes('/suite')
      ? { suite: { capabilities: { manage: true }, records: [], opportunities: [], workflows: [], reports: [], stages: [], timezone: 'UTC', generated_at: '2026-12-03T00:00:00Z' } }
      : String(url).includes('/messages') ? { messages: [], contacts: [] }
      : String(url).includes('/pilot') ? { pilot: null }
      : { state, locations: [{ id: 'offline-fixture', name: state.location.name }], actor_id: 'fixture' },
  });
  for (const scenario of [
    { name: 'inbox-dark', url: '/owner/crm?view=inbox', theme: 'dark' },
    { name: 'followup-light-mobile', url: '/owner/follow-up', theme: 'light', drawer: true },
    { name: 'home-light', url: '/owner', theme: 'light' },
    { name: 'reports-dark', url: '/owner/crm?view=reports', theme: 'dark', compact: true },
  ]) {
    route = new URL(scenario.url, 'https://offline.invalid');
    const dom = new JSDOM('<div id="root"></div>', { url: route.href, pretendToBeVisual: true });
    Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, sessionStorage: dom.window.sessionStorage });
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    dom.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    if (scenario.compact) window.localStorage.setItem('portal-nav-collapsed', '1');
    const { PortalShell } = load('components/PortalShell.tsx');
    let content;
    if (scenario.name.startsWith('inbox') || scenario.name.startsWith('reports')) {
      const Workspace = load('components/crm/CRMWorkspace.tsx').default;
      content = React.createElement(Workspace, { portal: true, initialLocation: 'offline-fixture', initialActor: 'fixture' });
    } else if (scenario.name.startsWith('followup')) {
      content = await load('app/owner/follow-up/page.tsx').default();
    } else {
      const Dashboard = load('app/owner/DashboardContent.tsx').DashboardContent;
      content = React.createElement(Dashboard, {
        kpis: { mrr: 0, activeMembers: 0, totalMembers: 0, failedPaymentsCount: 0, atRiskCount: 0, collectedMtd: 0, autoPayRate: 100, pastDue: 0, retentionRate: null, sessionsToday: 0, paidToday: 0, paidTodayCount: 0, newSignupsMtd: 0, newSignupsDelta: 0, churnedMtd: 0, churnedMrrImpact: 0 },
        members: [], packages: [], revenueMonthly: [], tenantName: 'Offline layout fixture', locationName: 'Offline layout fixture',
      });
    }
    const client = createRoot(document.getElementById('root'));
    await act(async () => { client.render(React.createElement(PortalShell, { role: 'owner', enableGroupedNavigation: true, locationName: 'Offline layout fixture' }, content)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    if (scenario.drawer) await act(async () => document.querySelector('[aria-label="Open navigation"]').click());
    const html = `<!doctype html><html data-theme="${scenario.theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}\n${fonts}html{--font-body-var:Fixture0;--font-display-var:Fixture1}</style></head><body>${document.getElementById('root').innerHTML}</body></html>`;
    fs.writeFileSync(path.join(out, `${scenario.name}.html`), html);
    await act(async () => client.unmount());
    dom.window.close();
  }
  console.log(`Wrote offline fixtures to ${out}`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
