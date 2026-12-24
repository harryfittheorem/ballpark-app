const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const portalRoot = path.resolve(__dirname, '..');
require.extensions['.ts'] = (module, filename) => {
  if (!filename.startsWith(portalRoot)) return;
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText,
    filename
  );
};

const { calculateLeadConversion } = require('../lib/crm/lead-conversion.ts');

test('Lead Conversion funnel, speed-to-lead, calling, source, staff, and loss reasons', () => {
  // America/Chicago in December is UTC-6:
  // 2026-12-10T16:00:00Z = 10:00 AM local (business hours)
  // 2026-12-10T04:00:00Z = 10:00 PM Dec 9 local (after hours)
  const threads = [
    {
      id: 't1',
      created_at: '2026-12-10T16:00:00Z', // 10:00 AM CST (business hours)
      family_id: 'f1',
      kid_id: 'k1',
      phone: '+15551110001',
      data: {
        parent: 'Alex Smith',
        stage: 'Enrolled',
        events: [
          { author: 'workflow', kind: 'parent SMS', at: '2026-12-10T16:00:30Z' },
        ],
      },
    },
    {
      id: 't2',
      created_at: '2026-12-10T17:00:00Z', // 11:00 AM CST (business hours)
      family_id: 'f2',
      kid_id: 'k2',
      phone: '+15551110002',
      data: {
        parent: 'Jamie Lee',
        stage: 'Evaluation booked',
        events: [
          { author: 'staff', kind: 'parent SMS', at: '2026-12-10T17:08:00Z' },
        ],
      },
    },
    {
      id: 't3',
      created_at: '2026-12-10T18:00:00Z', // 12:00 PM CST (business hours), never called
      family_id: null,
      kid_id: null,
      phone: '+15551110003',
      data: {
        parent: 'Morgan Patel',
        stage: 'Lost',
        loss_reason: 'Price too high',
      },
    },
    {
      id: 't4',
      created_at: '2026-12-11T04:00:00Z', // 10:00 PM CST Dec 10 (after hours)
      family_id: 'f4',
      kid_id: 'k4',
      phone: '+15551110004',
      data: {
        parent: 'Taylor Kim',
        stage: 'Evaluated',
      },
    },
  ];

  const opportunities = [
    { thread_id: 't1', source: 'Facebook Ads', stage: 'Enrolled', owner: 'staff-1', loss_reason: null },
    { thread_id: 't2', source: 'Facebook Ads', stage: 'Evaluation booked', owner: 'staff-1', loss_reason: null },
    { thread_id: 't3', source: 'Website Form', stage: 'Lost', owner: 'staff-2', loss_reason: 'Price too high' },
    { thread_id: 't4', source: 'Facebook Ads', stage: 'Evaluated', owner: 'staff-1', loss_reason: null },
  ];

  const calls = [
    // t1 called in 2 min (120s), connected, 3 min duration
    {
      id: 'c1',
      thread_id: 't1',
      actor_id: 'staff-1',
      method: 'outbound',
      phase: 'ended',
      customer_status: 'completed',
      customer_joined: true,
      created_at: '2026-12-10T16:02:00Z',
      ended_at: '2026-12-10T16:05:00Z',
    },
    // t2 called in 10 min (600s), missed; second call connected
    {
      id: 'c2',
      thread_id: 't2',
      actor_id: 'staff-1',
      method: 'outbound',
      phase: 'ended',
      customer_status: 'no-answer',
      customer_joined: false,
      created_at: '2026-12-10T17:10:00Z',
      ended_at: '2026-12-10T17:10:25Z',
    },
    {
      id: 'c3',
      thread_id: 't2',
      actor_id: 'staff-1',
      method: 'outbound',
      phase: 'ended',
      customer_status: 'completed',
      customer_joined: true,
      created_at: '2026-12-10T17:30:00Z',
      ended_at: '2026-12-10T17:32:00Z',
    },
    // t4 (after-hours lead) called next morning (11 hours later = 39600s), connected
    {
      id: 'c4',
      thread_id: 't4',
      actor_id: 'staff-2',
      method: 'outbound',
      phase: 'ended',
      customer_status: 'completed',
      customer_joined: true,
      created_at: '2026-12-11T15:00:00Z',
      ended_at: '2026-12-11T15:04:00Z',
    },
  ];

  const appointments = [
    // t1 booked 1 hour after lead, completed
    { id: 'a1', thread_id: 't1', kid_id: 'k1', status: 'completed', created_at: '2026-12-10T17:00:00Z', scheduled_start: '2026-12-11T16:00:00Z', coach_id: null },
    // t2 booked 2 hours after lead, no_show
    { id: 'a2', thread_id: 't2', kid_id: 'k2', status: 'no_show', created_at: '2026-12-10T19:00:00Z', scheduled_start: '2026-12-12T16:00:00Z', coach_id: null },
    // t4 booked & completed, did not convert
    { id: 'a3', thread_id: 't4', kid_id: 'k4', status: 'completed', created_at: '2026-12-11T15:15:00Z', scheduled_start: '2026-12-12T18:00:00Z', coach_id: null },
  ];

  const memberships = [
    // t1 converted 2 days later
    { id: 'm1', family_id: 'f1', kid_id: 'k1', status: 'active', started_at: '2026-12-12T16:00:00Z', created_at: '2026-12-12T16:00:00Z' },
  ];

  const report = calculateLeadConversion(
    { threads, opportunities, calls, appointments, memberships },
    {
      timezone: 'America/Chicago',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
      businessHoursOnly: true,
      staffNames: { 'staff-1': 'Coach Mike', 'staff-2': 'Sarah Front Desk' },
    }
  );

  // Funnel
  assert.equal(report.funnel.leads_in, 4);
  assert.equal(report.funnel.called, 3);
  assert.equal(report.funnel.contacted, 3);
  assert.equal(report.funnel.scheduled, 3);
  assert.equal(report.funnel.showed_up, 2);
  assert.equal(report.funnel.no_show, 1);
  assert.equal(report.funnel.converted, 1);
  assert.equal(report.funnel.booking_rate, 0.75);
  assert.equal(Number(report.funnel.show_rate.toFixed(4)), Number((2 / 3).toFixed(4)));
  assert.equal(report.funnel.close_rate, 0.5);
  assert.equal(report.funnel.overall_conversion_rate, 0.25);

  // Action lists
  assert.deepEqual(report.drilldowns.never_called, ['t3']);
  assert.deepEqual(report.drilldowns.no_show, ['t2']);
  assert.deepEqual(report.drilldowns.showed_not_converted, ['t4']);

  // Speed to lead with businessHoursOnly=true excludes t4 (after hours)
  assert.equal(report.speed_to_lead.business_hours_leads, 3);
  assert.equal(report.speed_to_lead.after_hours_leads, 1);
  assert.equal(report.speed_to_lead.evaluated_leads, 3);
  assert.equal(report.speed_to_lead.called_under_5m_count, 1);
  assert.equal(Number(report.speed_to_lead.called_under_5m_rate.toFixed(4)), Number((1 / 3).toFixed(4)));
  // Median of [120, 600] = 360s
  assert.equal(report.speed_to_lead.median_first_call_seconds, 360);
  // Automated SMS tracked separately (30s for t1)
  assert.equal(report.speed_to_lead.median_first_auto_sms_seconds, 30);

  // Calling analysis
  assert.equal(report.calling.total_calls, 4);
  assert.equal(report.calling.connected_calls, 3);
  assert.equal(report.calling.connect_rate, 0.75);
  assert.equal(report.calling.leads_never_called, 1);
  // Connected durations: 180s, 120s, 240s -> avg 180s
  assert.equal(report.calling.avg_connected_duration_seconds, 180);

  // Breakdowns & loss reasons
  assert.equal(report.by_source.length, 2);
  assert.equal(report.by_source[0].source, 'Facebook Ads');
  assert.equal(report.by_source[0].leads, 3);
  assert.equal(report.by_source[0].converted, 1);

  assert.equal(report.by_staff.length, 2);
  assert.equal(report.by_staff[0].name, 'Coach Mike');
  assert.equal(report.by_staff[0].calls_made, 3);
  assert.equal(report.by_staff[0].connected_calls, 2);
  // Coach Mike connected durations: 180s and 120s -> avg 150s
  assert.equal(report.by_staff[0].avg_connected_duration_seconds, 150);
  // Sarah Front Desk connected duration: 240s
  assert.equal(report.by_staff[1].name, 'Sarah Front Desk');
  assert.equal(report.by_staff[1].avg_connected_duration_seconds, 240);

  assert.equal(report.loss_reasons.length, 1);
  assert.equal(report.loss_reasons[0].reason, 'Price too high');
  assert.equal(report.loss_reasons[0].count, 1);
});

test('Empty cohort returns clean null rates and zero counts without crashing', () => {
  const report = calculateLeadConversion(
    { threads: [], opportunities: [], calls: [], appointments: [], memberships: [] },
    { timezone: 'America/Chicago', dateFrom: '2026-12-01', dateTo: '2026-12-31' }
  );
  assert.equal(report.funnel.leads_in, 0);
  assert.equal(report.funnel.booking_rate, null);
  assert.equal(report.funnel.show_rate, null);
  assert.equal(report.funnel.close_rate, null);
  assert.equal(report.speed_to_lead.called_under_5m_rate, null);
  assert.equal(report.calling.connect_rate, null);
  assert.equal(report.by_source.length, 0);
  assert.equal(report.by_staff.length, 0);
});

test('Export CSV fetches the file and reports a failed export instead of saving error JSON', () => {
  const fs2 = require('node:fs');
  const path2 = require('node:path');
  const ui = fs2.readFileSync(path2.join(__dirname, '../components/crm/CRMLeadConversionReport.tsx'), 'utf8');
  assert.match(ui, /onClick=\{\(\) => void downloadCsv\(\)\}/);
  assert.doesNotMatch(ui, /href=\{buildUrl\('csv'\)\}/);
  assert.match(ui, /!res\.ok \|\| !\/csv\/i\.test\(type\)/);
  assert.match(ui, /The export could not be created/);
});
