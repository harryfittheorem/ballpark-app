const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = require.extensions['.tsx'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);
const React = require('react');
require.extensions['.ts']=require.extensions['.tsx'];
// Resolve the app's '@/' alias (tsconfig paths) the same way Next does, for this plain-node test.
const Module = require('node:module');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (typeof request === 'string' && request.startsWith('@/')) request = require('node:path').join(__dirname, '..', request.slice(2));
  return originalResolve.call(this, request, ...rest);
};
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = m => { m.exports = {}; };
const resolve = Module._resolveFilename;
Module._resolveFilename = function(name,...args) { return resolve.call(this, name.startsWith("@/") ? require("node:path").join(__dirname,"..",name.slice(2)) : name,...args); };
const Inbox = require('../components/crm/CRMInboxExperience.tsx').default;
const CallingProvider = require('../components/crm/CRMContactCalling.tsx').default;
Module._resolveFilename = resolve;
const withCalling = inbox => React.createElement(CallingProvider, { actorId: 'test-actor', locationId: 'test-location', preview: true }, inbox);
const contact = {
  id: 'test-thread', parent: 'Staff tester', athlete: 'Athlete not yet verified', phone: '+15005550101',
  age: 0, revision: 1, stage: 'New inquiry', verified: false, consent: true, contact_reviewed: true,
  contact_kind: 'staff_test', recipient_timezone: 'America/Chicago', hold: null, owner: null,
  booking: null, events: [], nurture: { status: 'paused' },
};
test('calling status paragraphs cannot inherit no-wrap connection-status pills', () => {
  const css = fs.readFileSync(require('node:path').join(__dirname, '../components/crm/contact-calling.css'), 'utf8');
  assert.match(css, /\.cc-control \.cc-status\{[^}]*display:block;[^}]*white-space:normal;/);
  assert.match(css, /\.cc-control \.cc-inline-refresh\{[^}]*white-space:normal;/);
});
function render(thread = contact, preview = true) {
  return renderToStaticMarkup(withCalling(React.createElement(Inbox, {
    state: { location: { id: 'test-location', name: 'Test facility', timezone: 'America/Chicago', sender: '+15005550006', connection: 'rehearsal', simulated: false }, threads: [thread] },
    actorId: 'test-actor', selectedId: thread.id, canManage: true, preview, busy: false,
    smsDraft: 'Synthetic rendering check', noteDraft: '', onDraft() {}, onSelect() {},
    async onCommand() { throw new Error('Rendering must never send a command'); },
    async onRefresh() {}, onSettings() {}, onTools() {}, onContacts() {},
  })));
}
test('actual graduated inbox renders a reviewed staff contact without guardian forms', () => {
  const html = render();
  assert.match(html, /Staff-test contact/);
  assert.match(html, /no guardian forms/);
  assert.doesNotMatch(html, /Queue SMS|Athlete not yet verified/);
  assert.match(html, /class="cx-primary"><svg[^]*?Send<\/button>/);
  assert.doesNotMatch(html, /class="cx-primary" disabled=""[^]*?Send<\/button>/);
  assert.match(html, /Open booking tools/);
  assert.match(html, /Agent participation/);
  assert.match(html, /No agent/);
});
test('STOP disables send but retains private-note and email tabs', () => {
  const html = render({ ...contact, hold: 'STOP' });
  assert.match(html, /opted out of SMS/);
  assert.match(html, /class="cx-primary" disabled=""/);
  assert.match(html, /Internal note/);
  assert.match(html, /EMAIL/);
});
test('approved live inbox retains STOP protection and the reviewed conversation layout', () => {
  const html = render({ ...contact, hold: 'STOP' }, false);
  assert.match(html, /opted out of SMS/);
  assert.match(html, /class="cx-primary" disabled=""/);
  assert.match(html, /Internal note/);
  assert.doesNotMatch(html, /Queue SMS/);
});
test('normal SMS conversation retains read-only history and excludes notes from the channel timeline',()=>{
 const html=render({...contact,events:[
  {id:'old-reply',kind:'parent SMS',author:'parent',body:'Historical parent reply',at:'2026-11-28T12:00:00Z',status:'received',simulated:false},
  {id:'old-queue',kind:'parent SMS',author:'staff',body:'Historical queued text',at:'2026-11-28T12:01:00Z',status:'queued',simulated:false},
  {id:'note',kind:'private note',author:'staff',body:'Private note stays in note mode',at:'2026-11-28T12:02:00Z',status:'saved',simulated:false},
 ]},false);
 assert.match(html,/Historical parent reply/);assert.match(html,/Historical queued text/);assert.match(html,/Status unavailable/);
 const timeline=html.match(/aria-label="Text messages">([\s\S]*?)<\/div>/)?.[1];
 assert.ok(timeline);assert.doesNotMatch(timeline,/Private note stays in note mode/);
 assert.doesNotMatch(html,/Cancel unsent message/);
});
test('unreviewed contacts have an explicit contact-only review path, not pretend family verification', () => {
  const html = render({ ...contact, parent: 'Guardian verification required', contact_reviewed: false, contact_kind: undefined, recipient_timezone: undefined });
  assert.match(html, /New contact/);
  assert.match(html, /Review contact name and timezone/);
  assert.doesNotMatch(html, /Guardian verification required/);
});
test('an older queued event without current outbox evidence never implies it is still sending', () => {
  const html = render({ ...contact, events: [{ id: 'older-event', kind: 'parent SMS', author: 'staff',
    body: 'Older synthetic reply', at: '2026-11-28T12:00:00Z', status: 'queued', simulated: false }] });
  assert.match(html, /Status unavailable/);
  assert.match(html, /Inspect delivery evidence/);
});

function emptyInbox({ connected = false, canManage = false, threads = [], selectedId = '' } = {}) {
  return renderToStaticMarkup(withCalling(React.createElement(Inbox, {
    state: { location: { id: 'location', name: 'Facility', timezone: 'UTC', sender: connected ? '+15005550006' : '', connection: connected ? 'connected' : 'missing', simulated: false }, threads },
    actorId: 'actor', selectedId, canManage, preview: false, busy: false,
    smsDraft: 'Draft', noteDraft: '', onDraft() {}, onSelect() {},
    async onCommand() { throw new Error('Rendering cannot send'); }, async onRefresh() {}, onSettings() {}, onTools() {}, onContacts() {},
  })));
}
test('missing setup is distinct from an empty inbox and setup actions respect manager capability', () => {
  const manager = emptyInbox({ canManage: true });
  assert.match(manager, /readiness is checked separately before each message/);
  assert.match(manager, />Set up communication channels<\/button>/);
  assert.match(manager, /No conversations yet/);
  assert.doesNotMatch(manager, /No filter matches/);
  const staff = emptyInbox();
  assert.match(staff, /Ask a location manager/);
  assert.doesNotMatch(staff, />Set up communication channels<\/button>/);
});
test('connected empty inbox and no selected conversation have their own guidance', () => {
  const empty = emptyInbox({ connected: true });
  assert.match(empty, /No conversations yet/);
  assert.doesNotMatch(empty, /SMS channel is not connected/);
  const unselected = emptyInbox({ connected: true, threads: [contact] });
  assert.match(unselected, /No conversation selected/);
  assert.match(unselected, /Choose a conversation from the inbox/);
  assert.doesNotMatch(unselected, /No conversations yet/);
});
test('disconnected channel disables SMS sending without hiding private notes or email', () => {
  const html = emptyInbox({ threads: [contact], selectedId: contact.id });
  assert.match(html, /class="cx-primary" disabled=""/);
  assert.match(html, /SMS sending unavailable/);
  assert.match(html, /Internal note/);
  assert.match(html, /EMAIL/);
});
