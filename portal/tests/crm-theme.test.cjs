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

function parseRgba(color) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const fn = /^rgba?\(([^)]+)\)$/i.exec(color);
  if (fn) {
    const parts = fn[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    return [parts[0], parts[1], parts[2], parts[3] ?? 1];
  }
  assert.fail(`Unsupported color format: ${color}`);
}

function compositeHex(fgColor, bgHex) {
  const [fr, fg, fb, fa] = parseRgba(fgColor);
  const [br, bg, bb] = parseRgba(bgHex);
  const ch = (f, b) => Math.round(f * fa + b * (1 - fa)).toString(16).padStart(2, '0');
  return `#${ch(fr, br)}${ch(fg, bg)}${ch(fb, bb)}`;
}

test('Google Reviews stylesheet uses only portal theme tokens and meets WCAG AA in dark and light themes', () => {
  const raw = css('reviews.css');
  const sheet = postcss.parse(raw);

  // 1. No hardcoded hex or rgb/rgba color literals in declarations.
  const hardcoded = [];
  sheet.walkDecls(decl => {
    if (/#[0-9a-f]{3,8}\b/i.test(decl.value) || /\brgba?\(/i.test(decl.value)) {
      hardcoded.push(`${decl.parent.selector} { ${decl.prop}: ${decl.value} }`);
    }
  });
  assert.deepEqual(hardcoded, [], 'reviews.css must not hardcode hex or rgb/rgba colors');

  // 2. Shared --crv-* tokens are declared on all four standalone roots so modals and inbox panes theme cleanly.
  const requiredRoots = ['.crm-reviews', '.crv-modal-backdrop', '.cx-review-pane', '.cx-review-meta-aside'];
  const crvVars = {};
  sheet.nodes.filter(n => n.type === 'rule').forEach(rule => {
    if (requiredRoots.every(root => rule.selectors.includes(root))) {
      rule.walkDecls(d => { if (d.prop.startsWith('--crv-')) crvVars[d.prop] = d.value; });
    }
  });
  assert.ok(Object.keys(crvVars).length >= 15, 'All four review roots must declare shared --crv-* tokens');

  // Helper to get a declaration for an exact selector in reviews.css and resolve --crv-* and --ui-* tokens.
  function declValue(selector, prop) {
    let found;
    sheet.walkRules(rule => {
      if (rule.parent.type === 'atrule') return;
      if (rule.selectors.includes(selector)) {
        rule.walkDecls(prop, d => { found = d.value; });
      }
    });
    assert.ok(found, `Missing ${prop} on ${selector}`);
    return found;
  }

  function resolveCrv(value, tokens) {
    const withUi = value.replace(/var\((--crv-[\w-]+)\)/g, (_, name) => {
      assert.ok(crvVars[name], `Missing --crv-* token ${name}`);
      return crvVars[name];
    });
    return resolveTheme(withUi, tokens);
  }

  // 3. Verify WCAG AA (>= 4.5:1) contrast for key surfaces and foregrounds in both dark and light themes.
  const checks = [
    ['page h1 on container', '.crv-heading-copy h1', '.crm-reviews'],
    ['section h2 on readiness card', '.crv-section-top h2', '.crv-readiness'],
    ['readiness title on check item', '.crv-check-item strong', '.crv-check-item'],
    ['readiness detail on check item', '.crv-check-item small', '.crv-check-item'],
    ['primary button text on primary button', '.crv-button.primary', '.crv-button.primary'],
    ['alert banner text on alert bg', '.crv-alert', '.crv-alert', '.crm-reviews'],
    ['notice banner text on notice bg', '.crv-notice', '.crv-notice', '.crm-reviews'],
    ['preview note text on preview bg', '.crv-preview-note', '.crv-preview-note', '.crm-reviews'],
    ['review card text on review card', '.crv-review-text', '.crv-review-card'],
    ['modal body text on modal surface', '.crv-modal', '.crv-modal'],
    ['editor h3 on editor surface', '.crv-editor-head h3', '.crv-editor'],
    ['inbox review body text on card', '.cx-review-body-card p', '.cx-review-body-card'],
    ['inbox meta strong on meta card', '.cx-review-meta-card strong', '.cx-review-meta-card'],
  ];

  for (const [theme, tokens] of Object.entries(THEMES)) {
    for (const [label, fgSel, bgSel, baseSel] of checks) {
      const fg = resolveCrv(declValue(fgSel, 'color'), tokens);
      const rawBg = resolveCrv(declValue(bgSel, 'background'), tokens);
      const bg = baseSel ? compositeHex(rawBg, resolveCrv(declValue(baseSel, 'background'), tokens)) : rawBg;
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `${theme}: ${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)} < 4.5`);
    }
  }
});
