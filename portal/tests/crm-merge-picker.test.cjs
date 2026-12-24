/** The merge-field picker structure: Contact / Location / Opportunity, folders, search, fallback. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f);
const { buildPickerCategories, searchPicker, tokenFor } = require('../lib/crm/merge-picker.ts');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const def = (n, label, scope, folder = null, extra = {}) => ({ id: id(n), version: 1, key: `k${n}`, label, scope, type: 'short_text', folder_id: folder, order: n, options: [], archived: false, ...extra });
const folder = (n, label, extra = {}) => ({ id: id(n), version: 1, label, order: n, archived: false, ...extra });

const defs = [
  def(1, 'Address', 'location'),
  def(2, 'CoachName', 'location', id(100)),
  def(3, 'Business Name', 'location', id(100)),
  def(4, 'Favourite position', 'contact', null, { type: 'long_text' }),
  def(5, 'Old field', 'contact', null, { archived: true }),
  def(6, 'Budget', 'opportunity', id(101)),
  def(7, 'Lost in archived folder', 'location', id(102)),
];
const folders = [folder(100, 'Offer details'), folder(101, 'Money'), folder(102, 'Retired', { archived: true })];

test('categories: built-ins first, archived things hidden, empty categories left out', () => {
  const cats = buildPickerCategories(defs, folders);
  assert.deepEqual(cats.map((c) => c.id), ['contact', 'location', 'opportunity']);
  const contact = cats.find((c) => c.id === 'contact');
  assert.deepEqual(contact.fields.map((f) => f.label), ['Full name', 'First name', 'Favourite position']);
  assert.equal(contact.fields[2].hint, 'long text');
  assert.deepEqual(contact.folders, []);
  const location = cats.find((c) => c.id === 'location');
  assert.deepEqual(location.fields.map((f) => f.label), ['Location name', 'Address', 'Lost in archived folder'], 'a field in an archived folder moves out to the category');
  assert.deepEqual(location.folders.map((f) => [f.label, f.fields.map((x) => x.label)]), [['Offer details', ['CoachName', 'Business Name']]]);
  assert.equal(location.count, 5);
  // Nothing at all still gives the built-ins, never an empty menu with fields missing.
  assert.deepEqual(buildPickerCategories([], []).map((c) => c.id), ['contact', 'location']);
});

test('only tokens the workflow resolver understands are offered as built-ins', () => {
  const builtins = buildPickerCategories([], []).flatMap((c) => c.fields).map((f) => f.token).sort();
  assert.deepEqual(builtins, ['{{contact.first_name}}', '{{contact.name}}', '{{location.name}}']);
  const src = fs.readFileSync(require.resolve('../lib/crm/workflow-merge.ts'), 'utf8');
  for (const t of builtins) assert.ok(src.includes(`"${t.slice(2, -2)}"`), `${t} is a safe built-in in workflow-merge.ts`);
});

test('a field with an invalid id is never offered', () => {
  const cats = buildPickerCategories([def(1, 'Good', 'contact'), { ...def(2, 'Bad', 'contact'), id: 'not-a-uuid' }], []);
  assert.deepEqual(cats.find((c) => c.id === 'contact').fields.map((f) => f.label), ['Full name', 'First name', 'Good']);
});

test('search finds a field in any folder, with its path', () => {
  const cats = buildPickerCategories(defs, folders);
  const hits = searchPicker(cats, 'coach');
  assert.deepEqual(hits.map((h) => [h.field.label, h.path]), [['CoachName', 'Location › Offer details']]);
  assert.deepEqual(searchPicker(cats, 'first name').map((h) => h.field.label), ['First name']);
  assert.deepEqual(searchPicker(cats, 'offer').map((h) => h.field.label), ['CoachName', 'Business Name'], 'folder names match too');
  assert.deepEqual(searchPicker(cats, '   '), []);
  assert.deepEqual(searchPicker(cats, 'zzz'), []);
  assert.equal(searchPicker(cats, 'e', 3).length, 3, 'results are capped');
});

test('tokenFor: fallback only on custom fields, and it cannot break the token', () => {
  const cats = buildPickerCategories(defs, folders);
  const address = cats.find((c) => c.id === 'location').fields.find((f) => f.label === 'Address');
  const first = cats.find((c) => c.id === 'contact').fields.find((f) => f.label === 'First name');
  assert.equal(tokenFor(address, ''), `{{custom.${id(1)}}}`);
  assert.equal(tokenFor(address, '  our gym  '), `{{custom.${id(1)}|our gym}}`);
  assert.equal(tokenFor(address, '{{x}}|y'), `{{custom.${id(1)}|xy}}`);
  assert.equal(tokenFor(address, '{}'), `{{custom.${id(1)}}}`);
  assert.equal(tokenFor(first, 'friend'), '{{contact.first_name}}');
});
