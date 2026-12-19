import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'player-videos-'));
const tsc = path.join(root, 'node_modules', '.bin', 'tsc');
const compiled = spawnSync(tsc, [
  '--outDir', outDir,
  '--module', 'commonjs',
  '--target', 'es2022',
  '--esModuleInterop',
  '--skipLibCheck',
  '--strict',
  path.join(root, 'lib/playerVideos/geometry.ts'),
  path.join(root, 'lib/playerVideos/validation.ts'),
  path.join(root, 'lib/playerVideos/types.ts'),
], { encoding: 'utf8' });
if (compiled.status !== 0) {
  throw new Error(`Failed to compile player video helpers:\n${compiled.stdout}\n${compiled.stderr}`);
}

const require = createRequire(import.meta.url);
const geometry = require(path.join(outDir, 'geometry.js'));
const validation = require(path.join(outDir, 'validation.js'));

test('angleDegrees returns the interior angle at the vertex', () => {
  const degrees = geometry.angleDegrees({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 });
  assert.equal(Math.round(degrees), 90);
  assert.equal(geometry.formatAngleDegrees(107.6), '108°');
});

test('normalizePoint maps overlay pixels into 0..1 and clamps outside values', () => {
  const rect = { left: 10, top: 20, width: 100, height: 50 };
  assert.deepEqual(geometry.normalizePoint(60, 45, rect), { x: 0.5, y: 0.5 });
  assert.deepEqual(geometry.normalizePoint(0, 0, rect), { x: 0, y: 0 });
  assert.deepEqual(geometry.normalizePoint(200, 200, rect), { x: 1, y: 1 });
});

test('videoContentRect letterboxes object-contain footage', () => {
  const wide = geometry.videoContentRect(400, 400, 1920, 1080);
  assert.equal(Math.round(wide.width), 400);
  assert.equal(Math.round(wide.height), 225);
  assert.equal(Math.round(wide.x), 0);
  assert.equal(Math.round(wide.y), 88);

  const tall = geometry.videoContentRect(400, 400, 1080, 1920);
  assert.equal(Math.round(tall.height), 400);
  assert.equal(Math.round(tall.width), 225);
  assert.equal(Math.round(tall.y), 0);
  assert.equal(Math.round(tall.x), 88);
});

test('clampOffsetMs snaps to 25ms steps and stays within ±2000ms', () => {
  assert.equal(geometry.clampOffsetMs(12), 0);
  assert.equal(geometry.clampOffsetMs(13), 25);
  assert.equal(geometry.clampOffsetMs(-2400), -2000);
  assert.equal(geometry.clampOffsetMs(2600), 2000);
  assert.equal(geometry.clampOffsetMs(1990), 2000);
});

test('annotation payload validation accepts drawings and rejects bad tools', () => {
  const parsed = validation.parseAnnotationPayload({
    timestamp_ms: 420,
    right_offset_ms: 50,
    side: 'both',
    note: 'Hands stay inside',
    drawings: [{
      id: 's1',
      side: 'left',
      tool: 'angle',
      color: '#FACC15',
      width: 4,
      pts: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.3 }, { x: 0.4, y: 0.1 }],
    }],
  });
  assert.equal(parsed.timestamp_ms, 420);
  assert.equal(parsed.right_offset_ms, 50);
  assert.equal(parsed.drawings[0].tool, 'angle');

  assert.throws(
    () => validation.parseAnnotationPayload({ drawings: [{ side: 'left', tool: 'stamp', color: '#FACC15', width: 2, pts: [] }] }),
    validation.PlayerVideoError,
  );
});

test('create video body requires a title and known tag', () => {
  const body = validation.parseCreateVideoBody({ title: '  Side toss  ', tag: 'home_practice', camera_angle: 'open_view' });
  assert.equal(body.title, 'Side toss');
  assert.equal(body.tag, 'home_practice');
  assert.throws(() => validation.parseCreateVideoBody({ title: '' }), validation.PlayerVideoError);
});
