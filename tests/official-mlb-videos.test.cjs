const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('official MLB catalog is embeddable YouTube ids with no dummy Mux asset', () => {
  const catalog = read('src/data/officialMlbVideos.ts');
  const embed = read('src/components/feature/YoutubeEmbed.web.tsx');
  const nativeEmbed = read('src/components/feature/YoutubeEmbed.tsx');
  const drills = read('src/screens/Work/subtabs/DrillsBody.tsx');
  const player = read('src/screens/Train/TrainingVideoPlayerScreen.tsx');
  const seed = read('supabase/seed/training-videos.sql');

  const ids = [...catalog.matchAll(/youtubeId: '([A-Za-z0-9_-]+)'/g)].map((match) => match[1]);
  assert.ok(ids.length >= 11, 'expected a full hitting, fielding, situational, and MLB player catalog');
  assert.equal(new Set(ids).size, ids.length, 'youtube ids must be unique');
  for (const id of ids) {
    assert.match(id, /^[A-Za-z0-9_-]{11}$/);
  }

  assert.match(catalog, /channelUrl: 'https:\/\/www\.youtube\.com\/@MLB'/);
  assert.match(catalog, /channelUrl: 'https:\/\/www\.youtube\.com\/@Dodgers'/);
  assert.match(catalog, /channelUrl: 'https:\/\/www\.youtube\.com\/@braves'/);
  assert.match(catalog, /UNMATCHED_DRILL_TITLES/);
  assert.match(catalog, /Pre-pitch breathing/);
  assert.doesNotMatch(catalog, /youtubeId: 'DS00Spx1CV902MCtPj5WknGlR102V5HFkDe'/);

  assert.match(catalog, /youtube-nocookie\.com\/embed/);
  assert.match(embed, /youtubeNocookieEmbedUrl/);
  assert.match(embed, /loading: 'lazy'/);
  assert.match(embed, /aspectRatio: 16 \/ 9/);
  assert.match(embed, /createElement\('iframe'/);

  assert.match(nativeEmbed, /baseUrl:/);
  assert.match(nativeEmbed, /referrerpolicy="strict-origin-when-cross-origin"/);

  assert.match(drills, /MLB PLAYER VIDEOS/);
  assert.match(drills, /youtubeThumbnailUrl/);
  assert.doesNotMatch(drills, /YoutubeEmbed/);
  assert.match(player, /YoutubeEmbed/);
  assert.doesNotMatch(seed, /DS00Spx1CV902MCtPj5WknGlR102V5HFkDe/);
});
