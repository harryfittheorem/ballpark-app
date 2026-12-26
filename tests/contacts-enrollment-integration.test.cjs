const test = require('node:test');
const ownerScope = require('../portal/tests/helpers/owner-scope-passthrough.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ts = require('../portal/node_modules/typescript');

const tenant = '11111111-1111-4111-8111-111111111111';
const otherTenant = '99999999-9999-4999-8999-999999999999';
const locationId = '22222222-2222-4222-8222-222222222222';
const otherLocationId = '33333333-3333-4333-8333-333333333333';
const waiverId = '44444444-4444-4444-8444-444444444444';
const staffUserId = '55555555-5555-4555-8555-555555555555';
const PNG_SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
process.env.STRIPE_SECRET_KEY = 'sk_test_contacts_enroll';

const db = {
  tenants: [],
  locations: [],
  waivers: [],
  families: [],
  kids: [],
  family_waivers: [],
  memberships: [],
  payment_events: [],
  crm_threads: [],
  crm_contact_workspace_events: [],
};

let users = [];
let intents = [];
let customers = [];
let stripeCalls = [];

function reset() {
  db.tenants = [{ id: tenant, slug: 'ballpark', name: 'Ballpark Academy' }];
  db.locations = [
    {
      id: locationId,
      tenant_id: tenant,
      name: 'Clearwater',
      email: 'clearwater@ballpark.test',
      stripe_account_id: 'acct_clearwater',
      stripe_onboarding_status: 'connected',
    },
    {
      id: otherLocationId,
      tenant_id: otherTenant,
      name: 'Other Facility',
      email: 'other@other.test',
      stripe_account_id: 'acct_other',
      stripe_onboarding_status: 'connected',
    },
  ];
  db.waivers = [
    { id: waiverId, tenant_id: tenant, version: 1, effective_date: '2026-01-01', body_text: 'Liability waiver text', is_active: true },
  ];
  db.families = [];
  db.kids = [];
  db.family_waivers = [];
  db.memberships = [];
  db.payment_events = [];
  db.crm_threads = [];
  db.crm_contact_workspace_events = [];
  users = [];
  intents = [];
  customers = [];
  stripeCalls = [];
}

function hydrateRelations(row, table, selection) {
  const out = { ...row };
  if (table === 'families' && selection) {
    if (selection.includes('kids(')) {
      out.kids = db.kids.filter((k) => k.family_id === row.id);
    }
    if (selection.includes('memberships(')) {
      out.memberships = db.memberships.filter((m) => m.family_id === row.id);
    }
  }
  return out;
}

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.mode = 'select';
    this.selection = '*';
    this.value = null;
    this.one = false;
    this.max = null;
  }
  select(s) { this.selection = s || '*'; return this; }
  eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
  neq(c, v) { this.filters.push((r) => r[c] !== v); return this; }
  is(c, v) { this.filters.push((r) => (v === null ? r[c] === null || r[c] === undefined : r[c] === v)); return this; }
  order() { return this; }
  limit(n) { this.max = n; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  insert(v) { this.mode = 'insert'; this.value = v; return this; }
  update(v) { this.mode = 'update'; this.value = v; return this; }
  then(resolve, reject) { return this.run().then(resolve, reject); }
  async run() {
    const list = db[this.table];
    if (!list) return { data: this.one ? null : [], error: null };
    if (this.mode === 'insert') {
      const items = (Array.isArray(this.value) ? this.value : [this.value]).map((v) => ({
        id: v.id || randomUUID(),
        created_at: new Date().toISOString(),
        ...v,
      }));
      list.push(...items);
      return { data: this.one ? items[0] : items, error: null };
    }
    let rows = list.filter((r) => this.filters.every((fn) => fn(r)));
    if (this.mode === 'update') {
      rows.forEach((r) => Object.assign(r, this.value));
    }
    if (this.max) rows = rows.slice(0, this.max);
    const hydrated = rows.map((r) => hydrateRelations(r, this.table, this.selection));
    return { data: this.one ? (hydrated[0] ?? null) : hydrated, error: null };
  }
}

const serviceClient = {
  from: (table) => new Query(table),
  auth: {
    admin: {
      getUserById: async (id) => ({ data: { user: users.find((u) => u.id === id) ?? null } }),
    },
  },
};

function makeToken(claims) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.sig`;
}

const staffSession = {
  access_token: makeToken({ app_role: 'owner', tenant_id: tenant }),
  user: { id: staffUserId, app_metadata: { app_role: 'owner', tenant_id: tenant } },
};

class NextRequest extends Request {
  constructor(url, init) {
    super(url, init);
    this.nextUrl = new URL(url);
  }
}
const NextResponse = {
  json: (body, init) => Response.json(body, init),
};

const modules = {};
function loadPortalTs(relPath) {
  const full = path.join(process.cwd(), 'portal', relPath);
  if (modules[full]) return modules[full];
  const source = fs.readFileSync(full, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  modules[full] = mod.exports;
  const req = (spec) => {
    if (ownerScope[spec]) return ownerScope[spec];
    if (spec === 'next/server') return { NextRequest, NextResponse };
    if (spec === '@/lib/supabase/serviceClient') return { createServiceClient: () => serviceClient };
    if (spec === '@/lib/supabase/server') {
      return {
        createClient: async () => ({
          from: (t) => new Query(t),
          auth: {
            getSession: async () => ({ data: { session: staffSession } }),
            getUser: async () => ({ data: { user: staffSession.user }, error: null }),
          },
        }),
      };
    }
    if (spec === '@/lib/stripe/billingSafety') {
      return {
        billingSafetyEnabled: () => false,
        agreement: async () => { throw new Error('unused'); },
        checked: async () => { throw new Error('unused'); },
        provider: () => { throw new Error('unused'); },
        ready: async () => { throw new Error('unused'); },
        durableCreate: async () => { throw new Error('unused'); },
        ensureCustomer: async () => { throw new Error('unused'); },
        recordCollection: async () => { throw new Error('unused'); },
      };
    }
    if (spec === '@/lib/email' || spec === '@/lib/emailSender') {
      return {
        buildEmailSender: () => ({ from: 'noreply@ballpark.test' }),
        sendResendEmail: async () => ({ ok: true }),
        resolveEmailBranding: async (_sb, opts = {}) => ({
          theme: 'light',
          businessName: opts.businessNameOverride || opts.fallbackBusinessName || 'Clubhouse',
          logoUrl: null,
          locationName: null,
          replyToEmail: opts.replyToEmailOverride || null,
        }),
        renderEmailLayout: (opts = {}) => `<html><body><h1>${opts.heading || ''}</h1>${opts.cta ? `<a href="${opts.cta.url}">${opts.cta.label}</a>` : ''}</body></html>`,
        escapeEmailHtml: (s) => String(s),
        getEmailPalette: () => ({ accent: '#8a5f14', text: '#181614', textMuted: '#524e4a', textSubtle: '#57534e', border: '#ddd9ce' }),
      };
    }
    if (spec.startsWith('@/')) {
      const target = spec.slice(2);
      const candidates = [target + '.ts', target + '.tsx', path.join(target, 'index.ts')];
      for (const c of candidates) {
        if (fs.existsSync(path.join(process.cwd(), 'portal', c))) return loadPortalTs(c);
      }
    }
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const resolved = path.relative(path.join(process.cwd(), 'portal'), path.resolve(path.dirname(full), spec));
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        if (fs.existsSync(path.join(process.cwd(), 'portal', resolved + ext))) return loadPortalTs(resolved + ext);
      }
    }
    return require(spec);
  };
  new Function('require', 'module', 'exports', transpiled)(req, mod, mod.exports);
  modules[full] = mod.exports;
  return mod.exports;
}

const origFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  const s = String(url);
  if (s.startsWith('https://supabase.test/auth/v1/admin/users')) {
    if ((init.method || 'GET') === 'POST') {
      const body = JSON.parse(init.body);
      const user = { id: body.id || randomUUID(), email: body.email, app_metadata: body.app_metadata || {} };
      users.push(user);
      return Response.json(user);
    }
    const filter = new URL(s).searchParams.get('filter')?.toLowerCase();
    return Response.json({ users: filter ? users.filter((u) => u.email.toLowerCase() === filter) : users });
  }
  if (s.startsWith('https://supabase.test/storage/v1/object/waiver-signatures/')) {
    return Response.json({ Key: 'sig.png' });
  }
  if (s.startsWith('https://supabase.test/auth/v1/admin/generate_link')) {
    return Response.json({ action_link: 'https://portal.test/reset', hashed_token: 'tok' });
  }
  if (s === 'https://api.stripe.com/v1/payment_intents') {
    const p = new URLSearchParams(init.body);
    const intent = {
      id: `pi_${intents.length + 1}`,
      client_secret: `pi_${intents.length + 1}_secret`,
      amount: Number(p.get('amount')),
      status: 'succeeded',
      metadata: {
        tenant_id: p.get('metadata[tenant_id]'),
        family_id: p.get('metadata[family_id]'),
        membership_id: p.get('metadata[membership_id]'),
      },
      payment_method: { id: 'pm_card_4242', card: { last4: '4242', brand: 'visa', exp_month: 12, exp_year: 2029 } },
    };
    intents.push(intent);
    stripeCalls.push({ kind: 'POST /v1/payment_intents', amount: intent.amount });
    return Response.json(intent);
  }
  if (s.startsWith('https://api.stripe.com/v1/payment_intents/')) {
    const id = s.split('/payment_intents/')[1].split('?')[0];
    const intent = intents.find((i) => i.id === id);
    return Response.json(intent || { error: { message: 'not found' } }, { status: intent ? 200 : 404 });
  }
  if (s === 'https://api.stripe.com/v1/customers') {
    const cust = { id: `cus_${customers.length + 1}` };
    customers.push(cust);
    stripeCalls.push({ kind: 'POST /v1/customers' });
    return Response.json(cust);
  }
  if (s.includes('/payment_methods/') && s.endsWith('/attach')) {
    return Response.json({ id: 'pm_card_4242' });
  }
  if (s.startsWith('https://api.stripe.com/v1/customers/')) {
    return Response.json({ id: s.split('/customers/')[1] });
  }
  return origFetch(url, init);
};

function postJson(url, body) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test.beforeEach(reset);

test('Scenarios 1, 11: Partial search by name, email, and phone across leads & customers; empty query does not dump DB; enforces location auth', async () => {
  const leadId = randomUUID();
  const famId = randomUUID();
  const kid1Id = randomUUID();
  const kid2Id = randomUUID();
  db.crm_threads.push({
    id: leadId,
    tenant_id: tenant,
    location_id: locationId,
    family_id: null,
    kid_id: null,
    phone: '+15552345678',
    data: { parent: 'Carlos Martinez', email: 'carlos@email.com', source: 'Meta Lead Ad', owner: 'Sales Rep A' },
  });
  db.families.push({
    id: famId,
    tenant_id: tenant,
    parent_user_id: randomUUID(),
    parent_first_name: 'Elena',
    parent_last_name: 'Gomez',
    parent_email: 'elena@example.com',
    parent_phone: '555-888-9999',
    primary_location_id: locationId,
  });
  db.kids.push(
    { id: kid1Id, family_id: famId, first_name: 'Lucas', last_name: 'Gomez', age_group: '12U', birthday: null, sport_type: 'baseball' },
    { id: kid2Id, family_id: famId, first_name: 'Sofia', last_name: 'Gomez', age_group: '10U', birthday: null, sport_type: 'softball' },
  );
  db.memberships.push({
    id: randomUUID(),
    tenant_id: tenant,
    family_id: famId,
    kid_id: kid1Id,
    plan_name: '4 Lessons Membership',
    plan_type: 'eft',
    status: 'active',
    amount_cents: 35000,
    stripe_subscription_id: 'sub_elena_1',
    cancel_at_period_end: false,
  });

  const { GET: contactsGet } = loadPortalTs('app/api/owner/enroll/contacts/route.ts');

  // Empty query never dumps DB
  const emptyRes = await (await contactsGet(new NextRequest(`https://portal.test/api/owner/enroll/contacts?location_id=${locationId}`))).json();
  assert.equal(emptyRes.contacts.length, 0);

  // Unauthorized foreign location rejected with 403
  const forbidden = await contactsGet(new NextRequest(`https://portal.test/api/owner/enroll/contacts?q=carlos&location_id=${otherLocationId}`));
  assert.equal(forbidden.status, 403);

  // Partial name match for lead
  const byName = await (await contactsGet(new NextRequest(`https://portal.test/api/owner/enroll/contacts?q=carl&location_id=${locationId}`))).json();
  assert.equal(byName.contacts.length, 1);
  assert.equal(byName.contacts[0].contact_id, `thread:${leadId}`);
  assert.equal(byName.contacts[0].status_label, 'Lead');

  // Partial email match
  const byEmail = await (await contactsGet(new NextRequest(`https://portal.test/api/owner/enroll/contacts?q=elena@ex&location_id=${locationId}`))).json();
  assert.equal(byEmail.contacts.length, 1);
  assert.equal(byEmail.contacts[0].contact_id, `family:${famId}`);
  assert.equal(byEmail.contacts[0].status_label, 'Autopay member');
  assert.equal(byEmail.contacts[0].athletes.length, 2);

  // Partial phone match (normalized digits)
  const byPhone = await (await contactsGet(new NextRequest(`https://portal.test/api/owner/enroll/contacts?q=234-5678&location_id=${locationId}`))).json();
  assert.equal(byPhone.contacts.length, 1);
  assert.equal(byPhone.contacts[0].contact_id, `thread:${leadId}`);
});

test('Scenarios 2, 5, 8: Lead -> Enrollment -> Paying Customer preserves lead metadata and only converts AFTER payment succeeds', async () => {
  const leadId = randomUUID();
  db.crm_threads.push({
    id: leadId,
    tenant_id: tenant,
    location_id: locationId,
    family_id: null,
    kid_id: null,
    phone: '+15551112222',
    data: { parent: 'Carlos Martinez', email: 'carlos@email.com', source: 'Walk-in', owner: 'Coach Sam', events: [{ body: 'Asked about lessons' }] },
  });

  const { GET: contactsGet } = loadPortalTs('app/api/owner/enroll/contacts/route.ts');
  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  // Direct lookup from Contacts "Enroll Contact" button
  const lookup = await (await contactsGet(new NextRequest(`https://portal.test/api/owner/enroll/contacts?contact_id=thread:${leadId}&location_id=${locationId}`))).json();
  assert.equal(lookup.contact.contact_id, `thread:${leadId}`);
  assert.equal(lookup.contact.first_name, 'Carlos');
  assert.equal(lookup.contact.last_name, 'Martinez');
  assert.equal(lookup.contact.athletes.length, 0);

  // Step 4 -> 5: create pending enrollment with new athlete
  const enrolled = await (await enroll(postJson('https://portal.test/api/owner/enroll', {
    parent_first_name: 'Carlos',
    parent_last_name: 'Martinez',
    parent_email: 'carlos@email.com',
    parent_phone: '+15551112222',
    kid_first_name: 'Jake',
    kid_last_name: 'Martinez',
    offering_type: 'package',
    offering_id: 'package_4_lessons',
    reuse_existing_customer: true,
    crm_contact_id: `thread:${leadId}`,
    waiver_id: waiverId,
    signature_image_data: PNG_SIG,
    location_id: locationId,
  }))).json();

  assert.equal(enrolled.ok, true);
  assert.equal(enrolled.crm_contact_id, `thread:${leadId}`);

  // BEFORE payment completes: lead must STILL be unconverted (family_id === null)!
  assert.equal(db.crm_threads[0].family_id, null);
  assert.equal(db.crm_contact_workspace_events.length, 0);

  // Simulate failed payment: lead must STILL remain unconverted!
  await setupIntent(postJson('https://portal.test/api/owner/enroll/setup-intent', { membership_id: enrolled.membership_id }));
  intents[0].status = 'requires_payment_method';
  const failedAttach = await attachPayment(postJson('https://portal.test/api/owner/enroll/attach-payment', {
    family_id: enrolled.family_id,
    membership_id: enrolled.membership_id,
    stripe_intent_id: intents[0].id,
    intent_type: 'payment',
    crm_contact_id: `thread:${leadId}`,
  }));
  assert.equal(failedAttach.status, 422);
  assert.equal(db.crm_threads[0].family_id, null);
  assert.equal(db.crm_contact_workspace_events.length, 0);

  // Payment succeeds: NOW link lead -> family, preserve source/owner/events, record workspace event!
  intents[0].status = 'succeeded';
  const okAttach = await attachPayment(postJson('https://portal.test/api/owner/enroll/attach-payment', {
    family_id: enrolled.family_id,
    membership_id: enrolled.membership_id,
    stripe_intent_id: intents[0].id,
    intent_type: 'payment',
    crm_contact_id: `thread:${leadId}`,
  }));
  assert.equal(okAttach.status, 200);
  assert.equal(db.crm_threads[0].family_id, enrolled.family_id);
  assert.equal(db.crm_threads[0].kid_id, enrolled.kid_id);
  assert.equal(db.crm_threads[0].data.source, 'Walk-in');
  assert.equal(db.crm_threads[0].data.owner, 'Coach Sam');
  assert.equal(db.crm_threads[0].data.events.length, 1);
  assert.equal(db.crm_contact_workspace_events.length, 1);
  assert.equal(db.crm_contact_workspace_events[0].kind, 'enrollment_completed');
});

test('Scenarios 3, 4, 6, 7: Existing paying customer reuses family & linked athlete, can add new athlete, and preserves active subscription & saved card', async () => {
  const famId = randomUUID();
  const kid1Id = randomUUID();
  const kid2Id = randomUUID();
  db.families.push({
    id: famId,
    tenant_id: tenant,
    parent_user_id: randomUUID(),
    parent_first_name: 'Maria',
    parent_last_name: 'Lopez',
    parent_email: 'maria@example.com',
    parent_phone: '555-333-4444',
    primary_location_id: locationId,
    stripe_connected_customer_id: 'cus_maria_existing',
    card_last4: '9876',
    card_brand: 'amex',
  });
  db.kids.push(
    { id: kid1Id, family_id: famId, first_name: 'Mateo', last_name: 'Lopez', age_group: '12U', birthday: null, sport_type: 'baseball' },
    { id: kid2Id, family_id: famId, first_name: 'Camila', last_name: 'Lopez', age_group: '10U', birthday: null, sport_type: 'softball' },
  );
  db.memberships.push({
    id: randomUUID(),
    tenant_id: tenant,
    family_id: famId,
    kid_id: kid1Id,
    plan_name: '4 Lessons Membership',
    plan_type: 'eft',
    status: 'active',
    amount_cents: 35000,
    stripe_subscription_id: 'sub_maria_active',
  });

  const { POST: enroll } = loadPortalTs('app/api/owner/enroll/route.ts');
  const { POST: setupIntent } = loadPortalTs('app/api/owner/enroll/setup-intent/route.ts');
  const { POST: attachPayment } = loadPortalTs('app/api/owner/enroll/attach-payment/route.ts');

  // 1) Purchase Cage Rental for existing linked athlete #2 (Camila) -> reuses family & kid2 without duplicating
  const res1 = await (await enroll(postJson('https://portal.test/api/owner/enroll', {
    parent_first_name: 'Maria',
    parent_last_name: 'Lopez',
    parent_email: 'maria@example.com',
    kid_first_name: 'Camila',
    kid_last_name: 'Lopez',
    offering_type: 'cage_rental',
    offering_id: 'cage_rental_individual_30',
    reuse_existing_customer: true,
    crm_contact_id: `family:${famId}`,
    existing_family_id: famId,
    existing_kid_id: kid2Id,
    waiver_id: waiverId,
    signature_image_data: PNG_SIG,
    location_id: locationId,
  }))).json();

  assert.equal(res1.family_id, famId);
  assert.equal(res1.kid_id, kid2Id);
  assert.equal(res1.reused_family, true);
  assert.equal(res1.reused_kid, true);
  assert.equal(db.families.length, 1);
  assert.equal(db.kids.length, 2);

  await setupIntent(postJson('https://portal.test/api/owner/enroll/setup-intent', { membership_id: res1.membership_id }));
  const paid = await attachPayment(postJson('https://portal.test/api/owner/enroll/attach-payment', {
    family_id: famId,
    membership_id: res1.membership_id,
    stripe_intent_id: intents[0].id,
    intent_type: 'payment',
    crm_contact_id: `family:${famId}`,
  }));
  assert.equal(paid.status, 200);
  // Existing subscription, Stripe customer, and card preserved
  assert.equal(db.families[0].stripe_connected_customer_id, 'cus_maria_existing');
  assert.equal(db.families[0].card_last4, '9876');
  assert.equal(customers.length, 0);

  // 2) Add a brand-new 3rd athlete to the same existing contact
  const res2 = await (await enroll(postJson('https://portal.test/api/owner/enroll', {
    parent_first_name: 'Maria',
    parent_last_name: 'Lopez',
    parent_email: 'maria@example.com',
    kid_first_name: 'Diego',
    kid_last_name: 'Lopez',
    offering_type: 'camps_clinics',
    offering_id: 'camp_single_day',
    reuse_existing_customer: true,
    crm_contact_id: `family:${famId}`,
    existing_family_id: famId,
    waiver_id: waiverId,
    signature_image_data: PNG_SIG,
    location_id: locationId,
  }))).json();
  assert.equal(res2.family_id, famId);
  assert.equal(res2.reused_family, true);
  assert.equal(db.families.length, 1);
  assert.equal(db.kids.length, 3);
});

test('Scenarios 9, 10, 12: Free lessons never falsely mark Lead as Paying Customer; Add New Contact detects duplicate leads/families without silent merge; UI entry points wired', async () => {
  const { classifyFamilyContactStatus } = loadPortalTs('lib/enrollmentContacts.ts');
  const freeOnly = classifyFamilyContactStatus([
    { id: 'm1', plan_name: 'Complimentary Lesson', plan_type: 'otc', status: 'active', amount_cents: 0, sessions_remaining: 1, billing_type: 'free' },
  ]);
  assert.equal(freeOnly.status_kind, 'lead');
  assert.equal(freeOnly.has_active_membership, false);

  // Duplicate lead detection in check-email
  const leadId = randomUUID();
  db.crm_threads.push({
    id: leadId,
    tenant_id: tenant,
    location_id: locationId,
    family_id: null,
    phone: '+15557778888',
    data: { parent: 'Taylor Reed', email: 'taylor@example.com', source: 'Web Form' },
  });
  const { POST: checkEmail } = loadPortalTs('app/api/owner/enroll/check-email/route.ts');
  const dupRes = await (await checkEmail(postJson('https://portal.test/api/owner/enroll/check-email', {
    email: 'taylor@example.com',
    allow_existing: true,
  }))).json();
  assert.equal(dupRes.available, true);
  assert.equal(dupRes.existing_contact.contact_id, `thread:${leadId}`);
  assert.equal(dupRes.existing_contact.status_label, 'Lead');

  // Verify UI entry points and components
  const selectorSrc = fs.readFileSync(path.join(process.cwd(), 'portal/app/(kiosk)/owner/enroll/CustomerContactSelector.tsx'), 'utf8');
  assert.ok(selectorSrc.includes('Customer Information'));
  assert.ok(selectorSrc.includes('Select Existing Contact'));
  assert.ok(selectorSrc.includes('Add New Contact'));
  assert.ok(selectorSrc.includes('Select existing contact'));

  const contactsUiSrc = fs.readFileSync(path.join(process.cwd(), 'portal/components/crm/CRMContactsExperience.tsx'), 'utf8');
  assert.ok(contactsUiSrc.includes('Enroll Contact'));
  assert.ok(contactsUiSrc.includes('/owner/enroll?contact_id='));

  const enrollPageSrc = fs.readFileSync(path.join(process.cwd(), 'portal/app/(kiosk)/owner/enroll/page.tsx'), 'utf8');
  assert.ok(enrollPageSrc.includes('initialContactId'));
  assert.ok(enrollPageSrc.includes('PORTAL_LOCATION_COOKIE'));
  assert.ok(enrollPageSrc.includes('pickPortalLocation'));

  const enrollContentSrc = fs.readFileSync(path.join(process.cwd(), 'portal/app/(kiosk)/owner/enroll/EnrollContent.tsx'), 'utf8');
  assert.ok(enrollContentSrc.includes('setPortalLocation'));
  assert.ok(enrollContentSrc.includes('aria-label="Application location"'));
  assert.ok(!enrollContentSrc.includes('Enroll Under *'), 'Per-member Enroll Under dropdown should be removed in favor of app-wide location');
});

test.after(() => {
  global.fetch = origFetch;
});
