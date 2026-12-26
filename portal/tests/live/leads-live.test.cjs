// Live validation of the Lead Conversion report: real rows in the dev database -> the same loader the API route uses
// -> the real calculator. Expected numbers are worked out by hand from the lead scenario in tests/live/fixture.cjs.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./harness.cjs');
const fx = require('./fixture.cjs');
const { loadLeadConversionInputs } = h.load('lib/crm/lead-conversion-data.ts');
const { calculateLeadConversion } = h.load('lib/crm/lead-conversion.ts');
const { sb } = h;

let ctx, lead;
const STAFF = '11111111-1111-4111-8111-111111111111';
const plus = (key, sec) => new Date(Date.parse(lead[key].at) + sec * 1000).toISOString();
// Voice-call rows need immutable outbox rows, so calls are injected in memory (the loader's job for calls is trivial).
const calls = () => [
  { id: 'c1', thread_id: lead.A.thread, actor_id: STAFF, method: 'browser', phase: 'ended', customer_status: 'completed', customer_joined: true, created_at: plus('A', 120), ended_at: plus('A', 300) },
  { id: 'c2', thread_id: lead.B.thread, actor_id: STAFF, method: 'browser', phase: 'ended', customer_status: 'no-answer', customer_joined: false, created_at: plus('B', 600), ended_at: plus('B', 630) },
  { id: 'c3', thread_id: lead.E.thread, actor_id: STAFF, method: 'browser', phase: 'ended', customer_status: 'completed', customer_joined: true, created_at: plus('E', 30), ended_at: plus('E', 150) },
];
async function report(over = {}, inject = calls()) {
  const loaded = await loadLeadConversionInputs(sb, ctx.tenantId, ctx.locationId);
  return calculateLeadConversion({ ...loaded, calls: inject },
    { timezone: loaded.timezone || 'America/Chicago', dateFrom: '2026-11-01', dateTo: '2026-11-30', ...over });
}

before(async () => {
  ctx = { ...(await fx.ensureTenant()) };
  Object.assign(ctx, await fx.seedStandard(ctx));
  lead = await fx.seedLeads(ctx);
});
after(async () => { await fx.reset(ctx.tenantId); });

test('LEADS: loader reads the facility timezone and every lead, evaluation and membership', async () => {
  const l = await loadLeadConversionInputs(sb, ctx.tenantId, ctx.locationId);
  assert.equal(l.timezone, 'America/Chicago');
  assert.equal(l.threads.length, 8);
  assert.equal(l.opportunities.length, 8);
  assert.equal(l.appointments.length, 10);   // 4 lead evaluations + the 6 engagement sessions at the same location
});

test('LEADS: November funnel counts match the hand-worked scenario', async () => {
  const f = (await report()).funnel;
  assert.deepEqual(
    [f.leads_in, f.called, f.contacted, f.scheduled, f.showed_up, f.no_show, f.cancelled, f.converted],
    [6, 3, 3, 4, 1, 1, 1, 1]);
  assert.equal(f.contact_rate, 0.5);
  assert.equal(f.booking_rate, 4 / 6);
  assert.equal(f.show_rate, 0.25);
  assert.equal(f.no_show_rate, 0.25);
  assert.equal(f.close_rate, 1);
  assert.equal(f.overall_conversion_rate, 1 / 6);
});

test('LEADS: facility-time window edges (23:30 on Nov 30 in, 00:30 on Dec 1 out, 22:30 on Oct 31 out)', async () => {
  const r = await report();
  const ids = new Set(r.drilldowns.leads_in);
  assert.ok(ids.has(lead.F.thread), 'Nov 30 23:30 Central belongs to November');
  assert.ok(!ids.has(lead.G.thread), 'Dec 1 00:30 Central belongs to December (Nov 30 in UTC would be wrong)');
  assert.ok(!ids.has(lead.H.thread), 'Oct 31 22:30 Central belongs to October (Nov 1 in UTC would be wrong)');
});

test('LEADS: speed to lead, buckets and business hours', async () => {
  const r = await report();
  const s = r.speed_to_lead;
  assert.equal(s.called_under_5m_count, 2);                    // A at 120s, E at 30s
  assert.equal(s.median_first_call_seconds, 120);              // median of 30, 120, 600
  assert.equal(s.business_hours_leads, 4);                     // A, B, C, E at 10:00
  assert.equal(s.after_hours_leads, 2);                        // D at 19:00, F at 23:30
  const bucket = k => s.buckets.find(b => b.key === k).leads;
  assert.deepEqual([bucket('under_5m'), bucket('5_to_15m'), bucket('never_called')], [2, 1, 3]);
  assert.equal((await report({ businessHoursOnly: true })).speed_to_lead.evaluated_leads, 4);
});

test('LEADS: calling totals and connect rate', async () => {
  const c = (await report()).calling;
  assert.equal(c.total_calls, 3);
  assert.equal(c.connected_calls, 2);
  assert.equal(c.connect_rate, 2 / 3);
  assert.equal(c.leads_never_called, 3);
});

test('LEADS: by source and loss reasons', async () => {
  const r = await report();
  const src = Object.fromEntries(r.by_source.map(x => [x.source, x]));
  assert.deepEqual([src.Meta.leads, src.Meta.booked, src.Meta.converted], [3, 2, 1]);
  assert.equal(src.Website.leads, 2);
  assert.equal(src['Walk-in'].leads, 1);
  assert.deepEqual(r.loss_reasons.map(x => [x.reason, x.count]), [['Price', 1]]);
  assert.equal((await report({ sourceFilter: 'Meta' })).funnel.leads_in, 3);
});

test('LEADS: a pending enrollment is not a conversion, and an empty window is not an error', async () => {
  assert.ok(!(await report()).drilldowns.converted.includes(lead.E.thread));
  const empty = await report({ dateFrom: '2026-01-01', dateTo: '2026-01-31' });
  assert.equal(empty.funnel.leads_in, 0);
  assert.equal(empty.funnel.overall_conversion_rate, null);
});

// ---- Change the data and check the report moves by exactly the right amount ----
test('CHANGE: attending, enrolling and re-booking move the funnel step by step', async () => {
  await sb.from('bookings').update({ status: 'completed' }).eq('crm_prospect_id', lead.B.thread);          // B shows up
  let f = (await report()).funnel;
  assert.deepEqual([f.showed_up, f.converted, f.close_rate], [2, 1, 0.5]);
  await sb.from('memberships').insert({ tenant_id: ctx.tenantId, family_id: lead.B.fam, kid_id: lead.B.kid, plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 15000, status: 'active', started_at: '2026-11-10T15:00:00Z' });
  f = (await report()).funnel;
  assert.deepEqual([f.converted, f.close_rate], [2, 1]);
  await sb.from('memberships').update({ status: 'active' }).eq('kid_id', lead.E.kid);                       // E's enrollment completes
  f = (await report()).funnel;
  assert.equal(f.converted, 3);
  assert.equal(f.overall_conversion_rate, 3 / 6);
  // C re-books: the old no-show stays on record (evidence is never erased) and a new confirmed evaluation is added.
  const st = (await sb.from('session_types').select('id').eq('tenant_id', ctx.tenantId).limit(1)).data[0].id;
  const later = new Date(Date.parse(lead.C.at) + 10 * 86_400_000);
  await h.insert('bookings', { tenant_id: ctx.tenantId, location_id: ctx.locationId, kid_id: lead.C.kid, coach_id: ctx.coachId, session_type_id: st, crm_prospect_id: lead.C.thread, scheduled_start: later.toISOString(), scheduled_end: new Date(later.getTime() + 1_800_000).toISOString(), status: 'confirmed', created_at: new Date(Date.parse(lead.C.at) + 5 * 86_400_000).toISOString() });
  const r = await report();
  assert.deepEqual([r.funnel.no_show, r.funnel.scheduled], [1, 4]);
  assert.equal(r.leads.find(x => x.thread_id === lead.C.thread).appointment_status, 'confirmed');
});

test('CHANGE: moving a lead into a new month moves it between reports', async () => {
  await sb.from('crm_threads').update({ created_at: '2026-12-02T16:00:00Z' }).eq('id', lead.D.thread);
  assert.equal((await report()).funnel.leads_in, 5);
  assert.equal((await report({ dateFrom: '2026-12-01', dateTo: '2026-12-31' })).funnel.leads_in, 2); // D and G
});

// ---- Scale: the old route silently dropped data past 1000 rows and failed on large membership lookups ----
test('SCALE: 1,100 leads, 450 of them enrolled, are all counted', async () => {
  const N = 1100, ENROLLED = 450;
  const batch = async (table, rows) => { for (let i = 0; i < rows.length; i += 400) await h.insert(table, rows.slice(i, i + 400)); };
  const fams = Array.from({ length: ENROLLED }, (_, i) => ({ id: h.uuid(), tenant_id: ctx.tenantId, primary_location_id: ctx.locationId, parent_first_name: 'Bulk' + i, parent_last_name: 'Lead', parent_email: `bulk${i}-${Date.now()}@example.test` }));
  await batch('families', fams);
  const kids = fams.map((f, i) => ({ id: h.uuid(), family_id: f.id, first_name: 'Bulk' + i, last_name: 'Lead', date_of_birth: '2015-01-01' }));
  await batch('kids', kids);
  await batch('memberships', fams.map((f, i) => ({ tenant_id: ctx.tenantId, family_id: f.id, kid_id: kids[i].id, plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 15000, status: 'active', started_at: '2026-11-20T15:00:00Z' })));
  await batch('crm_threads', Array.from({ length: N }, (_, i) => ({ tenant_id: ctx.tenantId, location_id: ctx.locationId, phone: `+1555777${String(i).padStart(4, '0')}`, family_id: i < ENROLLED ? fams[i].id : null, kid_id: i < ENROLLED ? kids[i].id : null, created_at: '2026-11-15T16:00:00Z', data: { parent: 'Bulk ' + i } })));
  const before = await report();
  assert.equal(before.funnel.leads_in, 5 + N, 'every lead is counted (the database returns 1000 rows per response)');
  assert.equal(before.funnel.converted, 3 + ENROLLED, 'memberships found for 450 linked families and athletes');
});
