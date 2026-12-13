const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('actual migration: prospective capture, immutability, tenant RLS and verified network access', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-pg-'));
  const pgdata = path.join(dir, 'data');
  const psql = execFileSync('which', ['psql'], { encoding: 'utf8' }).trim();
  const bin = path.dirname(psql);
  let started = false;
  const sql = input => execFileSync(psql, ['-h', dir, '-U', 'retention_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-q'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    execFileSync(path.join(bin, 'initdb'), ['-D', pgdata, '-U', 'retention_test', '-A', 'trust', '--no-locale'], { stdio: 'pipe' });
    execFileSync(path.join(bin, 'pg_ctl'), ['-D', pgdata, '-l', path.join(dir, 'postgres.log'), '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'], { stdio: 'pipe' });
    started = true;
    sql(fs.readFileSync(path.join(__dirname, 'fixtures/retention-schema.sql'), 'utf8'));
    sql(fs.readFileSync(path.resolve(__dirname, '../../supabase/migrations/20261120160000_retention_evidence.sql'), 'utf8'));
    const result = sql(fs.readFileSync(path.join(__dirname, 'fixtures/retention-assertions.sql'), 'utf8'));
    assert.match(result, /retention SQL assertions passed/);

    // Apply forward migration for sport_type capture and verify it captures new updates
    // without mutating existing closed-period rows.
    sql(`ALTER TABLE public.kids ADD COLUMN sport_type text, ADD COLUMN sport text;`);
    sql(fs.readFileSync(path.resolve(__dirname, '../../supabase/migrations/20261221000000_retention_segment_sport_type.sql'), 'utf8'));
    const sportResult = sql(`
      DO $$ DECLARE before_count int; BEGIN
        SELECT count(*) INTO before_count FROM retention_segment_history;
        -- Prior rows remain untouched (null sport).
        IF EXISTS(SELECT 1 FROM retention_segment_history WHERE state->>'sport' IS NOT NULL) THEN
          RAISE EXCEPTION 'existing history mutated';
        END IF;
        -- Update sport_type -> captured in new segment snapshot.
        UPDATE kids SET sport_type = 'Fastpitch Softball' WHERE id = '30000000-0000-0000-0000-000000000001';
        IF (SELECT count(*) FROM retention_segment_history) <> before_count + 1 THEN
          RAISE EXCEPTION 'sport_type update not captured';
        END IF;
        IF (SELECT state->>'sport' FROM retention_segment_history WHERE kid_id = '30000000-0000-0000-0000-000000000001' ORDER BY recorded_at DESC, id DESC LIMIT 1) <> 'Fastpitch Softball' THEN
          RAISE EXCEPTION 'sport_type value mismatch';
        END IF;
        -- Fallback to legacy sport column when sport_type is empty/null.
        UPDATE kids SET sport_type = NULL, sport = 'Baseball' WHERE id = '30000000-0000-0000-0000-000000000002';
        IF (SELECT state->>'sport' FROM retention_segment_history WHERE kid_id = '30000000-0000-0000-0000-000000000002' ORDER BY recorded_at DESC, id DESC LIMIT 1) <> 'Baseball' THEN
          RAISE EXCEPTION 'sport fallback mismatch';
        END IF;
      END $$;
      SELECT 'sport_type forward migration assertions passed';
    `);
    assert.match(sportResult, /sport_type forward migration assertions passed/);
  } finally {
    if (started) execFileSync(path.join(bin, 'pg_ctl'), ['-D', pgdata, '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe' });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
