const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function loadSrc(file, requireMap = {}) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (id.startsWith('./')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        return loadSrc(path.relative(repo, withTs), requireMap);
      }
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

test('lead thread initialization includes revision 0 and empty events array, and route returns revision', () => {
  const leadsRoute = loadSrc('portal/app/api/owner/leads/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
    '@/lib/mobileStaffAuth': { requireOwnerAdmin: async () => ({ ok: false, status: 401, error: 'Unauthorized' }) },
    '@/lib/supabase/serviceClient': { createServiceClient: () => ({}) },
  });

  const data = leadsRoute.buildInitialLeadThreadData({
    name: 'Taylor Brooks',
    email: 'taylor@example.com',
    source: 'GM phone',
  });

  assert.equal(data.parent, 'Taylor Brooks');
  assert.equal(data.revision, 0);
  assert.deepEqual(data.events, []);
  assert.equal(data.stage, 'New Lead');
  assert.equal(data.contact_kind, 'lead');

  const routeSource = fs.readFileSync(path.join(repo, 'portal/app/api/owner/leads/route.ts'), 'utf8');
  assert.match(routeSource, /revision:\s*0/);
  assert.match(routeSource, /thread_id:\s*existing\.data\.id,\s*\n\s*revision,/);
});

test('reducer syncs thread revision across consecutive sends and stores inline error reasons', () => {
  const { createOwnerState } = loadSrc('src/owner/fixtures.ts');
  const { ownerReducer } = loadSrc('src/owner/reducer.ts');

  let state = createOwnerState();
  const threadId = 'jordan';
  const startRev = state.threads.find((t) => t.id === threadId).revision;
  assert.equal(startRev, 3);

  // First send succeeds and syncs server revision 4
  state = ownerReducer(state, {
    type: 'send-message',
    threadId,
    messageId: 'msg-1',
    text: 'First reply',
    atLabel: '10:01 AM',
  });
  assert.equal(state.threads.find((t) => t.id === threadId).unreplied, false);
  state = ownerReducer(state, {
    type: 'settle-message',
    threadId,
    messageId: 'msg-1',
    revision: 4,
  });
  assert.equal(state.threads.find((t) => t.id === threadId).revision, 4);

  // Second consecutive send fails with explicit reason stored inline on the bubble
  state = ownerReducer(state, {
    type: 'send-message',
    threadId,
    messageId: 'msg-2',
    text: 'Second reply',
    atLabel: '10:02 AM',
  });
  state = ownerReducer(state, {
    type: 'fail-message',
    threadId,
    messageId: 'msg-2',
    error: 'Contact is on DND (replied STOP)',
  });
  const failedMsg = state.threads.find((t) => t.id === threadId).messages.find((m) => m.id === 'msg-2');
  assert.equal(failedMsg.failed, true);
  assert.equal(failedMsg.pending, false);
  assert.equal(failedMsg.error, 'Contact is on DND (replied STOP)');

  // Retry clears the inline error and settle syncs revision 5
  state = ownerReducer(state, { type: 'retry-message', threadId, messageId: 'msg-2' });
  const retryingMsg = state.threads.find((t) => t.id === threadId).messages.find((m) => m.id === 'msg-2');
  assert.equal(retryingMsg.pending, true);
  assert.equal(retryingMsg.failed, false);
  assert.equal(retryingMsg.error, undefined);

  state = ownerReducer(state, {
    type: 'settle-message',
    threadId,
    messageId: 'msg-2',
    revision: 5,
  });
  assert.equal(state.threads.find((t) => t.id === threadId).revision, 5);
});

test('revision conflict helper and snapshot extraction recover latest server revision', () => {
  const snapshot = loadSrc('src/owner/snapshot.ts');
  assert.equal(snapshot.isRevisionConflictError(409, 'Conversation changed. Reload and review your draft.'), true);
  assert.equal(snapshot.isRevisionConflictError(409, 'Contact is on DND (replied STOP)'), false);
  assert.equal(snapshot.isRevisionConflictError(500, 'Conversation changed'), false);

  const serverPayload = {
    state: {
      threads: [
        {
          id: 't-lead',
          parent: 'Alex Morgan',
          phone: '+15125550199',
          stage: 'New Lead',
          revision: 7,
          events: [{ id: 'e1', author: 'staff', body: 'Hi!', at: '2026-12-21T15:00:00.000Z' }],
        },
      ],
    },
  };
  const extracted = snapshot.extractThreadFromSnapshot(serverPayload, 't-lead', 'Clearwater');
  assert.ok(extracted);
  assert.equal(extracted.revision, 7);
  assert.equal(extracted.unreplied, false);
  assert.equal(extracted.channel, 'SMS');
});

test('buildAppMessageThreads scopes by location, resolves names, fixes direction, and computes unreplied status', () => {
  const { buildAppMessageThreads } = loadSrc('src/owner/snapshot.ts');

  const LOC_A = '11111111-1111-4111-8111-111111111111';
  const LOC_B = '22222222-2222-4222-8222-222222222222';

  const rows = [
    // Newest message is inbound from parent -> unreplied: true
    {
      id: 'm2',
      created_at: '2026-12-21T16:10:00.000Z',
      sender_user_id: 'parent-1',
      sender_display: 'David Chen',
      recipient_family_id: 'fam-1',
      recipient_kid_id: 'kid-1',
      recipient_coach_user_id: 'gm-1',
      message_text: 'Can Maya come at 5 instead?',
      recipient_kid: { first_name: 'Maya', last_name: 'Chen' },
      recipient_family: {
        primary_location_id: LOC_A,
        parent_first_name: 'David',
        parent_last_name: 'Chen',
        parent_phone: '5125550148',
      },
    },
    // Earlier outbound reply from GM -> from: 'us'
    {
      id: 'm1',
      created_at: '2026-12-21T15:00:00.000Z',
      sender_user_id: 'gm-1',
      sender_display: 'Infinite Hitting',
      recipient_family_id: 'fam-1',
      recipient_kid_id: 'kid-1',
      recipient_coach_user_id: null,
      message_text: 'See you at 4!',
      recipient_kid: { first_name: 'Maya', last_name: 'Chen' },
      recipient_family: {
        primary_location_id: LOC_A,
        parent_first_name: 'David',
        parent_last_name: 'Chen',
        parent_phone: '5125550148',
      },
    },
    // Thread where GM sent the latest reply -> unreplied: false
    {
      id: 'm3',
      created_at: '2026-12-21T14:30:00.000Z',
      sender_user_id: 'gm-1',
      sender_display: 'Infinite Hitting',
      recipient_family_id: 'fam-2',
      recipient_kid_id: 'kid-2',
      recipient_coach_user_id: null,
      message_text: 'All set for Thursday!',
      recipient_kid: { first_name: 'Liam', last_name: 'Henderson' },
      recipient_family: {
        primary_location_id: LOC_A,
        parent_first_name: 'Nora',
        parent_last_name: 'Henderson',
        parent_phone: null,
      },
    },
    // Different location -> must be excluded
    {
      id: 'm4',
      created_at: '2026-12-21T17:00:00.000Z',
      sender_user_id: 'parent-3',
      sender_display: 'Other Location Parent',
      recipient_family_id: 'fam-3',
      recipient_kid_id: 'kid-3',
      recipient_coach_user_id: 'gm-2',
      message_text: 'Should not appear in LOC_A',
      recipient_kid: { first_name: 'Sam', last_name: 'Other' },
      recipient_family: {
        primary_location_id: LOC_B,
        parent_first_name: 'Other',
        parent_last_name: 'Parent',
        parent_phone: '5125559999',
      },
    },
  ];

  const threads = buildAppMessageThreads(rows, LOC_A, 'Clearwater');
  assert.equal(threads.length, 2);

  const chen = threads.find((t) => t.id === 'app:kid-1');
  assert.ok(chen);
  assert.equal(chen.name, 'David Chen (Maya Chen)');
  assert.equal(chen.channel, 'App');
  assert.equal(chen.unreplied, true);
  assert.deepEqual(chen.messages.map((m) => [m.id, m.from]), [['m1', 'us'], ['m2', 'them']]);

  const henderson = threads.find((t) => t.id === 'app:kid-2');
  assert.ok(henderson);
  assert.equal(henderson.name, 'Nora Henderson (Liam Henderson)');
  assert.equal(henderson.unreplied, false);
  assert.equal(henderson.messages[0].from, 'us');
});

test('mergeLocationThreads combines CRM SMS and App threads by recency and resolveThreadChannel routes accurately', () => {
  const { mergeLocationThreads, resolveThreadChannel } = loadSrc('src/owner/snapshot.ts');

  const crm = [{
    id: 'crm-1',
    name: 'Jordan Ellis',
    initials: 'JE',
    phone: '+15125550192',
    locationLabel: 'Clearwater',
    stage: 'New Lead',
    atLabel: 'Dec 21, 3:00 PM',
    lastAtMs: Date.parse('2026-12-21T15:00:00.000Z'),
    channel: 'SMS',
    unreplied: true,
    isNewLead: true,
    revision: 1,
    familyId: null,
    kidId: null,
    messages: [],
  }];

  const app = [{
    id: 'app:kid-1',
    name: 'David Chen (Maya Chen)',
    initials: 'DC',
    phone: '5125550148',
    locationLabel: 'Clearwater',
    stage: 'Member',
    atLabel: 'Dec 21, 4:10 PM',
    lastAtMs: Date.parse('2026-12-21T16:10:00.000Z'),
    channel: 'App',
    unreplied: true,
    isNewLead: false,
    revision: 0,
    familyId: 'fam-1',
    kidId: 'kid-1',
    messages: [],
  }];

  const merged = mergeLocationThreads(crm, app);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'app:kid-1');
  assert.equal(merged[1].id, 'crm-1');
  assert.equal(resolveThreadChannel(merged[0]), 'app');
  assert.equal(resolveThreadChannel(merged[1]), 'sms');
});

test('All mode includes replied threads while Unreplied mode only shows unreplied queue', () => {
  const { createOwnerState } = loadSrc('src/owner/fixtures.ts');
  const { filterThreads, unrepliedSections } = loadSrc('src/owner/logic.ts');

  const state = createOwnerState();
  const allQueue = filterThreads(state.threads, '', 'all', 'recent');
  const unrepliedQueue = filterThreads(state.threads.filter((t) => t.unreplied), '', 'all', 'recent');
  const sections = unrepliedSections(allQueue);

  assert.ok(allQueue.some((t) => t.id === 'david-chen' && !t.unreplied), 'replied thread must be in All queue');
  assert.equal(unrepliedQueue.some((t) => t.id === 'david-chen'), false, 'replied thread must not be in Unreplied queue');
  assert.equal(
    sections.priorities.length + sections.callbacks.length + sections.unreplied.length,
    unrepliedQueue.length,
  );
});

test('starting a conversation matches by familyId/threadId and builds an App fallback thread when no existing thread', () => {
  const { findThreadForMember } = loadSrc('src/owner/comms.ts');
  const { buildAppThreadForMember } = loadSrc('src/owner/snapshot.ts');
  const { createOwnerState } = loadSrc('src/owner/fixtures.ts');
  const { ownerReducer } = loadSrc('src/owner/reducer.ts');

  const state = createOwnerState();
  const liam = state.members.find((m) => m.id === 'liam');
  assert.equal(findThreadForMember(state.threads, liam), null);

  // Live member where id === kid.id and familyId === family.id
  const liveMember = {
    ...liam,
    id: 'kid-uuid-1',
    kidId: 'kid-uuid-1',
    familyId: 'maya',
    phone: null,
  };
  const matched = findThreadForMember(state.threads, liveMember);
  assert.equal(matched?.id, 'david-chen');

  // Fallback in-app thread creation + upsert
  const appThread = buildAppThreadForMember(liam, 'Frisco Academy', '10:05 AM');
  assert.equal(appThread.id, 'app:kid-liam');
  assert.equal(appThread.channel, 'App');
  assert.equal(appThread.name, 'Nora Henderson (Liam Henderson)');

  const next = ownerReducer(state, { type: 'upsert-thread', thread: appThread });
  assert.equal(next.threads[0].id, 'app:kid-liam');
  assert.equal(findThreadForMember(next.threads, liam)?.id, 'app:kid-liam');
});

test('MessagesScreen, NewMessageSheet, and MemberProfileScreen wire all required UX pieces', () => {
  const messagesSrc = fs.readFileSync(path.join(repo, 'src/screens/Owner/MessagesScreen.tsx'), 'utf8');
  const pickerSrc = fs.readFileSync(path.join(repo, 'src/screens/Owner/NewMessageSheet.tsx'), 'utf8');
  const profileSrc = fs.readFileSync(path.join(repo, 'src/screens/Owner/MemberProfileScreen.tsx'), 'utf8');

  // Inline failure reason + Retry
  assert.match(messagesSrc, /testID=\{`error-\$\{message\.id\}`\}/);
  assert.match(messagesSrc, /message\.error/);
  // All list renders queue directly, Unreplied renders sections
  assert.match(messagesSrc, /mode === 'all'/);
  assert.match(messagesSrc, /testID="all-threads"/);
  assert.match(messagesSrc, /mode === 'unreplied'/);
  // New Message button + contact picker + pull-to-refresh + channel badges
  assert.match(messagesSrc, /testID="messages-new"/);
  assert.match(messagesSrc, /NewMessageSheet/);
  assert.match(messagesSrc, /RefreshControl/);
  assert.match(messagesSrc, /active-channel-pill/);
  // Contact picker searches directory and resets query on close
  assert.match(pickerSrc, /peopleDirectory/);
  assert.match(pickerSrc, /startConversation/);
  assert.match(pickerSrc, /setQuery\(''\)/);
  // Member profile Text button starts or opens conversation before navigating
  assert.match(profileSrc, /owner\.startConversation\(member\)/);
});
