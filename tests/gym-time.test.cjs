const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/utils/gymTime.ts'), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(mod, mod.exports);
const { gymWallDate } = mod.exports;

test('booking times read on the gym clock whatever zone the phone is in', () => {
  const winter = gymWallDate('2026-12-29T15:00:00Z', 'America/Chicago');
  assert.deepEqual([winter.getDate(), winter.getHours(), winter.getMinutes()], [29, 9, 0]);
  // Summer time, and still the previous evening at the gym.
  const summer = gymWallDate('2026-07-01T02:00:00Z', 'America/Chicago');
  assert.deepEqual([summer.getDate(), summer.getHours()], [30, 21]);
  assert.equal(gymWallDate('2026-12-29T06:00:00Z', 'America/Chicago').getHours(), 0);
  // No saved zone means the product default, not the phone's.
  assert.equal(gymWallDate('2026-12-29T15:00:00Z', null).getHours(), 9);
  assert.equal(Number.isNaN(gymWallDate('nope').getTime()), true);
});
