// Live report validation against the dev Supabase project in portal/.env.local.
// Run:  npm run test:reports:live      (writes ONLY to the reusable "REPORTS TEST ONLY fixture" tenant)
// Every expected number below was worked out by hand from tests/live/fixture.cjs, not copied from the code.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./harness.cjs');
const fx = require('./fixture.cjs');
const q = h.load('lib/supabase/ownerQueries.ts');
const { sb } = h;

let ctx;
const range = (from, to) => q.getRevenueReportsData(sb, ctx.tenantId, { from, to });
const pkg = (data, name) => data.packages.find(p => p.name === name);
const member = async name => (await q.getOwnerMembers(sb, ctx.tenantId)).find(m => m.name.startsWith(name));
const pay = (i, cents, at, o = {}) => h.insert('payment_events', { tenant_id: ctx.tenantId, family_id: ctx.fams[i], membership_id: ctx.memberships.find(m => m.kid_id === ctx.kids[i]).id, amount_cents: cents, status: 'paid', payment_method: 'eft', revenue_category: 'membership', created_at: at, ...o });

before(async () => { ctx = { ...(await fx.ensureTenant()) }; Object.assign(ctx, await fx.seedStandard(ctx)); });
// The fixture is left in place on purpose (retention evidence is append-only) but emptied of data.
after(async () => { await fx.reset(ctx.tenantId); });

test('REVENUE: November totals are exactly the paid rows in the month', async () => {
  const d = await range('2026-11-01', '2026-11-30');
  assert.equal(d.eftVsOtc.eftTotal, 550);   // 150+150+100+150; refunded 150 and failed 100 excluded
  assert.equal(d.eftVsOtc.otcTotal, 300);
  assert.equal(d.eftVsOtc.retailTotal, 0);
  assert.equal(d.trend.reduce((s, p) => s + p.total, 0), 850, 'trend must add up to the cards');
});

test('REVENUE: December splits retail and membership correctly', async () => {
  const d = await range('2026-12-01', '2026-12-31');
  assert.equal(d.eftVsOtc.eftTotal, 300);
  assert.equal(d.eftVsOtc.otcTotal, 90);    // retail 50 + two 20 misc sales (no membership)
  assert.equal(d.eftVsOtc.retailTotal, 90);
  assert.equal(d.eftVsOtc.retailCount, 3);
});

test('REVENUE: Central-time day boundary (23:59 vs 00:01)', async () => {
  const fifth = await range('2026-12-05', '2026-12-05');
  const sixth = await range('2026-12-06', '2026-12-06');
  assert.equal(fifth.eftVsOtc.otcTotal, 20);
  assert.equal(sixth.eftVsOtc.otcTotal, 20);
  const both = await range('2026-12-05', '2026-12-06');
  assert.equal(both.eftVsOtc.otcTotal, 40);
});

test('REVENUE: package table (collected, % of revenue, active, MRR) reconciles to the cards', async () => {
  const d = await range('2026-11-01', '2026-11-30');
  assert.deepEqual([pkg(d, 'Unlimited').collected, pkg(d, 'Weekly').collected, pkg(d, '10 Pack').collected], [450, 100, 300]);
  assert.equal(d.packages.reduce((s, p) => s + p.collected, 0), d.eftVsOtc.eftTotal + d.eftVsOtc.otcTotal);
  assert.equal(pkg(d, 'Unlimited').pctRevenue, 52.9);
  assert.equal(pkg(d, 'Unlimited').activeCount, 3);
  assert.equal(pkg(d, 'Unlimited').mrr, 450);
  assert.equal(pkg(d, 'Weekly').mrr, 0, 'paused/cancelled/pending members add no MRR');
  assert.equal(pkg(d, '10 Pack').mrr, 0, 'one-time packs are not recurring revenue');
});

test('REVENUE: empty range returns zeros, not an error', async () => {
  const d = await range('2026-01-01', '2026-01-31');
  assert.equal(d.eftVsOtc.eftTotal + d.eftVsOtc.otcTotal, 0);
  assert.ok(d.packages.every(p => p.collected === 0 && p.pctRevenue === 0));
});

test('TRANSACTIONS: list shows every row in range with correct status and Central date', async () => {
  const tx = await q.getRevenueTransactions(sb, ctx.tenantId, '2026-11-01', '2026-12-31');
  assert.equal(tx.length, 12);
  assert.deepEqual(tx.filter(t => t.status !== 'paid').map(t => [t.status, t.date]).sort(), [['failed', '2026-12-01'], ['refunded', '2026-11-20']]);
  assert.equal(tx.find(t => t.date === '2026-12-05').amountDollars, 20);
  assert.equal(tx.find(t => t.date === '2026-12-06').amountDollars, 20);
  const paid = tx.filter(t => t.status === 'paid').reduce((s, t) => s + t.amountDollars, 0);
  const cards = await range('2026-11-01', '2026-12-31');
  assert.equal(paid, cards.eftVsOtc.eftTotal + cards.eftVsOtc.otcTotal, 'paid transactions must equal the report cards');
});

test('ENGAGEMENT: days since last completed session per member', async () => {
  const days = Object.fromEntries((await q.getOwnerMembers(sb, ctx.tenantId)).map(m => [m.name.split(' ')[0], m.daysSinceLastSession]));
  assert.deepEqual(days, { Kid1: 2, Kid2: 11, Kid3: null, Kid4: null, Kid5: 26, Kid6: null, Kid7: 40 });
  // Kid7 has a recent CANCELLED booking; only completed ones may count.
});

test('ENGAGEMENT: MRR, lifetime and status per member', async () => {
  const k1 = await member('Kid1'), k3 = await member('Kid3'), k4 = await member('Kid4'), k6 = await member('Kid6');
  assert.equal(k1.lifetime, 300);           // 2 paid; refunded one excluded
  assert.equal(k1.mrr, 150);
  assert.equal(k3.status, 'paused'); assert.equal(k3.mrr, 0);
  assert.equal(k4.status, 'cancelled'); assert.equal(k4.mrr, 0);
  assert.equal(k6.status, 'pending_enrollment'); assert.equal(k6.mrr, 0);
});

test('ENGAGEMENT: recurring MRR across members equals the Revenue page MRR', async () => {
  const members = await q.getOwnerMembers(sb, ctx.tenantId);
  const memberMrr = members.filter(m => m.planType === 'eft').reduce((s, m) => s + m.mrr, 0);
  const pagesMrr = (await range('2026-11-01', '2026-11-30')).packages.reduce((s, p) => s + p.mrr, 0);
  assert.equal(memberMrr, pagesMrr);
});

test('MEMBERS: a one-time pack is never counted as monthly revenue', async () => {
  const members = await q.getOwnerMembers(sb, ctx.tenantId);
  const { getRecurringMemberMrr } = h.load('lib/memberDirectoryUtils.ts');
  const total = members.reduce((s, m) => s + getRecurringMemberMrr(m), 0);
  assert.equal(total, 450);                                   // Kid1 + Kid2 + Kid7 at $150; the $300 pack is excluded
  assert.equal(getRecurringMemberMrr(members.find(m => m.name.startsWith('Kid5'))), 0);
  assert.equal(total, (await range('2026-11-01', '2026-11-30')).packages.reduce((s, p) => s + p.mrr, 0), 'matches Revenue page MRR');
  assert.equal((await q.getLTVData(sb, ctx.tenantId)).avgMrrCents, 15000, 'average monthly price excludes the pack');
});

test('RETENTION: pause analytics only call a member reactivated once they are back', async () => {
  const p = await q.getPauseAnalytics(sb, ctx.tenantId);
  assert.equal(p.kpis.currentlyPaused, 1);
  assert.equal(p.rows[0].newPauses, 1);
  assert.equal(p.rows[0].reactivated, 0, 'Kid3 is still paused, so is not reactivated');
  assert.equal(p.kpis.reactivationRate, 0);
});

test('RETENTION: lifetime value and drop-off from cancelled memberships', async () => {
  const l = await q.getLTVData(sb, ctx.tenantId);
  assert.equal(l.cancelledMemberCount, 1);
  assert.equal(l.avgTenureMonths, 4.7);     // 2026-07-01 -> 2026-11-20 = 142 days / 30.44
  assert.equal(l.ltv, 100);                 // the one cancelled member actually paid $100
  const d = await q.getCancellationDropOff(sb, ctx.tenantId);
  assert.equal(d.totalCancelled, 1);
  assert.equal(d.buckets.find(b => b.count === 1).label, 'Month 5');
});

test('REVENUE: Sessions by Program counts bookings by type (hidden section, kept correct)', async () => {
  const d = await range('2026-11-01', '2026-11-30');
  assert.deepEqual(d.programBreakdown, [{ name: 'Private Lessons', count: 6 }]);
});

// ---- Change the data and make sure every report moves by exactly the right amount ----
test('CHANGE: refunding a payment removes it from totals, trend, packages and lifetime', async () => {
  await sb.from('payment_events').update({ status: 'refunded' }).eq('tenant_id', ctx.tenantId).eq('created_at', '2026-11-02T15:00:00+00:00');
  const d = await range('2026-11-01', '2026-11-30');
  assert.equal(d.eftVsOtc.eftTotal, 400);
  assert.equal(d.trend.reduce((s, p) => s + p.total, 0), 700);
  assert.equal(pkg(d, 'Unlimited').collected, 300);
  assert.equal((await member('Kid1')).lifetime, 150);
});

test('CHANGE: cancelling a membership drops active count, MRR, status and feeds LTV and drop-off', async () => {
  const k2 = ctx.memberships.find(m => m.kid_id === ctx.kids[1]);
  await sb.from('memberships').update({ status: 'cancelled', cancelled_at: '2026-12-10T15:00:00Z', cancel_effective_at: '2026-12-10T15:00:00Z' }).eq('id', k2.id);
  const d = await range('2026-11-01', '2026-11-30');
  assert.equal(pkg(d, 'Unlimited').activeCount, 2);
  assert.equal(pkg(d, 'Unlimited').mrr, 300);
  const m = await member('Kid2');
  assert.equal(m.status, 'cancelled'); assert.equal(m.mrr, 0);
  assert.equal((await q.getLTVData(sb, ctx.tenantId)).cancelledMemberCount, 2);
  assert.equal((await q.getCancellationDropOff(sb, ctx.tenantId)).totalCancelled, 2);
});

test('CHANGE: a new completed session moves a member to "active" in Engagement', async () => {
  const k7 = await member('Kid7');
  assert.equal(k7.daysSinceLastSession, 40);
  const start = new Date(Date.now() - 86_400_000);
  const coach = ctx.coachId;
  const st = (await sb.from('session_types').select('id').eq('tenant_id', ctx.tenantId).limit(1)).data[0].id;
  await h.insert('bookings', { tenant_id: ctx.tenantId, location_id: ctx.locationId, kid_id: ctx.kids[6], coach_id: coach, session_type_id: st, scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + 1_800_000).toISOString(), status: 'completed' });
  assert.equal((await member('Kid7')).daysSinceLastSession, 1);
});

test('CHANGE: an unpaid (failed) charge never becomes revenue and shows as a failed row', async () => {
  await pay(0, 99900, '2026-11-12T15:00:00Z', { status: 'failed', error_code: 'insufficient_funds' });
  const before = (await range('2026-11-01', '2026-11-30')).eftVsOtc.eftTotal;
  assert.equal(before, 400);
  const tx = await q.getRevenueTransactions(sb, ctx.tenantId, '2026-11-12', '2026-11-12');
  assert.deepEqual(tx.map(t => t.status), ['failed']);
});

test('TENANT ISOLATION: another tenant\'s numbers never appear in the fixture tenant', async () => {
  const ih = (await sb.from('tenants').select('id').eq('slug', 'infinitehitting').single()).data.id;
  const mine = await range('2026-01-01', '2026-12-31');
  const theirs = await q.getRevenueReportsData(sb, ih, { from: '2026-01-01', to: '2026-12-31' });
  assert.notEqual(mine.eftVsOtc.eftTotal, theirs.eftVsOtc.eftTotal);
  const members = await q.getOwnerMembers(sb, ctx.tenantId);
  assert.ok(members.every(m => m.parent.endsWith('Fixture')));
});

test('MONTHLY: a payment at 9pm Central on Nov 30 belongs to November', async () => {
  await pay(0, 7700, '2026-12-01T03:00:00Z');   // 21:00 CST on Nov 30, already Dec 1 in UTC
  const months = await q.getMonthlyRevenue(sb, ctx.tenantId);
  const nov = months.find(m => m.key === '2026-11'), dec = months.find(m => m.key === '2026-12');
  assert.equal(nov.eft, 400 + 77);          // after the earlier refund of 150 (550 - 150)
  assert.equal(dec.eft, 300);
});

// ---- Scale: production tenants have far more than the 1000 rows a single database response returns ----
test('SCALE: 1,100 payments in one month are all counted on every report', async () => {
  Object.assign(ctx, await fx.seedStandard(ctx));
  const rows = Array.from({ length: 1100 }, (_, i) => ({ tenant_id: ctx.tenantId, family_id: ctx.fams[0], membership_id: ctx.memberships.find(m => m.kid_id === ctx.kids[0]).id, amount_cents: 100, status: 'paid', payment_method: 'eft', revenue_category: 'membership', created_at: `2026-11-10T${String(12 + (i % 6)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z` }));
  for (let i = 0; i < rows.length; i += 500) await h.insert('payment_events', rows.slice(i, i + 500));
  const d = await range('2026-11-01', '2026-11-30');
  assert.equal(d.eftVsOtc.eftTotal, 550 + 1100, 'range cards');
  assert.equal(d.trend.reduce((s, p) => s + p.total, 0), 850 + 1100, 'trend');
  assert.equal(pkg(d, 'Unlimited').collected, 450 + 1100, 'package collected');
  assert.equal((await member('Kid1')).lifetime, 300 + 1100, 'member lifetime');
  const allTime = await q.getMembershipPackages(sb, ctx.tenantId);
  assert.equal(allTime.find(p => p.name === 'Unlimited').collected, 450 + 1100 + 300 - 150 + 150, 'all-time package collected');
  const tx = await q.getRevenueTransactions(sb, ctx.tenantId, '2026-11-01', '2026-12-31');
  assert.equal(tx.length, 12 + 1100, 'transactions list');
  assert.equal((await q.getMonthlyRevenue(sb, ctx.tenantId)).filter(m => m.key === '2026-11')[0].eft, 550 + 1100, 'monthly revenue');
});
