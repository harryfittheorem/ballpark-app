/**
 * Scenario screenshots for the regression report.
 * Files are named with the scenario id and the pass/fail result.
 * Password, token, and secret fields are hidden before the capture.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SCREENSHOT_DIR = path.join(root, 'generated-artifacts/regression/screenshots');

const SECRET_SELECTOR = [
  'input[type="password"]',
  'input[name*="password" i]',
  'input[name*="token" i]',
  'input[name*="secret" i]',
  'input[autocomplete="current-password"]',
  'input[autocomplete="new-password"]',
  '[data-secret]',
].join(', ');

export function scenarioIdsFromTitle(title) {
  return [...String(title ?? '').matchAll(/\b((?:MOBILE-)?[A-Z]+-\d+)\b/g)].map((match) => match[1]);
}

export function scenarioIdFromTitle(title) {
  const ids = scenarioIdsFromTitle(title);
  if (ids[0]) return ids[0];
  const slug = String(title ?? '').trim().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40);
  return slug || 'UNLABELED';
}

export function screenshotFileName(scenarioId, result, state) {
  const safeState = String(state || 'screen').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'screen';
  const safeResult = result === 'failed' ? 'failed' : result === 'skipped' ? 'skipped' : 'passed';
  return `${scenarioId}__${safeResult}__${safeState}.png`;
}

async function hideSecrets(page) {
  if (!page || page.isClosed()) return;
  await page.addStyleTag({
    content: `${SECRET_SELECTOR} { color: transparent !important; text-shadow: none !important; -webkit-text-security: disc !important; }`,
  }).catch(() => {});
  await page.locator(SECRET_SELECTOR).evaluateAll((nodes) => {
    for (const node of nodes) {
      if ('value' in node) node.value = '';
    }
  }).catch(() => {});
}

export async function captureScenarioScreenshot(page, testInfo, state = 'screen') {
  if (!page || page.isClosed()) return null;
  const scenarioId = scenarioIdFromTitle(testInfo.title);
  const result = testInfo.status === 'failed' || testInfo.status === 'timedOut' ? 'failed' : (testInfo.status ?? 'passed');
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const fileName = screenshotFileName(scenarioId, result === 'failed' ? 'failed' : 'passed', state);
  const filePath = path.join(SCREENSHOT_DIR, fileName);
  await hideSecrets(page);
  await page.screenshot({ path: filePath, fullPage: true });
  await testInfo.attach(`${scenarioId} ${result} ${state}`, {
    path: filePath,
    contentType: 'image/png',
  });
  return filePath;
}
