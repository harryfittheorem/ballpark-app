import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MARKDOWN_PATH,
  emitScenarioCatalog,
  loadCatalog,
  parseScenarioCatalog,
  renderMarkdown,
  validateScenarios,
} from './catalog.mjs';
import { STRIPE_TEST_CARDS } from './test-cards.mjs';

const scenarios = loadCatalog();

test('every scenario has the required fields and a unique id', () => {
  assert.deepEqual(validateScenarios(scenarios), []);
});

test('the billing checklist keeps its 42 numbers, categories, and Built/Partial/Gap status', () => {
  const checklist = scenarios.filter((scenario) => scenario.checklist_number);
  assert.equal(checklist.length, 42);
  assert.deepEqual(
    checklist.map((scenario) => scenario.checklist_number),
    Array.from({ length: 42 }, (_, index) => index + 1),
  );
  const byNumber = new Map(checklist.map((scenario) => [scenario.checklist_number, scenario]));
  assert.equal(byNumber.get(1).checklist_status, 'Built');
  assert.equal(byNumber.get(1).category, 'First charges');
  assert.equal(byNumber.get(8).checklist_status, 'Partial');
  assert.equal(byNumber.get(12).checklist_status, 'Gap');
  assert.equal(byNumber.get(18).checklist_status, 'Built');
  assert.equal(byNumber.get(18).status, 'automated');
  assert.equal(byNumber.get(12).priority, 'P0');
  assert.equal(byNumber.get(23).priority, 'P0');
  assert.equal(byNumber.get(27).priority, 'P0');
  assert.equal(byNumber.get(28).priority, 'P0');
  assert.match(byNumber.get(12).expected, /membership active/);
  assert.match(byNumber.get(23).notes, /critical #3/);
  assert.match(byNumber.get(27).notes, /critical #1/);
  const counts = { Built: 0, Partial: 0, Gap: 0 };
  for (const scenario of checklist) counts[scenario.checklist_status] += 1;
  assert.deepEqual(counts, { Built: 25, Partial: 11, Gap: 6 });
});

test('the existing e2e scenarios are included once and point at their suite', () => {
  const ids = [
    'AUTH-01', 'AUTH-02', 'AUTH-03', 'AUTH-04',
    'HOME-01', 'HOME-02',
    'CRM-01', 'CRM-02', 'CRM-03', 'CRM-04', 'CRM-05', 'CRM-06',
    'MEM-01', 'MEM-02', 'MEM-03', 'MEM-04',
    'OPS-01', 'OPS-02', 'OPS-03', 'OPS-04',
    'COACH-01', 'COACH-02',
  ];
  for (const id of ids) {
    const matches = scenarios.filter((scenario) => scenario.id === id);
    assert.equal(matches.length, 1, id);
    assert.equal(matches[0].status, 'automated');
    assert.match(matches[0].test, /^tests\/e2e\/suites\//);
    assert.match(matches[0].regression_spec, /^tests\/regression\/specs\//);
  }
});

test('required areas are present and P0 is only the four must-fix rows', () => {
  const areas = new Set(scenarios.map((scenario) => scenario.area));
  for (const area of ['enrollment', 'booking', 'payments', 'checkin', 'rewards', 'packs', 'reports', 'mcp']) {
    assert.equal(areas.has(area), true, area);
  }
  const p0 = scenarios.filter((scenario) => scenario.priority === 'P0').map((scenario) => scenario.id);
  assert.deepEqual(p0, ['BILL-12', 'BILL-23', 'BILL-27', 'BILL-28']);
});

test('payment scenarios name an allowlisted card and reject any other number', () => {
  const payments = scenarios.filter((scenario) => scenario.area === 'payments');
  assert.ok(payments.every((scenario) => scenario.test_card || scenario.test_cards));
  assert.equal(scenarios.find((scenario) => scenario.id === 'BILL-12').test_card, STRIPE_TEST_CARDS.decline_after_attach);
  assert.equal(scenarios.find((scenario) => scenario.id === 'BILL-28').test_card, STRIPE_TEST_CARDS.dispute_fraudulent);
  const fake = { ...scenarios[0], id: 'BILL-99', test_card: '0000000000000000', steps: 'Use 0000 0000 0000 0000' };
  const errors = validateScenarios([...scenarios, fake]);
  assert.ok(errors.some((error) => error.includes('BILL-99') && error.includes('not an official Stripe test card')));
});

test('the catalog round-trips through the YAML subset and the markdown view matches', () => {
  const again = parseScenarioCatalog(emitScenarioCatalog(scenarios));
  assert.equal(again.length, scenarios.length);
  assert.deepEqual(again.map((scenario) => scenario.id), scenarios.map((scenario) => scenario.id));
  assert.equal(again[11].notes, scenarios[11].notes);
  assert.equal(fs.readFileSync(MARKDOWN_PATH, 'utf8'), renderMarkdown(scenarios));
});
