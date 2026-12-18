const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (mocks[specifier]) return mocks[specifier];
    if (specifier.startsWith('@/')) {
      return loadTsModule(path.join('portal', specifier.slice(2) + '.ts'), mocks);
    }
    return require(specifier);
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

const emailMod = loadTsModule('portal/lib/memberEmailValidation.ts', {
  '@/lib/supabase/serviceClient': { createServiceClient: () => { throw new Error('inject serviceClient'); } },
});

function makeStubs({ authUsers = [], families = [] } = {}) {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ users: authUsers }),
  });
  const serviceClient = {
    from(table) {
      assert.equal(table, 'families');
      return {
        select() { return this; },
        eq(_col, tenantId) {
          return Promise.resolve({
            data: families.filter((f) => f.tenant_id === tenantId),
            error: null,
          });
        },
      };
    },
  };
  return {
    supabaseUrl: 'https://supabase.test',
    serviceKey: 'service-key',
    fetchImpl,
    serviceClient,
  };
}

const TENANT_ID = 'tenant-1';

test('1. New unique email is accepted and normalized', async () => {
  const stubs = makeStubs({
    authUsers: [{ id: 'auth-other', email: 'other@example.com' }],
    families: [{ id: 'fam-other', tenant_id: TENANT_ID, parent_email: 'other@example.com' }],
  });

  const res = await emailMod.checkMemberEmailAvailability({
    ...stubs,
    tenantId: TENANT_ID,
    context: 'edit',
    email: '  NewParent@Example.com  ',
    excludeFamilyId: 'fam-self',
    excludeAuthUserId: 'auth-self',
  });

  assert.equal(res.available, true);
  assert.equal(res.normalized, 'newparent@example.com');
});

test('2. Duplicate email belonging to another member (Auth or families) is blocked with 409', async () => {
  // Duplicate in Auth
  const authStubs = makeStubs({
    authUsers: [{ id: 'auth-other', email: 'taken@example.com' }],
    families: [],
  });
  const resAuth = await emailMod.checkMemberEmailAvailability({
    ...authStubs,
    tenantId: TENANT_ID,
    context: 'edit',
    email: 'taken@example.com',
    excludeFamilyId: 'fam-self',
    excludeAuthUserId: 'auth-self',
  });
  assert.equal(resAuth.available, false);
  assert.equal(resAuth.status, 409);
  assert.equal(resAuth.error, emailMod.DUPLICATE_EMAIL_EDIT_ERROR);

  // Duplicate in tenant families table
  const famStubs = makeStubs({
    authUsers: [],
    families: [{ id: 'fam-other', tenant_id: TENANT_ID, parent_email: 'family-taken@example.com' }],
  });
  const resFam = await emailMod.checkMemberEmailAvailability({
    ...famStubs,
    tenantId: TENANT_ID,
    context: 'edit',
    email: 'family-taken@example.com',
    excludeFamilyId: 'fam-self',
    excludeAuthUserId: 'auth-self',
  });
  assert.equal(resFam.available, false);
  assert.equal(resFam.status, 409);
  assert.equal(resFam.error, emailMod.DUPLICATE_EMAIL_EDIT_ERROR);
});

test('3. Saving the same email as the current member is allowed', async () => {
  const stubs = makeStubs({
    authUsers: [{ id: 'auth-self', email: 'self@example.com' }],
    families: [{ id: 'fam-self', tenant_id: TENANT_ID, parent_email: 'self@example.com' }],
  });

  const res = await emailMod.checkMemberEmailAvailability({
    ...stubs,
    tenantId: TENANT_ID,
    context: 'edit',
    email: 'self@example.com',
    excludeFamilyId: 'fam-self',
    excludeAuthUserId: 'auth-self',
  });

  assert.equal(res.available, true);
  assert.equal(res.normalized, 'self@example.com');
});

test('4. Case-insensitive and whitespace-trimmed comparison works for both self and duplicates', async () => {
  const stubs = makeStubs({
    authUsers: [
      { id: 'auth-self', email: 'Self@Example.com' },
      { id: 'auth-other', email: 'Other.Parent@Example.com' },
    ],
    families: [
      { id: 'fam-self', tenant_id: TENANT_ID, parent_email: 'Self@Example.com' },
      { id: 'fam-other', tenant_id: TENANT_ID, parent_email: 'Other.Parent@Example.com' },
    ],
  });

  // Same member with different case + spaces -> allowed
  const selfRes = await emailMod.checkMemberEmailAvailability({
    ...stubs,
    tenantId: TENANT_ID,
    context: 'edit',
    email: '  SELF@EXAMPLE.COM  ',
    excludeFamilyId: 'fam-self',
    excludeAuthUserId: 'auth-self',
  });
  assert.equal(selfRes.available, true);
  assert.equal(selfRes.normalized, 'self@example.com');

  // Another member with different case + spaces -> blocked
  const dupRes = await emailMod.checkMemberEmailAvailability({
    ...stubs,
    tenantId: TENANT_ID,
    context: 'edit',
    email: '  other.parent@EXAMPLE.com ',
    excludeFamilyId: 'fam-self',
    excludeAuthUserId: 'auth-self',
  });
  assert.equal(dupRes.available, false);
  assert.equal(dupRes.status, 409);
  assert.equal(dupRes.error, emailMod.DUPLICATE_EMAIL_EDIT_ERROR);
});

test('5. Invalid email formats are rejected with 422', async () => {
  const stubs = makeStubs();
  for (const invalid of ['', '   ', 'not-an-email', 'missing@tld', 'two words@example.com', '@example.com']) {
    const res = await emailMod.checkMemberEmailAvailability({
      ...stubs,
      tenantId: TENANT_ID,
      context: 'edit',
      email: invalid,
      excludeFamilyId: 'fam-self',
      excludeAuthUserId: 'auth-self',
    });
    assert.equal(res.available, false, `Expected "${invalid}" to fail`);
    assert.equal(res.status, 422);
    assert.equal(res.error, emailMod.INVALID_EMAIL_ERROR);
  }
});
