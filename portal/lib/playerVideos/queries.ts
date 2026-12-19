import type { SupabaseClient } from '@supabase/supabase-js';
import type { CameraAngle, DemoClip, PlayerVideoRecord, PlayerVideoTag, VideoAnnotationRecord } from './types';
import { refreshMuxAsset } from './mux';
import { PlayerVideoError } from './validation';

type VideoJoin = {
  mux_playback_id: string | null;
  status: string;
  duration_seconds: number | null;
  purpose: string | null;
  mux_asset_id: string | null;
};

type PlayerVideoRow = {
  id: string;
  tenant_id: string;
  location_id: string | null;
  kid_id: string;
  video_id: string;
  title: string;
  tag: PlayerVideoTag;
  camera_angle: CameraAngle;
  recorded_at: string | null;
  notes: string | null;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
  videos: VideoJoin | VideoJoin[] | null;
};

function unwrapVideo(videos: PlayerVideoRow['videos']): VideoJoin | null {
  if (!videos) return null;
  return Array.isArray(videos) ? videos[0] ?? null : videos;
}

function toRecord(row: PlayerVideoRow): PlayerVideoRecord {
  const video = unwrapVideo(row.videos);
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    location_id: row.location_id,
    kid_id: row.kid_id,
    video_id: row.video_id,
    title: row.title,
    tag: row.tag,
    camera_angle: row.camera_angle,
    recorded_at: row.recorded_at,
    notes: row.notes,
    uploaded_by: row.uploaded_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    mux_playback_id: video?.mux_playback_id ?? null,
    status: video?.status ?? 'uploading',
    duration_seconds: video?.duration_seconds ?? null,
    purpose: video?.purpose ?? null,
  };
}

const PLAYER_VIDEO_SELECT = `
  id, tenant_id, location_id, kid_id, video_id, title, tag, camera_angle,
  recorded_at, notes, uploaded_by, created_at, updated_at,
  videos ( mux_playback_id, status, duration_seconds, purpose, mux_asset_id )
`;

export async function refreshProcessingPlayerVideos(
  service: SupabaseClient,
  tenantId: string,
  rows: PlayerVideoRow[],
): Promise<void> {
  const pending = rows.filter((row) => {
    const video = unwrapVideo(row.videos);
    return video && (video.status === 'uploading' || video.status === 'processing') && video.mux_asset_id;
  });
  await Promise.all(pending.map(async (row) => {
    const video = unwrapVideo(row.videos);
    if (!video?.mux_asset_id) return;
    const refreshed = await refreshMuxAsset(video.mux_asset_id);
    if (!refreshed) return;
    const patch: Record<string, unknown> = { status: refreshed.status };
    if (refreshed.assetId && refreshed.assetId !== video.mux_asset_id) patch.mux_asset_id = refreshed.assetId;
    if (refreshed.playbackId) patch.mux_playback_id = refreshed.playbackId;
    if (refreshed.durationSeconds != null) patch.duration_seconds = refreshed.durationSeconds;
    await service.from('videos').update(patch).eq('tenant_id', tenantId).eq('id', row.video_id);
    video.status = refreshed.status;
    if (refreshed.playbackId) video.mux_playback_id = refreshed.playbackId;
    if (refreshed.durationSeconds != null) video.duration_seconds = refreshed.durationSeconds;
    if (refreshed.assetId) video.mux_asset_id = refreshed.assetId;
  }));
}

export async function listPlayerVideos(
  service: SupabaseClient,
  tenantId: string,
  kidId: string,
): Promise<PlayerVideoRecord[]> {
  const { data, error } = await service
    .from('player_videos')
    .select(PLAYER_VIDEO_SELECT)
    .eq('tenant_id', tenantId)
    .eq('kid_id', kidId)
    .order('created_at', { ascending: false });
  if (error) throw new PlayerVideoError('Unable to load player videos. Apply the player videos migration if this table is missing.', 500);
  const rows = (data ?? []) as unknown as PlayerVideoRow[];
  await refreshProcessingPlayerVideos(service, tenantId, rows);
  return rows.map(toRecord);
}

export async function listDemoClips(service: SupabaseClient, tenantId: string): Promise<DemoClip[]> {
  const demos: DemoClip[] = [];

  const drills = await service
    .from('videos')
    .select('id, title, mux_playback_id, status, duration_seconds, purpose')
    .eq('tenant_id', tenantId)
    .in('purpose', ['drill', 'training'])
    .eq('status', 'ready')
    .order('created_at', { ascending: false })
    .limit(50);
  if (!drills.error) {
    for (const row of drills.data ?? []) {
      demos.push({
        id: `video:${row.id}`,
        source: row.purpose === 'training' ? 'training' : 'drill',
        video_id: row.id,
        training_video_id: null,
        title: row.title || (row.purpose === 'training' ? 'Training clip' : 'Coach drill'),
        mux_playback_id: row.mux_playback_id,
        status: row.status,
        duration_seconds: row.duration_seconds,
        tag: 'coach_demo',
        camera_angle: 'side_view',
      });
    }
  }

  const training = await service
    .from('training_videos')
    .select('id, title, mux_playback_id, duration_sec, published_at')
    .eq('tenant_id', tenantId)
    .not('published_at', 'is', null)
    .order('published_at', { ascending: false })
    .limit(50);
  if (!training.error) {
    const playbackIds = (training.data ?? []).map((row) => row.mux_playback_id).filter(Boolean);
    const linked = playbackIds.length
      ? await service.from('videos').select('id, mux_playback_id').eq('tenant_id', tenantId).in('mux_playback_id', playbackIds)
      : { data: [] as Array<{ id: string; mux_playback_id: string | null }> };
    const byPlayback = new Map((linked.data ?? []).map((row) => [row.mux_playback_id, row.id]));
    for (const row of training.data ?? []) {
      const videoId = byPlayback.get(row.mux_playback_id) ?? null;
      if (videoId && demos.some((demo) => demo.video_id === videoId)) continue;
      demos.push({
        id: `training:${row.id}`,
        source: 'training',
        video_id: videoId,
        training_video_id: row.id,
        title: row.title,
        mux_playback_id: row.mux_playback_id,
        status: 'ready',
        duration_seconds: row.duration_sec,
        tag: 'coach_demo',
        camera_angle: 'side_view',
      });
    }
  }

  return demos;
}

export async function getPlayerVideo(
  service: SupabaseClient,
  tenantId: string,
  kidId: string,
  playerVideoId: string,
): Promise<PlayerVideoRecord> {
  const { data, error } = await service
    .from('player_videos')
    .select(PLAYER_VIDEO_SELECT)
    .eq('tenant_id', tenantId)
    .eq('kid_id', kidId)
    .eq('id', playerVideoId)
    .maybeSingle();
  if (error) throw new PlayerVideoError('Unable to load player video.', 500);
  if (!data) throw new PlayerVideoError('Player video not found.', 404);
  const row = data as unknown as PlayerVideoRow;
  await refreshProcessingPlayerVideos(service, tenantId, [row]);
  return toRecord(row);
}

export async function getPlayerVideoById(
  service: SupabaseClient,
  tenantId: string,
  playerVideoId: string,
): Promise<PlayerVideoRecord> {
  const { data, error } = await service
    .from('player_videos')
    .select(PLAYER_VIDEO_SELECT)
    .eq('tenant_id', tenantId)
    .eq('id', playerVideoId)
    .maybeSingle();
  if (error) throw new PlayerVideoError('Unable to load player video.', 500);
  if (!data) throw new PlayerVideoError('Player video not found.', 404);
  const row = data as unknown as PlayerVideoRow;
  await refreshProcessingPlayerVideos(service, tenantId, [row]);
  return toRecord(row);
}

export async function listAnnotations(
  service: SupabaseClient,
  tenantId: string,
  playerVideoId: string,
): Promise<VideoAnnotationRecord[]> {
  const { data, error } = await service
    .from('video_annotations')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('player_video_id', playerVideoId)
    .order('timestamp_ms', { ascending: true });
  if (error) throw new PlayerVideoError('Unable to load annotations.', 500);
  return (data ?? []) as VideoAnnotationRecord[];
}
