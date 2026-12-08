const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { JSDOM } = require('jsdom');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '..');

function loadModule(filename, overrides = {}, cache = new Map()) {
  if (cache.has(filename)) return cache.get(filename);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  cache.set(filename, mod.exports);
  const resolveLocal = id => {
    if (id in overrides) return overrides[id];
    if (id.endsWith('.css')) return {};
    const base = id.startsWith('@/')
      ? path.join(root, id.slice(2))
      : id.startsWith('.')
        ? path.resolve(path.dirname(filename), id)
        : null;
    if (base) {
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return loadModule(candidate, overrides, cache);
        }
      }
    }
    return require(id);
  };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(resolveLocal, mod, mod.exports);
  cache.set(filename, mod.exports);
  return mod.exports;
}

const { readJsonResponse } = loadModule(path.join(root, 'lib/crm/safe-json.ts'));
const { reviewRequestsHandlers } = loadModule(path.join(root, 'lib/crm/review-requests.ts'));
const { renderReviewRequestTemplate } = loadModule(path.join(root, 'lib/crm/reviews-types.ts'));

test('readJsonResponse handles empty bodies, HTML error pages, and structured JSON errors safely', async () => {
  const empty502 = new Response('', { status: 502, statusText: 'Bad Gateway' });
  const r1 = await readJsonResponse(empty502, 'Could not load CRM');
  assert.equal(r1.ok, false);
  assert.equal(r1.status, 502);
  assert.match(r1.error, /HTTP 502 Bad Gateway/);
  assert.doesNotMatch(r1.error, /Unexpected end of JSON/);

  const empty200 = new Response('   ', { status: 200 });
  const r2 = await readJsonResponse(empty200, 'Could not load reviews');
  assert.equal(r2.ok, false);
  assert.match(r2.error, /empty response/i);

  const html504 = new Response('<!doctype html><html><body>504 Gateway Timeout</body></html>', {
    status: 504,
    statusText: 'Gateway Timeout',
    headers: { 'content-type': 'text/html' },
  });
  const r3 = await readJsonResponse(html504, 'Could not load CRM');
  assert.equal(r3.ok, false);
  assert.match(r3.error, /HTTP 504 Gateway Timeout/);
  assert.doesNotMatch(r3.error, /<html>/i);

  const json403 = Response.json({ error: 'Location not authorized' }, { status: 403 });
  const r4 = await readJsonResponse(json403, 'Could not load CRM');
  assert.equal(r4.ok, false);
  assert.equal(r4.error, 'Location not authorized');

  const okJson = Response.json({ state: { ok: true } }, { status: 200 });
  const r5 = await readJsonResponse(okJson, 'Could not load CRM');
  assert.equal(r5.ok, true);
  assert.deepEqual(r5.data, { state: { ok: true } });
});

test('reviewRequestsHandlers: saves per-location link/templates, dispatches SMS & Email, enforces DND and permissions', async () => {
  const locationId = '11111111-1111-4111-8111-111111111111';
  const otherLocation = '22222222-2222-4222-8222-222222222222';
  const tenantId = '33333333-3333-4333-8333-333333333333';
  const threadId = '44444444-4444-4444-8444-444444444444';
  const dndThreadId = '55555555-5555-4555-8555-555555555555';

  let doc = {};
  let revision = 0;
  let activeLease = null;
  const sentMessages = [];

  const memStore = async (_ctx, loc, action, lease, nextDoc) => {
    if (loc !== locationId) throw new Error('Location not authorized');
    if (action === 'read') return revision ? { revision, document: structuredClone(doc) } : null;
    if (action === 'acquire') {
      if (activeLease && activeLease !== lease) return null;
      activeLease = lease;
      return { revision, document: structuredClone(doc) };
    }
    if (action === 'save') {
      assert.equal(activeLease, lease);
      doc = structuredClone(nextDoc);
      revision += 1;
      return { revision, document: structuredClone(doc) };
    }
    if (action === 'release') {
      if (activeLease === lease) activeLease = null;
      return null;
    }
    return null;
  };

  const managerCtx = {
    preview: false,
    userId: '99999999-9999-4999-8999-999999999999',
    role: 'owner',
    tenantId,
    locations: [{ id: locationId, name: 'Clearwater' }],
  };
  const staffCtx = { ...managerCtx, role: 'coach' };

  const makeHandlers = ctx =>
    reviewRequestsHandlers(async () => ctx, {
      store: memStore,
      readChannelStatus: async (_c, _loc, channel, tId) => ({
        mode: 'live',
        revision: 1,
        sender: channel === 'sms' ? '+15550001111' : 'frontdesk@facility.test',
        connection_current: true,
        test_passed: true,
        recipients: [],
        attempts: [],
        conversation: tId
          ? {
              revision: 7,
              email: 'parent@example.com',
              hold: tId === dndThreadId ? 'STOP' : null,
            }
          : undefined,
      }),
      sendMessage: async (_c, loc, channel, body) => {
        sentMessages.push({ loc, channel, body });
        return { status: 'accepted', provider_id: `prov_${sentMessages.length}` };
      },
    });

  const makeReq = (loc, body) =>
    new Request(`https://portal.test/api/crm/reviews/requests?location_id=${loc}`, {
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      headers: { origin: 'https://portal.test', 'content-type': 'application/json' },
    });

  const managerApi = makeHandlers(managerCtx);
  const staffApi = makeHandlers(staffCtx);

  // 1. Unauthorized location is blocked with 403
  const unauthRes = await managerApi.GET(makeReq(otherLocation));
  assert.equal(unauthRes.status, 403);

  // 2. Initial GET returns default templates and empty request log
  const initRes = await managerApi.GET(makeReq(locationId));
  assert.equal(initRes.status, 200);
  const initData = await initRes.json();
  assert.equal(initData.can_manage, true);
  assert.equal(initData.settings.review_url, '');
  assert.deepEqual(initData.requests, []);
  assert.equal(initData.channels.sms.ready, true);
  assert.equal(initData.channels.email.ready, true);

  // 3. Non-manager staff cannot modify review link/templates (403)
  const staffSave = await staffApi.POST(
    makeReq(locationId, {
      action: 'save_settings',
      review_url: 'https://g.page/r/clearwater/review',
      sms_template: 'Hi {{contact_name}}, leave a review: {{review_link}}',
      email_subject: 'Review {{location_name}}',
      email_template: 'Share your feedback: {{review_link}}',
    }),
  );
  assert.equal(staffSave.status, 403);

  // 4. Invalid non-HTTPS review URL is rejected
  const badUrl = await managerApi.POST(
    makeReq(locationId, {
      action: 'save_settings',
      review_url: 'javascript:alert(1)',
      sms_template: 'Hi {{contact_name}}',
      email_subject: 'Review us',
      email_template: 'Hello {{contact_name}}',
    }),
  );
  assert.equal(badUrl.status, 409);

  // 5. Manager saves Google review link and custom SMS/Email templates
  const saveRes = await managerApi.POST(
    makeReq(locationId, {
      action: 'save_settings',
      revision: initData.revision,
      review_url: 'https://g.page/r/clearwater/review',
      sms_template: 'Hi {{contact_name}}, thanks for visiting {{location_name}}! {{review_link}}',
      email_subject: 'How was {{location_name}}?',
      email_template: 'Hi {{contact_name}}, leave a Google review here: {{review_link}}',
    }),
  );
  assert.equal(saveRes.status, 200);
  const savedData = await saveRes.json();
  assert.equal(savedData.settings.review_url, 'https://g.page/r/clearwater/review');
  assert.equal(
    renderReviewRequestTemplate(savedData.settings.sms_template, {
      contactName: 'Jordan',
      locationName: 'Clearwater',
      reviewLink: savedData.settings.review_url,
    }),
    'Hi Jordan, thanks for visiting Clearwater! https://g.page/r/clearwater/review',
  );

  // 6. DND (STOP) contact is blocked and never dispatched
  const dndRes = await staffApi.POST(
    makeReq(locationId, {
      action: 'send_request',
      confirm_send: true,
      channel: 'sms',
      thread_id: dndThreadId,
      contact_name: 'Opted Out Parent',
      destination: '+15551234567',
      text: 'Please leave a review: https://g.page/r/clearwater/review',
    }),
  );
  assert.equal(dndRes.status, 409);
  const dndBody = await dndRes.json();
  assert.match(dndBody.error, /DND|STOP/i);
  assert.equal(sentMessages.length, 0);

  // 7. Staff sends SMS review request -> dispatches via messaging boundary and logs history
  const smsKey = randomUUID();
  const smsRes = await staffApi.POST(
    makeReq(locationId, {
      action: 'send_request',
      confirm_send: true,
      key: smsKey,
      channel: 'sms',
      thread_id: threadId,
      contact_name: 'Jordan Rivera',
      destination: '+15552223333',
      text: 'Hi Jordan Rivera, thanks for visiting Clearwater! https://g.page/r/clearwater/review',
    }),
  );
  assert.equal(smsRes.status, 200);
  const smsPayload = await smsRes.json();
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].channel, 'sms');
  assert.equal(sentMessages[0].body.confirm_send, true);
  assert.equal(smsPayload.record.channel, 'sms');
  assert.equal(smsPayload.record.status, 'accepted');
  assert.equal(smsPayload.requests.length, 1);

  // 8. Staff sends Email review request -> dispatches via Gmail boundary and appends to history
  const emailRes = await staffApi.POST(
    makeReq(locationId, {
      action: 'send_request',
      confirm_send: true,
      channel: 'email',
      thread_id: threadId,
      contact_name: 'Jordan Rivera',
      destination: 'parent@example.com',
      subject: 'How was Clearwater?',
      text: 'Hi Jordan Rivera, leave a Google review here: https://g.page/r/clearwater/review',
    }),
  );
  assert.equal(emailRes.status, 200);
  const emailPayload = await emailRes.json();
  assert.equal(sentMessages.length, 2);
  assert.equal(sentMessages[1].channel, 'email');
  assert.equal(sentMessages[1].body.subject, 'How was Clearwater?');
  assert.equal(emailPayload.requests.length, 2);
  assert.equal(emailPayload.requests[0].channel, 'email');
  assert.equal(emailPayload.requests[1].channel, 'sms');
});

test('CRMInboxExperience Google Reviews filter renders cached reviews and runs confirmed reply lifecycle', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://portal.test/owner/crm?view=inbox' });
  const prior = {};
  const fixtureReview = {
    reviewId: 'conv_review_1',
    starRating: 'FIVE',
    comment: 'Coaches were awesome with our son!',
    reviewer: { displayName: 'Taylor Morgan' },
    createTime: '2026-12-01T14:00:00Z',
    updateTime: '2026-12-01T14:00:00Z',
    reviewReply: { comment: 'Thank you Taylor!', updateTime: '2026-12-02T10:00:00Z' },
  };
  let reviewsState = {
    state: 'connected',
    revision: 3,
    can_manage: true,
    can_reply: true,
    synthetic: true,
    page_key: 'first',
    readiness: { project: true, oauth: true, storage: true, retention: true, authorization: true, public_replies: true, blockers: [] },
    mapping: { account: 'accounts/123', location: 'locations/11' },
    page: { reviews: [fixtureReview], averageRating: 4.9, totalReviewCount: 84 },
    observed_at: new Date().toISOString(),
    last_successful_sync: new Date().toISOString(),
  };
  const postCalls = [];

  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/api/crm/reviews')) {
      if (!init.method) return Response.json(reviewsState);
      const body = JSON.parse(init.body);
      postCalls.push(body);
      reviewsState = { ...reviewsState, revision: reviewsState.revision + 1 };
      if (body.action === 'preview') {
        return Response.json({
          ...reviewsState,
          preview: { review: fixtureReview, baseline: 'hash-1', kind: body.kind, comment: body.comment || '' },
        });
      }
      if (body.action === 'reply') {
        reviewsState = {
          ...reviewsState,
          operation: { id: body.operation_id, reviewId: fixtureReview.reviewId, kind: body.kind, status: 'confirmed' },
        };
        return Response.json(reviewsState);
      }
      return Response.json(reviewsState);
    }
    if (u.includes('/api/crm/messages')) return Response.json({ messages: [], contacts: [] });
    if (u.includes('/api/crm/pilot')) return Response.json({ pilot: null });
    if (u.includes('/api/crm/suite')) return Response.json({ suite: { records: [] } });
    return Response.json({});
  };

  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: mockFetch,
  })) {
    prior[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  let client;
  const { act } = React;
  const clickButton = async labelText => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === labelText);
    assert.ok(btn, `Expected button "${labelText}"`);
    assert.equal(btn.disabled, false, `Button "${labelText}" should be enabled`);
    await act(async () => btn.click());
  };

  try {
    const stub = () => null;
    const Inbox = loadModule(path.join(root, 'components/crm/CRMInboxExperience.tsx'), {
      './CRMEmailThread': { default: stub },
      './CRMNormalConversation': { default: stub },
      './CRMContactCalling': { CRMContactCalling: stub },
      './CRMContactWorkspace': { default: stub },
      './CRMExperienceDialog': { default: stub },
      './CRMCustomMerge': { default: stub },
    }).default;
    const { createRoot } = require('react-dom/client');
    client = createRoot(document.getElementById('root'));

    const crmState = {
      location: { id: '11111111-1111-4111-8111-111111111111', name: 'Clearwater', timezone: 'America/New_York', connection: 'connected', sender: '+15550001111', simulated: true },
      threads: [],
      slots: [],
      workflow: { enabled: false, version: 1, authority: 'draft', wording: '', delay_minutes: 30, history: [] },
    };

    await act(async () =>
      client.render(
        React.createElement(Inbox, {
          state: crmState,
          actorId: 'actor-1',
          selectedId: '',
          canManage: true,
          preview: true,
          busy: false,
          smsDraft: '',
          noteDraft: '',
          onDraft: () => {},
          onSelect: () => {},
          onCommand: async () => true,
          onRefresh: async () => {},
          onSettings: () => {},
          onTools: () => {},
          onContacts: () => {},
          onReviews: () => {},
          onOpenContact: () => {},
        }),
      ),
    );

    // Switch to Google Reviews filter inside Conversations
    await clickButton('Google Reviews');
    assert.match(document.body.textContent, /Taylor Morgan/);
    assert.match(document.body.textContent, /Coaches were awesome with our son!/);
    assert.match(document.body.textContent, /Google · Business Profile/);

    // Edit response -> Preview -> Confirm checkbox -> Post public response
    await clickButton('Edit response');
    await clickButton('Preview before public action');
    assert.equal(postCalls.some(c => c.action === 'preview'), true);
    assert.equal(postCalls.some(c => c.action === 'reply'), false);
    assert.match(document.body.textContent, /EXISTING RESPONSE · EXACT/);

    const checkbox = document.querySelector('.crv-public-confirm input[type="checkbox"]');
    assert.ok(checkbox, 'Expected explicit confirmation checkbox');
    await act(async () => checkbox.click());
    await clickButton('Post public response');

    const replyCall = postCalls.find(c => c.action === 'reply');
    assert.ok(replyCall, 'Expected reply action after confirmation');
    assert.equal(replyCall.confirm_public, true);
    assert.match(document.body.textContent, /Google’s current response matches this public action/);
  } finally {
    if (client) await act(async () => client.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(prior)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('CRMWorkspace decouples Google Reviews from unrelated /api/crm empty-JSON 502 failures', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://portal.test/owner/crm?view=reviews',
  });
  const prior = {};

  const mockFetch = async url => {
    const u = String(url);
    if (u.startsWith('/api/crm/suite')) return Response.json({ suite: { capabilities: { manage: true } } });
    // Simulate broken /api/crm returning empty 502 body (the exact "Unexpected end of JSON input" bug)
    return new Response('', { status: 502, statusText: 'Bad Gateway' });
  };

  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: mockFetch,
  })) {
    prior[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  let client;
  const { act } = React;
  try {
    const FakeReviews = ({ locationId }) =>
      React.createElement('div', { 'data-testid': 'reviews-mounted' }, `Reviews mounted for ${locationId}`);
    const stub = () => null;
    const Workspace = loadModule(path.join(root, 'components/crm/CRMWorkspace.tsx'), {
      'next/dynamic': { __esModule: true, default: () => FakeReviews },
      './CRMInboxExperience': { __esModule: true, default: stub },
      './CRMContactCalling': {
        __esModule: true,
        default: ({ children }) => React.createElement(React.Fragment, null, children),
        CRMContactCalling: stub,
      },
      './CRMSuitePanel': { __esModule: true, default: stub },
      '@/components/ui/Button': { Button: ({ children, ...p }) => React.createElement('button', p, children) },
      '@/components/ui/Card': { Card: ({ children, ...p }) => React.createElement('div', p, children) },
      '@/components/ui/Loader': { Loader: () => React.createElement('div', null, 'Loading') },
      '@/components/ui/Input': { Input: stub, Select: stub, TextArea: stub },
      '@/components/navigation/useNavigationSearch': { useNavigationSearch: () => '?view=reviews' },
    }).default;

    const { createRoot } = require('react-dom/client');
    client = createRoot(document.getElementById('root'));
    await act(async () =>
      client.render(
        React.createElement(Workspace, {
          initialLocation: '11111111-1111-4111-8111-111111111111',
          initialActor: 'actor-1',
        }),
      ),
    );

    assert.match(document.body.textContent, /Reviews mounted for 11111111-1111-4111-8111-111111111111/);
    assert.doesNotMatch(document.body.textContent, /Clubhouse could not connect/);
    assert.doesNotMatch(document.body.textContent, /Unexpected end of JSON/);
  } finally {
    if (client) await act(async () => client.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(prior)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('CRMReviewRequestModal: searching contacts updates active target and sends to the filtered contact', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://portal.test/owner/crm?view=reviews',
  });
  const prior = {};
  const locationId = '11111111-1111-4111-8111-111111111111';
  const threadA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const threadB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const sentPayloads = [];

  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/api/crm/reviews/requests')) {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body);
        sentPayloads.push(body);
        return Response.json({
          revision: 2,
          can_manage: true,
          settings: {
            review_url: 'https://g.page/r/clearwater/review',
            sms_template: 'Hi {{contact_name}}, leave a review: {{review_link}}',
            email_subject: 'Review {{location_name}}',
            email_template: 'Hi {{contact_name}}, review us: {{review_link}}',
          },
          requests: [
            {
              id: 'req-1',
              thread_id: body.thread_id,
              contact_name: body.contact_name,
              channel: body.channel,
              destination: body.destination,
              status: 'accepted',
              sent_at: new Date().toISOString(),
            },
          ],
          record: {
            id: 'req-1',
            thread_id: body.thread_id,
            contact_name: body.contact_name,
            channel: body.channel,
            destination: body.destination,
            status: 'accepted',
            sent_at: new Date().toISOString(),
          },
          channels: { sms: { ready: true }, email: { ready: true } },
        });
      }
      return Response.json({
        revision: 1,
        can_manage: true,
        settings: {
          review_url: 'https://g.page/r/clearwater/review',
          sms_template: 'Hi {{contact_name}}, leave a review: {{review_link}}',
          email_subject: 'Review {{location_name}}',
          email_template: 'Hi {{contact_name}}, review us: {{review_link}}',
        },
        requests: [],
        channels: { sms: { ready: true }, email: { ready: true } },
      });
    }
    if (u.startsWith('/api/crm?')) {
      return Response.json({
        state: {
          threads: [
            { id: threadA, parent: 'Alex First', phone: '+15551110001', athlete: 'Sam' },
            { id: threadB, parent: 'Jordan Second', phone: '+15552220002', athlete: 'Mia' },
          ],
        },
      });
    }
    if (u.startsWith('/api/crm/contacts?')) {
      return Response.json({ data: { contacts: [] } });
    }
    return Response.json({});
  };

  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: mockFetch,
  })) {
    prior[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  let client;
  const { act } = React;
  try {
    const Modal = loadModule(path.join(root, 'components/crm/CRMReviewRequestModal.tsx')).default;
    const { createRoot } = require('react-dom/client');
    client = createRoot(document.getElementById('root'));

    await act(async () =>
      client.render(
        React.createElement(Modal, {
          locationId,
          locationName: 'Clearwater',
          preview: true,
          onClose: () => {},
        }),
      ),
    );

    const searchInput = document.querySelector('input[type="search"]');
    assert.ok(searchInput, 'Expected contact search input');
    const valueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      valueSetter.call(searchInput, 'Jordan');
      searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });

    const select = document.querySelector('select.crv-select');
    assert.ok(select, 'Expected contact select');
    assert.equal(select.value, threadB);

    const textarea = document.querySelector('textarea');
    assert.match(textarea.value, /Hi Jordan Second/);

    const sendBtn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Send SMS review request'));
    assert.ok(sendBtn, 'Expected Send SMS review request button');
    assert.equal(sendBtn.disabled, false);
    await act(async () => sendBtn.click());

    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].thread_id, threadB);
    assert.equal(sentPayloads[0].contact_name, 'Jordan Second');
    assert.equal(sentPayloads[0].destination, '+15552220002');
  } finally {
    if (client) await act(async () => client.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(prior)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
