/**
 * Training video catalog API (v0.7 task #121).
 *
 * `training_videos` is HQ-curated and tenant-scoped. RLS lets every
 * authenticated user in the tenant SELECT published rows; only admins can
 * insert/update/delete. Per-kid view logging goes through the
 * `record_training_view` SECURITY DEFINER RPC which dedupes server-side
 * (≤ 1 view_count bump per kid+video per 30 minutes) so the client cannot
 * inflate counts even by retrying.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  isDummyMuxPlaybackId,
  officialVideoById,
  officialVideoByTitle,
  officialVideosFor,
  type OfficialMlbVideo,
} from '@/data/officialMlbVideos';
import { supabase } from '@/lib/supabase';

// `training_videos` and `record_training_view` were added in migrations
// 20260510000000 / 20260510000001 and are not in the regenerated `Database`
// types yet (same caveat as v0.7 task #120 noted in replit.md). Casting
// to the un-typed `SupabaseClient` (rather than `any`) preserves method
// signatures and return-type inference for everything except the table
// name string literal — `scripts/post-merge.sh` regens the typed client
// after the migration runs in CI.
const sb = supabase as unknown as SupabaseClient;

export type ActiveTrainingVideoCategory = 'hitting' | 'mlb_player';
export type TrainingVideoCategory =
  | ActiveTrainingVideoCategory
  | 'mental'
  | 'situational'
  | 'fielding';
export type TrainingVideoLevel = 'beginner' | 'intermediate' | 'advanced';

export const ACTIVE_TRAINING_CATEGORY_VALUES: ActiveTrainingVideoCategory[] = [
  'hitting',
  'mlb_player',
];

export const TRAINING_CATEGORIES: { value: ActiveTrainingVideoCategory; label: string }[] = [
  { value: 'hitting', label: 'Hitting' },
  { value: 'mlb_player', label: 'MLB Player Videos' },
];

const CATEGORY_LABELS: Record<string, string> = {
  hitting: 'Hitting',
  mlb_player: 'MLB Player Videos',
  mental: 'Mental',
  situational: 'Situational',
  fielding: 'Fielding',
};

export function trainingCategoryLabel(cat: string): string {
  return CATEGORY_LABELS[cat] ?? cat;
}

export type TrainingVideo = {
  id: string;
  tenantId: string;
  muxPlaybackId: string;
  title: string;
  description: string | null;
  category: TrainingVideoCategory;
  level: TrainingVideoLevel;
  coachName: string | null;
  durationSec: number | null;
  viewCount: number;
  featured: boolean;
  publishedAt: string | null;
  createdAt: string;
  /** Set when this row plays from the official YouTube catalog. */
  youtubeId: string | null;
  /** Official channel name, when `youtubeId` is set. */
  channel: string | null;
  /**
   * The database row still points at the Mux test asset and no official
   * video fits the drill. Callers must not play `muxPlaybackId`.
   */
  dummyUnmatched: boolean;
};

const COLUMNS =
  'id, tenant_id, mux_playback_id, title, description, category, level, coach_name, duration_sec, view_count, featured, published_at, created_at';

type Row = {
  id: string;
  tenant_id: string;
  mux_playback_id: string;
  title: string;
  description: string | null;
  category: TrainingVideoCategory;
  level: TrainingVideoLevel;
  coach_name: string | null;
  duration_sec: number | null;
  view_count: number;
  featured: boolean;
  published_at: string | null;
  created_at: string;
};

function toCamel(r: Row): TrainingVideo {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    muxPlaybackId: r.mux_playback_id,
    title: r.title,
    description: r.description,
    category: r.category,
    level: r.level,
    coachName: r.coach_name,
    durationSec: r.duration_sec,
    viewCount: r.view_count,
    featured: r.featured,
    publishedAt: r.published_at,
    createdAt: r.created_at,
    youtubeId: null,
    channel: null,
    dummyUnmatched: false,
  };
}

function catalogToTraining(video: OfficialMlbVideo): TrainingVideo {
  return {
    id: video.id,
    tenantId: 'official',
    muxPlaybackId: '',
    title: video.title,
    description: video.youtubeTitle,
    category: video.category,
    level: video.level,
    coachName: video.channel,
    durationSec: null,
    viewCount: 0,
    featured: video.featured ?? false,
    publishedAt: null,
    createdAt: '',
    youtubeId: video.youtubeId,
    channel: video.channel,
    dummyUnmatched: false,
  };
}

/** Official embeds for a Drills filter. `all` includes fielding and situational matches. */
export function catalogTrainingVideos(
  category: ActiveTrainingVideoCategory | 'all',
): TrainingVideo[] {
  return officialVideosFor(category).map(catalogToTraining);
}

/**
 * A database row that still uses the Mux test asset is swapped for the
 * official embed with the same drill title, or marked unmatched so the
 * test clip is not played.
 */
export function resolveTrainingPlayback(video: TrainingVideo): TrainingVideo {
  if (video.youtubeId) return video;
  if (!isDummyMuxPlaybackId(video.muxPlaybackId)) return video;
  const match = officialVideoByTitle(video.title);
  if (!match) return { ...video, dummyUnmatched: true };
  return catalogToTraining(match);
}

export function catalogTrainingVideoById(id: string): TrainingVideo | null {
  const video = officialVideoById(id);
  return video ? catalogToTraining(video) : null;
}

/**
 * List published training videos. Optionally filter by category. Tenant
 * scope is enforced by RLS — we never pass tenant_id from the client.
 */
export async function listTrainingVideos(
  opts: { category?: ActiveTrainingVideoCategory } = {},
): Promise<TrainingVideo[]> {
  let q = sb
    .from('training_videos')
    .select(COLUMNS)
    .not('published_at', 'is', null)
    .order('featured', { ascending: false })
    .order('published_at', { ascending: false });
  if (opts.category) {
    q = q.eq('category', opts.category);
  } else {
    // Filter out legacy categories (mental, situational, fielding) from active UI
    // while preserving historical rows in the database.
    q = q.in('category', ACTIVE_TRAINING_CATEGORY_VALUES);
  }
  const { data, error } = await q;
  if (error) throw error;
  return ((data ?? []) as unknown as Row[])
    .map(toCamel)
    .filter((video) => !isDummyMuxPlaybackId(video.muxPlaybackId));
}

/** Single fetch for the player screen. */
export async function getTrainingVideo(id: string): Promise<TrainingVideo | null> {
  const { data, error } = await sb
    .from('training_videos')
    .select(COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return resolveTrainingPlayback(toCamel(data as unknown as Row));
}

/**
 * Fire-and-forget view logger. The SECURITY DEFINER RPC dedupes
 * server-side (≤ 1 increment per kid+video per 30 minutes). The
 * client's useRef gate in TrainingVideoPlayerScreen is defence in
 * depth, not the source of correctness.
 */
export async function recordTrainingView(videoId: string, kidId: string): Promise<void> {
  const { error } = await sb.rpc('record_training_view', {
    p_video_id: videoId,
    p_kid_id: kidId,
  });
  if (error) throw error;
}
