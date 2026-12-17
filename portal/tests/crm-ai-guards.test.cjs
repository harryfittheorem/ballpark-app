const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);

const { isOptOutMessage, normalizeKeywordMessage, optOutKeywords, DEFAULT_OPT_OUT_KEYWORDS } = require('../lib/crm/ai-bots/opt-out.ts');
const { isQuietTime, quietHoursEnd } = require('../lib/crm/ai-bots/quiet-hours.ts');
const { sanitizeReply, PROMPT_MARKERS } = require('../lib/crm/ai-bots/sanitize.ts');
const { defaultBotSettings, parseBotSettings, validateAgainstCatalog, SettingsError } = require('../lib/crm/ai-bots/settings.ts');
const { preCheck, finalCheck, botCanRespond } = require('../lib/crm/ai-bots/checks.ts');
const { zonedTimeToUtc, localDate } = require('../lib/crm/ai-bots/time.ts');
const { mockSlotsFor } = require('../lib/crm/ai-bots/tools/calendar.ts');
const { ModelCatalog } = require('../lib/crm/ai-bots/catalog.ts');
const seed = require('../lib/crm/ai-bots/catalog-seed.json');

const TZ = 'America/Chicago';
const at = (date, hhmm, tz = TZ) => zonedTimeToUtc(date, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), tz);
const QUIET = { enabled: true, start: '21:00', end: '08:00', timezone: TZ };

// --- opt-out ---------------------------------------------------------------
test('opt-out: whole message, any case, surrounding spaces and trailing punctuation', () => {
  for (const text of ['STOP', 'stop', '  Stop  ', 'Stop.', 'stop!!', 'STOP?!', 'Unsubscribe.', 'quit …', 'end!', 'stopall', 'OptOut', 'revoke', '\tCANCEL\n']) {
    assert.equal(isOptOutMessage(text), true, text);
  }
});

test('opt-out: never a substring or a phrase', () => {
  for (const text of ['cancel my lesson', 'please stop texting me tomorrow about the lesson', "don't stop", 'stopped', 'STOP ALL', '.stop', 'st op', '', '   ', 'the end']) {
    assert.equal(isOptOutMessage(text), false, text);
  }
});

test('opt-out list is add-only: defaults always apply, extras add', () => {
  assert.equal(isOptOutMessage('STOP', []), true);
  assert.equal(isOptOutMessage('leave me alone', ['leave me alone']), true);
  assert.equal(isOptOutMessage('Leave me alone!', ['LEAVE ME ALONE']), true);
  const keywords = optOutKeywords(['nope']);
  for (const keyword of DEFAULT_OPT_OUT_KEYWORDS) assert.ok(keywords.has(keyword));
  assert.ok(Object.isFrozen(DEFAULT_OPT_OUT_KEYWORDS));
  assert.equal(normalizeKeywordMessage('  ｓｔｏｐ!  '), 'STOP', 'full-width letters normalise');
});

test('settings refuse opt-out keywords with punctuation or symbols', () => {
  const settings = defaultBotSettings();
  settings.opt_out.extra_keywords = ['stop*'];
  assert.throws(() => parseBotSettings(settings), SettingsError);
});

// --- quiet hours -----------------------------------------------------------
test('quiet hours: 21:00 to 08:00 local, wrapping midnight', () => {
  assert.equal(isQuietTime(at('2026-12-16', '20:59'), QUIET), false);
  assert.equal(isQuietTime(at('2026-12-16', '21:00'), QUIET), true);
  assert.equal(isQuietTime(at('2026-12-16', '23:30'), QUIET), true);
  assert.equal(isQuietTime(at('2026-12-17', '03:00'), QUIET), true);
  assert.equal(isQuietTime(at('2026-12-17', '07:59'), QUIET), true);
  assert.equal(isQuietTime(at('2026-12-17', '08:00'), QUIET), false);
  assert.equal(isQuietTime(at('2026-12-16', '23:30'), { ...QUIET, enabled: false }), false);
  assert.equal(isQuietTime(at('2026-12-16', '23:30'), { ...QUIET, start: '08:00', end: '08:00' }), false);
});

test('quiet hours use the location time zone, not the server clock', () => {
  const instant = new Date('2026-12-17T03:30:00Z'); // 21:30 Chicago, 22:30 New York, 19:30 Los Angeles
  assert.equal(isQuietTime(instant, QUIET), true);
  assert.equal(isQuietTime(instant, { ...QUIET, timezone: 'America/Los_Angeles' }), false);
});

test('quiet hours end at 08:00 local the next morning', () => {
  const end = quietHoursEnd(at('2026-12-16', '22:15'), QUIET);
  assert.equal(end.toISOString(), at('2026-12-17', '08:00').toISOString());
  assert.equal(quietHoursEnd(at('2026-12-16', '12:00'), QUIET), null);
  const early = quietHoursEnd(at('2026-12-17', '02:00'), QUIET);
  assert.equal(early.toISOString(), at('2026-12-17', '08:00').toISOString());
});

test('quiet hours end is never early across a DST change', () => {
  // US clocks go forward on 2027-03-14 and back on 2027-11-07.
  for (const [day, next] of [['2027-03-13', '2027-03-14'], ['2027-11-06', '2027-11-07']]) {
    const end = quietHoursEnd(at(day, '23:00'), QUIET);
    assert.equal(isQuietTime(end, QUIET), false);
    assert.equal(localDate(end, TZ), next);
    assert.equal(end.toISOString(), at(next, '08:00').toISOString(), `${day}: released at 08:00 local`);
  }
});

// --- sanitiser ---------------------------------------------------------------
const guard = { max_reply_chars: 160, blocked_phrases: ['guaranteed results'], allowed_link_domains: ['infinitehitting.com'] };

test('sanitiser strips formatting, tags and stray links; keeps allowed https links', () => {
  const out = sanitizeReply('**Great!** <thinking>secret</thinking>See `www.evil.example/x` or https://book.infinitehitting.com/a.', guard);
  assert.equal(out.ok, true);
  assert.equal(out.text, 'Great! See or https://book.infinitehitting.com/a.');
  assert.deepEqual(out.changes.sort(), ['removed_formatting', 'removed_link', 'removed_tags']);
  assert.equal(sanitizeReply('Go to http://infinitehitting.com', guard).text, 'Go to', 'plain http is not allowed');
  assert.equal(sanitizeReply('Visit https://infinitehitting.com.evil.io', guard).ok, true);
  assert.ok(!sanitizeReply('Visit https://infinitehitting.com.evil.io now', guard).text.includes('evil'));
});

test('sanitiser rejects prompt leaks, blocked phrases and empty output', () => {
  assert.deepEqual(sanitizeReply(`Sure: ${PROMPT_MARKERS[0]} persona`, guard), { ok: false, reason: 'prompt_leak' });
  assert.deepEqual(sanitizeReply('We offer GUARANTEED RESULTS!', guard), { ok: false, reason: 'blocked_phrase' });
  assert.deepEqual(sanitizeReply('  <b></b> \u200b ', guard), { ok: false, reason: 'empty' });
});

test('sanitiser shortens at a sentence boundary', () => {
  const long = 'We have three openings tomorrow afternoon. The first is at 3 PM and the second at 4 PM. The last one is at 5 PM, which is usually quiet and a good time to come in.';
  const out = sanitizeReply(long, guard);
  assert.equal(out.ok, true);
  assert.ok(out.text.length <= 160);
  assert.equal(out.text, 'We have three openings tomorrow afternoon. The first is at 3 PM and the second at 4 PM.');
  assert.deepEqual(out.changes, ['shortened']);
});

// --- settings --------------------------------------------------------------
test('default settings are valid, cheap and quiet 21:00 to 08:00', () => {
  const settings = parseBotSettings(defaultBotSettings());
  assert.equal(settings.default_model, 'claude-haiku-5-5');
  assert.equal(settings.effort, 'low');
  assert.deepEqual(settings.quiet_hours, { enabled: true, start: '21:00', end: '08:00', timezone: null });
  assert.deepEqual(validateAgainstCatalog(settings, ModelCatalog.fromRows(seed)), []);
});

test('settings validation names the problem', () => {
  const bad = (mutate, pattern) => {
    const s = defaultBotSettings();
    mutate(s);
    assert.throws(() => parseBotSettings(s), (e) => e instanceof SettingsError && pattern.test(e.message));
  };
  bad((s) => { s.default_model = 'gpt-4o'; }, /default_model/);
  bad((s) => { s.quiet_hours.start = '9pm'; }, /quiet_hours\.start/);
  bad((s) => { s.quiet_hours.timezone = 'Mars/Olympus'; }, /Unknown time zone/);
  bad((s) => { s.tools.book_appointment.allowed_session_types = []; }, /session type/);
  bad((s) => { s.temperature = 0.2; }, /Unrecognized key/);
  const s = defaultBotSettings();
  s.default_model = 'claude-sonnet-4-6';
  s.effort = 'xhigh';
  const problems = validateAgainstCatalog(parseBotSettings(s), ModelCatalog.fromRows(seed));
  // Sonnet 4.6 is inactive; Sonnet 5.5 (escalation) accepts xhigh.
  assert.deepEqual(problems, ['Default model claude-sonnet-4-6 is not an active model.']);
  s.default_model = 'claude-haiku-5-5';
  s.thinking = 'off';
  assert.deepEqual(validateAgainstCatalog(parseBotSettings(s), ModelCatalog.fromRows(seed)), [
    'Default model claude-haiku-5-5 cannot turn thinking off at effort xhigh.',
    'Escalation model claude-sonnet-5-5 cannot turn thinking off at effort xhigh.',
  ]);
});

// --- checks ----------------------------------------------------------------
const base = (over = {}) => ({
  text: 'Do you have anything tomorrow?', settings: defaultBotSettings(), channel: 'test', botStatus: 'draft',
  conversationState: 'active', handoffUntil: null, suppressed: false, contact: { allowed: true }, newerInbound: false,
  recentInboundCount: 1, botReplyCount: 0, timezone: TZ, now: at('2026-12-16', '14:00'), ...over,
});

test('pre-checks run in a fixed order, opt-out first', () => {
  assert.deepEqual(preCheck(base({ text: 'stop.', suppressed: true, botStatus: 'archived', now: at('2026-12-16', '23:00') })), { action: 'opt_out' });
  assert.deepEqual(preCheck(base({ suppressed: true })), { action: 'drop', reason: 'suppressed' });
  assert.deepEqual(preCheck(base({ botStatus: 'paused' })), { action: 'drop', reason: 'bot_unavailable' });
  assert.deepEqual(preCheck(base({ channel: 'sms', botStatus: 'draft' })), { action: 'drop', reason: 'bot_unavailable' });
  assert.deepEqual(preCheck(base({ conversationState: 'closed' })), { action: 'drop', reason: 'conversation_closed' });
  assert.deepEqual(preCheck(base({ conversationState: 'handoff' })), { action: 'drop', reason: 'with_staff' });
  assert.deepEqual(preCheck(base({ newerInbound: true })), { action: 'drop', reason: 'superseded' });
  assert.deepEqual(preCheck(base({ recentInboundCount: 11 })), { action: 'drop', reason: 'rate_limited' });
  const deferred = preCheck(base({ now: at('2026-12-16', '22:00') }));
  assert.equal(deferred.action, 'defer');
  assert.equal(deferred.until.toISOString(), at('2026-12-17', '08:00').toISOString());
  assert.deepEqual(preCheck(base({ text: 'I want a REFUND now' })), { action: 'handoff', reason: 'handoff_keyword' });
  assert.deepEqual(preCheck(base({ text: 'refunded? no, refundable' })), { action: 'proceed', resumeFromHandoff: false }, 'keywords match whole words');
  assert.deepEqual(preCheck(base({ botReplyCount: 40 })), { action: 'handoff', reason: 'reply_limit' });
  assert.deepEqual(preCheck(base()), { action: 'proceed', resumeFromHandoff: false });
});

test('handoff auto-resume: the bot answers again after the hold expires', () => {
  const now = at('2026-12-16', '14:00');
  assert.deepEqual(preCheck(base({ conversationState: 'handoff', handoffUntil: new Date(now.getTime() + 60_000) })), { action: 'drop', reason: 'with_staff' });
  assert.deepEqual(preCheck(base({ conversationState: 'handoff', handoffUntil: new Date(now.getTime() - 60_000) })), { action: 'proceed', resumeFromHandoff: true });
});

test('final check: suppression, staff, newer inbound and quiet hours; handoff notices still go out', () => {
  const fc = (over) => finalCheck({ kind: 'reply', settings: defaultBotSettings(), channel: 'test', botStatus: 'draft', conversationState: 'active', suppressed: false, contact: { allowed: true }, newerInbound: false, timezone: TZ, now: at('2026-12-16', '14:00'), ...over });
  assert.deepEqual(fc({}), { action: 'send' });
  assert.deepEqual(fc({ suppressed: true, kind: 'handoff_notice' }), { action: 'drop', reason: 'suppressed' });
  assert.deepEqual(fc({ conversationState: 'handoff' }), { action: 'drop', reason: 'with_staff' });
  assert.deepEqual(fc({ conversationState: 'handoff', kind: 'handoff_notice' }), { action: 'send' });
  assert.deepEqual(fc({ newerInbound: true }), { action: 'drop', reason: 'superseded' });
  assert.deepEqual(fc({ newerInbound: true, kind: 'handoff_notice' }), { action: 'send' });
  assert.equal(fc({ now: at('2026-12-16', '21:30'), kind: 'handoff_notice' }).action, 'hold');
  assert.equal(botCanRespond('active', 'sms'), true);
  assert.equal(botCanRespond('draft', 'sms'), false);
});

test('mock calendar slots are local times: weekdays 3 to 6 pm, Saturday mornings, Sunday closed', () => {
  assert.deepEqual(mockSlotsFor('2026-12-17', TZ).map((s) => s.id), ['slot_2026-12-17_1500', 'slot_2026-12-17_1600', 'slot_2026-12-17_1700', 'slot_2026-12-17_1800']);
  assert.equal(mockSlotsFor('2026-12-17', TZ)[0].start.toISOString(), '2026-12-17T21:00:00.000Z');
  assert.equal(mockSlotsFor('2026-12-19', TZ).length, 3);
  assert.equal(mockSlotsFor('2026-12-20', TZ).length, 0);
});
