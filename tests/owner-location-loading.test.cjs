const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');
const sandbox = require('node:module').createRequire(path.join(repo, 'artifacts/mockup-sandbox/package.json'));
const React = sandbox('react');
const { act, create } = sandbox('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Anything a test does not drive: callable, and every property is the same. */
const inert = () => new Proxy(function () {}, {
  get: (_, key) => (key === '__esModule' ? true : key === 'then' ? undefined : inert()),
  apply: () => inert(),
});

function load(file, mocks) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => (id in mocks ? mocks[id] : id === 'react' || id.startsWith('react/') ? sandbox(id) : inert()),
    mod,
    mod.exports,
  );
  return mod.exports;
}

const A = '20000000-0000-0000-0000-00000000000a';
const B = '20000000-0000-0000-0000-00000000000b';
const member = (locationId, name) => ({ id: name, kidId: name, name, initials: name[0], contactKind: 'member', locationId, status: 'active' });

test('a slow or failed location load never replaces the selected one', async () => {
  const requests = [];
  const snapshot = (locationId, members, notices = []) => ({
    notices,
    state: { locationId, members, locations: [{ id: A }, { id: B }], todayByLocation: {}, money: {} },
  });
  const { OwnerWorkspace, useOwner } = load('src/owner/workspace.tsx', {
    './live': new Proxy({
      loadLiveOwner: (input) => new Promise((resolve, reject) => requests.push({ input, resolve, reject })),
    }, { get: (target, key) => target[key] ?? inert() }),
    './reducer': {
      ownerReducer: (state, action) => action.type === 'replace' ? action.state
        : action.type === 'set-location' ? { ...state, locationId: action.locationId } : state,
    },
    './empty': { createEmptyOwnerState: () => ({ locationId: 'none', members: [], locations: [], todayByLocation: {}, money: {} }) },
    './ids': { isUuid: (value) => typeof value === 'string' && value.length === 36 },
    './logic': { currentToday: () => null },
    './cache': { readTodayCache: async () => null, writeTodayCache: async () => {} },
    './posStore': { posStore: { read: async () => null, write: async () => {} } },
    './qa': { holdFreshOnLoad: () => false, publishQaBridge: () => {} },
    '@/hooks/useAuth': { useAuth: () => ({ user: { id: 'u' }, rawAppRole: 'owner', tenantId: 't' }) },
    '@/utils/error': { errorMessage: String },
  });
  let owner;
  const Probe = () => { owner = useOwner(); return null; };
  let tree;
  await act(async () => { tree = create(React.createElement(OwnerWorkspace, { preview: false }, React.createElement(Probe))); });
  assert.equal(owner.memberLoad, 'loading');
  await act(async () => requests[0].resolve(snapshot(A, [member(A, 'Ana')])));
  assert.equal(owner.memberLoad, 'ready');

  await act(async () => owner.setLocation(B));
  assert.equal(owner.memberLoad, 'loading');
  await act(async () => owner.setLocation(A));
  await act(async () => requests[1].resolve(snapshot(B, [member(B, 'Bo')])));
  assert.equal(owner.state.locationId, A);
  assert.equal(owner.memberLoad, 'loading', 'The answer for B must not finish loading A');
  await act(async () => requests[2].resolve(snapshot(A, [member(A, 'Ana')])));
  assert.equal(owner.memberLoad, 'ready');

  // Members failed, the whole load threw, and the location list failed.
  await act(async () => owner.setLocation(B));
  await act(async () => requests[3].resolve(snapshot(B, [], ['People: offline'])));
  assert.equal(owner.memberLoad, 'failed');
  await act(async () => owner.retryMembers());
  assert.equal(owner.memberLoad, 'loading');
  await act(async () => requests[4].reject(new Error('offline')));
  assert.equal(owner.memberLoad, 'failed');
  await act(async () => owner.retryMembers());
  await act(async () => requests[5].resolve(snapshot('none', [], ['Locations: offline'])));
  assert.equal(owner.state.locationId, B);
  assert.equal(owner.memberLoad, 'failed');
  await act(async () => owner.retryMembers());
  await act(async () => requests[6].resolve(snapshot(B, [member(B, 'Bo')])));
  assert.equal(owner.memberLoad, 'ready');
  await act(async () => tree.unmount());
});

test('Book Session shows a skeleton, an error or the empty message by load state', async () => {
  let owner;
  const host = (name) => ({ children, ...props }) => React.createElement(name, props, children);
  const { BookContactSearchSheet } = load('src/screens/Owner/BookContactSearchSheet.tsx', {
    'react-native': { Pressable: host('Pressable'), Text: host('Text'), TextInput: host('TextInput'), View: host('View'), StyleSheet: { create: (s) => s } },
    'lucide-react-native': { Search: () => null, X: () => null },
    '@/components/ui/Skeleton': { SkeletonList: host('Skeleton') },
    '@/owner/logic': { memberMatches: () => true },
    '@/owner/ids': { isUuid: () => true },
    '@/owner/workspace': { useOwner: () => owner },
    '@/theme/ownerBright': { ownerHit: { min: 44 } },
    '@/theme/ownerTheme': { useOwnerPalette: () => ({}) },
    '@/theme': { fontFamilies: {} },
    './chrome': { Avatar: () => null, Sheet: host('Sheet') },
  });
  let retried = 0;
  const render = async (memberLoad, members, props) => {
    owner = { preview: false, memberLoad, retryMembers: () => { retried += 1; }, state: { locationId: B, members } };
    let tree;
    await act(async () => { tree = create(React.createElement(BookContactSearchSheet, { visible: true, onClose() {}, onSelect() {}, ...props })); });
    return tree;
  };
  const has = (tree, testID) => tree.root.findAll((node) => typeof node.type === 'string' && node.props.testID === testID).length === 1;
  const stale = [member(A, 'Ana')];

  let tree = await render('loading', stale);
  assert.ok(has(tree, 'book-pick-loading'));
  assert.ok(!has(tree, 'book-pick-empty'));
  tree = await render('failed', stale);
  assert.ok(has(tree, 'book-pick-error'));
  assert.ok(!has(tree, 'book-pick-empty'));
  tree.root.findByProps({ testID: 'book-pick-retry' }).props.onPress();
  assert.equal(retried, 1);
  tree = await render('ready', stale);
  assert.ok(has(tree, 'book-pick-empty'));
  tree = await render('ready', [member(B, 'Bo')]);
  assert.ok(has(tree, 'book-pick-Bo'));

  // Who's Here leaves out the booked athlete but keeps a sibling on the same family.
  const siblings = [member(B, 'Bo'), member(B, 'Sib')].map((row) => ({ ...row, familyId: 'family' }));
  tree = await render('ready', siblings, { excludeKidIds: ['Bo'] });
  assert.ok(!has(tree, 'book-pick-Bo'));
  assert.ok(has(tree, 'book-pick-Sib'));
});
