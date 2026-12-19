const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

// Isolate signing and clipboard tests from the portal, its credentials and the database.
function load(file, dependencies, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const out = {};
  Function('exports', 'require', ...Object.keys(globals), code)(out, id => dependencies[id], ...Object.values(globals));
  return out;
}
const env = { SESSION_SECRET: 'test-only' };
const signer = load('../lib/dashboardReview.ts', { 'node:crypto': require('node:crypto') }, { process: { env } });

test('only an intact review token is accepted during the seven-day window', () => {
  const start = 1800000000000;
  const end = start + 7 * 86400000;
  const { path, expires } = signer.issueReview(start);
  const token = new URL(path, 'https://example.org').searchParams.get('token');
  assert.equal(Date.parse(expires), end);
  assert.equal(signer.reviewExpiry(token, start), end);
  assert.equal(signer.reviewExpiry(token, end - 1), end);
  assert.equal(signer.reviewExpiry(token, end), null);
  assert.equal(signer.reviewExpiry(token, start - 1), null);
  for (const invalid of [undefined, '', [token, token], token.replace(String(end), String(end - 1)), token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a')]) {
    assert.equal(signer.reviewExpiry(invalid, start), null);
  }
});

test('owner check must succeed before a link is issued', async () => {
  let issued = false;
  const route = load('../app/api/owner/dashboard-review/route.ts', {
    '@/lib/ownerAccess': { requireOwnerContext: async () => { throw Error('not owner'); } },
    '@/lib/dashboardReview': { issueReview: () => { issued = true; } },
  });
  await assert.rejects(route.POST(), /not owner/);
  assert.equal(issued, false);
});

test('copy uses the external browser origin and shows expiry even if clipboard is denied', async () => {
  const origin = 'https://preview.example.org';
  const issued = signer.issueReview();
  for (const blocked of [false, true]) {
    const states = [];
    let copied;
    const { ShareReview } = load('../app/owner/style-guide/ShareReview.tsx', {
      'react/jsx-runtime': require('react/jsx-runtime'),
      '@/components/ui': { Button: 'button' },
      react: { useState: value => { const index = states.push(value) - 1; return [value, v => states[index] = v]; } },
    }, {
      window: { location: { origin } },
      navigator: { clipboard: { writeText: async url => { if (blocked) throw Error(); copied = url; } } },
      fetch: async () => Response.json(issued),
    });
    await ShareReview().props.children[0].props.onClick();
    assert.equal(blocked ? states[2] : copied, origin + issued.path);
    assert.match(states[1], /Expires/);
    assert.equal(states[0], false);
  }
});

test('the owner account menu links to the style guide and closes on selection', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  let open = true;
  const { UserMenu } = load('../components/navigation/UserMenu.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: { ...React, useState: () => [open, value => { open = value; }] },
    'next/link': { default: props => React.createElement('a', { href: props.href }, props.children) },
    'lucide-react': require('lucide-react'),
    '@/components/theme/ThemeToggle': { ThemeToggle: () => null },
  });
  let link;
  function Menu({ enabled }) {
    const tree = UserMenu({ displayName: 'Test', showDashboardPreviews: enabled });
    link = tree.props.children[1]?.props.children.find(child => child?.props?.href);
    return tree;
  }
  const render = enabled => renderToStaticMarkup(React.createElement(Menu, { enabled }));
  assert.doesNotMatch(render(false), /style-guide/);
  assert.match(render(true), /href="\/owner\/style-guide">Dashboard theme previews/);
  link.props.onClick();
  assert.equal(open, false);
});
