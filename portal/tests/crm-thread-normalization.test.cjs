const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const portalRoot = path.resolve(__dirname, '..');
const Module = require('node:module');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(portalRoot, request.slice(2)), parent, isMain, options);
  }
  return origResolve.call(this, request, parent, isMain, options);
};

require.extensions['.ts'] = require.extensions['.tsx'] = (m, f) =>
  m._compile(
    ts.transpileModule(fs.readFileSync(f, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    f,
  );
require.extensions['.css'] = (m) => {
  m.exports = {};
};

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { normalizeCRMState, normalizeCRMThread } = require('../lib/crm/normalize.ts');
const { localSQL, literal, fixtureLocation: L, fixtureTenant: T } = require('../lib/crm/local.ts');
const Inbox = require('../components/crm/CRMInboxExperience.tsx').default;
const CallingProvider = require('../components/crm/CRMContactCalling.tsx').default;
const AdminError = require('../app/admin/error.tsx').default;

const U = '90000000-0000-0000-0000-000000000001';
const ctx = { preview: true, userId: U, role: 'owner', tenantId: T, locations: [{ id: L, name: 'Clearwater' }] };

before(() => {
  execFileSync('python', ['scripts/crm-preview.py', 'reset'], {
    cwd: path.resolve(__dirname, '../..'),
    stdio: 'pipe',
  });
});

test('crm_snapshot returns safe defaults for incomplete crm_threads rows and preserves existing fields', async () => {
  const incompleteId = '70000000-0000-0000-0000-000000000099';
  const incompleteData = {
    adult: 'Plano Parent',
    athlete: 'Jake',
    custom_note: 'keep-me',
  };
  await localSQL(
    `INSERT INTO crm_threads(id, tenant_id, location_id, phone, data)
     VALUES ('${incompleteId}', '${T}', '${L}', '+15005550199', ${literal(incompleteData)});
     SELECT true;`,
  );

  const snapshot = await localSQL(`SELECT crm_snapshot('${L}');`, ctx);
  const thread = snapshot.threads.find((t) => t.id === incompleteId);
  assert.ok(thread, 'Expected incomplete thread to be returned by crm_snapshot');
  assert.equal(thread.parent, 'Plano Parent');
  assert.equal(thread.adult, 'Plano Parent');
  assert.equal(thread.athlete, 'Jake');
  assert.equal(thread.custom_note, 'keep-me');
  assert.deepEqual(thread.events, []);
  assert.deepEqual(thread.offered, []);
  assert.equal(thread.revision, 0);
  assert.equal(thread.sms_draft, '');
  assert.equal(thread.note_draft, '');
  assert.equal(thread.verified, false);
  assert.equal(thread.hold, null);
  assert.equal(thread.booking, null);
  assert.equal(thread.callback, null);
  assert.equal(thread.nurture.status, 'paused');
  assert.equal(thread.nurture.reason, '');
  assert.equal(thread.nurture.version, 1);

  // Also verify null-valued fields are normalized safely by crm_normalize_thread_data
  const nullFieldId = '70000000-0000-0000-0000-000000000098';
  await localSQL(
    `INSERT INTO crm_threads(id, tenant_id, location_id, phone, data)
     VALUES ('${nullFieldId}', '${T}', '${L}', '+15005550198',
       ${literal({ parent: '', adult: 'Second Plano Parent', events: null, offered: null, nurture: null, revision: null })});
     SELECT true;`,
  );
  const snapshot2 = await localSQL(`SELECT crm_snapshot('${L}');`, ctx);
  const thread2 = snapshot2.threads.find((t) => t.id === nullFieldId);
  assert.equal(thread2.parent, 'Second Plano Parent');
  assert.deepEqual(thread2.events, []);
  assert.deepEqual(thread2.offered, []);
  assert.equal(thread2.revision, 0);
  assert.equal(thread2.nurture.status, 'paused');
});

test('normalizeCRMState and normalizeCRMThread normalize incomplete payloads without losing extra keys', () => {
  const partialThread = {
    id: 't-plano-1',
    phone: '+14695550101',
    adult: 'Sarah Miller',
    athlete: 'Liam',
  };
  const normalized = normalizeCRMThread(partialThread);
  assert.equal(normalized.parent, 'Sarah Miller');
  assert.equal(normalized.athlete, 'Liam');
  assert.deepEqual(normalized.events, []);
  assert.deepEqual(normalized.offered, []);
  assert.equal(normalized.revision, 0);
  assert.equal(normalized.sms_draft, '');
  assert.equal(normalized.note_draft, '');
  assert.equal(normalized.verified, false);
  assert.equal(normalized.hold, null);
  assert.equal(normalized.booking, null);
  assert.equal(normalized.callback, null);
  assert.deepEqual(normalized.nurture, { status: 'paused', reason: '', due: '', version: 1 });

  const state = normalizeCRMState({
    location: { id: 'loc-1', name: 'Plano Training Center' },
    threads: [partialThread],
  });
  assert.equal(state.location.timezone, 'UTC');
  assert.equal(state.location.connection, 'missing');
  assert.equal(state.threads.length, 1);
  assert.equal(state.threads[0].parent, 'Sarah Miller');
  assert.deepEqual(state.slots, []);
  assert.equal(state.workflow.authority, 'draft');
  assert.deepEqual(state.workflow.history, []);
});

test('CRMInboxExperience renders an incomplete thread missing nurture, events, offered, parent, and revision', () => {
  const incompleteThread = {
    id: 't-plano-incomplete',
    adult: 'Sarah Miller',
    athlete: 'Liam',
    phone: '+14695550101',
    stage: 'New inquiry',
  };
  const html = renderToStaticMarkup(
    React.createElement(
      CallingProvider,
      { actorId: 'test-actor', locationId: 'plano-loc', preview: true },
      React.createElement(Inbox, {
        state: {
          location: {
            id: 'plano-loc',
            name: 'Plano Training Center',
            timezone: 'America/Chicago',
            sender: '+14695550001',
            connection: 'rehearsal',
            simulated: false,
          },
          threads: [incompleteThread],
          slots: [],
          workflow: {
            version: 1,
            enabled: false,
            delay_minutes: 30,
            wording: '',
            authority: 'draft',
            knowledge: '',
            history: [],
          },
        },
        actorId: 'test-actor',
        selectedId: incompleteThread.id,
        canManage: true,
        preview: true,
        busy: false,
        smsDraft: '',
        noteDraft: '',
        onDraft() {},
        onSelect() {},
        async onCommand() {
          throw new Error('Rendering must never send a command');
        },
        async onRefresh() {},
        onSettings() {},
        onTools() {},
        onContacts() {},
        onOpenContact() {},
      }),
    ),
  );
  assert.match(html, /Sarah Miller/);
  assert.match(html, /\+14695550101/);
  assert.match(html, /Plano Training Center/);
});

test('AdminError renders a recovery alert with retry button and link back to /admin', () => {
  const html = renderToStaticMarkup(React.createElement(AdminError, { reset() {} }));
  assert.match(html, /role="alert"/);
  assert.match(html, /Unable to load this page/);
  assert.match(html, /Try again/);
  assert.match(html, /href="\/admin"/);
});

test('CRMWorkspace normalizes incomplete thread payloads and renders without throwing', () => {
  // Stub next/dynamic and next/navigation so CRMWorkspace can be rendered in Node test runtime.
  const dynamicId = require.resolve('next/dynamic', { paths: [portalRoot] });
  const navId = require.resolve('next/navigation', { paths: [portalRoot] });
  const prevDynamic = require.cache[dynamicId];
  const prevNav = require.cache[navId];
  require.cache[dynamicId] = {
    id: dynamicId,
    filename: dynamicId,
    loaded: true,
    exports: () => () => null,
  };
  require.cache[navId] = {
    id: navId,
    filename: navId,
    loaded: true,
    exports: { useSearchParams: () => new URLSearchParams(), usePathname: () => '/owner/crm' },
  };
  try {
    const Workspace = require('../components/crm/CRMWorkspace.tsx').default;
    const html = renderToStaticMarkup(
      React.createElement(Workspace, {
        preview: true,
        portal: true,
        initialLocation: 'plano-loc',
        initialActor: 'test-actor',
      }),
    );
    assert.match(html, /Loading Clubhouse CRM/);

    // Verify all CRMWorkspace thread derivations succeed on normalized incomplete threads.
    const state = normalizeCRMState({
      location: { id: 'plano-loc', name: 'Plano Training Center', timezone: 'America/Chicago' },
      threads: [
        { id: 't-1', adult: 'Plano Parent 1', phone: '+14695550101' },
        { id: 't-2', parent: '', adult: 'Plano Parent 2', phone: '+14695550102', nurture: null, events: null, offered: null },
      ],
      slots: [{ id: 'slot-1', starts_at: '2026-12-20T18:00:00Z', ends_at: '2026-12-20T18:30:00Z', coach: 'Coach A', cage: 'Cage 1', available: true }],
    });
    const priorityThreads = state.threads.filter(
      (item) => (item.callback && item.callback.status !== 'complete') || item.hold || !item.owner || item.nurture?.status === 'blocked',
    );
    const needsReply = state.threads.filter(
      (t) => t.hold !== 'STOP' && (t.events ?? []).filter((e) => e.kind === 'parent SMS').at(-1)?.author === 'parent',
    );
    const availableSlots = state.slots.filter((slot) => slot.available || (state.threads[0].offered ?? []).includes(slot.id));
    assert.equal(priorityThreads.length, 2);
    assert.equal(needsReply.length, 0);
    assert.equal(availableSlots.length, 1);
    assert.equal(state.threads[0].parent, 'Plano Parent 1');
    assert.equal(state.threads[1].parent, 'Plano Parent 2');
  } finally {
    if (prevDynamic) require.cache[dynamicId] = prevDynamic;
    else delete require.cache[dynamicId];
    if (prevNav) require.cache[navId] = prevNav;
    else delete require.cache[navId];
  }
});
