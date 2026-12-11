const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file);

const {
  rowsToDaySchedules,
  daySchedulesToWindows,
  validateAvailabilityWindows,
} = require('../lib/coaches/availability.ts');

test('rowsToDaySchedules groups and sorts weekly coach availability windows', () => {
  const days = rowsToDaySchedules([
    { day_of_week: 5, start_time: '14:00:00', end_time: '22:00:00' },
    { day_of_week: 5, start_time: '09:00:00', end_time: '12:00:00' },
    { day_of_week: 1, start_time: '09:00:00', end_time: '19:00:00' },
  ]);
  assert.equal(days.length, 7);
  assert.deepEqual(days[0].windows, []);
  assert.deepEqual(days[1].windows, [{ start: '09:00', end: '19:00' }]);
  assert.deepEqual(days[5].windows, [
    { start: '09:00', end: '12:00' },
    { start: '14:00', end: '22:00' },
  ]);
  const roundTrip = daySchedulesToWindows(days);
  assert.deepEqual(roundTrip, [
    { day_of_week: 1, start_time: '09:00:00', end_time: '19:00:00' },
    { day_of_week: 5, start_time: '09:00:00', end_time: '12:00:00' },
    { day_of_week: 5, start_time: '14:00:00', end_time: '22:00:00' },
  ]);
});

test('validateAvailabilityWindows rejects invalid times, backwards ranges, and overlaps', () => {
  assert.equal(validateAvailabilityWindows([
    { day_of_week: 1, start_time: '09:00', end_time: '14:00' },
    { day_of_week: 1, start_time: '14:00', end_time: '22:00' },
  ]), null);
  assert.match(validateAvailabilityWindows([
    { day_of_week: 2, start_time: '18:00', end_time: '17:00' },
  ]), /after start time/);
  assert.match(validateAvailabilityWindows([
    { day_of_week: 3, start_time: '09:00', end_time: '14:00' },
    { day_of_week: 3, start_time: '13:30', end_time: '18:00' },
  ]), /overlap/);
  assert.match(validateAvailabilityWindows([
    { day_of_week: 8, start_time: '09:00', end_time: '14:00' },
  ]), /Invalid day/);
});
