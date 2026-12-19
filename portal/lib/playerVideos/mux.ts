const MUX_API = 'https://api.mux.com/video/v1';
const MUX_TIMEOUT_MS = 10_000;

export interface MuxUploadResult {
  uploadId: string;
  uploadUrl: string;
  mp4Requested: boolean;
}

function muxAuthHeader(): string | null {
  const id = process.env.MUX_TOKEN_ID;
  const secret = process.env.MUX_TOKEN_SECRET;
  if (!id || !secret) return null;
  return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
}

async function muxFetch(path: string, init: RequestInit): Promise<Response> {
  const auth = muxAuthHeader();
  if (!auth) {
    throw new Error('Video hosting is not configured.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MUX_TIMEOUT_MS);
  try {
    return await fetch(`${MUX_API}${path}`, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function createUploadWithSettings(
  origin: string,
  assetSettings: Record<string, unknown>,
  idempotencyKey: string,
): Promise<{ id: string; url: string } | null> {
  const response = await muxFetch('/uploads', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({
      cors_origin: origin || '*',
      new_asset_settings: assetSettings,
    }),
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as { data?: { id?: string; url?: string } } | null;
  if (!body?.data?.id || !body.data.url) return null;
  return { id: body.data.id, url: body.data.url };
}

/**
 * Mint a Mux Direct Upload. Requests static MP4 renditions when the account
 * allows it, then falls back to the existing HLS-only settings used by
 * mux-create-upload so current playback is never blocked.
 */
export async function createPlayerVideoUpload(origin: string, idempotencyKey: string): Promise<MuxUploadResult> {
  const attempts: Array<Record<string, unknown>> = [
    {
      playback_policy: ['public'],
      static_renditions: [{ resolution: 'highest' }],
    },
    {
      playback_policy: ['public'],
      mp4_support: 'standard',
    },
    {
      playback_policy: ['public'],
    },
  ];

  let lastError = 'Mux upload could not be created.';
  for (let i = 0; i < attempts.length; i += 1) {
    try {
      const created = await createUploadWithSettings(origin, attempts[i], `${idempotencyKey}-${i}`);
      if (created) {
        return { uploadId: created.id, uploadUrl: created.url, mp4Requested: i < 2 };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }
  throw new Error(lastError);
}

interface MuxAsset {
  status?: string;
  duration?: number;
  playback_ids?: Array<{ id?: string; policy?: string }>;
}

interface MuxDirectUpload {
  status?: string;
  asset_id?: string;
}

export { muxHlsUrl, muxMp4Candidates, muxThumbnailUrl } from './muxUrls';

export async function refreshMuxAsset(muxAssetId: string): Promise<{
  status: 'uploading' | 'processing' | 'ready' | 'errored';
  assetId: string;
  playbackId: string | null;
  durationSeconds: number | null;
} | null> {
  if (!muxAuthHeader()) return null;
  try {
    const uploadRes = await muxFetch(`/uploads/${muxAssetId}`, { method: 'GET' });
    if (uploadRes.ok) {
      const uploadBody = await uploadRes.json().catch(() => null) as { data?: MuxDirectUpload } | null;
      const upload = uploadBody?.data;
      if (!upload) return null;
      if (['errored', 'cancelled', 'timed_out'].includes(upload.status ?? '')) {
        return { status: 'errored', assetId: muxAssetId, playbackId: null, durationSeconds: null };
      }
      if (!upload.asset_id) {
        return { status: 'uploading', assetId: muxAssetId, playbackId: null, durationSeconds: null };
      }
      return refreshMuxAsset(upload.asset_id);
    }

    const assetRes = await muxFetch(`/assets/${muxAssetId}`, { method: 'GET' });
    if (!assetRes.ok) return null;
    const assetBody = await assetRes.json().catch(() => null) as { data?: MuxAsset } | null;
    const asset = assetBody?.data;
    if (!asset) return null;
    if (asset.status === 'errored') {
      return { status: 'errored', assetId: muxAssetId, playbackId: null, durationSeconds: null };
    }
    const playbackId = asset.playback_ids?.find((p) => p.policy === 'public' && p.id)?.id ?? null;
    if (asset.status === 'ready' && playbackId) {
      const durationSeconds = typeof asset.duration === 'number' && Number.isFinite(asset.duration)
        ? Math.max(0, Math.round(asset.duration))
        : null;
      return { status: 'ready', assetId: muxAssetId, playbackId, durationSeconds };
    }
    return { status: 'processing', assetId: muxAssetId, playbackId, durationSeconds: null };
  } catch {
    return null;
  }
}
