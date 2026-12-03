import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

// Actual extracted parent and Marketing components; only router/provider
// boundaries are stubbed in the preview itself, not in these assertions.
let server, Proposed, previewFetch;
let networkRequests = 0;
const previousWindow = globalThis.window;
const previousFetch = globalThis.fetch;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = {
  location: { search: '' },
  matchMedia: () => ({ matches: false }),
  addEventListener() {}, removeEventListener() {},
};
globalThis.fetch = async () => { networkRequests++; throw Error('Unexpected external request from canvas'); };
before(async () => {
  server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('../', import.meta.url)),
    cacheDir: 'node_modules/.vite-navigation-tests',
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
  });
  ({ Proposed } = await server.ssrLoadModule('/src/components/mockups/application-navigation/Proposed.tsx'));
  ({ previewFetch } = await server.ssrLoadModule('/src/components/mockups/application-navigation/_shared/marketing/previewData.ts'));
});
after(async () => {
  await server?.close();
  globalThis.window = previousWindow;
  globalThis.fetch = previousFetch;
});
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return (node?.children ?? []).map(text).join('');
}
function button(renderer, label, className) {
  const found = renderer.root.findAllByType('button').find(node =>
    text(node) === label && (!className || node.props.className?.includes(className)));
  assert.ok(found, `Missing ${label} button`);
  return found;
}
async function perform(fn) {
  await act(async () => { await fn(); await new Promise(resolve => setTimeout(resolve, 10)); });
}
test('Marketing navigation shows the actual ads screen, calendar and resources without network requests', async () => {
  let renderer;
  await perform(() => { renderer = create(React.createElement(Proposed)); });
  try {
    await perform(() => button(renderer, 'Marketing', 'nav-v2-section-button').props.onClick());
    assert.match(text(renderer.toJSON()), /Sample data, not provider-verified/);
    assert.match(text(renderer.toJSON()), /Daily spend/);
    assert.equal(renderer.root.findAllByProps({ className: 'nav-v2-destination' }).length, 0);
    await perform(() => button(renderer, 'Campaign Calendar', 'nav-v2-subitem').props.onClick());
    assert.match(text(renderer.toJSON()), /Corporate Marketing Calendar/);
    await perform(() => button(renderer, 'Resources', 'nav-v2-subitem').props.onClick());
    assert.match(text(renderer.toJSON()), /Marketing Resources/);
    await perform(() => button(renderer, 'Ads Manager', 'nav-v2-subitem').props.onClick());
    assert.match(text(renderer.toJSON()), /Daily spend/);
    assert.equal(networkRequests, 0);
  } finally { await perform(() => renderer.unmount()); }
});
test('Marketing canvas deep link starts on the real ads screen rather than a placeholder', async () => {
  window.location.search = '?screen=marketing';
  let renderer;
  await perform(() => { renderer = create(React.createElement(Proposed)); });
  try {
    assert.match(text(renderer.toJSON()), /Daily spend/);
    assert.equal(renderer.root.findAllByProps({ className: 'nav-v2-destination' }).length, 0);
    assert.equal(networkRequests, 0);
  } finally {
    await perform(() => renderer.unmount());
    window.location.search = '';
  }
});
test('sample data adapter rejects writes and any non-Marketing endpoint instead of forwarding them', async () => {
  await assert.rejects(previewFetch('/api/owner/marketing/meta', { method: 'POST' }), /read-only/);
  await assert.rejects(previewFetch('/api/crm'), /No live requests/);
  const result = await previewFetch('/api/owner/marketing/meta');
  assert.equal(result.status, 200);
  assert.equal((await result.json()).mode, 'sample');
  assert.equal(networkRequests, 0);
});
