const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MIGRATION_PATH = path.join(
  ROOT,
  'supabase/migrations/20261219070020_gm_messages_and_mlb_videos.sql',
);

function findPgBin(name) {
  const out = execFileSync('which', [name], { encoding: 'utf8' }).trim();
  return out;
}

test('SQL migration: GM resolution RPC, RLS enforcement, and MLB Player Videos constraint', () => {
  const initdb = findPgBin('initdb');
  const pgCtl = findPgBin('pg_ctl');
  const psql = findPgBin('psql');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-gm-743-'));
  const dataDir = path.join(tmpDir, 'data');
  const sockDir = path.join(tmpDir, 'sock');
  fs.mkdirSync(sockDir);

  const runPsql = (sql) =>
    execFileSync(psql, ['-U', 'postgres', '-h', sockDir, '-p', '55432', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql], {
      encoding: 'utf8',
    }).trim();

  try {
    execFileSync(initdb, ['-U', 'postgres', '-D', dataDir, '-A', 'trust', '--no-locale', '-E', 'UTF8'], {
      stdio: 'ignore',
    });
    execFileSync(
      pgCtl,
      ['-D', dataDir, '-o', `-k ${sockDir} -p 55432 -c listen_addresses=''`, '-l', path.join(tmpDir, 'pg.log'), 'start'],
      { stdio: 'ignore' },
    );

    // Bootstrap minimal Supabase-compatible schema + roles + auth helpers
    runPsql(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE ROLE authenticated NOLOGIN;
      CREATE ROLE anon NOLOGIN;
      CREATE ROLE service_role NOLOGIN;

      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid;
      $$;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
      $$;

      CREATE TABLE auth.users (id uuid PRIMARY KEY);
      CREATE TABLE public.tenants (id uuid PRIMARY KEY, name text);
      CREATE TABLE public.locations (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES public.tenants(id), name text NOT NULL);
      CREATE TABLE public.families (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        parent_user_id uuid REFERENCES auth.users(id),
        primary_location_id uuid REFERENCES public.locations(id)
      );
      CREATE TABLE public.kids (
        id uuid PRIMARY KEY,
        family_id uuid NOT NULL REFERENCES public.families(id),
        first_name text NOT NULL
      );
      CREATE TABLE public.coaches (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        user_id uuid REFERENCES auth.users(id),
        first_name text,
        is_active boolean NOT NULL DEFAULT true,
        primary_location_id uuid REFERENCES public.locations(id),
        capabilities jsonb NOT NULL DEFAULT '{"preset":"instructor"}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.coach_locations (
        coach_id uuid NOT NULL REFERENCES public.coaches(id),
        location_id uuid NOT NULL REFERENCES public.locations(id),
        PRIMARY KEY (coach_id, location_id)
      );
      CREATE TABLE public.staff_locations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(id),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        location_id uuid NOT NULL REFERENCES public.locations(id),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.videos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        uploaded_by_user_id uuid REFERENCES auth.users(id),
        purpose text NOT NULL
      );
      CREATE TABLE public.coach_messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        sender_user_id uuid NOT NULL REFERENCES auth.users(id),
        recipient_family_id uuid NOT NULL REFERENCES public.families(id),
        recipient_kid_id uuid NOT NULL REFERENCES public.kids(id),
        recipient_coach_user_id uuid REFERENCES auth.users(id),
        video_id uuid REFERENCES public.videos(id),
        message_text text,
        viewed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.training_videos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        mux_playback_id text NOT NULL,
        title text NOT NULL,
        category text NOT NULL CHECK (category IN ('hitting','mental','situational','fielding')),
        level text NOT NULL DEFAULT 'beginner',
        published_at timestamptz
      );

      ALTER TABLE public.coach_messages ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.training_videos ENABLE ROW LEVEL SECURITY;

      -- Pre-existing parent SELECT policy from 20260509000000 (needed for INSERT ... RETURNING)
      CREATE POLICY coach_messages_select_parent_sender ON public.coach_messages
        FOR SELECT TO authenticated
        USING (
          tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
          AND sender_user_id = auth.uid()
          AND (auth.jwt() ->> 'app_role') = 'parent'
        );

      -- Pre-existing video tenant helper from 20260507233000
      CREATE OR REPLACE FUNCTION public._video_in_tenant(p_video_id uuid, p_tenant_id uuid)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
        SELECT EXISTS (SELECT 1 FROM public.videos v WHERE v.id = p_video_id AND v.tenant_id = p_tenant_id);
      $$;

      GRANT USAGE ON SCHEMA public TO authenticated;
      GRANT SELECT, INSERT ON public.coach_messages TO authenticated;
      GRANT UPDATE (viewed_at) ON public.coach_messages TO authenticated;
      GRANT SELECT ON public.families, public.kids, public.locations, public.coaches, public.staff_locations, public.coach_locations, public.videos TO authenticated;
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.training_videos TO authenticated;
    `);

    // Apply our migration
    execFileSync(
      psql,
      ['-U', 'postgres', '-h', sockDir, '-p', '55432', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', MIGRATION_PATH],
      { stdio: 'pipe' },
    );

    // Seed fixtures:
    // - Tenant T1
    // - Locations L1 (has staff-preset GM1 + regular instructor INST1), L2 (has admin GM2 in staff_locations), L3 (no GM, only instructor INST3)
    const T1 = '10000000-0000-0000-0000-000000000001';
    const L1 = '20000000-0000-0000-0000-000000000001';
    const L2 = '20000000-0000-0000-0000-000000000002';
    const L3 = '20000000-0000-0000-0000-000000000003';

    const P1 = '30000000-0000-0000-0000-000000000001';
    const P2 = '30000000-0000-0000-0000-000000000002';
    const P3 = '30000000-0000-0000-0000-000000000003';
    const GM1 = '40000000-0000-0000-0000-000000000001';
    const INST1 = '40000000-0000-0000-0000-000000000002';
    const GM2 = '40000000-0000-0000-0000-000000000003';
    const INST3 = '40000000-0000-0000-0000-000000000004';

    const F1 = '50000000-0000-0000-0000-000000000001';
    const F2 = '50000000-0000-0000-0000-000000000002';
    const F3 = '50000000-0000-0000-0000-000000000003';
    const K1 = '60000000-0000-0000-0000-000000000001';
    const K2 = '60000000-0000-0000-0000-000000000002';
    const K3 = '60000000-0000-0000-0000-000000000003';

    runPsql(`
      INSERT INTO auth.users (id) VALUES ('${P1}'),('${P2}'),('${P3}'),('${GM1}'),('${INST1}'),('${GM2}'),('${INST3}');
      INSERT INTO public.tenants (id, name) VALUES ('${T1}', 'Infinite Hitting');
      INSERT INTO public.locations (id, tenant_id, name) VALUES
        ('${L1}', '${T1}', 'Clearwater'),
        ('${L2}', '${T1}', 'Frisco'),
        ('${L3}', '${T1}', 'Unstaffed');
      INSERT INTO public.families (id, tenant_id, parent_user_id, primary_location_id) VALUES
        ('${F1}', '${T1}', '${P1}', '${L1}'),
        ('${F2}', '${T1}', '${P2}', '${L2}'),
        ('${F3}', '${T1}', '${P3}', '${L3}');
      INSERT INTO public.kids (id, family_id, first_name) VALUES
        ('${K1}', '${F1}', 'Leo'),
        ('${K2}', '${F2}', 'Mia'),
        ('${K3}', '${F3}', 'Sam');

      -- L1: staff-preset GM1 + regular instructor INST1 (even with a staff_locations row, INST1 must stay excluded)
      INSERT INTO public.coaches (id, tenant_id, user_id, first_name, is_active, primary_location_id, capabilities) VALUES
        ('70000000-0000-0000-0000-000000000001', '${T1}', '${GM1}', 'GM One', true, '${L1}', '{"preset":"staff"}'),
        ('70000000-0000-0000-0000-000000000002', '${T1}', '${INST1}', 'Inst One', true, '${L1}', '{"preset":"instructor"}'),
        ('70000000-0000-0000-0000-000000000003', '${T1}', '${INST3}', 'Inst Three', true, '${L3}', '{"preset":"instructor"}');
      INSERT INTO public.staff_locations (user_id, tenant_id, location_id) VALUES
        ('${INST1}', '${T1}', '${L1}'),
        ('${GM2}', '${T1}', '${L2}');

      -- Historical legacy training video row must remain valid alongside new mlb_player rows
      INSERT INTO public.training_videos (tenant_id, mux_playback_id, title, category, published_at) VALUES
        ('${T1}', 'legacy_pb', 'Legacy Mental Video', 'mental', now()),
        ('${T1}', 'hitting_pb', 'Tee Work', 'hitting', now()),
        ('${T1}', 'mlb_pb', 'Shohei Swing', 'mlb_player', now());
    `);

    const asRole = (sub, appRole, sql) =>
      execFileSync(
        psql,
        ['-U', 'postgres', '-h', sockDir, '-p', '55432', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-At'],
        {
          encoding: 'utf8',
          input: `
            BEGIN;
            SET LOCAL ROLE authenticated;
            DO $$ BEGIN PERFORM set_config('request.jwt.claims', '{"sub":"${sub}","app_role":"${appRole}","tenant_id":"${T1}"}', true); END $$;
            ${sql}
            COMMIT;
          `,
        },
      ).trim();

    // 1. P1 resolves GM1 (staff-preset coach at L1)
    assert.equal(
      asRole(P1, 'parent', 'SELECT user_id, location_name FROM public.get_family_location_gm();'),
      `${GM1}|Clearwater`,
    );

    // 2. P2 resolves GM2 (admin in staff_locations at L2)
    assert.equal(
      asRole(P2, 'parent', 'SELECT user_id, location_name FROM public.get_family_location_gm();'),
      `${GM2}|Frisco`,
    );

    // 3. P3 has no GM at L3 (only instructor INST3) -> 0 rows
    assert.equal(
      asRole(P3, 'parent', 'SELECT user_id FROM public.get_family_location_gm();'),
      '',
    );

    // 4. Parent P1 can send message to GM1 (L1 GM)
    const msg1Id = asRole(
      P1,
      'parent',
      `INSERT INTO public.coach_messages (tenant_id, sender_user_id, recipient_family_id, recipient_kid_id, recipient_coach_user_id, message_text)
       VALUES ('${T1}', '${P1}', '${F1}', '${K1}', '${GM1}', 'Hi Clearwater GM') RETURNING id;`,
    );
    assert.ok(msg1Id.length > 10);

    // 5. Parent P2 can send message to GM2 (L2 admin GM without coaches row)
    const msg2Id = asRole(
      P2,
      'parent',
      `INSERT INTO public.coach_messages (tenant_id, sender_user_id, recipient_family_id, recipient_kid_id, recipient_coach_user_id, message_text)
       VALUES ('${T1}', '${P2}', '${F2}', '${K2}', '${GM2}', 'Hi Frisco GM') RETURNING id;`,
    );
    assert.ok(msg2Id.length > 10);

    // 6. Parent P1 CANNOT message non-GM instructor INST1 at L1
    assert.throws(
      () =>
        asRole(
          P1,
          'parent',
          `INSERT INTO public.coach_messages (tenant_id, sender_user_id, recipient_family_id, recipient_kid_id, recipient_coach_user_id, message_text)
           VALUES ('${T1}', '${P1}', '${F1}', '${K1}', '${INST1}', 'Direct to instructor');`,
        ),
      /row-level security/i,
    );

    // 7. Parent P1 CANNOT message GM2 (from a different location L2)
    assert.throws(
      () =>
        asRole(
          P1,
          'parent',
          `INSERT INTO public.coach_messages (tenant_id, sender_user_id, recipient_family_id, recipient_kid_id, recipient_coach_user_id, message_text)
           VALUES ('${T1}', '${P1}', '${F1}', '${K1}', '${GM2}', 'Wrong location GM');`,
        ),
      /row-level security/i,
    );

    // 8. GM1 (staff-preset coach) sees L1 message and does NOT see L2 message
    assert.equal(
      asRole(GM1, 'coach', 'SELECT id FROM public.coach_messages;'),
      msg1Id,
    );

    // 9. GM2 (admin in staff_locations) sees L2 message, can mark viewed_at, can reply to F2, and CANNOT reply to F1 (Location L1)
    assert.equal(
      asRole(GM2, 'admin', 'SELECT id FROM public.coach_messages;'),
      msg2Id,
    );
    const viewedCount = asRole(
      GM2,
      'admin',
      `WITH u AS (UPDATE public.coach_messages SET viewed_at = now() WHERE id = '${msg2Id}' RETURNING id) SELECT count(*) FROM u;`,
    );
    assert.equal(viewedCount, '1');

    const gm2ReplyId = asRole(
      GM2,
      'admin',
      `INSERT INTO public.coach_messages (tenant_id, sender_user_id, recipient_family_id, recipient_kid_id, message_text)
       VALUES ('${T1}', '${GM2}', '${F2}', '${K2}', 'Reply from Frisco GM') RETURNING id;`,
    );
    assert.ok(gm2ReplyId.length > 10);

    // Cross-location reply by GM2 to F1 (Clearwater) must be blocked by RLS
    assert.throws(
      () =>
        asRole(
          GM2,
          'admin',
          `INSERT INTO public.coach_messages (tenant_id, sender_user_id, recipient_family_id, recipient_kid_id, message_text)
           VALUES ('${T1}', '${GM2}', '${F1}', '${K1}', 'Cross-location reply');`,
        ),
      /row-level security/i,
    );

    // Non-GM instructor INST1 cannot reply to F1 even at the same location L1
    assert.throws(
      () =>
        asRole(
          INST1,
          'coach',
          `INSERT INTO public.coach_messages (tenant_id, sender_user_id, recipient_family_id, recipient_kid_id, message_text)
           VALUES ('${T1}', '${INST1}', '${F1}', '${K1}', 'Instructor reply');`,
        ),
      /row-level security/i,
    );

    // 10. Training videos contains hitting, mlb_player, and preserved legacy mental row
    const cats = runPsql("SELECT category FROM public.training_videos ORDER BY category;");
    assert.equal(cats, 'hitting\nmental\nmlb_player');
  } finally {
    try {
      execFileSync(pgCtl, ['-D', dataDir, 'stop', '-m', 'immediate'], { stdio: 'ignore' });
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Mobile & Portal UI contracts for GM-only messages and Drills catalog', () => {
  const messagesBody = fs.readFileSync(
    path.join(ROOT, 'src/screens/Work/subtabs/MessagesBody.tsx'),
    'utf8',
  );
  assert.match(messagesBody, /Say hi to Infinite Hitting\./);
  assert.match(messagesBody, /useLocationGmForParent/);
  assert.doesNotMatch(messagesBody, /useTenantCoachesForParent/);
  assert.doesNotMatch(messagesBody, /showCoachPicker/);
  assert.match(messagesBody, /NO GENERAL MANAGER ASSIGNED/);

  const sendVideo = fs.readFileSync(
    path.join(ROOT, 'src/screens/SendVideoToCoach/SendVideoToCoachScreen.tsx'),
    'utf8',
  );
  assert.match(sendVideo, /useLocationGmForParent/);
  assert.doesNotMatch(sendVideo, /useTenantCoachesForParent/);

  const trainingApi = fs.readFileSync(
    path.join(ROOT, 'src/api/trainingVideos.ts'),
    'utf8',
  );
  assert.match(trainingApi, /label:\s*'MLB Player Videos'/);
  assert.match(trainingApi, /ACTIVE_TRAINING_CATEGORY_VALUES/);
  assert.doesNotMatch(
    trainingApi.slice(
      trainingApi.indexOf('export const TRAINING_CATEGORIES'),
      trainingApi.indexOf('];', trainingApi.indexOf('export const TRAINING_CATEGORIES')) + 2,
    ),
    /mental|situational|fielding/i,
  );

  const drillsBody = fs.readFileSync(
    path.join(ROOT, 'src/screens/Work/subtabs/DrillsBody.tsx'),
    'utf8',
  );
  assert.match(drillsBody, /MLB PLAYER VIDEOS/);

  const adminForm = fs.readFileSync(
    path.join(ROOT, 'portal/app/admin/training-videos/new/TrainingVideoForm.tsx'),
    'utf8',
  );
  assert.match(adminForm, /value="mlb_player">MLB Player Videos/);
  assert.doesNotMatch(adminForm, /value="mental"/);
  assert.doesNotMatch(adminForm, /value="situational"/);
  assert.doesNotMatch(adminForm, /value="fielding"/);

  // Admin GM inbox pages must fail closed when staff_locations is empty or errors
  const adminMsgsList = fs.readFileSync(
    path.join(ROOT, 'portal/app/admin/messages/page.tsx'),
    'utf8',
  );
  assert.match(adminMsgsList, /allowedLocationIds = new Set\(ids\)/);
  assert.doesNotMatch(adminMsgsList, /if \(ids\.length > 0\) allowedLocationIds/);

  const adminMsgThread = fs.readFileSync(
    path.join(ROOT, 'portal/app/admin/messages/[kidId]/page.tsx'),
    'utf8',
  );
  assert.match(adminMsgThread, /if \(grantsError\) notFound\(\)/);
  assert.doesNotMatch(adminMsgThread, /allowedIds\.size > 0/);
});
