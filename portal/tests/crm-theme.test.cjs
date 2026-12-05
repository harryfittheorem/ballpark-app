const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const css = name => fs.readFileSync(path.join(__dirname, '../components/crm', name), 'utf8');
test('phone channel menus stay anchored to the card’s right edge',()=>{
  const sheet=postcss.parse(css('customer-channels.css'));
  const mobile=sheet.nodes.find(n=>n.type==='atrule' && n.name==='media' && n.params==='(max-width:640px)');
  const footer=mobile.nodes.find(n=>n.type==='rule' && n.selector==='.cc-card-foot');
  assert.ok(footer.nodes.some(d=>d.prop==='justify-content' && d.value==='flex-end'));
  const menu=sheet.nodes.find(n=>n.type==='rule' && n.selector==='.cc-menu');
  assert.ok(menu.nodes.some(d=>d.prop==='right' && d.value==='0'));
  assert.ok(mobile.nodes.some(n=>n.type==='rule' && n.selector==='.cc-menu' &&
    n.nodes.some(d=>d.prop==='max-width' && d.value==='calc(100vw - 64px)')));
});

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
    // Portal --ui-* tokens are not declared on the CRM root; keep them as
    // references so they can be checked against each theme below.
    return winners.get(property)?.value.replace(/var\((--[\w-]+)\)/g, (ref, name) => winners.has(name) ? resolved(name, depth + 1) : ref);
  }
  return resolved;
}
// Portal theme tokens: the approved CRM resolves var(--ui-*) against the
// dark (default) and light token blocks in app/theme.css.
function themeTokens(selector) {
  const root = postcss.parse(fs.readFileSync(path.join(__dirname, '../app/theme.css'), 'utf8'));
  const tokens = {};
  root.nodes.filter(n => n.type === 'rule' && n.selectors.includes(selector))
    .forEach(rule => rule.walkDecls(d => { if (d.prop.startsWith('--')) tokens[d.prop] = d.value; }));
  return tokens;
}
const THEMES = { dark: themeTokens('[data-theme="dark"]'), light: themeTokens('[data-theme="light"]') };
function resolveTheme(value, tokens, depth = 0) {
  assert.ok(depth < 10, 'No cyclic theme tokens');
  return value.replace(/var\((--[\w-]+)\)/g, (_, name) => {
    assert.ok(tokens[name], `Theme token ${name} exists`);
    return resolveTheme(tokens[name], tokens, depth + 1);
  }).trim();
}
function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i, `Opaque colour expected, got ${hex}`);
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
  test(`approved theme follows portal tokens and stays readable with ${label}`, () => {
    const style = rootStyle(sheets, ['clubhouse-crm', 'crm-integrated']);
    assert.equal(style('background'), 'var(--ui-canvas)');
    assert.equal(style('color'), 'var(--ui-text)');
    assert.equal(style('--crm-cream'), 'var(--ui-text)');
    assert.equal(style('--crm-panel'), 'var(--ui-surface-1)');
    assert.equal(style('color-scheme'), undefined, 'Theme colour scheme is inherited from the portal');
    for (const [theme, tokens] of Object.entries(THEMES)) {
      const t = value => resolveTheme(value, tokens);
      for (const surface of ['--ui-canvas', '--ui-surface-1', '--ui-surface-2']) {
        assert.ok(contrast(t(style('color')), t(`var(${surface})`)) >= 4.5, `${theme}: text on ${surface}`);
        assert.ok(contrast(t(style('--cx-muted')), t(`var(${surface})`)) >= 4.5, `${theme}: muted text on ${surface}`);
      }
      assert.ok(contrast(t(style('--cx-ink')), t(style('--crm-panel'))) >= 4.5, `${theme}: ink on panel`);
    }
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
        assert.equal(color.value, 'var(--ui-text)');
        required.set(selector, true);
      }
    }
  });
  for (const [selector, explicit] of required) assert.ok(explicit, `Explicit name/body foreground required: ${selector}`);
  for (const [theme, tokens] of Object.entries(THEMES)) {
    for (const surface of ['--ui-surface-1', '--ui-surface-2']) {
      assert.ok(contrast(resolveTheme('var(--ui-text)', tokens), resolveTheme(`var(${surface})`, tokens)) >= 7, `${theme}: names on ${surface}`);
    }
  }
});
