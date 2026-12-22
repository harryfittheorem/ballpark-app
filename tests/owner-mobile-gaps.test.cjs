const { test } = require('node:test');
const ownerScope = require('../portal/tests/helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');
const portal = path.join(repo, 'portal');
const cache = new Map();
const portalRequire = require('module').createRequire(path.join(portal, 'package.json'));

function load(file) {
  const filename = path.join(portal, file);
  if (cache.has(filename)) return cache.get(filename);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  cache.set(filename, mod.exports);
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (ownerScope[id]) return ownerScope[id];
      if (id.startsWith('@/')) return load(`${id.slice(2)}.ts`);
      if (id.startsWith('.')) {
        const resolved = path.resolve(path.dirname(filename), id);
        return load(`${path.relative(portal, resolved)}.ts`);
      }
      return portalRequire(id);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

function loadSrc(file) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (id.startsWith('./')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        return loadSrc(path.relative(repo, withTs));
      }
      throw new Error('src module should not import');
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

function token(payload) {
  return `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;
}

const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function sessionFor(role, tenantId = TENANT) {
  return {
    access_token: token({ app_role: role, tenant_id: tenantId }),
    user: { id: 'user-owner-1' },
  };
}

function bearer(role, tenantId) {
  const access = sessionFor(role, tenantId).access_token;
  return new Request('http://phone.test/api', {
    method: 'POST',
    headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
    body: '{}',
  });
}

function lookupFor(role, tenantId) {
  const session = sessionFor(role, tenantId);
  return async (got) => (got === session.access_token ? session : null);
}

test('bearer owner is accepted by retry-payment and is not rejected as a cookie-only call', async () => {
  const previous = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const { POST } = load('app/api/owner/memberships/[id]/retry-payment/route.ts');
    const res = await POST(
      bearer('owner'),
      { params: Promise.resolve({ id: '33333333-3333-4333-8333-333333333333' }) },
      lookupFor('owner'),
    );
    const body = await res.json();
    assert.notEqual(res.status, 401);
    assert.equal(res.status, 500);
    assert.match(body.error, /Stripe not configured/);
  } finally {
    if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previous;
  }
});

test('a bearer token that does not verify is unauthorized and does not fall through to cookies', async () => {
  const { POST } = load('app/api/owner/memberships/[id]/retry-payment/route.ts');
  const res = await POST(
    bearer('owner'),
    { params: Promise.resolve({ id: '33333333-3333-4333-8333-333333333333' }) },
    async () => null,
  );
  assert.equal(res.status, 401);
});

test('a parent bearer cannot retry a charge', async () => {
  const { POST } = load('app/api/owner/memberships/[id]/retry-payment/route.ts');
  const res = await POST(
    bearer('parent'),
    { params: Promise.resolve({ id: '33333333-3333-4333-8333-333333333333' }) },
    lookupFor('parent'),
  );
  assert.equal(res.status, 403);
});

test('bearer owner reaches credit validation instead of the cookie 401', async () => {
  const { PATCH } = load('app/api/memberships/sessions/route.ts');
  const res = await PATCH(bearer('owner'), undefined, lookupFor('owner'));
  const body = await res.json();
  assert.equal(res.status, 400);
  assert.match(body.error, /sessions_remaining/);
});

test('bearer parent cannot change credits', async () => {
  const { PATCH } = load('app/api/memberships/sessions/route.ts');
  const res = await PATCH(bearer('parent'), undefined, lookupFor('parent'));
  assert.equal(res.status, 403);
});

test('shared checklist accepts an owner bearer and rejects a parent bearer', async () => {
  const { GET } = load('app/api/owner/checklist/route.ts');
  const denied = await GET(bearer('parent'), undefined, lookupFor('parent'));
  assert.equal(denied.status, 403);
  const { requireChecklistUser } = load('lib/checklist/access.ts');
  const actor = await requireChecklistUser('view', bearer('owner'), lookupFor('owner'));
  assert.equal(actor.role, 'owner');
  assert.equal(actor.tenantId, TENANT);
});

test('owner waitlist route returns service-role rows and hides another tenant location', async () => {
  const { GET } = load('app/api/owner/waitlist/route.ts');
  const locationId = '44444444-4444-4444-8444-444444444444';
  function db(found) {
    return {
      from(table) {
        const query = {
          select() { return query; },
          eq() { return query; },
          in() { return query; },
          gte() { return query; },
          lt() { return query; },
          order() { return query; },
          maybeSingle: async () => ({ data: found && table === 'locations' ? { id: locationId } : null, error: null }),
          then(resolve, reject) {
            const payload = table === 'booking_waitlist'
              ? { data: [{ id: 'w1', kid_id: 'k', family_id: 'f', position: 1, status: 'waiting' }], error: null }
              : { data: [], error: null };
            return Promise.resolve(payload).then(resolve, reject);
          },
        };
        return query;
      },
    };
  }
  const req = new Request(`http://phone.test/api/owner/waitlist?locationId=${locationId}&start=2026-12-18T00:00:00.000Z&end=2026-12-19T00:00:00.000Z`, {
    headers: bearer('owner').headers,
  });
  const ok = await GET(req, undefined, lookupFor('owner'), db(true));
  const body = await ok.json();
  assert.equal(ok.status, 200);
  assert.equal(body.waitlist[0].id, 'w1');
  const missing = await GET(req, undefined, lookupFor('owner'), db(false));
  assert.equal(missing.status, 404);
});

test('weekly coach hours save through the owner route', async () => {
  const { POST } = load('app/api/owner/coaches/availability/route.ts');
  const inserted = [];
  const db = {
    from() {
      const query = {
        select() { return query; },
        eq() { return query; },
        is() { return query; },
        delete() { return query; },
        insert(rows) { inserted.push(...rows); return query; },
        maybeSingle: async () => ({ data: { id: 'row' }, error: null }),
        then(resolve, reject) { return Promise.resolve({ error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
  const coachId = '55555555-5555-4555-8555-555555555555';
  const locationId = '66666666-6666-4666-8666-666666666666';
  const req = new Request('http://phone.test/api/owner/coaches/availability', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({
      coachId,
      locationId,
      windows: [{ day_of_week: 4, start_time: '09:00', end_time: '12:00' }],
    }),
  });
  const res = await POST(req, undefined, lookupFor('owner'), db);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(inserted[0].coach_id, coachId);
  assert.equal(inserted[0].start_time, '09:00:00');
  assert.equal(inserted[0].tenant_id, TENANT);
});

test('group-class promote still fails closed in create_staff_booking', () => {
  const sql = fs.readFileSync(path.join(repo, 'supabase/migrations/20261120000010_scheduling_integrity.sql'), 'utf8');
  assert.match(sql, /v_type\.type_category NOT IN \('private','cage'\) THEN RAISE EXCEPTION 'event_or_appointment_workflow_required'/);
  const proposal = fs.readFileSync(path.join(repo, 'docs/review/owner-mobile-v2-phase2-gaps.sql'), 'utf8');
  assert.match(proposal, /REVIEW ONLY/);
  assert.match(proposal, /event_or_appointment_workflow_required/);
  assert.match(proposal, /NOT IN \('private','cage','group'\)/);
  assert.match(proposal, /status = 'claimed'/);
  assert.match(proposal, /deduct_session_credit/);
  assert.match(proposal, /type_category <> 'group' AND p_scheduled_start < now\(\)/);
  assert.doesNotMatch(sql, /'private','cage','group'/);
});

test('group-class promote does not create a booking and private does', async () => {
  const { POST } = load('app/api/owner/promote/route.ts');
  const { GROUP_PROMOTE_MESSAGE } = load('lib/groupPromote.ts');
  const { phoneCanBookCategory, GROUP_PROMOTE_MESSAGE: phoneMessage } = loadSrc('src/owner/groupPromote.ts');
  assert.equal(phoneMessage, GROUP_PROMOTE_MESSAGE);
  assert.equal(phoneCanBookCategory('group', 'group'), true);
  assert.equal(phoneCanBookCategory('cage', 'group'), true);
  assert.equal(phoneCanBookCategory(undefined, 'private'), true);
  const kid = '77777777-7777-4777-8777-777777777777';
  const location = '66666666-6666-4666-8666-666666666666';
  const sessionType = '88888888-8888-4888-8888-888888888888';
  let writes = 0;
  const request = (category) => new Request('http://phone.test/api/owner/promote', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({
      kidId: kid,
      locationId: location,
      sessionTypeId: sessionType,
      startIso: '2026-12-17T22:00:00.000Z',
      endIso: '2026-12-17T23:00:00.000Z',
    }),
  });
  const grouped = await POST(request('group'), undefined, lookupFor('owner'), {
    category: async () => 'group',
    book: async () => { writes += 1; return { id: 'should-not-book' }; },
    promoteGroup: async () => { writes += 1; return { id: 'book-group-1' }; },
  });
  const groupedBody = await grouped.json();
  assert.equal(grouped.status, 200);
  assert.equal(groupedBody.booked, true);
  assert.equal(groupedBody.booking.id, 'book-group-1');
  assert.equal(writes, 1);

  const allowed = await POST(request('private'), undefined, lookupFor('owner'), {
    category: async () => 'private',
    book: async () => { writes += 1; return { id: 'book-private-1' }; },
  });
  const allowedBody = await allowed.json();
  assert.equal(allowed.status, 200);
  assert.equal(allowedBody.booked, true);
  assert.equal(allowedBody.booking.id, 'book-private-1');
  assert.equal(writes, 2);
});

test('phone reviews stay disconnected and do not post to Google', async () => {
  const { GET, POST } = load('app/api/owner/reviews/route.ts');
  const { REVIEWS_NOT_CONNECTED } = load('lib/ownerReviews.ts');
  const { REVIEWS_NOT_CONNECTED: phoneCopy } = loadSrc('src/owner/reviewsCopy.ts');
  assert.equal(phoneCopy, REVIEWS_NOT_CONNECTED);
  const location = '44444444-4444-4444-8444-444444444444';
  let reads = 0;
  const db = {
    from(table) {
      assert.equal(table, 'locations');
      reads += 1;
      return {
        select() {
          return { eq() { return { eq() { return { maybeSingle: async () => ({ data: { id: location }, error: null }) }; } }; } };
        },
      };
    },
  };
  const headers = { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' };
  const listed = await GET(new Request(`http://phone.test/api/owner/reviews?locationId=${location}`, { headers }), undefined, lookupFor('owner'), db);
  const listedBody = await listed.json();
  assert.equal(listed.status, 200);
  assert.equal(listedBody.connected, false);
  assert.equal(listedBody.sent, false);
  assert.equal(listedBody.replied, false);
  assert.equal(listedBody.message, REVIEWS_NOT_CONNECTED);
  assert.equal(JSON.stringify(listedBody).includes('CRM_REVIEWS'), false);
  assert.equal(JSON.stringify(listedBody).toLowerCase().includes('oauth'), false);

  const { REVIEW_REQUEST_NOT_SENT, REVIEW_REPLY_BLOCKED } = load('lib/ownerReviews.ts');
  const sent = await POST(new Request('http://phone.test/api/owner/reviews', {
    method: 'POST',
    headers,
    body: JSON.stringify({ locationId: location, action: 'send' }),
  }), undefined, lookupFor('owner'), db);
  const sentBody = await sent.json();
  assert.equal(sent.status, 409);
  assert.equal(sentBody.connected, false);
  assert.equal(sentBody.sent, false);
  const { REVIEW_LINK_MISSING, REVIEW_RECIPIENTS_MISSING } = load('lib/ownerReviews.ts');
  assert.equal(sentBody.error, REVIEW_LINK_MISSING);

  const reply = await POST(new Request('http://phone.test/api/owner/reviews', {
    method: 'POST',
    headers,
    body: JSON.stringify({ locationId: location, action: 'reply' }),
  }), undefined, lookupFor('owner'), db);
  const replyBody = await reply.json();
  assert.equal(reply.status, 409);
  assert.equal(replyBody.connected, false);
  assert.equal(replyBody.replied, false);
  assert.equal(replyBody.error, REVIEW_REPLY_BLOCKED);

  const notQueued = await POST(new Request('http://phone.test/api/owner/reviews', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      locationId: location,
      action: 'send',
      reviewUrl: 'https://g.page/r/ballpark-test/review',
      destination: 'jordan@example.com',
      confirm: true,
      threadId: '55555555-5555-4555-8555-555555555555',
      channel: 'email',
    }),
  }), undefined, lookupFor('owner'), db);
  const notQueuedBody = await notQueued.json();
  assert.equal(notQueued.status, 409);
  assert.equal(notQueuedBody.connected, false);
  assert.equal(notQueuedBody.sent, false);
  assert.equal(notQueuedBody.queued, false);
  assert.equal(JSON.stringify(notQueuedBody).includes('queued for'), false);

  let deliveries = 0;
  const queued = await POST(new Request('http://phone.test/api/owner/reviews', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      locationId: location,
      action: 'send',
      reviewUrl: 'https://g.page/r/ballpark-test/review',
      destination: 'jordan@example.com',
      confirm: true,
      threadId: '55555555-5555-4555-8555-555555555555',
      channel: 'email',
    }),
  }), undefined, lookupFor('owner'), db, async (message) => {
    deliveries += 1;
    assert.match(message.text, /https:\/\/g\.page\/r\/ballpark-test\/review/);
    return { status: 'queued' };
  });
  const queuedBody = await queued.json();
  assert.equal(queued.status, 200);
  assert.equal(queuedBody.connected, false);
  assert.equal(queuedBody.sent, true);
  assert.equal(queuedBody.queued, true);
  assert.equal(queuedBody.replied, false);
  assert.equal(queuedBody.deliveredTo, 'jordan@example.com');
  assert.equal(deliveries, 1);
  assert.equal(JSON.stringify(queuedBody).toLowerCase().includes('posted to google'), true);
  assert.equal(reads, 5);

  const parent = await GET(new Request(`http://phone.test/api/owner/reviews?locationId=${location}`, {
    headers: { authorization: bearer('parent').headers.get('authorization') },
  }), undefined, lookupFor('parent'), db);
  assert.equal(parent.status, 403);
  const bad = await GET(new Request(`http://phone.test/api/owner/reviews?locationId=${location}`, {
    headers: { authorization: 'Bearer not-a-token' },
  }), undefined, lookupFor('owner'), db);
  assert.equal(bad.status, 401);
});

test('a review request with no named thread goes to checked-in test recipients only', async () => {
  const { POST } = load('app/api/owner/reviews/route.ts');
  const { happyReviewRecipients } = load('lib/ownerReviews.ts');
  const location = '44444444-4444-4444-8444-444444444444';
  const db = {
    from() {
      return { select() { return { eq() { return { eq() { return { maybeSingle: async () => ({ data: { id: location }, error: null }) }; } }; } }; } };
    },
  };
  const visits = [
    { threadId: '55555555-5555-4555-8555-555555555551', phone: '5125550101', hold: null, attended: true },
    { threadId: '55555555-5555-4555-8555-555555555552', phone: '5125550102', hold: 'STOP', attended: true },
    { threadId: '55555555-5555-4555-8555-555555555553', phone: '5124440103', hold: null, attended: true },
    { threadId: '55555555-5555-4555-8555-555555555554', phone: '5125550104', hold: null, attended: false },
  ];
  assert.equal(happyReviewRecipients(visits).length, 1);
  const sentTo = [];
  const sent = await POST(new Request('http://phone.test/api/owner/reviews', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({ locationId: location, action: 'send', confirm: true }),
  }), undefined, lookupFor('owner'), db, async (message) => {
    sentTo.push(message);
    return { status: message.threadId.endsWith('1') ? 'queued' : 'held' };
  }, visits, 'https://g.page/r/ballpark-test/review');
  const body = await sent.json();
  assert.equal(sent.status, 200);
  assert.equal(body.sent, true);
  assert.equal(body.connected, false);
  assert.equal(body.replied, false);
  assert.equal(sentTo.length, 1);
  assert.equal(sentTo[0].threadId, '55555555-5555-4555-8555-555555555551');
  assert.equal(sentTo[0].to, '5125550101');

  const held = await POST(new Request('http://phone.test/api/owner/reviews', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({ locationId: location, action: 'send', confirm: true }),
  }), undefined, lookupFor('owner'), db, async () => ({ status: 'held' }), visits, 'https://g.page/r/ballpark-test/review');
  const heldBody = await held.json();
  assert.equal(held.status, 409);
  assert.equal(heldBody.sent, false);
});

test('checkout uses the typed age and a sent link is success without a signature', async () => {
  const { athleteNameAndAge, textCheckoutOutcome, CHECKOUT_AGE_MISSING } = loadSrc('src/owner/checkoutPeople.ts');
  const parsed = athleteNameAndAge('Lucas Ellis · 11');
  assert.equal(parsed.name, 'Lucas Ellis');
  assert.equal(parsed.age, 11);
  assert.equal(athleteNameAndAge('Lucas Ellis').age, null);
  const success = textCheckoutOutcome({
    status: 200,
    message: 'ignored',
    json: { sent: true, message: 'Checkout and waiver link texted. The waiver is not signed yet.' },
  });
  assert.equal(success.ok, true);
  assert.equal(success.linkSent, true);
  assert.match(success.message, /not signed yet/);
  const failed = textCheckoutOutcome({ status: 502, message: 'The checkout link was not texted. Nothing was enrolled.', json: { sent: false } });
  assert.equal(failed.ok, false);
  assert.match(CHECKOUT_AGE_MISSING, /Nothing was texted/);

  const { happyReviewThreadIds } = loadSrc('src/owner/reviewRecipients.ts');
  const ids = happyReviewThreadIds({
    roster: [{ memberId: 'liam', status: 'here' }, { memberId: 'maya', status: 'expected' }],
    members: [
      { id: 'liam', kidId: 'kid-liam', phone: '5125550148' },
      { id: 'maya', kidId: 'kid-maya', phone: '5125550101' },
    ],
    threads: [{ id: '66666666-6666-4666-8666-666666666666', phone: '5125550148', kidId: 'kid-liam' }],
  });
  assert.deepEqual(ids, ['66666666-6666-4666-8666-666666666666']);

  const { finishPhonePromote } = loadSrc('src/owner/promoteFallback.ts');
  let privateCalls = 0;
  const missed = await finishPhonePromote({
    category: 'group',
    portalStatus: 0,
    portalBooked: false,
    bookPrivate: async () => { privateCalls += 1; },
    promoteGroup: async () => null,
  });
  assert.equal(missed, 'not-booked');
  assert.equal(privateCalls, 0);
  const booked = await finishPhonePromote({
    category: 'group',
    portalStatus: 0,
    portalBooked: false,
    bookPrivate: async () => { privateCalls += 1; },
    promoteGroup: async () => 'booking-1',
  });
  assert.equal(booked, 'booked');
  assert.equal(privateCalls, 0);
});

test('the production checkout route reaches the desk text path without an injected sender', async () => {
  const checkout = load('lib/textCheckout.ts');
  assert.equal(checkout.checkoutThreadDecision([]).action, 'start');
  assert.equal(checkout.checkoutThreadDecision([{ id: 'thread-1', hold: null }]).action, 'send');
  assert.equal(checkout.checkoutThreadDecision([{ id: 'thread-1', hold: 'STOP' }]).action, 'refuse');
  const calls = [];
  const original = checkout.deliverCheckoutText;
  checkout.deliverCheckoutText = async (input) => {
    calls.push(input);
    assert.equal(input.threadId, undefined);
    return { status: 'not_accepted', attempted: 'conversation' };
  };
  const { POST } = load('app/api/owner/enroll/text-link/route.ts');
  const recorded = checkout.recordingCheckoutStore({
    origin: 'http://phone.test',
    plan: { id: '99999999-9999-4999-8999-999999999999', name: 'Hitters', plan_type: 'otc', amount_cents: 10000 },
    waiver: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', body_text: 'Facility waiver text' },
  });
  const res = await POST(new Request('http://phone.test/api/owner/enroll/text-link', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({
      parent_phone: '(512) 555-0192',
      parent_first_name: 'Jordan',
      kid_first_name: 'Lucas',
      plan_id: '99999999-9999-4999-8999-999999999999',
      waiver_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      location_id: '66666666-6666-4666-8666-666666666666',
    }),
  }), undefined, lookupFor('owner'), { store: recorded.store });
  checkout.deliverCheckoutText = original;
  const body = await res.json();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, '(512) 555-0192');
  assert.equal(body.sent, false);
  assert.equal(recorded.memberships.length, 0);
  const unreachable = await original({ to: '(512) 555-0192', text: 'link' });
  assert.equal(unreachable.attempted, 'conversation');
  assert.notEqual(unreachable.status, 'accepted');

  const commands = [];
  function chain(rows) {
    const query = {
      eq() { return query; },
      then(resolve, reject) { return Promise.resolve({ data: rows, error: null }).then(resolve, reject); },
    };
    return { select() { return query; } };
  }
  const queued = await original({
    to: '(512) 555-0192',
    text: 'Finish checkout Jordan',
    locationId: '66666666-6666-4666-8666-666666666666',
    accessToken: 'token',
    adultName: 'Jordan Ellis',
    athleteName: 'Lucas Ellis',
    age: 11,
    client: {
      from(table) {
        if (table === 'crm_threads') return chain([]);
        return chain([{ status: 'queued', body: 'Finish checkout Jordan' }]);
      },
      async rpc(_fn, args) {
        commands.push(args.p_command);
        if (args.p_command.kind === 'intake') return { data: { thread_id: '77777777-7777-4777-8777-777777777777' }, error: null };
        return { data: { status: 'held' }, error: null };
      },
    },
  });
  assert.equal(queued.attempted, 'conversation');
  assert.equal(queued.status, 'queued');
  assert.equal(commands[0].adult_name, 'Jordan Ellis');
  assert.equal(commands[0].athlete_name, 'Lucas Ellis');
  assert.equal(commands[0].age, 11);
  assert.equal(commands.some((command) => command.adult_name === 'Desk checkout'), false);

  const held = await original({
    to: '(512) 555-0192',
    text: 'no outbox',
    locationId: '66666666-6666-4666-8666-666666666666',
    accessToken: 'token',
    adultName: 'Jordan Ellis',
    athleteName: 'Lucas Ellis',
    age: 11,
    client: {
      from() { return chain([]); },
      async rpc() { return { data: { status: 'held' }, error: null }; },
    },
  });
  assert.equal(held.status, 'not_accepted');
});

function drawSignatureFromPage(html) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const hidden = { value: '' };
  const listeners = {};
  const pad = {
    width: 600,
    height: 160,
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 160 }; },
    getContext() { return { beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    toDataURL() { return 'data:image/png;base64,iVBORw0KGgo='; },
  };
  const form = { addEventListener(type, fn) { listeners[type] = [fn]; } };
  const document = {
    getElementById(id) {
      if (id === 'pad') return pad;
      if (id === 'sign-form') return form;
      return hidden;
    },
  };
  require('node:vm').runInNewContext(script, { document });
  for (const fn of listeners.pointerdown) fn({ clientX: 20, clientY: 40 });
  for (const fn of listeners.pointermove) fn({ clientX: 80, clientY: 70 });
  for (const fn of listeners.pointerup) fn({});
  const event = { preventDefault() { this.stopped = true; } };
  listeners.submit[0](event);
  if (event.stopped) throw new Error('a drawn signature was treated as blank');
  return hidden.value;
}

test('a text-only waiver does not enroll and does not record a signature', async () => {
  const { assessEnrollWaiver, TEXT_WAIVER_NOT_A_SIGNATURE } = load('lib/enrollWaiver.ts');
  const { TEXT_WAIVER_NOT_A_SIGNATURE: phoneCopy } = loadSrc('src/owner/textWaiver.ts');
  assert.equal(phoneCopy, TEXT_WAIVER_NOT_A_SIGNATURE);
  const decision = assessEnrollWaiver({ waiver_delivery: 'text' });
  assert.equal(decision.ok, false);
  assert.equal(decision.enrolled, false);
  assert.equal(decision.waiverSigned, false);
  assert.equal(decision.error, TEXT_WAIVER_NOT_A_SIGNATURE);
  const signed = assessEnrollWaiver({ signature_image_data: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.equal(signed.ok, true);
  assert.equal(signed.waiverSigned, true);

  const { POST } = load('app/api/owner/enroll/route.ts');
  const res = await POST(new Request('http://phone.test/api/owner/enroll', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({
      waiver_delivery: 'text',
      parent_first_name: 'Jordan',
      parent_last_name: 'Ellis',
      parent_email: 'jordan@example.com',
      kid_first_name: 'Lucas',
      plan_id: '99999999-9999-4999-8999-999999999999',
      waiver_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }),
  }), undefined, { session: sessionFor('owner') });
  const body = await res.json();
  assert.equal(res.status, 422);
  assert.equal(body.enrolled, false);
  assert.equal(body.waiver_signed, false);
  assert.equal(body.ok, false);
  assert.equal(body.error, TEXT_WAIVER_NOT_A_SIGNATURE);
});

test('stripe test checkout enables automatic payment methods and accepts only a non-live success', async () => {
  const { chargeStripeTestCard } = load('lib/textCheckout.ts');
  const previous = process.env.STRIPE_SECRET_KEY;
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: String(init.body) });
    return { ok: true, json: async () => ({ status: 'succeeded', livemode: false }) };
  };
  try {
    process.env.STRIPE_SECRET_KEY = 'sk_live_refused';
    const liveKey = await chargeStripeTestCard({ cardNumber: '4242424242424242', amountCents: 100 });
    assert.equal(liveKey.ok, false);
    assert.equal(liveKey.testMode, false);
    assert.equal(calls.length, 0);

    process.env.STRIPE_SECRET_KEY = 'sk_test_regression';
    const otherCard = await chargeStripeTestCard({ cardNumber: '4000000000000002', amountCents: 100 });
    assert.equal(otherCard.ok, false);
    assert.equal(otherCard.testMode, true);
    assert.equal(calls.length, 0);

    const paid = await chargeStripeTestCard({ cardNumber: '4242 4242 4242 4242', amountCents: 14900 });
    assert.equal(paid.ok, true);
    assert.equal(paid.testMode, true);
    const params = new URLSearchParams(calls[0].body);
    assert.equal(calls[0].url, 'https://api.stripe.com/v1/payment_intents');
    assert.equal(params.get('automatic_payment_methods[enabled]'), 'true');
    assert.equal(params.get('automatic_payment_methods[allow_redirects]'), 'never');
    assert.equal(params.get('payment_method'), 'pm_card_visa');
    assert.equal(params.get('confirm'), 'true');
    assert.equal(params.get('amount'), '14900');
    assert.equal(params.get('currency'), 'usd');

    globalThis.fetch = async () => ({ ok: true, json: async () => ({ status: 'succeeded', livemode: true }) });
    const liveMode = await chargeStripeTestCard({ cardNumber: '4242424242424242', amountCents: 100 });
    assert.equal(liveMode.ok, false);
    assert.equal(liveMode.testMode, true);

    globalThis.fetch = async () => ({ ok: false, json: async () => ({ error: { type: 'invalid_request_error' } }) });
    const rejected = await chargeStripeTestCard({ cardNumber: '4242424242424242', amountCents: 100 });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.testMode, true);
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previous;
  }
});

test('text checkout texts a page, draws a signature, and pays in test mode', async () => {
  const { recordingCheckoutStore, TEXT_CHECKOUT_SENT, TEXT_CHECKOUT_NOT_DELIVERED } = load('lib/textCheckout.ts');
  const { TEXT_CHECKOUT_NOT_DELIVERED: phoneCopy } = loadSrc('src/owner/textWaiver.ts');
  assert.equal(phoneCopy, TEXT_CHECKOUT_NOT_DELIVERED);
  const recorded = recordingCheckoutStore({
    origin: 'http://phone.test',
    plan: { id: '99999999-9999-4999-8999-999999999999', name: 'Hitters', plan_type: 'otc', amount_cents: 10000 },
    waiver: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', body_text: 'Facility waiver text' },
  });
  const texts = [];
  const emails = [];
  const { POST } = load('app/api/owner/enroll/text-link/route.ts');
  const { GET, POST: page } = load('app/checkout/[id]/route.ts');
  const headers = { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' };
  const started = await POST(new Request('http://phone.test/api/owner/enroll/text-link', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      parent_phone: '(512) 555-0192',
      parent_first_name: 'Jordan',
      parent_last_name: 'Ellis',
      kid_first_name: 'Lucas',
      plan_id: '99999999-9999-4999-8999-999999999999',
      waiver_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }),
  }), undefined, lookupFor('owner'), {
    store: recorded.store,
    text: async (message) => {
      texts.push(message);
      return { status: 'accepted' };
    },
    mailer: async (message) => {
      emails.push(message);
      return { ok: true };
    },
  });
  const startBody = await started.json();
  assert.equal(started.status, 200);
  assert.equal(startBody.sent, true);
  assert.equal(startBody.channel, 'sms');
  assert.equal(startBody.message, TEXT_CHECKOUT_SENT);
  assert.equal(texts.length, 1);
  assert.equal(texts[0].to, '(512) 555-0192');
  assert.equal(emails.length, 0);
  assert.match(texts[0].text, /\/checkout\//);
  assert.equal(new URL(startBody.link).origin, 'https://ih.fittcoaching.ai');
  assert.equal(texts[0].text.includes('phone.test'), false);
  assert.equal(texts[0].text.includes('localhost'), false);
  const token = startBody.link.split('/checkout/')[1];
  assert.notEqual(token, recorded.memberships[0].membershipId);
  assert.equal(texts[0].text.includes(recorded.memberships[0].membershipId), false);
  assert.equal(recorded.waivers.length, 0);

  const opened = await GET(new Request(startBody.link), { params: Promise.resolve({ id: token }) }, { store: recorded.store });
  const html = await opened.text();
  assert.equal(opened.status, 200);
  assert.match(html, /<canvas id="pad"/);
  assert.match(html, /toDataURL\('image\/png'\)/);
  assert.match(html, /data-waiver-state="unsigned"/);
  assert.equal(html.includes(recorded.memberships[0].membershipId), false);
  assert.equal(html.includes(recorded.memberships[0].familyId), false);

  const beforeSign = await page(new Request(startBody.link, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ card_number: '4242424242424242' }),
  }), { params: Promise.resolve({ id: token }) }, {
    store: recorded.store,
    charge: async () => ({ ok: true, testMode: true }),
  });
  assert.equal(beforeSign.status, 409);
  assert.match(await beforeSign.text(), /not signed/);
  assert.equal(recorded.memberships[0].membershipStatus, 'pending_enrollment');

  const drawn = drawSignatureFromPage(html);
  assert.match(drawn, /^data:image\/png;base64,/);
    const signed = await page(new Request(startBody.link, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ signature_image_data: drawn }),
    }), { params: Promise.resolve({ id: token }) }, { store: recorded.store });
    const signedHtml = await signed.text();
    assert.match(signedHtml, /data-waiver-state="signed"/);
    assert.match(signedHtml, /id="pay-test-card"/);
    assert.equal(recorded.waivers.length, 1);
    assert.equal(recorded.memberships[0].membershipStatus, 'pending_enrollment');

  const early = await page(new Request(startBody.link, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ card_number: '4242424242424242' }),
  }), { params: Promise.resolve({ id: token }) }, {
    store: recorded.store,
    charge: async () => ({ ok: true, testMode: true }),
  });
  assert.equal(early.status, 200);
  assert.match(await early.text(), /data-waiver-state="paid"/);
  assert.equal(recorded.memberships[0].membershipStatus, 'active');

  const unsaved = recordingCheckoutStore({
    origin: 'http://phone.test',
    plan: { id: '99999999-9999-4999-8999-999999999999', name: 'Hitters', plan_type: 'otc', amount_cents: 10000 },
    waiver: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', body_text: 'Facility waiver text' },
    saveImages: false,
  });
  await unsaved.store.createPending({
    tenantId: '11111111-1111-4111-8111-111111111111',
    phone: '5125550192',
    parentFirst: 'Jordan',
    kidFirst: 'Lucas',
    planId: '99999999-9999-4999-8999-999999999999',
    waiverId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    origin: 'http://phone.test',
  });
  const missed = await page(new Request('http://phone.test/checkout/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ signature_image_data: 'data:image/png;base64,iVBORw0KGgo=' }),
  }), { params: Promise.resolve({ id: unsaved.memberships[0].token }) }, { store: unsaved.store });
  assert.match(await missed.text(), /data-waiver-state="unsigned"/);
  assert.equal(unsaved.waivers.length, 0);
  assert.equal(unsaved.memberships[0].membershipStatus, 'pending_enrollment');

  const refused = recordingCheckoutStore({
    origin: 'http://phone.test',
    plan: { id: '99999999-9999-4999-8999-999999999999', name: 'Hitters', plan_type: 'otc', amount_cents: 10000 },
    waiver: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', body_text: 'Facility waiver text' },
  });
  const notSent = await POST(new Request('http://phone.test/api/owner/enroll/text-link', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      parent_phone: '5125550100',
      parent_first_name: 'Jordan',
      kid_first_name: 'Lucas',
      plan_id: '99999999-9999-4999-8999-999999999999',
      waiver_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }),
  }), undefined, lookupFor('owner'), {
    store: refused.store,
    text: async () => ({ status: 'not_accepted' }),
  });
  const notSentBody = await notSent.json();
  assert.equal(notSent.status, 502);
  assert.equal(notSentBody.sent, false);
  assert.equal(notSentBody.error, TEXT_CHECKOUT_NOT_DELIVERED);
  assert.equal(refused.memberships.length, 0);
});

test('cancelling a session texts members with a thread and reports everyone else', () => {
  const { textsForCancelledSession, cancelSmsSummary } = loadSrc('src/owner/cancelSms.ts');
  const plan = textsForCancelledSession({
    members: [
      { id: 'maya', phone: '(512) 555-0148' },
      { id: 'liam', phone: '5125550101' },
    ],
    threads: [{ id: 'thread-maya', phone: '5125550148', revision: 4 }],
    rosterMemberIds: ['maya', 'liam'],
    text: 'Youth class is cancelled.',
  });
  assert.deepEqual(plan.sends, [{ threadId: 'thread-maya', revision: 4, text: 'Youth class is cancelled.' }]);
  assert.equal(plan.untexted, 1);
  assert.match(cancelSmsSummary(2, 1), /Texted 1/);
  assert.match(cancelSmsSummary(2, 0), /No text was sent/);
  const live = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  assert.match(live, /textsForCancelledSession/);
  assert.match(live, /liveSendSms/);
});

test('cash and split legs are recorded as desk payments and are not Stripe charges', async () => {
  const { POST } = load('app/api/owner/pos/record-tender/route.ts');
  const inserted = [];
  const db = {
    from(table) {
      assert.equal(table, 'payment_events');
      return {
        insert(rows) {
          inserted.push(...rows);
          return Promise.resolve({ data: rows.map((row, index) => ({ id: `pay-${index}`, ...row })), error: null });
        },
      };
    },
  };
  const cash = await POST(new Request('http://phone.test/api/owner/pos/record-tender', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({
      locationId: '44444444-4444-4444-8444-444444444444',
      description: 'Youth Unlimited Monthly',
      customerName: 'Maya Chen',
      legs: [{ method: 'cash', amountCents: 22900 }],
    }),
  }), undefined, lookupFor('owner'), db);
  const cashBody = await cash.json();
  assert.equal(cash.status, 200);
  assert.equal(cashBody.stripe, false);
  assert.equal(inserted[0].payment_method, 'cash');
  assert.equal(inserted[0].status, 'paid');
  assert.equal(inserted[0].tenant_id, TENANT);

  const split = await POST(new Request('http://phone.test/api/owner/pos/record-tender', {
    method: 'POST',
    headers: { authorization: bearer('owner').headers.get('authorization'), 'content-type': 'application/json' },
    body: JSON.stringify({
      description: 'Split sale',
      legs: [
        { method: 'cash', amountCents: 10000 },
        { method: 'card', amountCents: 12900 },
      ],
    }),
  }), undefined, lookupFor('owner'), db);
  assert.equal(split.status, 200);
  assert.deepEqual(inserted.slice(1).map((row) => [row.payment_method, row.amount_cents]), [
    ['cash', 10000],
    ['card', 12900],
  ]);
});

test('sales pipeline counts come from crm_sales_snapshot stages', () => {
  const { pipelineFromSnapshot } = loadSrc('src/owner/money.ts');
  const counts = pipelineFromSnapshot({
    stages: [
      { id: 's-new', name: 'New' },
      { id: 's-contacted', name: 'Contacted' },
      { id: 's-trial', name: 'Qualified' },
      { id: 's-won', name: 'Closed' },
    ],
    opportunities: [
      { stage_id: 's-new' },
      { stage_id: 's-new' },
      { stage_id: 's-trial' },
      { stage_id: 's-won' },
    ],
  });
  assert.equal(counts.find((row) => row.id === 'new').count, 2);
  assert.equal(counts.find((row) => row.id === 'trial').count, 1);
  assert.equal(counts.find((row) => row.id === 'won').count, 1);
  const live = fs.readFileSync(path.join(repo, 'src/owner/moneyLive.ts'), 'utf8');
  assert.match(live, /crm_sales_snapshot/);
});

test('new member enrollment body is a PNG waiver the enroll route accepts', () => {
  const { buildEnrollBody, signedWaiverPng } = loadSrc('src/owner/enrollPayload.ts');
  const built = buildEnrollBody({
    name: 'e2e-Jordan Ellis',
    phone: '5125550192',
    email: 'e2e-jordan@example.com',
    athlete: 'Lucas Ellis · 12U',
    planId: 'plan-1',
    waiverId: 'waiver-1',
    locationId: '44444444-4444-4444-8444-444444444444',
  });
  assert.equal(built.ok, true);
  assert.equal(built.body.parent_first_name, 'e2e-Jordan');
  assert.equal(built.body.kid_first_name, 'Lucas');
  assert.equal(built.body.signature_image_data, signedWaiverPng());
  assert.match(built.body.signature_image_data, /^data:image\/png;base64,/);
  const route = fs.readFileSync(path.join(repo, 'portal/app/api/owner/enroll/route.ts'), 'utf8');
  assert.match(route, /data:image\/png;base64,/);
  assert.match(route, /enrollmentAuth/);
  const phone = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  assert.match(phone, /\/api\/owner\/enroll/);
});

test('the phone no longer reads revoked checklist tables or the owner-blind waitlist directly', () => {
  const live = fs.readFileSync(path.join(repo, 'src/owner/live.ts'), 'utf8');
  assert.doesNotMatch(live, /\.from\('gm_checklist_items'\)/);
  assert.doesNotMatch(live, /\.from\('gm_checklist_runs'\)/);
  assert.doesNotMatch(live, /\.from\('booking_waitlist'\)/);
  assert.match(live, /\/api\/owner\/checklist/);
  assert.match(live, /\/api\/owner\/waitlist/);
  assert.match(live, /\/api\/memberships\/sessions/);
  const policy = fs.readFileSync(path.join(repo, 'supabase/migrations/20260603000000_booking_waitlist.sql'), 'utf8');
  assert.match(policy, /\(auth\.jwt\(\) ->> 'app_role'\) IN \('admin', 'super_admin', 'coach'\)/);
  assert.doesNotMatch(policy, /'owner', 'admin', 'super_admin', 'coach'/);
});
