'use strict';

const test = require('node:test');
const ownerScope = require('./helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '../..');
const PORTAL_DIR = path.join(ROOT, 'portal');

function transpile(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
}

function loadTsWithMocks(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const cache = new Map();

  function resolveAlias(specifier, fromFile) {
    if (mocks[specifier]) return { mocked: true, value: mocks[specifier] };
    if (ownerScope[specifier]) return { mocked: true, value: ownerScope[specifier] };
    if (specifier.startsWith('@/')) {
      const base = path.join(PORTAL_DIR, specifier.slice(2));
      for (const ext of ['.ts', '.tsx', '.js', '.cjs', '']) {
        const candidate = base + ext;
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { mocked: false, file: candidate };
        }
      }
    }
    if (specifier.startsWith('.')) {
      const base = path.resolve(path.dirname(fromFile), specifier);
      for (const ext of ['.ts', '.tsx', '.js', '.cjs', '']) {
        const candidate = base + ext;
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { mocked: false, file: candidate };
        }
      }
    }
    return { mocked: true, value: require(specifier) };
  }

  function loadFile(filePath) {
    if (cache.has(filePath)) return cache.get(filePath);
    const mod = { exports: {} };
    cache.set(filePath, mod.exports);
    const localRequire = (spec) => {
      const res = resolveAlias(spec, filePath);
      if (res.mocked) return res.value;
      if (res.file.endsWith('.ts') || res.file.endsWith('.tsx')) {
        return loadFile(res.file);
      }
      return require(res.file);
    };
    const code = transpile(filePath);
    new Function('require', 'module', 'exports', code)(localRequire, mod, mod.exports);
    cache.set(filePath, mod.exports);
    return mod.exports;
  }

  return loadFile(fullPath);
}

const {
  calculateRenewalEndDate,
  addMonthsToIsoDate,
  addDaysToIsoDate,
} = loadTsWithMocks('portal/lib/owner/membershipLifecycle.ts');

const { summarizeAthleteMembership } = loadTsWithMocks('portal/lib/bookingEntitlement.ts');
const { buildMemberTimeline } = loadTsWithMocks('portal/lib/owner/member-timeline.ts', {
  '@/lib/billing/adjustments': { formatDisputeBadgeLabel: () => 'Dispute' },
});

// ── 1. Pure renewal date calculation tests ───────────────────────────────────

test('calculateRenewalEndDate extends from existing future end date so remaining days are preserved', () => {
  const res = calculateRenewalEndDate({
    currentExpiresAt: '2027-01-15T23:59:59.000Z',
    todayIso: '2026-12-20',
    durationMonths: 3,
  });
  assert.equal(res.ok, true);
  assert.equal(res.value.previousEndDate, '2027-01-15');
  assert.equal(res.value.baseDate, '2027-01-15');
  assert.equal(res.value.newEndDate, '2027-04-15');
  assert.equal(res.value.newExpiresAtIso, '2027-04-15T23:59:59.000Z');
  assert.equal(res.value.extendedFrom, 'current_end_date');
  assert.equal(res.value.addedDays, 90);
});

test('calculateRenewalEndDate clamps end-of-month dates cleanly', () => {
  assert.equal(addMonthsToIsoDate('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonthsToIsoDate('2028-01-31', 1), '2028-02-29');
  assert.equal(addDaysToIsoDate('2026-12-20', 30), '2027-01-19');
});

test('calculateRenewalEndDate extends from today when membership is expired or open-ended', () => {
  const expired = calculateRenewalEndDate({
    currentExpiresAt: '2026-11-30T23:59:59.000Z',
    todayIso: '2026-12-20',
    durationMonths: 1,
  });
  assert.equal(expired.ok, true);
  assert.equal(expired.value.previousEndDate, '2026-11-30');
  assert.equal(expired.value.baseDate, '2026-12-20');
  assert.equal(expired.value.newEndDate, '2027-01-20');
  assert.equal(expired.value.extendedFrom, 'today');

  const openEnded = calculateRenewalEndDate({
    currentExpiresAt: null,
    todayIso: '2026-12-20',
    durationMonths: 6,
  });
  assert.equal(openEnded.ok, true);
  assert.equal(openEnded.value.previousEndDate, null);
  assert.equal(openEnded.value.baseDate, '2026-12-20');
  assert.equal(openEnded.value.newEndDate, '2027-06-20');
  assert.equal(openEnded.value.extendedFrom, 'today');
});

test('calculateRenewalEndDate validates custom end date moves coverage forward', () => {
  const backwardEarly = calculateRenewalEndDate({
    currentExpiresAt: '2027-02-01T23:59:59.000Z',
    todayIso: '2026-12-20',
    customEndDate: '2027-02-01',
  });
  assert.equal(backwardEarly.ok, false);
  assert.match(backwardEarly.error, /after the current end date/i);

  const forwardEarly = calculateRenewalEndDate({
    currentExpiresAt: '2027-02-01T23:59:59.000Z',
    todayIso: '2026-12-20',
    customEndDate: '2027-03-15',
  });
  assert.equal(forwardEarly.ok, true);
  assert.equal(forwardEarly.value.newEndDate, '2027-03-15');
  assert.equal(forwardEarly.value.extendedFrom, 'current_end_date');

  const todayCustomWhenUnset = calculateRenewalEndDate({
    currentExpiresAt: null,
    todayIso: '2026-12-20',
    customEndDate: '2026-12-20',
  });
  assert.equal(todayCustomWhenUnset.ok, false);
  assert.match(todayCustomWhenUnset.error, /after today/i);

  const invalidCalendar = calculateRenewalEndDate({
    currentExpiresAt: null,
    todayIso: '2026-12-20',
    customEndDate: '2027-02-30',
  });
  assert.equal(invalidCalendar.ok, false);
});

// ── 2. Route handler integration tests (in-memory DB, zero Stripe calls) ─────

function makeNextResponseMock() {
  return {
    NextResponse: {
      json(body, init = {}) {
        return {
          status: init.status ?? 200,
          body,
          async json() { return body; },
        };
      },
    },
  };
}

function makeFakeDb(initialState) {
  const state = {
    memberships: initialState.memberships.map(m => ({ ...m })),
    payment_events: [],
    membership_admin_events: [],
  };

  function matchesFilters(row, filters) {
    return filters.every(([op, col, val]) => {
      if (op === 'eq') return row[col] === val;
      if (op === 'in') return val.includes(row[col]);
      return true;
    });
  }

  return {
    state,
    from(table) {
      let mode = 'select';
      let updatePayload = null;
      let insertPayload = null;
      const filters = [];

      const builder = {
        select() { return builder; },
        update(payload) { mode = 'update'; updatePayload = payload; return builder; },
        insert(payload) { mode = 'insert'; insertPayload = payload; return builder; },
        eq(col, val) { filters.push(['eq', col, val]); return builder; },
        in(col, vals) { filters.push(['in', col, vals]); return builder; },
        async maybeSingle() {
          const rows = state[table].filter(r => matchesFilters(r, filters));
          return { data: rows[0] ?? null, error: null };
        },
        async single() {
          if (mode === 'insert') {
            const row = { id: `${table}-${state[table].length + 1}`, created_at: new Date().toISOString(), ...insertPayload };
            state[table].push(row);
            return { data: row, error: null };
          }
          const rows = state[table].filter(r => matchesFilters(r, filters));
          return { data: rows[0] ?? null, error: rows[0] ? null : { message: 'Not found' } };
        },
        then(resolve, reject) {
          try {
            if (mode === 'update') {
              const matched = state[table].filter(r => matchesFilters(r, filters));
              for (const row of matched) Object.assign(row, updatePayload);
              resolve({ data: matched, error: null });
              return;
            }
            if (mode === 'insert') {
              const row = { id: `${table}-${state[table].length + 1}`, created_at: new Date().toISOString(), ...insertPayload };
              state[table].push(row);
              resolve({ data: [row], error: null });
              return;
            }
            const matched = state[table].filter(r => matchesFilters(r, filters));
            resolve({ data: matched, error: null });
          } catch (e) {
            reject(e);
          }
        },
      };
      return builder;
    },
  };
}

function loadRenewRoute({ authResult, db }) {
  return loadTsWithMocks('portal/app/api/owner/memberships/[id]/renew/route.ts', {
    'next/server': makeNextResponseMock(),
    '@/lib/supabase/requestAuth': {
      getRequestAuth: async () => authResult,
    },
    '@/lib/auth': {
      readAppRole: (session) => session?.app_role ?? null,
      readTenantId: (session) => session?.tenant_id ?? null,
    },
    '@/lib/supabase/serviceClient': {
      createServiceClient: () => db,
    },
    '@/lib/agent/ceiling': {
      AGENT_CEILING_HEADER: 'x-agent-ceiling',
      ceilingDenial: () => null,
    },
  });
}

function makeReq(body) {
  return {
    headers: { get: () => null },
    async json() { return body; },
  };
}

test('POST /api/owner/memberships/[id]/renew enforces auth, role, and tenant isolation', async () => {
  const db = makeFakeDb({
    memberships: [{
      id: 'mem-1',
      tenant_id: 'tenant-A',
      family_id: 'fam-1',
      kid_id: 'kid-1',
      plan_name: '4-Pack Lessons',
      plan_type: 'otc',
      status: 'active',
      expires_at: '2027-01-15T23:59:59.000Z',
      sessions_remaining: 2,
      sessions_total: 4,
      cancel_at: null,
      cancel_requested_at: null,
      cancel_effective_at: null,
    }],
  });

  // Unauthenticated -> 401
  const unauthRoute = loadRenewRoute({ authResult: { user: null, session: null }, db });
  const unauthRes = await unauthRoute.POST(makeReq({ duration_months: 1 }), { params: Promise.resolve({ id: 'mem-1' }) });
  assert.equal(unauthRes.status, 401);

  // Coach role -> 403
  const coachRoute = loadRenewRoute({
    authResult: { user: { id: 'u1', email: 'coach@test.com' }, session: { user: { id: 'u1' }, app_role: 'coach', tenant_id: 'tenant-A' } },
    db,
  });
  const coachRes = await coachRoute.POST(makeReq({ duration_months: 1 }), { params: Promise.resolve({ id: 'mem-1' }) });
  assert.equal(coachRes.status, 403);

  // Owner from another tenant -> 404
  const crossTenantRoute = loadRenewRoute({
    authResult: { user: { id: 'u2', email: 'other@test.com' }, session: { user: { id: 'u2' }, app_role: 'owner', tenant_id: 'tenant-B' } },
    db,
  });
  const crossRes = await crossTenantRoute.POST(makeReq({ duration_months: 1 }), { params: Promise.resolve({ id: 'mem-1' }) });
  assert.equal(crossRes.status, 404);
});

test('POST /api/owner/memberships/[id]/renew performs early renewal, clears pending cancellation, records audit event, and makes zero Stripe/network calls', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('Unexpected network/Stripe call during internal renewal');
  };

  try {
    const futureYear = new Date().getUTCFullYear() + 1;
    const initialExpires = `${futureYear}-03-10T23:59:59.000Z`;
    const db = makeFakeDb({
      memberships: [{
        id: 'mem-early',
        tenant_id: 'tenant-A',
        family_id: 'fam-1',
        kid_id: 'kid-1',
        plan_name: 'Unlimited EFT',
        plan_type: 'eft',
        status: 'active',
        expires_at: initialExpires,
        sessions_remaining: null,
        sessions_total: null,
        cancel_at: `${futureYear}-03-10T23:59:59.000Z`,
        cancel_requested_at: '2026-12-01T12:00:00.000Z',
        cancel_effective_at: `${futureYear}-03-10T23:59:59.000Z`,
      }],
    });

    const route = loadRenewRoute({
      authResult: {
        user: { id: 'owner-1', email: 'owner@facility.com' },
        session: { user: { id: 'owner-1' }, app_role: 'owner', tenant_id: 'tenant-A' },
      },
      db,
    });

    const res = await route.POST(
      makeReq({ duration_months: 3, note: 'Early renewal agreed at desk' }),
      { params: Promise.resolve({ id: 'mem-early' }) },
    );

    assert.equal(res.status, 200);
    assert.equal(fetchCalled, false, 'Internal renewal must make zero network/Stripe calls');
    assert.equal(res.body.ok, true);
    assert.equal(res.body.stripe_skipped, true);
    assert.equal(res.body.extended_from, 'current_end_date');
    assert.equal(res.body.new_end_date, `${futureYear}-06-10`);
    assert.equal(res.body.pending_cancellation_cleared, true);

    const updated = db.state.memberships[0];
    assert.equal(updated.expires_at, `${futureYear}-06-10T23:59:59.000Z`);
    assert.equal(updated.cancel_at, null);
    assert.equal(updated.cancel_requested_at, null);
    assert.equal(updated.cancel_effective_at, null);

    assert.equal(db.state.membership_admin_events.length, 1);
    const audit = db.state.membership_admin_events[0];
    assert.equal(audit.event_type, 'membership_renewed');
    assert.equal(audit.created_by, 'owner@facility.com');
    assert.match(audit.note, new RegExp(`March 10, ${futureYear}`));
    assert.match(audit.note, new RegExp(`June 10, ${futureYear}`));
    assert.match(audit.note, /cleared pending cancellation/i);
    assert.match(audit.note, /Early renewal agreed at desk/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/owner/memberships/[id]/renew restores booking entitlement on expired OTC pack, adds sessions, and records internal payment', async () => {
  const db = makeFakeDb({
    memberships: [{
      id: 'mem-otc',
      tenant_id: 'tenant-A',
      family_id: 'fam-1',
      kid_id: 'kid-1',
      plan_name: '4-Pack Lessons',
      plan_type: 'otc',
      status: 'active',
      expires_at: '2025-01-10T23:59:59.000Z',
      sessions_remaining: 0,
      sessions_total: 4,
      sessions_per_week: null,
      weekly_sessions_used: 0,
      weekly_period_start: null,
      pause_start: null,
      pause_end: null,
      cancel_at: null,
      cancel_requested_at: null,
      cancel_effective_at: null,
      started_at: '2024-10-01T00:00:00.000Z',
    }],
  });

  // Before renewal: expired & 0 credits -> NOT eligible to book
  const before = summarizeAthleteMembership([db.state.memberships[0]]);
  assert.equal(before.eligible, false);
  assert.equal(before.status, 'expired');

  const route = loadRenewRoute({
    authResult: {
      user: { id: 'admin-1', email: 'admin@facility.com' },
      session: { user: { id: 'admin-1' }, app_role: 'admin', tenant_id: 'tenant-A' },
    },
    db,
  });

  const res = await route.POST(
    makeReq({
      duration_months: 3,
      add_sessions: 4,
      payment_amount_cents: 24000,
      payment_method: 'cash',
      note: 'Paid cash at front desk',
    }),
    { params: Promise.resolve({ id: 'mem-otc' }) },
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.extended_from, 'today');
  assert.equal(res.body.sessions_added, 4);
  assert.equal(res.body.sessions_remaining, 4);
  assert.equal(res.body.sessions_total, 8);
  assert.equal(res.body.payment_recorded, true);

  // Payment event recorded internally
  assert.equal(db.state.payment_events.length, 1);
  assert.equal(db.state.payment_events[0].amount_cents, 24000);
  assert.equal(db.state.payment_events[0].payment_method, 'cash');
  assert.equal(db.state.payment_events[0].status, 'paid');

  // After renewal: booking entitlement is immediately restored!
  const after = summarizeAthleteMembership([db.state.memberships[0]]);
  assert.equal(after.eligible, true);
  assert.equal(after.status, 'active');
  assert.equal(after.sessionsRemaining, 4);
  assert.equal(after.sessionsTotal, 8);
});

test('POST /api/owner/memberships/[id]/renew supports paused memberships, rejects cancelled memberships, and rejects add_sessions on EFT', async () => {
  const db = makeFakeDb({
    memberships: [
      {
        id: 'mem-paused',
        tenant_id: 'tenant-A',
        family_id: 'fam-1',
        kid_id: 'kid-1',
        plan_name: 'Pro EFT',
        plan_type: 'eft',
        status: 'paused',
        expires_at: null,
        sessions_remaining: null,
        sessions_total: null,
        cancel_at: null,
        cancel_requested_at: null,
        cancel_effective_at: null,
      },
      {
        id: 'mem-cancelled',
        tenant_id: 'tenant-A',
        family_id: 'fam-1',
        kid_id: 'kid-2',
        plan_name: 'Pro EFT',
        plan_type: 'eft',
        status: 'cancelled',
        expires_at: null,
        sessions_remaining: null,
        sessions_total: null,
        cancel_at: null,
        cancel_requested_at: null,
        cancel_effective_at: null,
      },
    ],
  });

  const route = loadRenewRoute({
    authResult: {
      user: { id: 'owner-1', email: 'owner@facility.com' },
      session: { user: { id: 'owner-1' }, app_role: 'owner', tenant_id: 'tenant-A' },
    },
    db,
  });

  // Adding sessions to EFT -> 422
  const eftSessionsRes = await route.POST(
    makeReq({ duration_months: 1, add_sessions: 4 }),
    { params: Promise.resolve({ id: 'mem-paused' }) },
  );
  assert.equal(eftSessionsRes.status, 422);

  // Renewing paused EFT without add_sessions -> 200 and preserves paused status
  const pausedRes = await route.POST(
    makeReq({ duration_months: 2 }),
    { params: Promise.resolve({ id: 'mem-paused' }) },
  );
  assert.equal(pausedRes.status, 200);
  assert.equal(db.state.memberships[0].status, 'paused');
  assert.ok(db.state.memberships[0].expires_at);

  // Renewing cancelled membership -> 422
  const cancelledRes = await route.POST(
    makeReq({ duration_months: 1 }),
    { params: Promise.resolve({ id: 'mem-cancelled' }) },
  );
  assert.equal(cancelledRes.status, 422);
});

// ── 3. Timeline & UI wiring checks ───────────────────────────────────────────

test('buildMemberTimeline renders membership_renewed admin events cleanly', () => {
  const events = buildMemberTimeline({
    membership: { id: 'mem-1', planName: '4-Pack Lessons', status: 'active' },
    adminEvents: [{
      id: 'ae-1',
      eventType: 'membership_renewed',
      note: 'Renewed membership end date from January 15, 2027 to April 15, 2027',
      createdBy: 'owner@facility.com',
      createdAt: '2026-12-20T15:00:00.000Z',
    }],
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Membership renewed');
  assert.equal(events[0].status, 'active');
  assert.match(events[0].subtitle, /January 15, 2027 to April 15, 2027/);
});

test('MemberDetail query exposes expires_at and MemberDetailContent wires Renew Membership modal without Stripe', () => {
  const queriesSrc = fs.readFileSync(path.join(ROOT, 'portal/lib/supabase/ownerQueries.ts'), 'utf8');
  const getDetailIdx = queriesSrc.indexOf('export async function getMemberDetail(');
  assert.ok(getDetailIdx > 0);
  const detailFnSrc = queriesSrc.slice(getDetailIdx, getDetailIdx + 26000);
  assert.match(detailFnSrc, /\bexpires_at,/);
  assert.match(detailFnSrc, /expiresAt:\s*\(mem\.expires_at as string \| null\) \?\? null/);

  const uiSrc = fs.readFileSync(path.join(ROOT, 'portal/app/owner/members/[id]/MemberDetailContent.tsx'), 'utf8');
  assert.match(uiSrc, /Membership ends/);
  assert.match(uiSrc, /Renew Membership/);
  assert.match(uiSrc, /\/api\/owner\/memberships\/\$\{member\.id\}\/renew/);
  assert.match(uiSrc, /id="renew-custom-end-date"/);
  assert.match(uiSrc, /calculateRenewalEndDate/);

  const routeSrc = fs.readFileSync(path.join(ROOT, 'portal/app/api/owner/memberships/[id]/renew/route.ts'), 'utf8');
  assert.doesNotMatch(routeSrc, /api\.stripe\.com/);
  assert.doesNotMatch(routeSrc, /stripeRequest/);
});
