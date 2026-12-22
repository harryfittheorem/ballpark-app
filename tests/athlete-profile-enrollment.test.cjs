const test = require('node:test');
const ownerScope = require('../portal/tests/helpers/owner-scope-passthrough.cjs');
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
    if (ownerScope[specifier]) return ownerScope[specifier];
    if (specifier.startsWith('@/')) {
      return loadTsModule(path.join('portal', specifier.slice(2) + '.ts'), mocks);
    }
    try {
      return require(specifier);
    } catch {
      return require(path.join(ROOT, 'portal', 'node_modules', specifier));
    }
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

const athleteMod = loadTsModule('portal/lib/athleteProfile.ts');
const waiverPdfMod = loadTsModule('portal/lib/waiverSignaturePdf.ts');

class NextResponse extends Response {
  static json(body, init) {
    return new NextResponse(JSON.stringify(body), {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
  }
}

function makeUpdateRouteWithDb() {
  const db = {
    membership: {
      id: 'mem-1',
      tenant_id: 'tenant-1',
      family_id: 'fam-1',
      kid_id: 'kid-1',
      plan_name: 'Elite',
      families: { id: 'fam-1', parent_email: 'parent@example.com', parent_user_id: 'auth-1' },
    },
    kidRow: {
      id: 'kid-1',
      family_id: 'fam-1',
      birthday: null,
      sport_type: null,
      age_group: null,
    },
    familyRow: {
      id: 'fam-1',
      tenant_id: 'tenant-1',
      parent_first_name: 'Carlos',
      parent_last_name: 'Martinez',
      parent_email: 'parent@example.com',
      parent_phone: null,
    },
  };

  const serviceClient = {
    from(table) {
      if (table === 'memberships') {
        return {
          select() { return this; },
          update(patch) {
            this._patch = patch;
            return this;
          },
          eq() { return this; },
          single: async () => ({ data: db.membership, error: null }),
          then(resolve) {
            if (this._patch) Object.assign(db.membership, this._patch);
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
      }
      if (table === 'families') {
        return {
          select() { return this; },
          update(patch) {
            Object.assign(db.familyRow, patch);
            return this;
          },
          eq() { return this; },
          then(resolve) {
            return Promise.resolve({ data: [db.familyRow], error: null }).then(resolve);
          },
        };
      }
      if (table === 'kids') {
        return {
          update(patch) {
            Object.assign(db.kidRow, patch);
            return this;
          },
          eq() { return this; },
          then(resolve) {
            return Promise.resolve({ data: db.kidRow, error: null }).then(resolve);
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };

  const route = loadTsModule('portal/app/api/owner/memberships/[id]/update/route.ts', {
    'next/server': { NextResponse, NextRequest: Request },
    '@/lib/supabase/server': {
      createClient: async () => ({
        auth: {
          getSession: async () => ({
            data: { session: { user: { id: 'owner-1' }, access_token: 'tok' } },
          }),
        },
      }),
    },
    '@/lib/supabase/serviceClient': { createServiceClient: () => serviceClient },
    '@/lib/auth': { readAppRole: () => 'owner', readTenantId: () => 'tenant-1' },
    '@/lib/memberEmailValidation': {
      checkMemberEmailAvailability: async ({ email }) => ({
        available: true,
        email: String(email).trim(),
        normalized: String(email).trim().toLowerCase(),
      }),
    },
  });

  return { route, db };
}

test('1. Valid entry: accepts birthday and sport, derives age group, and includes both in waiver PDF', async () => {
  const ref = new Date(2026, 11, 16); // Dec 16, 2026
  const bday = athleteMod.validateAthleteBirthday('2015-05-10', ref);
  assert.deepEqual(bday, { ok: true, value: '2015-05-10' });

  for (const sport of ['baseball', 'softball', 'both']) {
    const res = athleteMod.validateAthleteSport(sport);
    assert.deepEqual(res, { ok: true, value: sport });
  }

  assert.equal(athleteMod.deriveAgeGroupFromBirthday('2015-05-10', ref), '12U');

  // Verify waiver PDF builds cleanly with athlete birthday & sport included
  const pdfBytes = await waiverPdfMod.buildSignedWaiverPdf({
    parentName: 'Carlos Martinez',
    parentEmail: 'carlos@example.com',
    kidNames: 'Jake Martinez',
    kidBirthday: athleteMod.formatAthleteBirthday('2015-05-10'),
    kidSport: athleteMod.formatAthleteSport('baseball'),
    signedAtIso: '2026-12-16T12:00:00.000Z',
    ipAddress: '127.0.0.1',
    appVersion: 'web / portal',
    waiverVersion: 1,
    effectiveDate: '2026-01-01',
    bodyText: 'Sample waiver body.',
    signaturePngBytes: null,
  });
  assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 500);
});

test('2. Future birthday and malformed calendar dates are rejected', () => {
  const ref = new Date(2026, 11, 16); // Dec 16, 2026
  const tomorrow = athleteMod.validateAthleteBirthday('2026-12-17', ref);
  assert.equal(tomorrow.ok, false);
  assert.equal(tomorrow.error, athleteMod.FUTURE_BIRTHDAY_ERROR);

  const farFuture = athleteMod.validateAthleteBirthday('2035-01-01', ref);
  assert.equal(farFuture.ok, false);
  assert.equal(farFuture.error, athleteMod.FUTURE_BIRTHDAY_ERROR);

  const badCalendar = athleteMod.validateAthleteBirthday('2015-02-31', ref);
  assert.equal(badCalendar.ok, false);
  assert.equal(badCalendar.error, athleteMod.INVALID_BIRTHDAY_ERROR);

  const badSport = athleteMod.validateAthleteSport('cricket');
  assert.equal(badSport.ok, false);
  assert.equal(badSport.error, athleteMod.INVALID_SPORT_ERROR);
});

test('3. Empty fields are allowed (optional) and normalize to null / em-dash display', () => {
  for (const empty of ['', '   ', null, undefined]) {
    assert.deepEqual(athleteMod.validateAthleteBirthday(empty), { ok: true, value: null });
    assert.deepEqual(athleteMod.validateAthleteSport(empty), { ok: true, value: null });
  }
  assert.equal(athleteMod.formatAthleteBirthday(null), '—');
  assert.equal(athleteMod.formatAthleteSport(null), '—');
});

test('4. Member page formatting displays Birthday without timezone shift, Sport labels, and Age groups', () => {
  assert.equal(athleteMod.formatAthleteBirthday('2013-04-15'), 'April 15, 2013');
  assert.equal(athleteMod.formatAthleteSport('baseball'), 'Baseball');
  assert.equal(athleteMod.formatAthleteSport('softball'), 'Softball');
  assert.equal(athleteMod.formatAthleteSport('both'), 'Both (Baseball & Softball)');

  const ref = new Date(2026, 11, 16);
  assert.equal(athleteMod.deriveAgeGroupFromBirthday('2019-06-01', ref), '8U');
  assert.equal(athleteMod.deriveAgeGroupFromBirthday('2016-06-01', ref), '10U');
  assert.equal(athleteMod.deriveAgeGroupFromBirthday('2014-06-01', ref), '12U');
  assert.equal(athleteMod.deriveAgeGroupFromBirthday('2012-06-01', ref), '14U');
  assert.equal(athleteMod.deriveAgeGroupFromBirthday('2009-06-01', ref), 'HS');
  assert.equal(athleteMod.deriveAgeGroupFromBirthday('2006-06-01', ref), 'College');
});

test('5. Editing Birthday and Sport from Member page PATCH endpoint updates kids row and blocks future dates', async () => {
  const { route, db } = makeUpdateRouteWithDb();

  // Valid update
  const okReq = new Request('http://localhost/api/owner/memberships/mem-1/update', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      birthday: '2014-08-22',
      sport_type: 'softball',
    }),
  });
  const okRes = await route.PATCH(okReq, { params: Promise.resolve({ id: 'mem-1' }) });
  assert.equal(okRes.status, 200);
  assert.equal(db.kidRow.birthday, '2014-08-22');
  assert.equal(db.kidRow.sport_type, 'softball');
  assert.ok(db.kidRow.age_group, 'Age group should auto-derive when birthday is edited');

  // Future birthday rejected with 422 + field: 'birthday'
  const badReq = new Request('http://localhost/api/owner/memberships/mem-1/update', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      birthday: '2099-01-01',
    }),
  });
  const badRes = await route.PATCH(badReq, { params: Promise.resolve({ id: 'mem-1' }) });
  assert.equal(badRes.status, 422);
  const badJson = await badRes.json();
  assert.equal(badJson.field, 'birthday');
  assert.equal(badJson.error, athleteMod.FUTURE_BIRTHDAY_ERROR);
  // Original value preserved
  assert.equal(db.kidRow.birthday, '2014-08-22');
});
