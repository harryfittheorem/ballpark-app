const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const ts = require('typescript');

require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file);

const { livePublicBooking, signLeadBooking } = require('../lib/crm/public-booking.ts');
const { presetForTenant, publicBookingCopy, presetWords } = require('../lib/labels.ts');
const { setEvaluationService } = require('../lib/crm/evaluation-service.ts');
const { blankCalendar } = require('../lib/crm/calendar-form.ts');

const KEY = 'b'.repeat(48);
const IH = '00000000-0000-0000-0000-000000000001';
const SLUG = 'frisco-eval';
const BOOKING_KEY = '11111111-1111-4111-8111-111111111111';
const root = path.join(__dirname, '../..');

function env(extra = {}) {
  return { CALENDAR_PUBLIC_BOOKING_ENABLED: 'true', CRM_LEAD_BOOKING_SIGNING_KEY: KEY, ...extra };
}
function guest(extra = {}) {
  return {
    slug: SLUG, kind: 'book', key: BOOKING_KEY, starts_at: '2030-04-01T18:00:00Z',
    adult_name: 'Alex Parent', athlete_name: 'Mason', age: '11',
    email: 'alex@example.test', phone: '+12125550123', ...extra,
  };
}
function request(body, headers = {}) {
  return new Request('http://fixture/api/crm/lead-booking', {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
}
function client(handler) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args });
      return handler(name, args, calls);
    },
  };
}
function sportsContext(active = true) {
  return { data: { tenant_id: IH, tenant_slug: 'infinitehitting', tenant_name: 'Infinite Hitting', active }, error: null };
}

test('label presets keep athlete name and age required for sports academy', () => {
  const sports = publicBookingCopy(presetForTenant({ id: IH, slug: 'infinitehitting', name: 'Infinite Hitting' }));
  assert.equal(sports.preset, 'sports-academy');
  assert.equal(sports.attendeeRequired, true);
  assert.equal(sports.fieldsRequired, true);
  assert.equal(sports.attendeeName, 'Athlete name');
  assert.equal(sports.staff, 'Coach');
  assert.equal(sports.room, 'Cage');
  const named = publicBookingCopy(presetForTenant({ name: 'Infinite Hitting Clearwater' }));
  assert.equal(named.preset, 'sports-academy');
  const standard = publicBookingCopy(presetForTenant({ id: '22222222-2222-4222-8222-222222222222', slug: 'north-gym', name: 'North Gym' }));
  assert.equal(standard.preset, 'standard');
  assert.equal(standard.attendeeRequired, false);
  assert.equal(standard.fieldsRequired, true);
  assert.equal(standard.staff, 'Staff');
  assert.equal(standard.room, 'Room');
  assert.deepEqual(presetWords('gym'), { staff: 'Trainer', room: 'Studio', appointment: 'Intro session' });
  assert.equal(blankCalendar('America/Chicago').active, false);
});

test('public booking fails closed without the flag or signing key and does not call storage', async () => {
  const closed = client(async () => { throw new Error('rpc should not run'); });
  const disabled = await livePublicBooking(request(), closed, env({ CALENDAR_PUBLIC_BOOKING_ENABLED: 'false' }));
  assert.equal(disabled.status, 503);
  assert.equal(closed.calls.length, 0);
  const missing = await livePublicBooking(request(), closed, env({ CRM_LEAD_BOOKING_SIGNING_KEY: '' }));
  assert.equal(missing.status, 503);
  const short = await livePublicBooking(request(), closed, env({ CRM_LEAD_BOOKING_SIGNING_KEY: 'too-short' }));
  assert.equal(short.status, 503);
  const body = await missing.json();
  assert.equal(JSON.stringify(body).includes('CRM_LEAD_BOOKING_SIGNING_KEY'), false);
  assert.equal(JSON.stringify(body).includes(KEY), false);
  assert.equal(closed.calls.length, 0);
});

test('honeypot and cross-origin posts are refused before a booking write', async () => {
  const db = client(async () => ({ data: sportsContext().data, error: null }));
  const honey = await livePublicBooking(request(guest({ company_website: 'https://spam.example' })), db, env());
  assert.equal(honey.status, 409);
  assert.equal(db.calls.length, 0);
  const foreign = await livePublicBooking(request(guest(), { origin: 'https://evil.example' }), db, env());
  assert.equal(foreign.status, 409);
  assert.match((await foreign.json()).error, /origin/i);
  assert.equal(db.calls.length, 0);
});

test('a sports-academy booking signs with the env key and refuses a taken slot', async () => {
  const db = client(async name => {
    if (name === 'crm_calendar_booking_context') return sportsContext();
    if (name === 'crm_lead_booking_allow') return { data: null, error: null };
    if (name === 'crm_lead_execute') return { data: { id: 'appt-1', starts_at: '2030-04-01T18:00:00Z', status: 'confirmed', calendar_name: 'Eval', location: 'Frisco', host: 'Coach Mike' }, error: null };
    throw new Error(`unexpected ${name}`);
  });
  const response = await livePublicBooking(request(guest({ thread_id: '99999999-9999-4999-8999-999999999999' })), db, env());
  assert.equal(response.status, 200);
  const body = await response.json();
  const token = signLeadBooking(KEY, SLUG, BOOKING_KEY);
  assert.equal(body.token, token);
  assert.equal(body.copy.preset, 'sports-academy');
  assert.equal(body.copy.attendeeRequired, true);
  assert.equal(JSON.stringify(body).includes(IH), false);
  assert.equal(JSON.stringify(body).includes('alex@example.test'), false);
  assert.deepEqual(db.calls.map(call => call.name), ['crm_calendar_booking_context', 'crm_lead_booking_allow', 'crm_lead_execute']);
  const execute = db.calls.find(call => call.name === 'crm_lead_execute');
  assert.equal(execute.args.p_cmd.athlete_name, 'Mason');
  assert.equal(execute.args.p_cmd.age, '11');
  assert.equal(execute.args.p_cmd.company_website, undefined);
  assert.equal(execute.args.p_cmd.thread_id, undefined);
  assert.equal(execute.args.p_hash, createHash('sha256').update(token).digest('hex'));
  assert.equal(db.calls.find(call => call.name === 'crm_lead_booking_allow').args.p_phone, '+12125550123');

  const conflict = client(async name => {
    if (name === 'crm_calendar_booking_context') return sportsContext();
    if (name === 'crm_lead_booking_allow') return { data: null, error: null };
    return { data: null, error: { message: 'lead_or_member_resource_conflict' } };
  });
  const refused = await livePublicBooking(request(guest({ key: '22222222-2222-4222-8222-222222222222' }), { 'x-forwarded-for': '203.0.113.11' }), conflict, env());
  assert.equal(refused.status, 409);
  const refusedBody = await refused.json();
  assert.match(refusedBody.error, /just taken/);
  assert.equal(refusedBody.token, undefined);
});

test('inactive calendars, missing athlete fields, rate limits, and a missing function fail closed', async () => {
  const inactive = client(async name => name === 'crm_calendar_booking_context' ? sportsContext(false) : { data: null, error: null });
  const hidden = await livePublicBooking(request(guest(), { 'x-forwarded-for': '203.0.113.12' }), inactive, env());
  assert.equal(hidden.status, 409);
  assert.match((await hidden.json()).error, /not accepting/);
  assert.equal(inactive.calls.some(call => call.name === 'crm_lead_execute'), false);

  const missingAthlete = client(async name => name === 'crm_calendar_booking_context'
    ? { data: { tenant_id: '33333333-3333-4333-8333-333333333333', tenant_slug: 'studio', tenant_name: 'Studio', active: true }, error: null }
    : { data: null, error: null });
  const rejected = await livePublicBooking(request(guest({ athlete_name: '', age: '' }), { 'x-forwarded-for': '203.0.113.13' }), missingAthlete, env());
  assert.equal(rejected.status, 409);
  assert.match((await rejected.json()).error, /required/);
  assert.equal(missingAthlete.calls.some(call => call.name === 'crm_lead_execute'), false);

  const limited = client(async name => {
    if (name === 'crm_calendar_booking_context') return sportsContext();
    return { data: null, error: { message: 'booking_limit' } };
  });
  const capped = await livePublicBooking(request(guest(), { 'x-forwarded-for': '203.0.113.14' }), limited, env());
  assert.equal(capped.status, 429);

  const unready = client(async () => ({ data: null, error: { message: 'Could not find the function', code: 'PGRST202' } }));
  const setup = await livePublicBooking(new Request(`http://fixture/api/crm/lead-booking?slug=${SLUG}&date=2030-04-01`, { headers: { 'x-forwarded-for': '203.0.113.15' } }), unready, env());
  assert.equal(setup.status, 503);
  assert.match((await setup.json()).error, /not set up/);
});

test('evaluation service calls the manager RPC and maps a missing function', async () => {
  const calls = [];
  const saved = await setEvaluationService({
    async rpc(name, args) { calls.push({ name, args }); return { data: { mapped: true }, error: null }; },
  }, '44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555');
  assert.deepEqual(saved, { mapped: true });
  assert.equal(calls[0].name, 'crm_calendar_set_evaluation_service');
  assert.equal(calls[0].args.p_location, '44444444-4444-4444-8444-444444444444');
  await assert.rejects(() => setEvaluationService({
    async rpc() { return { data: null, error: { message: 'missing', code: 'PGRST202' } }; },
  }, '44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555'), /not available yet/);
});

test('pending migration versions are unique and diagnostics sorts before oauth correlation', () => {
  const dir = path.join(root, 'supabase/migrations');
  const files = fs.readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  const versions = files.map(name => name.split('_')[0]);
  const duplicates = versions.filter((version, index) => versions.indexOf(version) !== index);
  assert.deepEqual(duplicates, []);
  assert.equal(files.includes('20261205000000_marketing_ad_account_links.sql'), true);
  assert.equal(files.includes('20261205000000_crm_channel_diagnostics.sql'), false);
  const pending = [
    '20261204235959_crm_channel_diagnostics.sql',
    '20261205000001_crm_channel_oauth_correlation.sql',
    '20261206000000_agent_delegation.sql',
    '20261207000000_marketing_report_sync.sql',
    '20261208000000_calendar_public_booking_grants.sql',
    '20261208000001_calendar_evaluation_service.sql',
    '20261208000002_calendar_events_read_model.sql',
    '20261208000003_calendar_owner_location_access.sql',
  ];
  assert.deepEqual(files.filter(name => pending.includes(name)), pending);
  const diagnostics = fs.readFileSync(path.join(dir, pending[0]), 'utf8');
  const oauth = fs.readFileSync(path.join(dir, pending[1]), 'utf8');
  const agents = fs.readFileSync(path.join(dir, pending[2]), 'utf8');
  const reports = fs.readFileSync(path.join(dir, pending[3]), 'utf8');
  assert.match(diagnostics, /CREATE TABLE IF NOT EXISTS public\.crm_channel_diagnostics/);
  assert.match(diagnostics, /CREATE OR REPLACE FUNCTION public\.crm_channel_diagnostics_cleanup/);
  assert.match(oauth, /IF NOT EXISTS/);
  assert.match(oauth, /ADD COLUMN correlation_id uuid NOT NULL DEFAULT gen_random_uuid/);
  assert.match(agents, /CREATE TABLE IF NOT EXISTS public\.agent_clients/);
  assert.match(reports, /create table if not exists public\.marketing_report_snapshots/);
  assert.match(reports, /on conflict \(id\) do nothing/i);
  assert.match(reports, /create or replace function public\.claim_marketing_report/);
});

test('public booking migrations grant service_role only and stay additive', () => {
  const read = name => fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8');
  const grants = read('20261208000000_calendar_public_booking_grants.sql');
  const service = read('20261208000001_calendar_evaluation_service.sql');
  const events = read('20261208000002_calendar_events_read_model.sql');
  assert.match(grants, /GRANT EXECUTE ON FUNCTION public\.crm_calendar_public\(text, date\) TO service_role/);
  assert.match(grants, /GRANT EXECUTE ON FUNCTION public\.crm_lead_execute\(text, jsonb, text\) TO service_role/);
  assert.match(grants, /service_role revoke/i);
  assert.doesNotMatch(grants, /crm_calendar_public\(text, date\) TO anon/);
  assert.doesNotMatch(grants, /crm_lead_execute\(text, jsonb, text\) TO anon/);
  assert.doesNotMatch(grants, /crm_calendar_public\(text, date\) TO authenticated/);
  assert.doesNotMatch(grants, /crm_lead_execute\(text, jsonb, text\) TO authenticated/);
  assert.match(grants, /booking_limit/);
  assert.match(service, /crm_calendar_set_evaluation_service/);
  assert.match(service, /crm_suite_manager/);
  assert.match(service, /ON CONFLICT \(location_id, session_type_id\) DO NOTHING/);
  assert.match(service, /GRANT EXECUTE ON FUNCTION public\.crm_calendar_set_evaluation_service\(uuid, uuid\) TO authenticated/);
  assert.match(events, /calendar_events\(p_location uuid\[\], p_start timestamptz, p_end timestamptz\)/);
  assert.match(events, /idx_bookings_tenant_location_scheduled_start/);
  assert.match(events, /staff_locations/);
  assert.doesNotMatch(events, /Unknown/);
  assert.doesNotMatch(events, /record_booking_attendance/);
  for (const file of [grants, service, events]) {
    assert.doesNotMatch(file, /DROP TABLE/i);
    assert.doesNotMatch(file, /DELETE FROM public\.bookings/i);
  }
  for (const file of [
    '20261208000000_calendar_public_booking_grants.sql',
    '20261208000001_calendar_evaluation_service.sql',
    '20261208000002_calendar_events_read_model.sql',
    '20261208000003_calendar_owner_location_access.sql',
  ]) {
    assert.equal(fs.existsSync(path.join(root, 'supabase/rollback', file)), true);
  }
  const access = read('20261208000003_calendar_owner_location_access.sql');
  assert.match(access, /app_role' IN \('owner', 'super_admin'\)/);
  assert.match(access, /staff_locations WHERE user_id = auth\.uid\(\) AND location_id = p_location/);
  assert.match(access, /access_role IN \('front_desk', 'manager'\)/);
  assert.match(access, /INSERT INTO public\.crm_locations/);
  assert.match(access, /ON CONFLICT \(location_id\) DO NOTHING/);
  assert.match(access, /crm_locations_after_location_insert/);
  assert.doesNotMatch(access, /^\s*GRANT\b/im);
  assert.doesNotMatch(access, /\bGRANT\s+EXECUTE\b/i);
  assert.doesNotMatch(access, /DELETE FROM public\.crm_locations/i);
  const booking = fs.readFileSync(path.join(root, 'portal/lib/crm/public-booking.ts'), 'utf8');
  assert.doesNotMatch(booking, /record_booking_attendance/);
  assert.match(booking, /CRM_LEAD_BOOKING_SIGNING_KEY/);
});
