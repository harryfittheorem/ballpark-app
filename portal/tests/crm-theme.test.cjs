const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const css = name => fs.readFileSync(path.join(__dirname, '../components/crm', name), 'utf8');

// Next can load shared global CSS chunks in either order. Evaluate applicable
// root rules with their actual class specificity, rather than assuming imports
// execute in source order. Descendant rules do not match the CRM root.
function rootStyle(sheets, classes) {
  const winners = new Map();
  let order = 0;
  for (const sheet of sheets) {
    const root = postcss.parse(sheet);
    root.nodes.filter(n => n.type === 'rule').forEach(rule => {
      for (const selector of rule.selectors) {
        if (!/^(?:\.[\w-]+)+$/.test(selector.trim())) continue;
        const names = [...selector.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
        if (!names.every(name => classes.includes(name))) continue;
        rule.nodes.filter(n => n.type === 'decl').forEach(decl => {
          const rank = [decl.important ? 1 : 0, names.length, ++order];
          const old = winners.get(decl.prop);
          const beats = !old || rank[0] > old.rank[0] ||
            (rank[0] === old.rank[0] && (rank[1] > old.rank[1] ||
              (rank[1] === old.rank[1] && rank[2] > old.rank[2])));
          if (beats) winners.set(decl.prop, { rank, value: decl.value });
        });
      }
    });
  }
  function resolved(property, depth = 0) {
    assert.ok(depth < 10, 'No cyclic theme variables');
    return winners.get(property)?.value.replace(/var\((--[\w-]+)\)/g, (_, name) => resolved(name, depth + 1));
  }
  return resolved;
}
function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
}
for (const [label, sheets] of [
  ['legacy stylesheet last', [css('experience.css'), css('crm.css')]],
  ['experience stylesheet last', [css('crm.css'), css('experience.css')]],
]) {
  test(`staging theme stays light and readable with ${label}`, () => {
    const style = rootStyle(sheets, ['clubhouse-crm', 'crm-integrated']);
    assert.equal(style('background'), '#f5f7f4');
    assert.equal(style('color'), '#252f2c');
    assert.equal(style('--crm-cream'), '#252f2c');
    assert.equal(style('--crm-panel'), '#fff');
    assert.equal(style('color-scheme'), 'light');
    assert.ok(contrast(style('color'), '#ffffff') >= 4.5);
    assert.ok(contrast(style('--cx-muted'), '#ffffff') >= 4.5);
    assert.ok(contrast(style('--cx-ink'), '#edf5ef') >= 4.5);
  });
}
test('the production legacy CRM retains its original dark theme', () => {
  const style = rootStyle([css('experience.css'), css('crm.css')], ['clubhouse-crm']);
  assert.equal(style('--crm-bg'), '#171716');
  assert.equal(style('color'), '#faf6e8');
});
test('contact names and message bodies have their own explicit readable foreground', () => {
  const root = postcss.parse(css('experience.css'));
  const required = new Map([
    ['.clubhouse-crm.crm-integrated .cx-thread-copy strong', false],
    ['.clubhouse-crm.crm-integrated .cx-thread.selected .cx-thread-copy strong', false],
    ['.clubhouse-crm.crm-integrated .cx-thread-head strong', false],
    ['.clubhouse-crm.crm-integrated .cx-contact h2', false],
    ['.clubhouse-crm.crm-integrated .cx-bubble', false],
    ['.clubhouse-crm.crm-integrated .cx-workspace :is(h1,h2,h3,strong)', false],
  ]);
  root.walkRules(rule => {
    for (const selector of rule.selectors) {
      if (!required.has(selector)) continue;
      const color = rule.nodes.find(n => n.type === 'decl' && n.prop === 'color');
      if (color) {
        assert.equal(color.value, '#252f2c');
        required.set(selector, true);
      }
    }
  });
  for (const [selector, explicit] of required) assert.ok(explicit, `Explicit name/body foreground required: ${selector}`);
  assert.ok(contrast('#252f2c', '#ffffff') >= 7);
  assert.ok(contrast('#252f2c', '#edf5ef') >= 7);
});
