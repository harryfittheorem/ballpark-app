// Ask or jump screen: nothing is ever lost, links are links, and cards take one tap. No network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), ts = require('typescript');
const root = path.resolve(__dirname, '..');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...rest) { return resolve.call(this, id.startsWith('@/') ? path.join(root, id.slice(2)) : id, ...rest); };
require.extensions['.ts'] = require.extensions['.tsx'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, f);
const { userMessage, messageText } = require('@/lib/assistant/userMessages');

const turn = (question, result = {}) => ({ question, status: 'done', result: { answer: 'Earlier answer', links: [], actions: [], needs: [], confident: true, interactionId: null, ...result } });
async function screen(t) {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true, url: 'https://club.example' });
  const { window } = dom;
  global.navigator ??= window.navigator; global.crypto ??= require('node:crypto').webcrypto;
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const React = require('react'), { act } = React, { createRoot } = require('react-dom/client');
  const { AskOrJump } = require('@/components/navigation/AskOrJump');
  const view = createRoot(document.querySelector('#root'));
  const s = { posts: [], confirms: [], went: [], received: { received: false }, scope: 'one', viewer: 'me', thread: [turn('first question')] };
  s.reply = async () => Response.json({ thread: 'id0', scope: s.scope, turns: [...s.thread, turn('ok')] });
  global.fetch = async (url, opts) => {
    const u = new URL(url, window.location.href), q = u.searchParams;
    if (opts?.method === 'POST') { const body = JSON.parse(opts.body); if (u.pathname.endsWith('/confirm')) { s.confirms.push(body); return s.decide(body); } s.posts.push(body); return s.reply(body); }
    if (!q.has('history')) return s.pages ? s.pages() : Response.json({ enabled: true, suggestions: [], members: [], pages: [{ label: 'Calendar', href: '/owner/calendar', section: 'x' }], role: 'owner', effectiveRole: 'owner', recentKey: 'k', tenantWide: true, locations: [{ name: 'A' }] });
    if (q.has('request')) { if (s.received === 'offline') throw new TypeError('offline'); return Response.json(s.received); }
    if (q.has('thread')) return Response.json({ thread: 'id0', scope: s.scope, turns: s.thread });
    return s.list ? s.list() : Response.json({ scope: s.scope, viewer: s.viewer, tasks: [{ id: 'id0', title: 'Task one', activity: '2026-12-19T13:00:00Z' }] });
  };
  Object.assign(s, {
    input: () => document.querySelector('input'), text: () => document.body.textContent,
    find: label => [...document.querySelectorAll('button,a')].find(b => b.textContent.trim().startsWith(label)),
    click: label => act(async () => { const b = s.find(label); assert.ok(b, `Missing ${label} in ${s.text()}`); b.click(); }),
    type: value => act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(s.input(), value); s.input().dispatchEvent(new window.Event('input', { bubbles: true })); }),
    enter: (extra = {}) => act(async () => { s.input().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...extra })); }),
    settle: (ms = 0) => act(async () => { await new Promise(r => setTimeout(r, ms)); }),
    mount: () => act(async () => { view.render(React.createElement(AskOrJump, { open: true, role: 'owner', destinations: [], features: [], paymentPausedCount: 0, onClose() {}, onNavigate: href => s.went.push(href) })); }),
    kept(question) { assert.equal(s.input().value, question, 'typed text is kept'); assert.match(s.text(), /first question.*Earlier answer/, 'earlier turns stay'); assert.equal(s.input().readOnly, false); },
  });
  t.after(async () => { await act(() => view.unmount()); dom.window.close(); });
  await s.mount(); await s.settle();
  return s;
}
const refuse = (code, status, extra) => async () => Response.json({ error: 'x', message: userMessage(code, extra) }, { status });

test('acceptance 2, 4, 9: every failure keeps the conversation, the text and a usable box', async t => {
  const s = await screen(t);
  await s.click('Task one');
  for (const [code, status, seen] of [['signed_out', 401, /Please sign in again/], ['rate_limited', 429, /Too many requests/], ['assistant_down', 503, /Assistant unavailable/]]) {
    s.reply = refuse(code, status, code === 'signed_out' ? { links: [{ label: 'Sign in', href: '/login' }] } : {});
    await s.type('charge Sam'); await s.enter(); await s.settle();
    assert.match(s.text(), seen); s.kept('charge Sam');
    if (code === 'signed_out') { assert.equal(s.find('Sign in').getAttribute('href'), '/login'); assert.ok(document.querySelector('[role=alert]')); assert.match(window.sessionStorage.getItem('ask-draft'), /charge Sam/); }
  }
  // A stale tab: the saved chat loads, the new question is clearly not answered, and Send works.
  const moved = [...s.thread, turn('asked in another tab')];
  s.reply = async () => Response.json({ error: 'x', code: 'task_changed', thread: 'id0', message: userMessage('chat_moved_on'), chat: { thread: 'id0', scope: 'one', turns: moved } }, { status: 409 });
  await s.type('a new question'); await s.enter(); await s.settle();
  assert.match(s.text(), /asked in another tab.*This chat was updated.*haven't run your new message yet/); s.kept('a new question');
  s.reply = async () => Response.json({ thread: 'id0', scope: 'one', turns: [...moved, turn('a new question')] });
  await s.click('Send'); await s.settle();
  assert.equal(s.posts.at(-1).version, 2); assert.equal(s.input().value, ''); assert.doesNotMatch(s.text(), /This chat was updated/); assert.equal(window.sessionStorage.getItem('ask-draft'), null);
});

test('a lost connection reuses the same request, and shows the saved answer when it did arrive', async t => {
  const s = await screen(t);
  await s.click('Task one');
  s.reply = async () => { throw new TypeError('lost'); };
  await s.type('book Sam'); await s.enter(); await s.settle();
  assert.match(s.text(), /Connection lost/); s.kept('book Sam');
  s.received = { thread: 'id0', scope: 'one', turns: [...s.thread, turn('book Sam', { answer: 'Booked.' })] };
  await s.click('Try again'); await s.settle();
  assert.equal(s.posts[0].request, s.posts[1].request, 'the same message can never run twice');
  assert.match(s.text(), /Booked\./); assert.equal(s.input().value, '');
});

test('held or double Enter submits once, and answers keep notices, choices and real links', async t => {
  const s = await screen(t);
  await s.click('Task one');
  let release; s.reply = () => new Promise(r => { release = () => r(Response.json({ thread: 'id0', scope: 'one', turns: [...s.thread, turn('q', { answer: messageText(refusal), notices: [refusal], links: [] })] })); });
  const refusal = userMessage('several_matches', { name: 'Sam', choices: [{ label: 'Sam Lee', reply: 'Use Sam Lee' }], count: 1, links: [{ label: 'Open calendar for Dec 23', href: '/owner/calendar?date=2026-12-23' }] });
  await s.type('q'); await s.enter(); await s.enter({ repeat: true }); await s.enter();
  assert.equal(s.posts.length, 1); assert.match(s.text(), /Working on your request/); assert.equal(s.input().value, 'q', 'not cleared before it is accepted');
  await act(() => release()); await s.settle();
  assert.equal(s.text().split('I found 1 matches').length, 2, 'the notice is shown once');
  const link = s.find('Open calendar for Dec 23'); assert.equal(link.tagName, 'A'); await s.click('Open calendar for Dec 23'); assert.deepEqual(s.went, ['/owner/calendar?date=2026-12-23']);
  s.reply = async () => Response.json({ thread: 'id0', scope: 'one', turns: [...s.thread, turn('Use Sam Lee')] });
  await s.click('Sam Lee'); await s.settle(); assert.equal(s.posts.at(-1).question, 'Use Sam Lee');
});
const { act } = require('react');

test('a card shows the details, takes one tap, survives reopening and can be declined', async t => {
  const s = await screen(t);
  const card = { id: 'c1', status: 'pending', action: 'Refund payment', person: 'Test Family', location: 'Plano', amount: '$50.00', consequence: 'Refunds $50.00 to the card it was paid with.', confirmLabel: 'Refund $50.00', expiresAt: new Date(Date.now() + 600_000).toISOString() };
  s.thread = [turn('refund it', { answer: 'Waiting for your tap.', confirmations: [card] })];
  await s.click('Task one');
  assert.match(s.text(), /Refund payment.*Test Family.*Plano.*\$50\.00.*Refunds \$50\.00/); assert.equal(s.input().readOnly, false);
  let done; s.decide = () => new Promise(r => { done = () => r(Response.json({ state: 'ran', card: { ...card, status: 'confirmed', message: null } })); });
  await act(async () => { const b = s.find('Refund $50.00'); b.click(); b.click(); }); s.find('Working…').click(); await s.settle();
  assert.deepEqual(s.confirms, [{ confirmationId: 'c1', decision: 'confirm' }]);
  await act(() => done()); await s.settle();
  assert.match(s.text(), /Refund paymentDone/); assert.ok(!s.find('Refund $50.00'));
  s.thread = [turn('refund it', { confirmations: [card] })]; await s.click('Back to search'); await s.settle(); await s.click('Task one');
  s.decide = async () => { throw new TypeError('lost'); };
  await s.click('Don’t do it'); await s.settle();
  assert.match(s.text(), /couldn't check whether it went through/); assert.ok(s.find('Don’t do it'), 'can be tapped again');
  s.decide = async () => Response.json({ state: 'declined', card: { ...card, status: 'declined', message: userMessage('declined', { action: 'refund the payment' }) } });
  await s.click('Don’t do it'); await s.settle();
  assert.match(s.text(), /OK, I didn't refund the payment\.Nothing was changed\./);
  s.thread = [turn('refund it', { confirmations: [{ ...card, status: 'expired' }] })]; await s.click('Back to search'); await s.settle(); await s.click('Task one');
  assert.match(s.text(), /This confirmation expired\. Nothing was changed\./); await s.click('Ask again'); await s.settle();
  assert.match(s.posts.at(-1).question, /^Please prepare only this again: refund payment for Test Family, \$50\.00/);
});

test('changed access keeps the turns; a different person never sees them', async t => {
  const s = await screen(t);
  await s.click('Task one'); await s.type('half typed');
  const focus = () => act(async () => { window.dispatchEvent(new window.Event('focus')); });
  s.list = async () => { throw new TypeError('offline'); };
  await focus(); await s.settle(); s.kept('half typed');
  s.list = null; s.scope = 'two';
  await focus(); await s.settle(); assert.match(s.text(), /Your access changed/); s.kept('half typed'); assert.ok(s.find('Start a new conversation'));
  await s.enter(); await s.settle(); assert.equal(s.posts.at(-1).thread, undefined); assert.equal(s.posts.at(-1).scope, 'two');
  s.viewer = 'someone else'; s.scope = 'three';
  await focus(); await s.settle(); assert.doesNotMatch(s.text(), /first question/);
});

test('footer and hints say what asks first, and there is no blanket banner', () => {
  const source = fs.readFileSync(path.join(root, 'components/navigation/AskOrJump.tsx'), 'utf8');
  assert.match(source, /Most changes run immediately\. Payments, refunds and cancellations ask you first\./);
  assert.doesNotMatch(source, /unless you confirm|authorized changes run immediately/i);
});
