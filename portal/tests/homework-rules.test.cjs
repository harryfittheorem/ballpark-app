const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '../..');
const portalRoot = path.resolve(__dirname, '..');

function loadPortalTs(relPath, mocks = {}) {
  const filename = path.join(portalRoot, relPath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  function scopedRequire(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    return require(id);
  }
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    scopedRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}

test('homeworkRules validation helpers enforce bounds and prompt types', () => {
  const { cleanTrimmedText, parseBoundedInt, isValidPromptType } = loadPortalTs('lib/homeworkRules.ts', {
    '@/lib/supabase/requestAuth': {},
    '@/lib/auth': {},
  });

  assert.equal(cleanTrimmedText('  Tee Drill  ', 120), 'Tee Drill');
  assert.equal(cleanTrimmedText('   ', 120), null);
  assert.equal(cleanTrimmedText('abcdef', 3), 'abc');

  assert.equal(parseBoundedInt('15', 1, 240, null), 15);
  assert.equal(parseBoundedInt(0, 1, 240, null), null);
  assert.equal(parseBoundedInt(501, 1, 500, null), null);
  assert.equal(parseBoundedInt('', 0, 1000, 25), 25);

  assert.equal(isValidPromptType('worked_on'), true);
  assert.equal(isValidPromptType('struggling_with'), true);
  assert.equal(isValidPromptType('other'), false);
});

test('loadHomeworkRulesForTenant seeds starter defaults when tenant has no rules yet', async () => {
  const { loadHomeworkRulesForTenant } = loadPortalTs('lib/homeworkRules.ts', {
    '@/lib/supabase/requestAuth': {},
    '@/lib/auth': {},
  });

  let seeded = false;
  let rpcCalls = 0;

  const service = {
    rpc(name, args) {
      rpcCalls += 1;
      assert.equal(name, 'seed_default_homework_rules');
      assert.equal(args.p_tenant_id, 'tenant-1');
      seeded = true;
      return Promise.resolve({ error: null });
    },
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        not() { return q; },
        order() { return q; },
        then(resolve, reject) {
          let data = [];
          if (seeded) {
            if (table === 'homework_session_rules') {
              data = [{ id: 'r1', tenant_id: 'tenant-1', session_number: 1, title: 'Tee Setup' }];
            } else if (table === 'homework_prompt_options') {
              data = [{ id: 'o1', tenant_id: 'tenant-1', prompt_type: 'worked_on', label: 'Timing' }];
            } else if (table === 'homework_prompt_drills') {
              data = [{ id: 'd1', tenant_id: 'tenant-1', option_id: 'o1', title: 'Walk-Through' }];
            }
          }
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };

  const payload = await loadHomeworkRulesForTenant(service, 'tenant-1');
  assert.equal(rpcCalls, 1);
  assert.equal(payload.sessionRules.length, 1);
  assert.equal(payload.promptOptions.length, 1);
  assert.equal(payload.promptOptions[0].drills.length, 1);
});

test('automated homework migration defines schema, RLS, starter defaults, and idempotent RPCs', () => {
  const sql = fs.readFileSync(
    path.join(repoRoot, 'supabase/migrations/20261220000010_automated_homework_rules.sql'),
    'utf8',
  );
  for (const snippet of [
    'CREATE TABLE IF NOT EXISTS public.homework_session_rules',
    'CREATE TABLE IF NOT EXISTS public.homework_prompt_options',
    'CREATE TABLE IF NOT EXISTS public.homework_prompt_drills',
    'CREATE TABLE IF NOT EXISTS public.kid_homework_checkins',
    'idx_assignments_kid_source_key',
    'CREATE OR REPLACE FUNCTION public.seed_default_homework_rules',
    'CREATE OR REPLACE FUNCTION public.sync_session_homework_for_kid',
    'CREATE OR REPLACE FUNCTION public.apply_self_check_homework',
    'ON CONFLICT (kid_id, source_key) WHERE source_key IS NOT NULL DO NOTHING',
    'ENABLE ROW LEVEL SECURITY',
  ]) {
    assert.ok(sql.includes(snippet), `Missing expected SQL construct: ${snippet}`);
  }
});

test('mobile Data tab renames Work/Assign cleanly, removes duplicate HW subtab, and wires Personal Bests + dropdowns', () => {
  const navSrc = fs.readFileSync(path.join(repoRoot, 'src/navigation/MainTabNavigator.tsx'), 'utf8');
  assert.match(navSrc, /tabBarLabel:\s*'Data'/);

  const workSrc = fs.readFileSync(path.join(repoRoot, 'src/screens/Work/WorkScreen.tsx'), 'utf8');
  assert.match(workSrc, /<Text style=\{styles\.title\}>Data<\/Text>/);
  assert.match(workSrc, /\{\s*key:\s*'assign',\s*label:\s*'Homework'\s*\}/);
  assert.doesNotMatch(workSrc, /label:\s*'HW'/);

  const pbSrc = fs.readFileSync(
    path.join(repoRoot, 'src/screens/Work/components/DataPersonalBestSection.tsx'),
    'utf8',
  );
  assert.match(pbSrc, /exit_velocity_mph/);
  assert.match(pbSrc, /distance_ft/);
  assert.doesNotMatch(pbSrc, /'launch_angle_deg'/);
  assert.doesNotMatch(pbSrc, /'contact_rate'/);

  const selfCheckSrc = fs.readFileSync(
    path.join(repoRoot, 'src/screens/Work/components/HomeworkSelfCheckCard.tsx'),
    'utf8',
  );
  assert.match(selfCheckSrc, /What did you work on\?/);
  assert.match(selfCheckSrc, /What are you struggling with\?/);
});
