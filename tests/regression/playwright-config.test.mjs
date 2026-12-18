import { test } from 'node:test';
import assert from 'node:assert/strict';

test('playwright config keeps traces and screenshots and writes HTML and JSON', async () => {
  const config = (await import('./playwright.config.mjs')).default;
  assert.equal(config.use.trace, 'retain-on-failure');
  assert.equal(config.use.screenshot, 'only-on-failure');
  assert.deepEqual(config.reporter.map((entry) => entry[0]), ['list', 'html', 'json']);
  assert.match(String(config.globalSetup), /global-setup\.mjs$/);
  assert.match(String(config.testDir), /tests\/regression\/specs$/);
});
