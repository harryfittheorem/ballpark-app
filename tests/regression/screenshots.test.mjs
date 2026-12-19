import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scenarioIdFromTitle, screenshotFileName } from './screenshots.mjs';

test('screenshot names carry the scenario id and the pass or fail result', () => {
  assert.equal(scenarioIdFromTitle('BILL-12 declined first monthly charge'), 'BILL-12');
  assert.equal(scenarioIdFromTitle('MOBILE-OWN-01 owner V2 today screen renders'), 'MOBILE-OWN-01');
  assert.equal(scenarioIdFromTitle('LOC-01 Frisco Academy is the selected enroll location'), 'LOC-01');
  assert.notEqual(scenarioIdFromTitle('location cookie selects Frisco Academy'), 'UNLABELED');
  assert.equal(screenshotFileName('BILL-12', 'passed', 'location-Frisco Academy'), 'BILL-12__passed__location-Frisco-Academy.png');
  assert.equal(screenshotFileName('HOME-01', 'failed', 'owner-final'), 'HOME-01__failed__owner-final.png');
});
