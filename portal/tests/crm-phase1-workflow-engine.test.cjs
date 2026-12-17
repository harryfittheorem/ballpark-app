const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..', '..');

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const cache = new Map();

  function loadFile(filePath) {
    const resolved = path.resolve(filePath);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const source = fs.readFileSync(resolved, 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
      },
      fileName: resolved,
    }).outputText;

    const mod = { exports: {} };
    cache.set(resolved, mod);
    const dir = path.dirname(resolved);
    const localRequire = (spec) => {
      if (spec.startsWith('@/')) {
        spec = path.join(ROOT, 'portal', spec.slice(2));
      } else if (spec.startsWith('.')) {
        spec = path.resolve(dir, spec);
      } else {
        return Module.createRequire(resolved)(spec);
      }
      for (const candidate of [spec, `${spec}.ts`, `${spec}.tsx`, `${spec}.js`, path.join(spec, 'index.ts')]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          if (candidate.endsWith('.ts') || candidate.endsWith('.tsx')) return loadFile(candidate);
          return Module.createRequire(resolved)(candidate);
        }
      }
      return Module.createRequire(resolved)(spec);
    };
    const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
    fn(localRequire, mod, mod.exports, resolved, dir);
    return mod.exports;
  }

  return loadFile(fullPath);
}

const workflowRunner = loadTsModule('portal/lib/crm/workflow-runner.ts');
const bulkMessaging = loadTsModule('portal/lib/crm/bulk-messaging.ts');

const DEF_COACH_UUID = '11111111-1111-4111-8111-111111111111';
const DEF_BOOKING_UUID = '22222222-2222-4222-8222-222222222222';
const DEF_ARCHIVED_UUID = '33333333-3333-4333-8333-333333333333';
const LOC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LOC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CONTACT_A = 'thread:cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const THREAD_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const THREAD_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const WF_1 = '44444444-4444-4444-8444-444444444444';
const RUN_1 = '55555555-5555-4555-8555-555555555555';
const RUN_2 = '66666666-6666-4666-8666-666666666666';
const BATCH_1 = '77777777-7777-4777-8777-777777777777';
const ACTOR_1 = '88888888-8888-4888-8888-888888888888';
const TENANT_1 = '99999999-9999-4999-8999-999999999999';

const SAMPLE_DEFS = [
  { id: DEF_COACH_UUID, version: 1, key: 'coach_name', label: 'Coach Name', scope: 'location', type: 'short_text', folder_id: null, order: 1, options: [], archived: false },
  { id: DEF_BOOKING_UUID, version: 1, key: 'booking_link', label: 'Booking Link', scope: 'location', type: 'url', folder_id: null, order: 2, options: [], archived: false },
  { id: DEF_ARCHIVED_UUID, version: 1, key: 'old_field', label: 'Old Field', scope: 'contact', type: 'short_text', folder_id: null, order: 3, options: [], archived: true },
];

test('1. Merge token validation allows safe built-in, UUID, key, and fallback tokens and rejects malformed/unknown tokens', () => {
  const ok = workflowRunner.validateWorkflowMergeTokens(
    'Hi {{contact.first_name|there}}, Coach {{custom.coach_name|our coach}} at {{location.name}} sent {{custom.' + DEF_BOOKING_UUID + '|https://ih.fittcoaching.ai/book}}',
    SAMPLE_DEFS,
  );
  assert.equal(ok.valid, true, `Expected valid tokens, got errors: ${ok.errors.join('; ')}`);

  assert.equal(workflowRunner.validateWorkflowMergeTokens('Hi {{contact.first_name', SAMPLE_DEFS).valid, false);
  assert.equal(workflowRunner.validateWorkflowMergeTokens('Hi {{custom.{{nested}}}}', SAMPLE_DEFS).valid, false);
  assert.equal(workflowRunner.validateWorkflowMergeTokens('Hi {{unknown.field|fallback}}', SAMPLE_DEFS).valid, false);
  assert.equal(workflowRunner.validateWorkflowMergeTokens('Hi {{custom.old_field|fallback}}', SAMPLE_DEFS).valid, false);
  assert.equal(workflowRunner.validateWorkflowMergeTokens('Hi [First Name]', SAMPLE_DEFS).valid, false);
});

test('2. Merge token resolution supports valid values, per-token fallbacks, and warns on blanked/fallback tokens without blocking', () => {
  const validValues = [
    { definition_id: DEF_COACH_UUID, subject_id: LOC_A, value: 'Alex Mercer', version: 1 },
    { definition_id: DEF_BOOKING_UUID, subject_id: LOC_A, value: 'https://ih.fittcoaching.ai/book-lead/eval', version: 1 },
  ];

  const resolved = workflowRunner.resolveWorkflowMessageText(
    'Hey {{contact.first_name|there}} ({{contact.name}}), {{custom.coach_name|our team}} at {{location.name}}: {{custom.' + DEF_BOOKING_UUID + '}}',
    {
      contactName: 'Jordan Smith',
      locationName: 'Plano Training Center',
      locationId: LOC_A,
      contactId: CONTACT_A,
      definitions: SAMPLE_DEFS,
      values: validValues,
    },
  );
  assert.equal(resolved.ok, true);
  assert.equal(
    resolved.text,
    'Hey Jordan (Jordan Smith), Alex Mercer at Plano Training Center: https://ih.fittcoaching.ai/book-lead/eval',
  );
  assert.deepEqual(resolved.warnings, []);
  assert.equal(/\{\{|\}\}/.test(resolved.text), false);

  // Empty/unset custom values use per-token fallback when supplied, or blank cleanly, and always emit warnings
  const emptyValues = [
    { definition_id: DEF_COACH_UUID, subject_id: LOC_A, value: '', version: 1 },
  ];
  const resolvedWithFallbackAndBlank = workflowRunner.resolveWorkflowMessageText(
    'Hey {{contact.first_name|there}}, Coach {{custom.coach_name}} here. Book at {{custom.booking_link|reply here to reschedule}}',
    {
      contactName: 'Jordan Smith',
      locationName: 'Plano Training Center',
      locationId: LOC_A,
      contactId: CONTACT_A,
      definitions: SAMPLE_DEFS,
      values: emptyValues,
    },
  );
  assert.equal(resolvedWithFallbackAndBlank.ok, true);
  assert.equal(resolvedWithFallbackAndBlank.text, 'Hey Jordan, Coach here. Book at reply here to reschedule');
  assert.deepEqual(resolvedWithFallbackAndBlank.warnings, [
    'Coach Name (blanked)',
    'Booking Link (used fallback)',
  ]);
  assert.equal(/\{\{|\}\}/.test(resolvedWithFallbackAndBlank.text), false);
});

test('3. time_window defers off-hours SMS to the next valid window in location IANA timezone', () => {
  const window = {
    enabled: true,
    start_time: '09:00',
    end_time: '17:00',
    days: [1, 2, 3, 4, 5], // Mon–Fri
  };

  // Friday Dec 11, 2026 at 14:00 CST (20:00 UTC) -> inside window -> null (send now)
  const inside = workflowRunner.nextWorkflowWindowStart(
    new Date('2026-12-11T20:00:00.000Z'),
    'America/Chicago',
    window,
  );
  assert.equal(inside, null);

  // Friday Dec 11, 2026 at 21:30 CST (Dec 12 03:30 UTC) -> off-hours -> defers to Monday Dec 14, 2026 09:00 CST (15:00 UTC)
  const deferredWeekend = workflowRunner.nextWorkflowWindowStart(
    new Date('2026-12-12T03:30:00.000Z'),
    'America/Chicago',
    window,
  );
  assert.ok(deferredWeekend instanceof Date);
  assert.equal(deferredWeekend.toISOString(), '2026-12-14T15:00:00.000Z');

  // Monday Dec 14, 2026 at 07:15 EST (12:15 UTC) in America/New_York -> defers to same day 09:00 EST (14:00 UTC)
  const deferredMorning = workflowRunner.nextWorkflowWindowStart(
    new Date('2026-12-14T12:15:00.000Z'),
    'America/New_York',
    window,
  );
  assert.ok(deferredMorning instanceof Date);
  assert.equal(deferredMorning.toISOString(), '2026-12-14T14:00:00.000Z');
});

test('4. Workflow runner delivers SMS even when a custom value is empty (stripping the unset token) and records workflow_id + workflow_run_id', async () => {
  const sentPayloads = [];
  const finishedCalls = [];
  const queue = [
    {
      run_id: RUN_1,
      tenant_id: TENANT_1,
      location_id: LOC_A,
      workflow_id: WF_1,
      workflow_name: 'Eval Follow-Up',
      thread_id: THREAD_A,
      cursor: 0,
      step_id: 'step-1',
      text: 'Hi {{contact.first_name}}, Coach {{custom.coach_name}} here!',
      attempt_key: '10000000-0000-4000-8000-000000000001',
      actor_id: ACTOR_1,
      contact_id: CONTACT_A,
      contact_name: 'Jordan Smith',
      thread_revision: 3,
      location_name: 'Plano Training Center',
      location_timezone: 'America/Chicago',
    },
    {
      run_id: RUN_2,
      tenant_id: TENANT_1,
      location_id: LOC_B,
      workflow_id: WF_1,
      workflow_name: 'Eval Follow-Up',
      thread_id: THREAD_B,
      cursor: 0,
      step_id: 'step-1',
      text: 'Hi {{contact.first_name}}, Coach {{custom.coach_name}} here!',
      attempt_key: '10000000-0000-4000-8000-000000000002',
      actor_id: ACTOR_1,
      contact_id: `thread:${THREAD_B}`,
      contact_name: 'Taylor Jones',
      thread_revision: 1,
      location_name: 'Clearwater Training Center',
      location_timezone: 'America/New_York',
    },
  ];

  // Simulate atomic claim so a second overlapping tick gets [] (no double-send).
  let claimedOnce = false;
  const deps = {
    advanceAll: async (loc) => {
      assert.equal(loc, null, 'Multi-location tick must pass null locationId');
      return { locations_processed: 2, pending_sms_count: 2 };
    },
    claimPendingSms: async () => {
      if (claimedOnce) return [];
      claimedOnce = true;
      return queue;
    },
    loadCustomData: async (locationId) => ({
      definitions: SAMPLE_DEFS,
      values: locationId === LOC_A
        ? [{ definition_id: DEF_COACH_UUID, subject_id: LOC_A, value: 'Alex Mercer', version: 1 }]
        : [{ definition_id: DEF_COACH_UUID, subject_id: LOC_B, value: '', version: 1 }], // Empty on LOC_B!
    }),
    sendLive: async (_ctx, _loc, _channel, body) => {
      sentPayloads.push(body);
      return { status: 'accepted', provider_id: 'SM1234567890abcdef1234567890abcdef' };
    },
    finishSms: async (args) => {
      finishedCalls.push(args);
    },
  };

  const [tick1, tick2] = await Promise.all([
    workflowRunner.advanceWorkflowsAcrossLocations({ locationId: null, preview: false }, deps),
    workflowRunner.advanceWorkflowsAcrossLocations({ locationId: null, preview: false }, deps),
  ]);

  assert.equal(tick1.locations_processed, 2);
  assert.equal(tick1.sent, 2);
  assert.equal(tick1.failed, 0);
  assert.equal(tick2.pending_sms_claimed, 0);
  assert.equal(tick2.sent, 0);

  // Both RUN_1 and RUN_2 were sent with workflow_id + workflow_run_id attribution and no raw {{...}}
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[0].text, 'Hi Jordan, Coach Alex Mercer here!');
  assert.equal(sentPayloads[0].workflow_id, WF_1);
  assert.equal(sentPayloads[0].workflow_run_id, RUN_1);

  assert.equal(sentPayloads[1].text, 'Hi Taylor, Coach here!');
  assert.equal(/\{\{|\}\}/.test(sentPayloads[1].text), false);
  assert.equal(sentPayloads[1].workflow_id, WF_1);
  assert.equal(sentPayloads[1].workflow_run_id, RUN_2);

  const firstCall = finishedCalls.find(c => c.runId === RUN_1);
  assert.ok(firstCall);
  assert.equal(firstCall.ok, true);
  assert.doesNotMatch(firstCall.reason, /Warning:/);

  const secondCall = finishedCalls.find(c => c.runId === RUN_2);
  assert.ok(secondCall);
  assert.equal(secondCall.ok, true);
  assert.match(secondCall.reason, /Warning: unset merge token\(s\): Coach Name \(blanked\)/);
});

test('5. Bulk dispatcher records bulk_batch_id across multiple locations without double-sending', async () => {
  const sentPayloads = [];
  let claimedOnce = false;
  const items = [
    {
      recipient_id: '20000000-0000-4000-8000-000000000001',
      batch_id: BATCH_1,
      tenant_id: TENANT_1,
      location_id: LOC_A,
      contact_id: CONTACT_A,
      family_id: null,
      thread_id: THREAD_A,
      contact_name: 'Jordan Smith',
      endpoint: '+15551234567',
      attempt_key: '30000000-0000-4000-8000-000000000001',
      channel: 'sms',
      actor_id: ACTOR_1,
      subject_template: null,
      body_template: 'Hello {{contact.first_name}} from {{location.name}}',
      batch_name: 'Spring Tryouts Drip',
    },
    {
      recipient_id: '20000000-0000-4000-8000-000000000002',
      batch_id: BATCH_1,
      tenant_id: TENANT_1,
      location_id: LOC_B,
      contact_id: `thread:${THREAD_B}`,
      family_id: null,
      thread_id: THREAD_B,
      contact_name: 'Taylor Jones',
      endpoint: '+15557654321',
      attempt_key: '30000000-0000-4000-8000-000000000002',
      channel: 'sms',
      actor_id: ACTOR_1,
      subject_template: null,
      body_template: 'Hello {{contact.first_name}} from {{location.name}}',
      batch_name: 'Spring Tryouts Drip',
    },
  ];

  const deps = {
    claimDue: async (loc) => {
      assert.equal(loc, null);
      if (claimedOnce) return [];
      claimedOnce = true;
      return items;
    },
    loadChannelStatus: async () => ({ ready: true, mode: 'live' }),
    loadLocationMeta: async (loc) => ({
      name: loc === LOC_A ? 'Plano Training Center' : 'Clearwater Training Center',
      timezone: loc === LOC_A ? 'America/Chicago' : 'America/New_York',
    }),
    loadCustomData: async () => ({ definitions: [], values: [] }),
    ensureThread: async (item) => ({
      thread_id: item.thread_id,
      thread_revision: 1,
      is_dnd: false,
      phone: item.endpoint,
      email: null,
    }),
    sendLive: async (_ctx, _loc, _channel, body) => {
      sentPayloads.push(body);
      return { status: 'accepted', provider_id: 'SM00000000000000000000000000000001' };
    },
    finishRecipient: async () => ({}),
    sleep: async () => undefined,
  };

  const [tick1, tick2] = await Promise.all([
    bulkMessaging.dispatchDueBulkRecipients({ locationId: null, limit: 25, paceMs: 0 }, deps),
    bulkMessaging.dispatchDueBulkRecipients({ locationId: null, limit: 25, paceMs: 0 }, deps),
  ]);

  assert.equal(tick1.claimed, 2);
  assert.equal(tick1.sent, 2);
  assert.equal(tick2.claimed, 0);
  assert.equal(tick2.sent, 0);
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[0].bulk_batch_id, BATCH_1);
  assert.equal(sentPayloads[1].bulk_batch_id, BATCH_1);
});

test('6. SQL migrations define attribution columns/indexes, stop_on_response, time_window, and guarded pg_cron schedules', () => {
  const engineSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20261216000010_crm_phase1_workflow_engine.sql'),
    'utf8',
  );
  const cronSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20261216000100_crm_phase1_pg_cron.sql'),
    'utf8',
  );

  // Attribution columns + indexes
  assert.match(engineSql, /ADD COLUMN IF NOT EXISTS workflow_id uuid REFERENCES public\.crm_suite_records\(id\)/);
  assert.match(engineSql, /ADD COLUMN IF NOT EXISTS workflow_run_id uuid REFERENCES public\.crm_suite_records\(id\)/);
  assert.match(engineSql, /ADD COLUMN IF NOT EXISTS bulk_batch_id uuid REFERENCES public\.crm_bulk_batches\(id\)/);
  assert.match(engineSql, /crm_messaging_attempts_loc_workflow_idx/);
  assert.match(engineSql, /crm_messaging_attempts_loc_bulk_batch_idx/);

  // stop_on_response in crm_messaging_receive: only stops stop_on_response = true runs, leaves false untouched
  assert.match(engineSql, /COALESCE\(\(data->'snapshot'->>'stop_on_response'\)::boolean, false\) = true/);
  assert.match(engineSql, /'status', 'stopped_on_response'/);
  assert.match(engineSql, /UPDATE public\.crm_outbox[\s\S]*SET status = 'suppressed'/);

  // time_window in crm_suite_advance
  assert.match(engineSql, /crm_workflow_next_window_start\(now\(\), v_tz, d->'snapshot'->'time_window'\)/);
  assert.match(engineSql, /'next_run_at', v_next_window/);

  // Multi-location advance + SKIP LOCKED
  assert.match(engineSql, /CREATE OR REPLACE FUNCTION public\.crm_suite_advance_all/);
  assert.match(engineSql, /FOR UPDATE OF r SKIP LOCKED/);

  // Guarded pg_cron schedules
  assert.match(cronSql, /pg_extension WHERE extname = 'pg_cron'/);
  assert.match(cronSql, /pg_extension WHERE extname = 'pg_net'/);
  assert.match(cronSql, /'crm-workflow-advance'/);
  assert.match(cronSql, /'crm-bulk-messaging-dispatch'/);
  assert.match(cronSql, /\/api\/crm\/workflows\/advance/);
  assert.match(cronSql, /\/api\/crm\/bulk-messaging\/dispatch/);
});
