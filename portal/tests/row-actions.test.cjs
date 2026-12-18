const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<main id="root"></main>', { url: 'https://example.org/owner/packs' });
global.window = dom.window;
global.navigator ??= window.navigator;
global.document = window.document;
global.ResizeObserver = class { observe() {} disconnect() {} };
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'next/navigation') return { useRouter: () => ({}) };
  if (id.startsWith('@/')) id = path.resolve(__dirname, '..', id.slice(2));
  return load.call(this, id, ...args);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (mod, file) => {
  const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true };
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions, fileName: file }).outputText, file);
};
const { PacksContent } = require('../app/owner/packs/PacksContent.tsx');

test('pack menu floats above the last row without affecting the table and scrolls on short screens', async t => {
  const root = createRoot(document.querySelector('#root'));
  t.after(() => act(() => root.unmount()));
  const packs = [{ id: 'p1', kidId: 'k1', kidName: 'Alex', parentName: 'Sam', planName: '10 Pack', sessionsTotal: 10, sessionsRemaining: 3, amountCents: 5000, status: 'active' }];
  await act(() => root.render(React.createElement(PacksContent, { packs, sessionTypes: [], athletes: [] })));
  const button = document.querySelector('tbody button[aria-haspopup="menu"]');
  const menu = () => document.querySelector('[role=menu]');
  // jsdom does not lay out elements; supply viewport, trigger and measured menu rectangles.
  window.innerHeight = 660;
  window.innerWidth = 1024;
  let top = 580;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return this === button ? { top, bottom: top + 32, right: 1000 } : { width: 220, height: 246 };
  };
  await act(() => button.click());
  assert.equal(menu().parentElement, document.body);
  assert.equal(menu().style.position, 'fixed');
  assert.equal(menu().style.top, '328px');
  assert.equal(menu().style.left, '780px');
  assert.equal(menu().querySelectorAll('[role=menuitem]').length, 6);
  await act(() => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); });
  assert.equal(menu(), null);
  assert.equal(document.activeElement, button);
  top = 80;
  await act(() => button.click());
  assert.equal(menu().style.top, '118px');
  await act(() => { window.dispatchEvent(new window.Event('resize')); });
  assert.equal(menu(), null);
  window.innerHeight = 260;
  top = 120;
  await act(() => button.click());
  assert.equal(menu().style.maxHeight, '106px');
  assert.equal(menu().style.overflowY, 'auto');
  await act(() => { menu().dispatchEvent(new window.Event('scroll')); });
  assert.ok(menu());
  await act(() => { document.querySelector('table').dispatchEvent(new window.Event('scroll')); });
  assert.equal(menu(), null);
});
