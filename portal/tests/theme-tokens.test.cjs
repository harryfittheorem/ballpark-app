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
const SURFACES = ['--ui-canvas', '--ui-surface-1', '--ui-solid'];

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
}

test('CTA champagne text stays readable (both themes share it)', () => {
  const shared = tokens(block(':root'));
  for (const bg of ['--ui-cta-from', '--ui-cta-to']) assert.ok(contrast(shared['--ui-cta-text'], shared[bg]) >= 4.5, bg);
});
