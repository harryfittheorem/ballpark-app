// One permanent, reusable fixture tenant. Retention evidence tables are append-only, so a tenant can never be
// fully deleted; we therefore reuse a single tenant and wipe/reseed only its deletable rows on every run.
const h = require('./harness.cjs');
const { sb, uuid, insert } = h;
const SLUG = 'reports-test-fixture';

async function ensureTenant() {
  let t = (await sb.from('tenants').select('id,name').eq('slug', SLUG).maybeSingle()).data;
  if (!t) {
    // Adopt a leftover probe tenant instead of creating yet another undeletable one.
    const left = (await sb.from('tenants').select('id').like('name', 'REPORTS TEST ONLY%').order('name').limit(1)).data?.[0];
    if (left) {
      await sb.from('tenants').update({ name: 'REPORTS TEST ONLY fixture', slug: SLUG }).eq('id', left.id);
      t = { id: left.id };
    } else {
      const id = uuid();
      await insert('tenants', { id, name: 'REPORTS TEST ONLY fixture', slug: SLUG });
      t = { id };
    }
  }
  const tenantId = t.id;
  let loc = (await sb.from('locations').select('id').eq('tenant_id', tenantId).limit(1)).data?.[0];
  if (!loc) loc = (await insert('locations', { id: uuid(), tenant_id: tenantId, name: 'Reports Test Location', timezone: 'America/Chicago' }))[0];
  const cfg = (await sb.from('tenant_config').select('id').eq('tenant_id', tenantId).maybeSingle()).data;
  if (!cfg) await insert('tenant_config', { tenant_id: tenantId });
  return { tenantId, locationId: loc.id };
}

/** Delete every deletable row of the fixture tenant (never touches any other tenant). */
async function reset(tenantId) {
  const fam = ((await sb.from('families').select('id').eq('tenant_id', tenantId)).data ?? []).map(r => r.id);
  // Delete in dependency order; if the database names a child table that still points at a row, clear it and retry.
  const clearChild = async child => {
    const r = await sb.from(child).delete().eq('tenant_id', tenantId);
    if (r.error) throw new Error(`reset ${child}: ${r.error.message}`);
  };
  for (const t of ['crm_voice_calls', 'crm_suite_records', 'bookings', 'crm_threads', 'payment_events', 'sessions', 'memberships', 'session_types', 'coaches']) {
    for (let attempt = 0; ; attempt++) {
      const r = await sb.from(t).delete().eq('tenant_id', tenantId);
      if (!r.error) break;
      const child = [...r.error.message.matchAll(/on table "([a-z_]+)"/g)].pop()?.[1];
      if (!child || child === t || attempt > 6) throw new Error(`reset ${t}: ${r.error.message}`);
      await clearChild(child);
    }
  }
  if (fam.length) {
    const r1 = await sb.from('kids').delete().in('family_id', fam); if (r1.error) throw new Error(`reset kids: ${r1.error.message}`);
    const r2 = await sb.from('families').delete().eq('tenant_id', tenantId); if (r2.error) throw new Error(`reset families: ${r2.error.message}`);
  }
}

const daysAgo = n => new Date(Date.now() - n * 86_400_000).toISOString();

/** Seed the standard scenario. Everything the tests assert on is defined here, in one place. */
async function seedStandard({ tenantId, locationId }) {
  await reset(tenantId);
  const s = uuid().slice(0, 6);
  const kids = [], fams = [];
  for (let i = 1; i <= 7; i++) {
    const f = (await insert('families', { tenant_id: tenantId, primary_location_id: locationId, parent_first_name: `Parent${i}`, parent_last_name: 'Fixture', parent_email: `fx${i}-${s}@example.test` }))[0];
    const k = (await insert('kids', { family_id: f.id, first_name: `Kid${i}`, last_name: 'Fixture', date_of_birth: '2012-01-01' }))[0];
    fams.push(f.id); kids.push(k.id);
  }
  const mem = (i, o) => ({ tenant_id: tenantId, family_id: fams[i], kid_id: kids[i], ...o });
  const ms = await insert('memberships', [
    mem(0, { plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 15000, status: 'active', started_at: '2026-09-01T15:00:00Z' }),
    mem(1, { plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 15000, status: 'active', started_at: '2026-10-15T15:00:00Z' }),
    mem(2, { plan_name: 'Weekly', plan_type: 'eft', amount_cents: 10000, status: 'paused', started_at: '2026-08-01T15:00:00Z', paused_at: '2026-12-10T15:00:00Z', pause_start: '2026-12-10', pause_end: '2027-01-09' }),
    mem(3, { plan_name: 'Weekly', plan_type: 'eft', amount_cents: 10000, status: 'cancelled', started_at: '2026-07-01T15:00:00Z', cancelled_at: '2026-11-20T15:00:00Z', cancel_effective_at: '2026-11-20T15:00:00Z' }),
    mem(4, { plan_name: '10 Pack', plan_type: 'otc', amount_cents: 30000, status: 'active', started_at: '2026-11-01T15:00:00Z', sessions_total: 10, sessions_remaining: 6 }),
    mem(5, { plan_name: 'Weekly', plan_type: 'eft', amount_cents: 10000, status: 'pending_enrollment', started_at: '2026-12-15T15:00:00Z' }),
    mem(6, { plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 15000, status: 'active', started_at: '2026-06-01T15:00:00Z' }),
  ]);
  const byKid = Object.fromEntries(ms.map(m => [m.kid_id, m]));
  const M = i => byKid[kids[i]].id;
  const pay = (i, cents, at, o = {}) => ({ tenant_id: tenantId, family_id: i == null ? fams[0] : fams[i], membership_id: i == null ? null : M(i), amount_cents: cents, status: 'paid', payment_method: i == null ? 'cash' : 'eft', revenue_category: 'membership', created_at: at, ...o });
  await insert('payment_events', [
    pay(0, 15000, '2026-11-02T15:00:00Z'), pay(0, 15000, '2026-12-02T15:00:00Z'),
    pay(1, 15000, '2026-11-15T15:00:00Z'), pay(1, 15000, '2026-12-15T15:00:00Z'),
    pay(2, 10000, '2026-11-01T15:00:00Z'),
    pay(3, 10000, '2026-10-20T15:00:00Z'),
    pay(4, 30000, '2026-11-05T15:00:00Z', { payment_method: 'card' }),
    pay(6, 15000, '2026-11-03T15:00:00Z'),
    // Not revenue: failed and refunded rows must never be counted as collected.
    pay(2, 10000, '2026-12-01T15:00:00Z', { status: 'failed', error_code: 'card_declined' }),
    pay(0, 15000, '2026-11-20T15:00:00Z', { status: 'refunded' }),
    // Retail sale with no membership.
    pay(null, 5000, '2026-12-03T15:00:00Z', { revenue_category: 'retail' }),
    // Central-time day boundary: 23:59 CST on Dec 5 and 00:01 CST on Dec 6.
    pay(null, 2000, '2026-12-06T05:59:00Z', { revenue_category: 'misc' }),
    pay(null, 2000, '2026-12-06T06:01:00Z', { revenue_category: 'misc' }),
  ]);
  const coach = (await insert('coaches', { tenant_id: tenantId, primary_location_id: locationId, first_name: 'Coach', last_name: 'Fixture' }))[0];
  await insert('coach_locations', { coach_id: coach.id, location_id: locationId });
  const st = (await insert('session_types', { tenant_id: tenantId, name: 'Fixture Lesson', type_category: 'private', duration_minutes: 30, capacity: 1 }))[0];
  const booking = (i, daysBack, status = 'completed') => {
    const start = new Date(Date.now() - daysBack * 86_400_000);
    return { tenant_id: tenantId, location_id: locationId, kid_id: kids[i], coach_id: coach.id, session_type_id: st.id, scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + 1_800_000).toISOString(), status };
  };
  await insert('bookings', [
    booking(0, 2), booking(0, 9),         // Kid1: last session 2 days ago
    booking(1, 11),                         // Kid2: 11 days
    booking(4, 26),                         // Kid5: 26 days
    booking(6, 40), booking(6, 3, 'cancelled'), // Kid7: only a cancelled recent one, last completed 40 days
  ]);
  return { tenantId, locationId, kids, fams, memberships: ms, coachId: coach.id };
}

/**
 * Lead scenario (facility time is America/Chicago, UTC-6 in November). Window under test: 2026-11-01..2026-11-30.
 *   (Calls are injected in memory by the test: voice-call rows need immutable outbox rows.)
 *   A Meta    Nov 2 10:00  call +120s connected 3min, evaluation completed, membership active from Nov 5   -> converted
 *   B Meta    Nov 3 10:00  call +600s not answered, evaluation confirmed
 *   C Walk-in Nov 4 10:00  no calls, evaluation no_show
 *   D Website Nov 4 19:00  after hours, no calls, Lost ("Price")
 *   E Website Nov 6 10:00  call +30s connected, evaluation cancelled, membership pending_enrollment (not a conversion)
 *   F Meta    Nov 30 23:30 last minute of the window, nothing else
 *   G Meta    Dec 1 00:30  outside window (next day in Central, still Nov 30 in UTC? no: Dec 1 06:30Z)
 *   H Meta    Oct 31 22:30 outside window (Nov 1 04:30Z, already November in UTC)
 */
async function seedLeads({ tenantId, locationId, coachId }) {
  const s = uuid().slice(0, 6);
  const mk = async name => {
    const f = (await insert('families', { tenant_id: tenantId, primary_location_id: locationId, parent_first_name: name, parent_last_name: 'Lead', parent_email: `lead-${name}-${s}@example.test` }))[0];
    const k = (await insert('kids', { family_id: f.id, first_name: name, last_name: 'Lead', date_of_birth: '2015-01-01' }))[0];
    return { fam: f.id, kid: k.id };
  };
  const spec = {
    A: ['2026-11-03T16:00:00Z'.replace('11-03', '11-02'), 'Meta'], B: ['2026-11-03T16:00:00Z', 'Meta'], C: ['2026-11-04T16:00:00Z', 'Walk-in'],
    D: ['2026-11-05T01:00:00Z', 'Website'], E: ['2026-11-06T16:00:00Z', 'Website'], F: ['2026-12-01T05:30:00Z', 'Meta'],
    G: ['2026-12-01T06:30:00Z', 'Meta'], H: ['2026-11-01T04:30:00Z', 'Meta'],
  };
  const lead = {};
  for (const [key, [at, source]] of Object.entries(spec)) {
    const who = await mk('Lead' + key);
    const t = (await insert('crm_threads', { tenant_id: tenantId, location_id: locationId, phone: `+1555555010${key.charCodeAt(0) - 64}`, family_id: who.fam, kid_id: who.kid, created_at: at, data: { parent: 'Lead ' + key } }))[0];
    await insert('crm_suite_records', { tenant_id: tenantId, location_id: locationId, kind: 'opportunity', external_key: t.id, data: { source, stage: key === 'D' ? 'Lost' : 'New inquiry', ...(key === 'D' ? { loss_reason: 'Price' } : {}) } });
    lead[key] = { ...who, thread: t.id, at };
  }
  const plus = (key, sec) => new Date(Date.parse(lead[key].at) + sec * 1000).toISOString();
  const st = (await insert('session_types', { tenant_id: tenantId, name: 'Evaluation', type_category: 'private', duration_minutes: 30, capacity: 1 }))[0];
  const appt = (key, status, daysLater) => {
    const start = new Date(Date.parse(lead[key].at) + daysLater * 86_400_000);
    return { tenant_id: tenantId, location_id: locationId, kid_id: lead[key].kid, coach_id: coachId, session_type_id: st.id, crm_prospect_id: lead[key].thread, scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + 1_800_000).toISOString(), status, created_at: new Date(Date.parse(lead[key].at) + 3_600_000).toISOString() };
  };
  await insert('bookings', [appt('A', 'completed', 2), appt('B', 'confirmed', 3), appt('C', 'no_show', 2), appt('E', 'cancelled', 2)]);
  const mem = (key, o) => ({ tenant_id: tenantId, family_id: lead[key].fam, kid_id: lead[key].kid, plan_name: 'Unlimited', plan_type: 'eft', amount_cents: 15000, ...o });
  await insert('memberships', [
    mem('A', { status: 'active', started_at: '2026-11-05T15:00:00Z' }),
    mem('E', { status: 'pending_enrollment', started_at: '2026-11-07T15:00:00Z' }),
  ]);
  return lead;
}

module.exports = { ensureTenant, reset, seedStandard, seedLeads, daysAgo };
