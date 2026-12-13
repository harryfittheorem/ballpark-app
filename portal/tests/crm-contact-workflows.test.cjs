const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file);

const {
  groupContactWorkflowRuns,
  workflowRunStatusLabel,
  workflowTriggerLabel,
} = require('../lib/crm/contact-workflows.ts');

test('groups active and past workflow runs across multiple linked threads and resolves pinned snapshot names', () => {
  const snapshot = {
    workflows: [
      {
        id: 'wf-active',
        name: 'New Lead Follow-Up',
        trigger: 'lead_created',
        version: 3,
        status: 'published',
        steps: [],
        published_steps: [],
        pause_new: false,
        pause_outbound: false,
        reentry: 'never',
      },
    ],
    records: [
      {
        id: 'run-1',
        kind: 'run',
        external_key: 'k1',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-05T14:00:00Z',
        data: {
          workflow_id: 'wf-active',
          thread_id: 'thread-a',
          status: 'waiting',
          version: 3,
          entered_at: '2026-12-01T10:00:00Z',
          next_at: '2026-12-06T14:00:00Z',
        },
      },
      {
        id: 'run-2',
        kind: 'run',
        external_key: 'k2',
        created_at: '2026-12-02T10:00:00Z',
        updated_at: '2026-12-06T09:00:00Z',
        data: {
          workflow_id: 'wf-archived',
          thread_id: 'thread-b',
          status: 'held',
          reason: 'STOP',
          entered_at: '2026-12-02T10:00:00Z',
          snapshot: { name: 'Pinned Nurture Sequence', trigger: 'stage_changed', version: 2 },
        },
      },
      {
        id: 'run-3',
        kind: 'run',
        external_key: 'k3',
        created_at: '2026-11-20T10:00:00Z',
        updated_at: '2026-11-22T12:00:00Z',
        data: {
          workflow_id: 'wf-deleted',
          thread_id: 'thread-a',
          status: 'exited',
          reason: 'Authoritative booking goal',
          entered_at: '2026-11-20T10:00:00Z',
          snapshot: { name: 'Speed-to-Lead SMS', trigger: 'lead_created', version: 1 },
        },
      },
      {
        id: 'run-4',
        kind: 'run',
        external_key: 'k4',
        created_at: '2026-11-25T10:00:00Z',
        updated_at: '2026-11-26T15:00:00Z',
        data: {
          workflow_id: 'wf-active',
          thread_id: 'thread-b',
          status: 'completed',
          exit_reason: 'End of pinned version',
          entered_at: '2026-11-25T10:00:00Z',
        },
      },
      {
        id: 'run-other',
        kind: 'run',
        external_key: 'k5',
        created_at: '2026-12-07T10:00:00Z',
        updated_at: '2026-12-07T10:00:00Z',
        data: {
          workflow_id: 'wf-active',
          thread_id: 'thread-other',
          status: 'active',
        },
      },
    ],
  };

  const result = groupContactWorkflowRuns(snapshot, ['thread-a', 'thread-b']);
  assert.equal(result.active.length, 2);
  assert.equal(result.past.length, 2);

  // Active sorted newest first: run-2 (Dec 6) then run-1 (Dec 5)
  assert.equal(result.active[0].id, 'run-2');
  assert.equal(result.active[0].workflow_name, 'Pinned Nurture Sequence');
  assert.equal(result.active[0].status, 'held');
  assert.equal(result.active[0].reason, 'STOP');
  assert.equal(result.active[0].trigger, 'stage_changed');
  assert.equal(result.active[0].version, 2);

  assert.equal(result.active[1].id, 'run-1');
  assert.equal(result.active[1].workflow_name, 'New Lead Follow-Up');
  assert.equal(result.active[1].status, 'waiting');
  assert.equal(result.active[1].next_at, '2026-12-06T14:00:00Z');

  // Past sorted newest first: run-4 (Nov 26) then run-3 (Nov 22)
  assert.equal(result.past[0].id, 'run-4');
  assert.equal(result.past[0].workflow_name, 'New Lead Follow-Up');
  assert.equal(result.past[0].reason, 'End of pinned version');

  assert.equal(result.past[1].id, 'run-3');
  assert.equal(result.past[1].workflow_name, 'Speed-to-Lead SMS');
  assert.equal(result.past[1].reason, 'Authoritative booking goal');
});

test('returns empty groups when snapshot or thread list is empty and formats labels cleanly', () => {
  assert.deepEqual(groupContactWorkflowRuns(null, ['thread-a']), { active: [], past: [] });
  assert.deepEqual(groupContactWorkflowRuns({ workflows: [], records: [] }, []), { active: [], past: [] });
  assert.equal(workflowRunStatusLabel('waiting'), 'Waiting');
  assert.equal(workflowRunStatusLabel('exited'), 'Exited');
  assert.equal(workflowTriggerLabel('lead_created'), 'Contact created');
  assert.equal(workflowTriggerLabel('booking'), 'Booking updated');
});
