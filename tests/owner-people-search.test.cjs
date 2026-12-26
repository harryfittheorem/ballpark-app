const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function load(file, requireMap = {}) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (id in requireMap) return requireMap[id];
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const app = load('src/owner/peopleMatch.ts');
const portal = load('portal/lib/owner/peopleMatch.ts');
const logic = load('src/owner/logic.ts', {
  './peopleMatch': app,
  './dayBounds': load('src/owner/dayBounds.ts'),
});
const sheet = load('src/screens/Owner/BookContactSearchSheet.tsx', {
  react: {},
  'react-native': {},
  'lucide-react-native': {},
  '@/api/ownerCalendars': {},
  '@/owner/ids': {},
  '@/owner/logic': logic,
  '@/owner/workspace': {},
  '@/theme/ownerBright': {},
  '@/theme/ownerTheme': {},
  '@/theme': {},
  './chrome': {},
  '@/components/ui/Skeleton': {},
});

// Invented families that reproduce the reported cases.
const FAMILIES = [
  { id: 'khush', parent: ['khushpreet', 'sharma'], kid: 'Aarav Sharma', phone: '(469) 555-7788', email: 'ks@example.com' },
  { id: 'kine', parent: ['Dana', 'mark'], kid: 'Kine mark', phone: '9725550000', email: 'khushpreet.mark@example.com' },
  { id: 'digits', parent: ['Pat', 'Lee'], kid: 'Sam Lee', phone: '2145551234', email: 'pat123@example.com' },
  { id: 'split', parent: ['Jo', 'Ray 12'], kid: 'Max 3', phone: '8175550999', email: 'jo@example.com' },
];
const ALL = FAMILIES.map((f) => f.id);

const CASES = [
  ['', ALL],
  ['khushpreet', ['khush']],
  ['  KhushPreet Sharma ', ['khush']],
  ['aarav sharma', ['khush']],
  ['sharma khushpreet', []],
  ['khushpreet123', []],
  ['pat123', []],
  ['sam 123', []],
  ['123', ['digits']],
  ['(214) 555-1234', ['digits']],
  ['214.555.1234', ['digits']],
  ['469-555', ['khush']],
  ['+1 214', []],
  ['12', ['split']],
  ['@example.com', ALL],
  ['khushpreet.mark@', ['kine']],
  ['PAT123@example.com', ['digits']],
  ['example.com', []],
];

const member = (family) => ({
  id: family.id,
  kidId: family.id,
  name: family.kid,
  parentName: family.parent.join(' '),
  phone: family.phone,
  email: family.email,
  locationId: 'loc',
  contactKind: 'member',
});

test('app and portal matchers follow the same rules', () => {
  for (const [query, expected] of CASES) {
    for (const [label, rule] of [['app', app], ['portal', portal]]) {
      const got = FAMILIES.filter((f) => rule.matchesPerson(
        { names: [f.kid, f.parent.join(' ')], phone: f.phone, email: f.email },
        query,
      )).map((f) => f.id);
      assert.deepEqual(got, expected, `${label}: "${query}"`);
    }
  }
});

test('loaded members use the same rules', () => {
  const members = FAMILIES.map(member);
  for (const [query, expected] of CASES) {
    assert.deepEqual(sheet.filterBookingContacts(members, 'loc', query).map((m) => m.id), expected, query);
  }
});

test("Book Session never shows an earlier query's server results", () => {
  const members = FAMILIES.map(member);
  const remote = { key: 'loc|khushpreet', members: [members[0]] };
  const ids = (query, locationId = 'loc') =>
    sheet.bookingResults(remote, members, locationId, query).map((m) => m.id);
  assert.deepEqual(ids('khushpreet '), ['khush']);
  assert.deepEqual(ids('khushpreet123'), []);
  assert.deepEqual(ids('sam'), ['digits']);
  assert.deepEqual(ids(''), ALL);
  assert.deepEqual(ids('khushpreet', 'other'), []);
});

test('server people search applies the rules to members and leads', async () => {
  const rows = {
    locations: { id: 'loc' },
    families: FAMILIES.map((f) => ({
      id: f.id,
      parent_first_name: f.parent[0],
      parent_last_name: f.parent[1],
      parent_phone: f.phone,
      parent_email: f.email,
      kids: [{ id: f.id, first_name: f.kid, last_name: null }],
      memberships: [],
    })),
    crm_threads: [
      { id: 'x', phone: '5125550192', data: { parent: 'Jordan Lead', email: 'jordan99@leads.test' } },
    ],
  };
  const query = (data) => {
    const chain = { then: (resolve) => resolve({ data, error: null }) };
    for (const name of ['select', 'eq', 'is', 'limit', 'range', 'maybeSingle']) chain[name] = () => chain;
    return chain;
  };
  const route = load('portal/app/api/owner/people/route.ts', {
    'next/server': { NextResponse: { json: (body) => body } },
    '@/lib/owner/scope': { ownerRoute: (handler) => handler },
    '@/lib/mobileStaffAuth': { requireOwnerAdmin: async () => ({ ok: true, tenantId: 't' }) },
    '@/lib/owner/peopleMatch': portal,
    '@/lib/supabase/serviceClient': { createServiceClient: () => ({ from: (table) => query(rows[table]) }) },
  });
  const search = async (q) => {
    const body = await route.GET(new Request(
      `http://test/api/owner/people?location_id=00000000-0000-0000-0000-000000000001&q=${encodeURIComponent(q)}`,
    ));
    return [...body.members.map((m) => m.id), ...body.leads.map((l) => l.id)];
  };
  for (const [q, expected] of CASES) {
    assert.deepEqual(await search(q), q === '' ? [...expected, 'lead:x'] : expected, q);
  }
  for (const q of ['jordan', '512-555-0192', 'jordan99@']) assert.deepEqual(await search(q), ['lead:x'], q);
  for (const q of ['jordan99', 'leads.test', 'jordan 512']) assert.deepEqual(await search(q), [], q);
});
