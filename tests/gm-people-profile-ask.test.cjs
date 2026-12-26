const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');
const cache = new Map();

function loadSrc(file) {
  const filename = path.join(repo, file);
  if (cache.has(filename)) return cache.get(filename);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  cache.set(filename, mod.exports);
  const localRequire = (id) => {
    if (id.startsWith('@/owner/')) return loadSrc(`src/owner/${id.slice('@/owner/'.length)}.ts`);
    if (id === './moneyLive' || id === '@/owner/moneyLive') {
      return { portalSend: async () => ({ ok: false, status: 0, message: 'offline', json: null }) };
    }
    if (id.startsWith('./')) {
      const resolved = path.resolve(path.dirname(filename), id);
      const next = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
      return loadSrc(path.relative(repo, next));
    }
    throw new Error(`Unexpected import ${id} from ${file}`);
  };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(localRequire, mod, mod.exports);
  return mod.exports;
}

const { createOwnerState } = loadSrc('src/owner/fixtures.ts');
const { peopleDirectory, filterPeople, threadIsLead, defaultPeopleShowsFullList } = loadSrc('src/owner/people.ts');
const { validateLeadDraft, leadCreateBody } = loadSrc('src/owner/saveLead.ts');
const { sellNavigation, SELL_PLACEHOLDER } = loadSrc('src/owner/sellPath.ts');
const { timelineFromProfile } = loadSrc('src/owner/profileTimeline.ts');
const { waitlistLoadError, WAITLIST_PORTAL_MISSING } = loadSrc('src/owner/waitlistCopy.ts');
const { memberMatches, findMember } = loadSrc('src/owner/logic.ts');
const { askPortalAssistant, summaryQuestion } = loadSrc('src/owner/askAssistant.ts');
const { previewSuggestedReply, draftSuggestedReply } = loadSrc('src/owner/suggestedReply.ts');
const { previewCallRecap, recapFromVoiceSession } = loadSrc('src/owner/callRecap.ts');

test('People default view is search and filters, not the full list', () => {
  assert.equal(defaultPeopleShowsFullList(), false);
  const source = fs.readFileSync(path.join(repo, 'src/screens/Owner/PeopleScreen.tsx'), 'utf8');
  assert.match(source, /people-idle/);
  assert.match(source, /Search name, phone, email, or athlete/);
  assert.doesNotMatch(source, /Calls due/);
  assert.doesNotMatch(source, /Waitlist/);
  assert.match(source, /Save lead/);
  assert.match(source, /Sign up as a member/);
});

test('search covers athlete, parent, phone, and email and keeps siblings separate', () => {
  const state = createOwnerState();
  const people = peopleDirectory(state);
  const maya = people.find((person) => person.id === 'maya');
  const leo = people.find((person) => person.id === 'leo');
  assert.ok(maya && leo);
  assert.equal(maya.parentName, leo.parentName);
  assert.notEqual(maya.id, leo.id);
  assert.equal(memberMatches(maya, 'Maya', null), true);
  assert.equal(memberMatches(maya, '5125550148', null), true);
  assert.equal(memberMatches(maya, 'david.chen@example.com', null), true);
  const grouped = filterPeople(people, 'Chen', null);
  assert.equal(grouped.members.some((person) => person.id === 'maya'), true);
  assert.equal(grouped.members.some((person) => person.id === 'leo'), true);
});

test('parents of members are not leads, and thread leads open a profile', () => {
  const state = createOwnerState();
  const members = state.members.filter((person) => person.contactKind !== 'lead');
  const david = state.threads.find((thread) => thread.id === 'david-chen');
  const jordan = state.threads.find((thread) => thread.id === 'jordan');
  assert.equal(threadIsLead(david, members), false);
  assert.equal(threadIsLead(jordan, members), true);
  const people = peopleDirectory(state);
  assert.equal(people.some((person) => person.id === 'lead:david-chen'), false);
  const lead = people.find((person) => person.id === 'lead:jordan');
  assert.ok(lead);
  assert.equal(lead.contactKind, 'lead');
});

test('People load errors are rendered on the People screen', () => {
  const source = fs.readFileSync(path.join(repo, 'src/screens/Owner/PeopleScreen.tsx'), 'utf8');
  assert.match(source, /<Notice text=\{owner\.notice\}/);
  const live = fs.readFileSync(path.join(repo, 'src/owner/live.ts'), 'utf8');
  assert.doesNotMatch(live, /\.limit\(80\)/);
  assert.match(live, /range\(from, from \+ 499\)/);
});

test('profile timeline combines visits, payments, and messages', () => {
  const state = createOwnerState();
  const maya = findMember(state, 'maya');
  const thread = state.threads.find((item) => item.kidId === 'kid-maya') ?? null;
  const timeline = timelineFromProfile(maya, thread);
  assert.equal(timeline.some((item) => item.kind === 'visit'), true);
  assert.equal(timeline.some((item) => item.kind === 'payment'), true);
  const profile = fs.readFileSync(path.join(repo, 'src/screens/Owner/MemberProfileScreen.tsx'), 'utf8');
  assert.match(profile, /profile-timeline/);
  assert.match(profile, /action-call/);
  assert.match(profile, /action-sell/);
  assert.doesNotMatch(profile, /HitTrax/);
  assert.doesNotMatch(profile, /SELL_PLACEHOLDER|arrives with Take Payment/);
});

test('Ask uses the portal assistant, runs routine work, and asks once for critical changes', async () => {
  const askBar = fs.readFileSync(path.join(repo, 'src/screens/Owner/AskBar.tsx'), 'utf8');
  assert.match(askBar, /askPortalAssistant/);
  assert.doesNotMatch(askBar, /reviewAsk/);
  const route = fs.readFileSync(path.join(repo, 'portal/app/api/assistant/route.ts'), 'utf8');
  // The route resolves identity through requestContext, which handles the phone's bearer token.
  assert.match(route, /requestContext\(request/);
  const context = fs.readFileSync(path.join(repo, 'portal/lib/assistant/context.ts'), 'utf8');
  assert.match(context, /if \(token\) return \{ \.\.\.\(await assistantContextFromBearer\(token/);
  assert.doesNotMatch(route, /holdWrites/);
  assert.match(askBar, /decideAssistantConfirmation/);
  const client = fs.readFileSync(path.join(repo, 'src/owner/askAssistant.ts'), 'utf8');
  assert.match(client, /\/api\/assistant\/confirm/);
  assert.doesNotMatch(client, /confirmed: |hold_writes/, 'the question is never resent to confirm');
  const preview = await askPortalAssistant({
    question: 'Who is Maya Chen?',
    preview: true,
    state: createOwnerState(),
  });
  assert.equal(preview.ok, true);
  assert.match(preview.answer, /Maya Chen/);
  const pending = await askPortalAssistant({
    question: "Retry Carlos's card",
    preview: true,
    state: createOwnerState(),
  });
  assert.equal(pending.needsConfirmation, true);
  assert.equal(pending.confirmations.length, 1);
  const routine = await askPortalAssistant({ question: 'Swap Marcus for Elena at 6 PM', preview: true, state: createOwnerState() });
  assert.equal(routine.needsConfirmation, false);
  const lost = await askPortalAssistant({ question: 'Book Maya', preview: false, state: createOwnerState() });
  assert.match(lost.error, /couldn't confirm whether anything changed/);
  assert.doesNotMatch(lost.error, /try again|failed/i);
});

test('A member summary names the exact player, so shared names are not ambiguous', () => {
  const kidId = '11111111-1111-4111-8111-111111111111';
  const question = summaryQuestion('Harry Singh', kidId);
  assert.match(question, new RegExp(`kidId ${kidId}`));
  assert.match(question, /Read only/);
  assert.doesNotMatch(summaryQuestion('Jordan Ellis'), /kidId/);
  const profile = fs.readFileSync(path.join(repo, 'src/screens/Owner/MemberProfileScreen.tsx'), 'utf8');
  assert.match(profile, /kidId: lead \? null : member\.kidId/);
});

test('Save lead validates phone and posts to the CRM endpoint', () => {
  assert.equal(validateLeadDraft({ name: 'Pat', phone: '', email: '' }).ok, false);
  const valid = validateLeadDraft({ name: 'Pat Lee', phone: '5125550100', email: 'pat@example.com' });
  assert.equal(valid.ok, true);
  assert.deepEqual(leadCreateBody('loc-1', valid), {
    location_id: 'loc-1',
    name: 'Pat Lee',
    phone: '5125550100',
    email: 'pat@example.com',
    source: 'GM phone',
  });
  const workspace = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  assert.match(workspace, /\/api\/owner\/leads/);
  const route = fs.readFileSync(path.join(repo, 'portal/app/api/owner/leads/route.ts'), 'utf8');
  assert.match(route, /crm_threads/);
});

test('Sell opens Take Payment for that member and does not use the placeholder charge copy', () => {
  assert.deepEqual(sellNavigation('maya'), { screen: 'TakePayment', params: { memberId: 'maya' } });
  const profile = fs.readFileSync(path.join(repo, 'src/screens/Owner/MemberProfileScreen.tsx'), 'utf8');
  assert.match(profile, /sellNavigation/);
  assert.doesNotMatch(profile, new RegExp(SELL_PLACEHOLDER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('Suggested replies draft into the composer and do not send', async () => {
  const state = createOwnerState();
  const jordan = state.threads.find((thread) => thread.id === 'jordan');
  const draft = previewSuggestedReply(jordan);
  assert.match(draft, /Saturday hitting eval/);
  const live = await draftSuggestedReply({ thread: jordan, preview: true, state });
  assert.equal(live.ok, true);
  const screen = fs.readFileSync(path.join(repo, 'src/screens/Owner/MessagesScreen.tsx'), 'utf8');
  assert.match(screen, /suggest-reply/);
  assert.match(screen, /id: 'eval'/);
  assert.match(screen, /chip-\$\{chip\.id\}/);
  assert.match(screen, /setDraft\(result\.text\)/);
  assert.doesNotMatch(screen, /sendMessage\(active\.id, result/);
  const helper = fs.readFileSync(path.join(repo, 'src/owner/suggestedReply.ts'), 'utf8');
  assert.match(helper, /Do not send it/);
});

test('Call recap reuses portal voice session recap and follow-up drafts', () => {
  const parsed = recapFromVoiceSession({
    id: 'call-1',
    thread_id: 'jordan',
    phase: 'ended',
    messages: [
      { kind: 'recap', text: 'Parent asked about Saturday eval.' },
      { kind: 'followup', text: 'Send Saturday times after staff review.' },
    ],
  }, 'Jordan Ellis');
  assert.equal(parsed.summary, 'Parent asked about Saturday eval.');
  assert.equal(parsed.followUp, 'Send Saturday times after staff review.');
  const preview = previewCallRecap('jordan', 'Jordan Ellis');
  assert.match(preview.followUp, /Do not send/);
  const sheet = fs.readFileSync(path.join(repo, 'src/screens/Owner/CallSheet.tsx'), 'utf8');
  assert.match(sheet, /call-recap/);
  assert.match(sheet, /Use follow-up as draft/);
  assert.doesNotMatch(sheet, /sendMessage/);
  const profile = fs.readFileSync(path.join(repo, 'src/owner/profileTimeline.ts'), 'utf8');
  assert.match(profile, /Call recap/);
  const session = fs.readFileSync(path.join(repo, 'src/owner/callRecap.ts'), 'utf8');
  assert.match(session, /\/api\/crm\/calls\/session/);
});

test('Waitlist loads through the portal endpoint and no longer blames owner RLS when the portal URL is missing', () => {
  assert.equal(waitlistLoadError({ portalUrl: '' }), WAITLIST_PORTAL_MISSING);
  const live = fs.readFileSync(path.join(repo, 'src/owner/live.ts'), 'utf8');
  assert.match(live, /\/api\/owner\/waitlist/);
  assert.doesNotMatch(live, /Owners cannot read the waitlist from this phone/);
  const route = fs.readFileSync(path.join(repo, 'portal/app/api/owner/waitlist/route.ts'), 'utf8');
  assert.match(route, /requireOwnerAdmin/);
});
