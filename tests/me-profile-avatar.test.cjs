const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('kid-avatars migration creates a private image-only bucket with family+kid RLS policies', () => {
  const migrationPath = path.join(
    ROOT,
    'supabase/migrations/20261220000020_kid_avatars_storage.sql',
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.match(sql, /INSERT INTO storage\.buckets/i);
  assert.match(sql, /'kid-avatars'/);
  assert.match(sql, /false,\s*\n\s*5242880/);
  assert.match(sql, /'image\/jpeg'/);
  assert.match(sql, /'image\/png'/);
  assert.match(sql, /'image\/webp'/);
  assert.match(sql, /'image\/heic'/);
  assert.match(sql, /'image\/heif'/);

  // Legacy public-read policy must be dropped
  assert.match(sql, /DROP POLICY IF EXISTS kid_avatars_read_all ON storage\.objects/i);

  // All 4 CRUD policies must exist for authenticated users only
  for (const [policy, op] of [
    ['kid_avatars_select_own_family', 'SELECT'],
    ['kid_avatars_insert_own_family', 'INSERT'],
    ['kid_avatars_update_own_family', 'UPDATE'],
    ['kid_avatars_delete_own_family', 'DELETE'],
  ]) {
    const pattern = new RegExp(
      `CREATE POLICY ${policy} ON storage\\.objects[\\s\\S]*?FOR ${op} TO authenticated`,
      'i',
    );
    assert.match(sql, pattern, `Expected ${policy} for ${op}`);
  }

  // Ownership check must verify both family_id ([1]) and kid_id ([2])
  const familyCheckCount = (sql.match(/f\.id::text = \(storage\.foldername\(name\)\)\[1\]/g) || []).length;
  const kidCheckCount = (sql.match(/k\.id::text = \(storage\.foldername\(name\)\)\[2\]/g) || []).length;
  assert.equal(familyCheckCount, 5, 'Expected 5 family folder ownership checks (SELECT, INSERT, UPDATE USING/WITH CHECK, DELETE)');
  assert.equal(kidCheckCount, 5, 'Expected 5 kid folder ownership checks (SELECT, INSERT, UPDATE USING/WITH CHECK, DELETE)');
});

test('ProfileScreen removes Contact Rate and Launch Angle and wires avatar upload + display', () => {
  const screenPath = path.join(ROOT, 'src/screens/Me/ProfileScreen.tsx');
  const source = fs.readFileSync(screenPath, 'utf8');

  assert.doesNotMatch(source, /contact_rate/i);
  assert.doesNotMatch(source, /CONTACT RATE/i);
  assert.doesNotMatch(source, /launch_angle/i);
  assert.doesNotMatch(source, /Launch Angle/i);

  // Keeps Exit Velo and Distance personal bests
  assert.match(source, /exit_velocity_mph/);
  assert.match(source, /distance_ft/);

  // Avatar picker + upload + edit badge + loading + error handling + fallback
  assert.match(source, /expo-image-picker/);
  assert.match(source, /launchCameraAsync/);
  assert.match(source, /launchImageLibraryAsync/);
  assert.match(source, /useKidAvatarUrls/);
  assert.match(source, /useUploadKidAvatar/);
  assert.match(source, /avatarEditBadge/);
  assert.match(source, /avatarLoadingOverlay/);
  assert.match(source, /Could not update photo/);
  assert.match(source, /styles\.avatarImage/);
  assert.match(source, /styles\.kidAvatarImage/);
  assert.match(source, /styles\.avatarInitial/);
  assert.match(source, /styles\.kidAvatarText/);
});

test('avatars API enforces 5 MB limit, image MIME types, storage upload, and kids.avatar_url persistence', () => {
  const apiPath = path.join(ROOT, 'src/api/avatars.ts');
  const source = fs.readFileSync(apiPath, 'utf8');

  assert.match(source, /KID_AVATARS_BUCKET = 'kid-avatars'/);
  assert.match(source, /MAX_AVATAR_BYTES = 5 \* 1024 \* 1024/);
  assert.match(source, /Please choose a JPEG, PNG, WebP, or HEIC image\./);
  assert.match(source, /Profile photo must be smaller than 5 MB\./);
  assert.match(source, /\.from\('kids'\)\s*\n\s*\.update\(\{ avatar_url: storagePath \}\)/);
  assert.match(source, /createSignedUrls/);
  assert.match(source, /createSignedUrl/);
});
