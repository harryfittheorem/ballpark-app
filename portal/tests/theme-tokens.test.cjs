/* Design-token checks: both light-theme copies stay identical, every theme
 * defines the same tokens, and text tokens meet WCAG AA contrast (4.5:1)
 * against every surface they are used on, in both themes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'app', 'theme.css'), 'utf8');

function block(selectorPattern) {
  const match = new RegExp(`${selectorPattern}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `missing block ${selectorPattern}`);
  return match[1];
}
function tokens(body) {
  const out = {};
  for (const m of body.matchAll(/(--ui-[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
function lightCopies() {
  return [...css.matchAll(/\/\* light-tokens:start \*\/([\s\S]*?)\/\* light-tokens:end \*\//g)].map(m => m[1]);
}

const dark = tokens(block(':root,\\s*\\[data-theme="dark"\\]'));
const [lightExplicit, lightSystem] = lightCopies();
const light = tokens(lightExplicit);

function rgb(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16));
  throw new Error(`not a solid colour: ${value}`);
}
function luminance([r, g, b]) {
  const c = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [l1, l2] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const TEXT = ['--ui-text', '--ui-text-bright', '--ui-text-2', '--ui-text-3', '--ui-accent', '--ui-accent-deep', '--ui-success', '--ui-warning', '--ui-danger-text', '--ui-info'];
const SURFACES = ['--ui-canvas', '--ui-surface-1', '--ui-surface-2', '--ui-solid'];

test('light token block is identical for explicit light and system/light', () => {
  assert.equal(lightCopies().length, 2);
  assert.deepEqual(tokens(lightSystem), light);
});

test('dark and light define the same set of tokens', () => {
  assert.deepEqual(Object.keys(light).sort(), Object.keys(dark).sort());
});

for (const [name, theme] of [['dark', dark], ['light', light]]) {
  test(`${name}: text tokens reach WCAG AA (4.5:1) on every surface`, () => {
    const failures = [];
    for (const fg of TEXT) for (const bg of SURFACES) {
      const ratio = contrast(theme[fg], theme[bg]);
      if (ratio < 4.5) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });
  test(`${name}: focus ring is visible against the canvas (3:1)`, () => {
    assert.ok(contrast(theme['--ui-focus'], theme['--ui-canvas']) >= 3);
  });
  test(`${name}: primary CTA text meets WCAG AA (4.5:1) on CTA fills`, () => {
    for (const bg of ['--ui-cta-from', '--ui-cta-to', '--ui-cta-hover-from', '--ui-cta-hover-to']) {
      const ratio = contrast(theme['--ui-cta-text'], theme[bg]);
      assert.ok(ratio >= 4.5, `${name}: --ui-cta-text on ${bg} (${ratio.toFixed(2)}:1 < 4.5:1)`);
    }
  });
  test(`${name}: rail, brand mark, featured card, and table header meet WCAG AA (4.5:1)`, () => {
    const pairs = [
      ['--ui-rail-text', '--ui-rail'],
      ['--ui-rail-muted', '--ui-rail'],
      ['--ui-rail-gold', '--ui-rail'],
      ['--ui-rail-active-text', '--ui-rail-active-bg'],
      ['--ui-brand-ink', '--ui-brand-bg'],
      ['--ui-featured-text', '--ui-featured-bg'],
      ['--ui-featured-sub', '--ui-featured-bg'],
      ['--ui-perf-text', '--ui-perf-bg'],
      ['--ui-table-head-text', '--ui-table-head-bg'],
    ];
    const failures = [];
    for (const [fg, bg] of pairs) {
      const ratio = contrast(theme[fg], theme[bg]);
      if (ratio < 4.5) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });
}

function compositeRgba(value, backdropHex) {
  const rgba = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i.exec(value);
  if (!rgba) return rgb(value);
  const [, r, g, b, aStr] = rgba;
  const a = Number(aStr);
  const [br, bg, bb] = rgb(backdropHex);
  return [
    Math.round(Number(r) * a + br * (1 - a)),
    Math.round(Number(g) * a + bg * (1 - a)),
    Math.round(Number(b) * a + bb * (1 - a)),
  ];
}

function contrastRgb(aRgb, bRgb) {
  const [l1, l2] = [luminance(aRgb), luminance(bRgb)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

test('warning chip tokens match spec and meet WCAG AA (4.5:1) in both themes', () => {
  assert.equal(light['--ui-warning-chip-text'].toLowerCase(), '#92400e');
  assert.equal(light['--ui-warning-chip-bg'].toLowerCase(), '#fef3c7');
  assert.equal(light['--ui-warning-chip-border'].toLowerCase(), '#d97706');
  assert.equal(dark['--ui-warning-chip-text'].toLowerCase(), '#ffc107');

  for (const [name, theme] of [['dark', dark], ['light', light]]) {
    const fg = rgb(theme['--ui-warning-chip-text']);
    for (const surface of SURFACES) {
      const bg = compositeRgba(theme['--ui-warning-chip-bg'], theme[surface]);
      const ratio = contrastRgb(fg, bg);
      assert.ok(ratio >= 4.5, `${name} warning chip text on ${surface}: ${ratio.toFixed(2)}:1 < 4.5:1`);
    }
  }

  const membersSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'owner', 'members', 'MembersContent.tsx'), 'utf8');
  assert.doesNotMatch(membersSrc, /#ffc107/i, 'MembersContent should use warning chip tokens instead of hardcoded #FFC107');
});

const THEMED_OWNER_FORMS = [
  'app/owner/schedule/NewBookingForm.tsx',
  'app/owner/schedule/CapacitySettings.tsx',
  'app/owner/schedule/CapacityOverrides.tsx',
  'app/owner/schedule/ResourceSettings.tsx',
  'app/owner/schedule/camps/CampManager.tsx',
  'app/owner/schedule/camps/CampDraftForm.tsx',
  'app/owner/schedule/camps/CampRoster.tsx',
  'app/owner/announcements/AnnouncementsManager.tsx',
];

test('owner scheduling and announcements forms use brand tokens with no hardcoded hex colors', () => {
  const violations = [];
  for (const rel of THEMED_OWNER_FORMS) {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    if (!src.includes("from '@/lib/ownerBrandTokens'")) {
      violations.push(`${rel}: missing ownerBrandTokens import`);
    }
    const matches = [...src.matchAll(/#[0-9a-f]{3,8}\b/gi)].map(m => m[0]);
    if (matches.length > 0) {
      violations.push(`${rel}: hardcoded hex colors ${matches.join(', ')}`);
    }
  }
  assert.deepEqual(violations, []);
});

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', '.next-build', '.git', 'dist', 'tests', '__tests__'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, exts, out);
    else if (exts.some(ext => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

test('shared typography scale tokens exist and use rem units for zoom scaling', () => {
  const shared = tokens(block(':root'));
  const requiredSizes = [
    '--ui-text-h1', '--ui-text-h2', '--ui-text-h3', '--ui-text-body',
    '--ui-text-label', '--ui-text-btn', '--ui-text-btn-sm', '--ui-text-btn-lg',
    '--ui-text-table', '--ui-text-table-head', '--ui-text-nav',
    '--ui-text-helper', '--ui-text-caption',
  ];
  for (const key of requiredSizes) {
    assert.ok(shared[key], `missing typography token ${key}`);
    const m = /^(\d+(?:\.\d+)?)rem$/.exec(shared[key]);
    assert.ok(m, `${key} should use rem units, got ${shared[key]}`);
    assert.ok(parseFloat(m[1]) >= 0.75, `${key} must be >= 0.75rem (12px), got ${shared[key]}`);
  }
  for (const key of ['--ui-leading-tight', '--ui-leading-snug', '--ui-leading-normal']) {
    assert.ok(shared[key], `missing line-height token ${key}`);
  }
});

test('portal stylesheets and TSX components contain no sub-12px font sizes', () => {
  const portalRoot = path.join(__dirname, '..');
  const violations = [];
  for (const file of walkFiles(portalRoot, ['.css'])) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/font-size:\s*(\d+(?:\.\d+)?)(px|rem)\b/g)) {
      const px = m[2] === 'px' ? parseFloat(m[1]) : parseFloat(m[1]) * 16;
      if (px < 12) violations.push(`${path.relative(portalRoot, file)}: ${m[0]}`);
    }
  }
  for (const file of walkFiles(portalRoot, ['.tsx', '.ts'])) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bfontSize:\s*(\d+(?:\.\d+)?)\b|\btext-\[(\d+(?:\.\d+)?)px\]/g)) {
      const n = parseFloat(m[1] || m[2]);
      if (n > 0 && n < 12) violations.push(`${path.relative(portalRoot, file)}: ${m[0]}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('mobile app typography tokens and screens contain no sub-12px font sizes', () => {
  const repoRoot = path.join(__dirname, '..', '..');
  const tokensSrc = fs.readFileSync(path.join(repoRoot, 'src', 'theme', 'tokens.ts'), 'utf8');
  const blockMatch = /export const fontSizes = \{([\s\S]*?)\} as const;/.exec(tokensSrc);
  assert.ok(blockMatch, 'missing fontSizes export in src/theme/tokens.ts');
  for (const m of blockMatch[1].matchAll(/:\s*(\d+(?:\.\d+)?)/g)) {
    assert.ok(parseFloat(m[1]) >= 12, `mobile fontSizes token below 12: ${m[0]}`);
  }
  const violations = [];
  for (const file of walkFiles(path.join(repoRoot, 'src'), ['.tsx', '.ts'])) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bfontSize:\s*(\d+(?:\.\d+)?)\b/g)) {
      const n = parseFloat(m[1]);
      if (n > 0 && n < 12) violations.push(`${path.relative(repoRoot, file)}: ${m[0]}`);
    }
  }
  assert.deepEqual(violations, []);
});
