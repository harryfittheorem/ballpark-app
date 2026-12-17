/**
 * Parser, renderer, and validator for tests/regression/scenarios.yaml.
 *
 * The YAML this accepts is the subset the catalog is written in:
 * a `scenarios:` list of flat mappings, with `|` / `|-` block scalars.
 * It is not a general YAML parser.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAllowlistedTestCard, namedCards, unallowlistedCardNumbers } from './test-cards.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../..');
export const CATALOG_PATH = path.join(HERE, 'scenarios.yaml');
export const MARKDOWN_PATH = path.join(HERE, 'SCENARIOS.md');

export const REQUIRED_FIELDS = [
  'id',
  'area',
  'role',
  'preconditions',
  'steps',
  'expected',
  'priority',
  'status',
];

export const ROLES = ['owner', 'front_desk', 'coach', 'member', 'anonymous'];
export const PRIORITIES = ['P0', 'P1', 'P2'];
export const STATUSES = ['automated', 'manual', 'gap'];
export const CHECKLIST_STATUSES = ['Built', 'Partial', 'Gap'];

export const REQUIRED_AREAS = [
  'enrollment',
  'booking',
  'payments',
  'checkin',
  'rewards',
  'packs',
  'reports',
  'mcp',
];

const MUST_FIX_NUMBERS = [12, 23, 27, 28];

function setField(scenario, key, raw, beginBlock) {
  const value = raw.trim();
  if (value === '|' || value === '|-') {
    beginBlock(key);
    return;
  }
  if (value === '""' || value === "''") {
    scenario[key] = '';
    return;
  }
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    scenario[key] = value.slice(1, -1);
    return;
  }
  if (key === 'checklist_number' && /^\d+$/.test(value)) {
    scenario[key] = Number(value);
    return;
  }
  scenario[key] = value;
}

export function parseScenarioCatalog(text) {
  const scenarios = [];
  let current = null;
  let block = null;

  const endBlock = () => {
    if (!block) return;
    current[block.key] = block.lines.join('\n').replace(/\s+$/u, '');
    block = null;
  };

  const lines = String(text).split(/\r?\n/u);
  for (const rawLine of lines) {
    if (block) {
      if (rawLine.startsWith('      ')) {
        block.lines.push(rawLine.slice(6));
        continue;
      }
      if (rawLine.trim() === '') {
        block.lines.push('');
        continue;
      }
      endBlock();
    }

    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed === 'scenarios:' || trimmed.startsWith('version:')) continue;

    const item = rawLine.match(/^- ([A-Za-z0-9_]+):\s*(.*)$/u);
    if (item) {
      endBlock();
      current = {};
      scenarios.push(current);
      setField(current, item[1], item[2], (key) => {
        block = { key, lines: [] };
      });
      continue;
    }

    const field = rawLine.match(/^ {2}([A-Za-z0-9_]+):\s*(.*)$/u);
    if (!field || !current) {
      throw new Error(`Unrecognized catalog line: ${rawLine}`);
    }
    setField(current, field[1], field[2], (key) => {
      block = { key, lines: [] };
    });
  }
  endBlock();
  return scenarios;
}

function yamlScalar(value) {
  if (value === '' || value === undefined || value === null) return '""';
  const text = String(value);
  if (text.includes('\n') || /[:#]|^\s|\s$/u.test(text) || text === 'true' || text === 'false' || text === 'null') {
    const lines = text.split('\n');
    return `|-\n${lines.map((line) => `      ${line}`).join('\n')}`;
  }
  return text;
}

export function emitScenarioCatalog(scenarios) {
  const keys = [
    'id',
    'title',
    'area',
    'role',
    'priority',
    'status',
    'category',
    'checklist_number',
    'checklist_status',
    'source',
    'preconditions',
    'steps',
    'expected',
    'notes',
    'test_card',
    'test_cards',
    'test',
    'regression_spec',
    'related_test',
  ];
  const lines = [
    '# Generated view: tests/regression/SCENARIOS.md',
    '# Regenerate with: node tests/regression/render-catalog.mjs --write',
    '# Required fields: id, area, role, preconditions, steps, expected, priority, status.',
    '# status is automated, manual, or gap. Priority P0 is reserved for the billing must-fix rows 12, 23, 27, and 28.',
    'version: 1',
    'scenarios:',
  ];
  for (const scenario of scenarios) {
    let first = true;
    for (const key of keys) {
      if (scenario[key] === undefined || scenario[key] === '') continue;
      const rendered = yamlScalar(scenario[key]);
      if (first) {
        lines.push(`- ${key}: ${rendered}`);
        first = false;
      } else if (rendered.startsWith('|')) {
        lines.push(`  ${key}: ${rendered}`);
      } else {
        lines.push(`  ${key}: ${rendered}`);
      }
    }
    lines.push('');
  }
  return `${lines.join('\n').replace(/\n+$/u, '')}\n`;
}

function roleLabel(role) {
  if (role === 'front_desk') return 'Front desk';
  if (role === 'anonymous') return 'Anonymous';
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function cell(value) {
  return String(value ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
}

export function renderMarkdown(scenarios) {
  const counts = { byArea: {}, byPriority: {}, byStatus: {} };
  for (const scenario of scenarios) {
    counts.byArea[scenario.area] = (counts.byArea[scenario.area] || 0) + 1;
    counts.byPriority[scenario.priority] = (counts.byPriority[scenario.priority] || 0) + 1;
    counts.byStatus[scenario.status] = (counts.byStatus[scenario.status] || 0) + 1;
  }

  const lines = [
    '# Clubhouse regression scenarios',
    '',
    'Generated from [`scenarios.yaml`](./scenarios.yaml). Do not edit this file by hand.',
    'Regenerate it with `node tests/regression/render-catalog.mjs --write`.',
    '',
    `${scenarios.length} scenarios: ${PRIORITIES.map((priority) => `${counts.byPriority[priority] || 0} ${priority}`).join(', ')}.`,
    `${STATUSES.map((status) => `${counts.byStatus[status] || 0} ${status}`).join(', ')}.`,
    '',
    'P0 is only the billing must-fix rows: a declined first payment at the front-desk kiosk (12), a scheduled balance that can be charged twice (23), and refunds or disputes that the app does not record (27 and 28).',
    '',
    '## Counts by area',
    '',
    '| Area | Scenarios |',
    '| --- | ---: |',
  ];
  for (const area of Object.keys(counts.byArea).sort()) {
    lines.push(`| ${area} | ${counts.byArea[area]} |`);
  }

  const checklist = scenarios
    .filter((scenario) => scenario.checklist_number)
    .sort((a, b) => a.checklist_number - b.checklist_number);
  lines.push(
    '',
    '## Payments and billing checklist',
    '',
    'Numbering, categories, and Built/Partial/Gap status are kept from the Clubhouse Stripe Billing Test Checklist. `status` is the regression status (`manual` until a staging spec exists, `gap` when the product behavior is still a gap).',
    '',
    '| # | ID | Category | Scenario | Role | Priority | Checklist | Regression | Test |',
    '| ---: | --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const scenario of checklist) {
    const test = scenario.test || scenario.related_test || '';
    lines.push(`| ${scenario.checklist_number} | ${scenario.id} | ${cell(scenario.category)} | ${cell(scenario.title)} | ${roleLabel(scenario.role)} | ${scenario.priority} | ${scenario.checklist_status} | ${scenario.status} | ${cell(test)} |`);
  }

  const groups = new Map();
  for (const scenario of scenarios) {
    if (scenario.checklist_number) continue;
    if (!groups.has(scenario.area)) groups.set(scenario.area, []);
    groups.get(scenario.area).push(scenario);
  }
  lines.push('', '## Portal, member app, and MCP scenarios', '');
  for (const area of [...groups.keys()].sort()) {
    lines.push(`### ${area}`, '');
    lines.push('| ID | Role | Priority | Status | Scenario | Test |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const scenario of groups.get(area)) {
      const test = scenario.test || scenario.regression_spec || '';
      lines.push(`| ${scenario.id} | ${roleLabel(scenario.role)} | ${scenario.priority} | ${scenario.status} | ${cell(scenario.title)} | ${cell(test)} |`);
    }
    lines.push('');
  }

  lines.push('## Scenario detail', '');
  for (const scenario of scenarios) {
    lines.push(`### ${scenario.id} — ${scenario.title}`, '');
    lines.push(`- Area: ${scenario.area}`);
    lines.push(`- Role: ${roleLabel(scenario.role)}`);
    lines.push(`- Priority: ${scenario.priority}`);
    lines.push(`- Status: ${scenario.status}`);
    if (scenario.checklist_number) {
      lines.push(`- Checklist: ${scenario.checklist_number} / ${scenario.category} / ${scenario.checklist_status}`);
    }
    if (scenario.test_card || scenario.test_cards) {
      lines.push(`- Stripe test card: ${scenario.test_cards || scenario.test_card}`);
    }
    if (scenario.test) lines.push(`- Test: \`${scenario.test}\``);
    if (scenario.regression_spec) lines.push(`- Regression spec: \`${scenario.regression_spec}\``);
    if (scenario.related_test) lines.push(`- Related test: \`${scenario.related_test}\``);
    lines.push('', '**Preconditions**', '', scenario.preconditions, '', '**Steps**', '', scenario.steps, '', '**Expected**', '', scenario.expected, '');
    if (scenario.notes) lines.push('**Notes**', '', scenario.notes, '');
  }
  return `${lines.join('\n').replace(/\n+$/u, '')}\n`;
}

function suiteIds() {
  const dir = path.join(REPO_ROOT, 'tests/e2e/suites');
  const ids = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.mjs')) continue;
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const match of text.matchAll(/id:\s*'([A-Z]+-\d+)'/g)) ids.push(match[1]);
  }
  return ids;
}

function exists(relativePath) {
  return fs.existsSync(path.join(REPO_ROOT, relativePath));
}

export function validateScenarios(scenarios) {
  const errors = [];
  const seen = new Set();
  if (!Array.isArray(scenarios) || scenarios.length === 0) {
    return ['Catalog has no scenarios.'];
  }

  for (const scenario of scenarios) {
    const label = scenario.id || '(missing id)';
    for (const field of REQUIRED_FIELDS) {
      if (typeof scenario[field] !== 'string' || scenario[field].trim() === '') {
        errors.push(`${label} is missing ${field}`);
      }
    }
    if (!scenario.id) continue;
    if (seen.has(scenario.id)) errors.push(`Duplicate id ${scenario.id}`);
    seen.add(scenario.id);
    if (!/^[A-Z]+-\d+$/u.test(scenario.id)) errors.push(`${scenario.id} is not AREA-NN`);
    if (scenario.area && !/^[a-z][a-z0-9-]*$/u.test(scenario.area)) {
      errors.push(`${scenario.id} has an invalid area`);
    }
    if (scenario.role && !ROLES.includes(scenario.role)) errors.push(`${scenario.id} has role ${scenario.role}`);
    if (scenario.priority && !PRIORITIES.includes(scenario.priority)) {
      errors.push(`${scenario.id} has priority ${scenario.priority}`);
    }
    if (scenario.status && !STATUSES.includes(scenario.status)) {
      errors.push(`${scenario.id} has status ${scenario.status}`);
    }
    if (scenario.status === 'automated') {
      if (!scenario.test) errors.push(`${scenario.id} is automated but has no test link`);
      else if (!exists(scenario.test)) errors.push(`${scenario.id} test does not exist: ${scenario.test}`);
    } else if (scenario.test) {
      errors.push(`${scenario.id} is ${scenario.status} but links a test; set status to automated`);
    }
    if (scenario.regression_spec && !exists(scenario.regression_spec)) {
      errors.push(`${scenario.id} regression_spec does not exist: ${scenario.regression_spec}`);
    }
    if (scenario.related_test && !exists(scenario.related_test)) {
      errors.push(`${scenario.id} related_test does not exist: ${scenario.related_test}`);
    }
    const cardFields = ['title', 'preconditions', 'steps', 'expected', 'notes', 'test_card', 'test_cards'];
    for (const field of cardFields) {
      const stray = unallowlistedCardNumbers(scenario[field]);
      if (stray.length > 0) {
        errors.push(`${scenario.id} ${field} references a card number that is not an official Stripe test card`);
      }
    }
    if (scenario.area === 'payments') {
      const named = namedCards(scenario);
      if (named.length === 0) {
        errors.push(`${scenario.id} is a payment scenario and must name an allowlisted test_card`);
      }
      for (const pan of named) {
        if (!isAllowlistedTestCard(pan)) {
          errors.push(`${scenario.id} names a test card that is not allowlisted`);
        }
      }
    }
  }

  for (const area of REQUIRED_AREAS) {
    if (!scenarios.some((scenario) => scenario.area === area)) {
      errors.push(`Missing area ${area}`);
    }
  }

  const checklist = scenarios.filter((scenario) => scenario.checklist_number !== undefined);
  const numbers = checklist.map((scenario) => scenario.checklist_number).sort((a, b) => a - b);
  const expected = Array.from({ length: 42 }, (_, index) => index + 1);
  if (numbers.join(',') !== expected.join(',')) {
    errors.push(`Billing checklist numbers are ${numbers.join(', ') || '(none)'}, expected 1..42 exactly once`);
  }
  for (const scenario of checklist) {
    if (!scenario.category) errors.push(`${scenario.id} is missing its checklist category`);
    if (!CHECKLIST_STATUSES.includes(scenario.checklist_status)) {
      errors.push(`${scenario.id} has checklist_status ${scenario.checklist_status}`);
    }
    if (scenario.checklist_status === 'Gap' && scenario.status === 'automated') {
      errors.push(`${scenario.id} is a product gap and cannot be marked automated`);
    }
  }
  for (const number of MUST_FIX_NUMBERS) {
    const scenario = checklist.find((item) => item.checklist_number === number);
    if (!scenario) continue;
    if (scenario.priority !== 'P0') errors.push(`Checklist ${number} must be P0`);
    if (scenario.checklist_status !== 'Gap') errors.push(`Checklist ${number} must stay Gap`);
  }
  const extraP0 = scenarios.filter((scenario) => scenario.priority === 'P0' && !MUST_FIX_NUMBERS.includes(scenario.checklist_number));
  for (const scenario of extraP0) {
    errors.push(`${scenario.id} is P0. Only billing must-fix rows 12, 23, 27, and 28 are P0.`);
  }

  for (const id of suiteIds()) {
    if (!seen.has(id)) errors.push(`Existing e2e scenario ${id} is missing from the catalog`);
  }

  return errors;
}

export function loadCatalog(file = CATALOG_PATH) {
  return parseScenarioCatalog(fs.readFileSync(file, 'utf8'));
}
