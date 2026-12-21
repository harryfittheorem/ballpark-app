// Live validation of Marketing.
//  Part 1 (read only): the real Meta report snapshots stored in the dev database must agree with themselves.
//  Part 2: Membership ROAS computed from real database rows (memberships + payments) with hand-worked expectations.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./harness.cjs');
const fx = require('./fixture.cjs');
const { sb } = h;

// ---------- Part 1: stored Meta data (read only, nothing is written) ----------
let snaps = [];
const rowsOf = s => { const v = s.payload?.value ?? {}; return v.daily || v.entities || (v.groups || []).flatMap(g => g.rows) || []; };
const label = (s, r) => `${s.kind} ${s.range_from ?? ''} ${r.date || r.label || r.name || r.id}`;

test('META DATA: stored report snapshots load', async () => {
  snaps = (await sb.from('marketing_report_snapshots').select('account_id,kind,range_from,range_to,state,payload')).data ?? [];
  assert.ok(snaps.length > 0, 'no stored Meta snapshots in this project; Part 1 has nothing to check');
});

test('META DATA: every rate equals its own inputs (CPL, CPC, link CTR), nothing negative or blank', () => {
  let checked = 0;
  for (const s of snaps) for (const r of rowsOf(s)) {
    if (r.spend_minor == null) continue;
    checked++;
    assert.ok(r.spend_minor >= 0 && r.leads >= 0 && r.impressions >= 0, `negative value: ${label(s, r)}`);
    if (r.leads > 0 && r.cpl_minor != null) assert.ok(Math.abs(r.cpl_minor - r.spend_minor / r.leads) <= 0.5, `CPL: ${label(s, r)}`);
    if (!r.leads) assert.ok(r.cpl_minor == null, `CPL must be blank with zero leads: ${label(s, r)}`);
    if (r.inline_link_clicks > 0 && r.cpc_minor != null) assert.ok(Math.abs(r.cpc_minor - r.spend_minor / r.inline_link_clicks) <= 0.5, `CPC: ${label(s, r)}`);
    if (r.impressions > 0 && r.link_ctr != null) assert.ok(Math.abs(r.link_ctr - r.inline_link_clicks / r.impressions) < 1e-6, `CTR: ${label(s, r)}`);
  }
  assert.ok(checked > 0);
});

test('META DATA: ad set and ad totals equal the sum of their per-ad rows', () => {
  for (const range of [...new Set(snaps.filter(s => s.kind === 'ads-range').map(s => s.range_from + '|' + s.range_to))]) {
    const [from, to] = range.split('|');
    const ads = snaps.find(s => s.kind === 'ads-range' && s.range_from === from && s.range_to === to);
    const sumBy = key => ads.payload.value.rows.reduce((m, r) => { const a = m[r[key]] ??= { spend: 0, leads: 0, imp: 0 }; a.spend += r.spend_minor; a.leads += r.leads; a.imp += r.impressions; return m; }, {});
    for (const [kind, key] of [['children-adset', 'adset_id'], ['children-ad', 'id']]) {
      const sums = sumBy(key);
      for (const s of snaps.filter(x => x.kind === kind && x.range_from === from && x.range_to === to && x.account_id === ads.account_id))
        for (const e of s.payload.value.entities) {
          const t = sums[e.id];
          if (!t) continue;
          assert.deepEqual([e.spend_minor, e.leads, e.impressions], [t.spend, t.leads, t.imp], `${kind} ${e.id} ${from}..${to}`);
        }
    }
  }
});

test('META DATA: the four audience breakdowns each add up to the same spend and leads', () => {
  for (const s of snaps.filter(x => x.kind === 'audience')) {
    const totals = s.payload.value.groups.map(g => [g.rows.reduce((a, r) => a + r.spend_minor, 0), g.rows.reduce((a, r) => a + r.leads, 0)]);
    for (const t of totals) { assert.ok(Math.abs(t[0] - totals[0][0]) <= 5, `spend differs across breakdowns ${s.range_from}`); assert.equal(t[1], totals[0][1], `leads differ across breakdowns ${s.range_from}`); }
  }
});

test('META DATA: daily account series matches the sum of per-ad daily rows on every settled day', () => {
  const series = snaps.filter(s => s.kind === 'series' && s.state !== 'error');
  const ads = snaps.filter(s => s.kind === 'ads-daily');
  for (const sr of series) for (const ad of ads.filter(a => a.account_id === sr.account_id)) {
    const byDate = {};
    for (const r of ad.payload.value.rows) { const a = byDate[r.date] ??= { spend: 0, leads: 0 }; a.spend += r.spend_minor; a.leads += r.leads; }
    const settled = new Date(Math.min(Date.parse(sr.payload.full_sync_at || sr.payload.to), Date.parse(ad.payload.full_sync_at || ad.payload.to)) - 2 * 86_400_000).toISOString().slice(0, 10);
    for (const d of sr.payload.value.daily) {
      const a = byDate[d.date];
      if (!a || d.date > settled) continue;                   // the sync day is still moving, so it can differ
      assert.deepEqual([d.spend_minor, d.leads], [a.spend, a.leads], `series vs ads on ${d.date}`);
    }
  }
});

// ---------- Part 2: ROAS on real memberships and payments ----------
const { calculateMembershipRoas } = h.load('lib/marketing/roas.ts');
let ctx, A, B;
const AD = '3001';
const spendRows = [{ date: '2026-11-10', id: AD, name: 'Fixture Ad', adset_id: '2001', adset_name: 'Fixture Set', campaign_id: '1001', campaign_name: 'Fixture Campaign', spend_minor: 50_000, impressions: 10_000, inline_link_clicks: 200, leads: 3 }];
const submission = (id, family) => ({ id, location_id: ctx.locationId, source_kind: 'facebook_lead_ad', contact_id: family ? 'family:' + family : 'thread:' + id, thread_id: 't-' + id, family_id: family, attribution: { fb_ad_id: AD, submitted_at: '2026-11-10T16:00:00Z' }, created_at: '2026-11-10T16:00:00Z' });

async function roas() {
  const fams = [A.fam, B.fam];
  const memberships = (await sb.from('memberships').select('id, family_id, kid_id, plan_name, plan_type, status, started_at').eq('tenant_id', ctx.tenantId).in('family_id', fams)).data;
  const payments = (await sb.from('payment_events').select('id, family_id, membership_id, amount_cents, status, revenue_category, stripe_payment_intent_id, created_at').eq('tenant_id', ctx.tenantId).in('family_id', fams)).data;
  return calculateMembershipRoas({
    window: { from: '2026-11-01', to: '2026-11-30' }, timezone: 'America/Chicago', asOf: new Date('2026-12-21T12:00:00Z'),
    spendCurrency: 'USD', paymentCurrency: 'USD', spendCoverage: { from: '2026-11-01', to: '2026-11-30' },
    spendRows, submissions: [submission('a', A.fam), submission('b', B.fam), submission('c', null)], memberships, payments,
  }).totals;
}

before(async () => {
  ctx = { ...(await fx.ensureTenant()) };
  await fx.reset(ctx.tenantId);
  const mk = async name => {
    const f = (await h.insert('families', { tenant_id: ctx.tenantId, primary_location_id: ctx.locationId, parent_first_name: name, parent_last_name: 'Ads', parent_email: `${name}-${Date.now()}@example.test` }))[0];
    const k = (await h.insert('kids', { family_id: f.id, first_name: name, last_name: 'Ads', date_of_birth: '2015-01-01' }))[0];
    const m = (await h.insert('memberships', { tenant_id: ctx.tenantId, family_id: f.id, kid_id: k.id, plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 15000, status: 'active', started_at: '2026-11-12T15:00:00Z' }))[0];
    return { fam: f.id, kid: k.id, mem: m.id };
  };
  A = await mk('AdsA'); B = await mk('AdsB');
  const pay = (who, cents, at, o = {}) => ({ tenant_id: ctx.tenantId, family_id: who.fam, membership_id: who.mem, amount_cents: cents, status: 'paid', payment_method: 'eft', revenue_category: 'membership', created_at: at, ...o });
  // Family A converts: two real payments, plus a failed, a refunded and a waived row that must not count as revenue.
  await h.insert('payment_events', [
    pay(A, 15000, '2026-11-12T16:00:00Z'), pay(A, 15000, '2026-12-12T16:00:00Z'),
    pay(A, 15000, '2026-11-20T16:00:00Z', { status: 'failed', error_code: 'card_declined' }),
    pay(A, 15000, '2026-11-25T16:00:00Z', { status: 'refunded' }),
    pay(A, 15000, '2026-11-26T16:00:00Z', { status: 'waived' }),
  ]);
  // Family B only submitted the lead and has an enrollment in progress but no payment.
  await sb.from('memberships').update({ status: 'pending_enrollment' }).eq('id', B.mem);
});
after(async () => { await fx.reset(ctx.tenantId); });

test('ROAS: spend, leads, paying families and revenue from real rows', async () => {
  const t = await roas();
  assert.equal(t.spend_minor, 50_000);
  assert.equal(t.crm_leads, 3);                       // A, B and an unlinked lead
  assert.equal(t.new_paying_families, 1);             // only A has paid
  assert.equal(t.conversion_rate, 1 / 3);
  assert.equal(t.cac_minor, 50_000);                  // 50,000 / 1 family
  assert.equal(t.cumulative_net_minor, 30_000);       // two paid rows; failed, refunded and waived excluded
  assert.equal(t.cumulative_roas, 0.6);
  assert.equal(t.windows.d30.net_minor, 15_000);      // only the Nov 12 payment is within 30 days of the Nov 10 lead
  assert.equal(t.windows.d60.net_minor, 30_000);      // Dec 12 is day 32
});

test('ROAS CHANGE: a new payment raises revenue and a refund lowers it', async () => {
  await h.insert('payment_events', { tenant_id: ctx.tenantId, family_id: A.fam, membership_id: A.mem, amount_cents: 15000, status: 'paid', payment_method: 'eft', revenue_category: 'membership', created_at: '2026-11-15T16:00:00Z' });
  let t = await roas();
  assert.equal(t.cumulative_net_minor, 45_000);
  assert.equal(t.cumulative_roas, 0.9);
  await sb.from('payment_events').update({ status: 'refunded' }).eq('tenant_id', ctx.tenantId).eq('created_at', '2026-12-12T16:00:00+00:00');
  t = await roas();
  assert.equal(t.cumulative_net_minor, 30_000);
  assert.equal(t.cumulative_roas, 0.6);
});

test('ROAS CHANGE: when family B pays, paying families, conversion and CAC move together', async () => {
  await sb.from('memberships').update({ status: 'active' }).eq('id', B.mem);
  await h.insert('payment_events', { tenant_id: ctx.tenantId, family_id: B.fam, membership_id: B.mem, amount_cents: 15000, status: 'paid', payment_method: 'eft', revenue_category: 'membership', created_at: '2026-11-13T16:00:00Z' });
  const t = await roas();
  assert.equal(t.new_paying_families, 2);
  assert.equal(t.conversion_rate, 2 / 3);
  assert.equal(t.cac_minor, 25_000);
  assert.equal(t.cumulative_net_minor, 45_000);
});
