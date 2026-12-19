const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function loadSrc(file, requireMap = {}) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (id.startsWith('./')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        return loadSrc(path.relative(repo, withTs), requireMap);
      }
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

test('CRM snapshot reader accepts portal state, raw rpc payloads, and JSON strings', () => {
  const { readSnapshotThreads } = loadSrc('src/owner/snapshot.ts');
  const thread = {
    id: 't1',
    parent: 'Jordan Ellis',
    phone: '5125550192',
    stage: 'New inquiry',
    revision: 1,
    events: [{ id: 'e1', author: 'lead', body: 'Hello', at: '9:40 AM' }],
  };
  assert.equal(readSnapshotThreads({ threads: [thread] }, 'Frisco').length, 1);
  assert.equal(readSnapshotThreads({ state: { threads: [thread] } }, 'Frisco')[0].name, 'Jordan Ellis');
  assert.equal(readSnapshotThreads(JSON.stringify({ threads: [thread] }), 'Frisco')[0].unreplied, true);
});

test('who is coming includes ended sessions on the location day', () => {
  const logic = loadSrc('src/owner/logic.ts');
  const sessions = [{
    id: 'morning',
    title: 'Morning cages',
    startIso: '2026-12-19T15:00:00.000Z',
    endIso: '2026-12-19T16:00:00.000Z',
    cancelled: false,
    phase: 'done',
    roster: [{ bookingId: 'b1', memberId: 'maya', name: 'Maya Chen', status: 'here', initials: 'MC' }],
  }];
  assert.equal(logic.visibleSchedule(sessions).length, 0);
  assert.equal(logic.todayFloorSchedule(sessions).length, 1);
  assert.equal(logic.todayArrivals(sessions).length, 1);
});

test('owner screens no longer open the device dialer or SMS app', () => {
  const files = [
    'src/screens/Owner/MemberProfileScreen.tsx',
    'src/screens/Owner/MessagesScreen.tsx',
    'src/screens/Owner/TodayScreen.tsx',
    'src/screens/Owner/PeopleScreen.tsx',
  ];
  for (const file of files) {
    const source = fs.readFileSync(path.join(repo, file), 'utf8');
    assert.equal(source.includes("tel:"), false, file);
    assert.equal(source.includes("sms:"), false, file);
    assert.equal(source.includes('Linking.openURL'), false, file);
  }
});

test('review queue waits on loading, not a disabled pending query', () => {
  const source = fs.readFileSync(path.join(repo, 'src/screens/Coach/ReviewQueue/ReviewQueueScreen.tsx'), 'utf8');
  assert.match(source, /isLoading/);
  assert.doesNotMatch(source, /isPending/);
  const hook = fs.readFileSync(path.join(repo, 'src/hooks/useCoachAssignments.tsx'), 'utf8');
  assert.match(hook, /jwtTenantId/);
});
