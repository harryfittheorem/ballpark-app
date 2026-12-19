import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FRISCO_LOCATION_ID,
  FRISCO_LOCATION_NAME,
  portalLocationCookie,
  regressionLocationId,
  regressionLocationNameFallback,
} from './location.mjs';

test('the suite location defaults to Frisco Academy', () => {
  assert.equal(FRISCO_LOCATION_ID, 'a1180001-0000-0000-0000-000000000002');
  assert.equal(FRISCO_LOCATION_NAME, 'Frisco Academy');
  assert.equal(regressionLocationId({}), FRISCO_LOCATION_ID);
  assert.equal(regressionLocationNameFallback({}), 'Frisco Academy');
});

test('REGRESSION_LOCATION_ID overrides the default location id', () => {
  assert.equal(
    regressionLocationId({ REGRESSION_LOCATION_ID: '  a1180001-0000-0000-0000-000000000009  ' }),
    'a1180001-0000-0000-0000-000000000009',
  );
});

test('the portal location cookie carries the configured location id', () => {
  const cookie = portalLocationCookie('https://ih.fittcoaching.ai', FRISCO_LOCATION_ID);
  assert.equal(cookie.name, 'portal-location');
  assert.equal(cookie.value, FRISCO_LOCATION_ID);
  assert.equal(cookie.domain, 'ih.fittcoaching.ai');
});
