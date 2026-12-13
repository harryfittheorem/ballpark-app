import { supabase } from '@/lib/supabase';

export const KID_AVATARS_BUCKET = 'kid-avatars';
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
export const SIGNED_URL_TTL_SECONDS = 3600; // 1 hour

const MIME_TO_EXT: Record<string, { contentType: string; ext: string }> = {
  'image/jpeg': { contentType: 'image/jpeg', ext: 'jpg' },
  'image/jpg': { contentType: 'image/jpeg', ext: 'jpg' },
  'image/png': { contentType: 'image/png', ext: 'png' },
  'image/webp': { contentType: 'image/webp', ext: 'webp' },
  'image/heic': { contentType: 'image/heic', ext: 'heic' },
  'image/heif': { contentType: 'image/heif', ext: 'heif' },
};

const EXT_TO_MIME: Record<string, { contentType: string; ext: string }> = {
  jpg: { contentType: 'image/jpeg', ext: 'jpg' },
  jpeg: { contentType: 'image/jpeg', ext: 'jpg' },
  png: { contentType: 'image/png', ext: 'png' },
  webp: { contentType: 'image/webp', ext: 'webp' },
  heic: { contentType: 'image/heic', ext: 'heic' },
  heif: { contentType: 'image/heif', ext: 'heif' },
};

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export function resolveAvatarMimeAndExt(
  mimeType?: string | null,
  uri?: string | null,
): { contentType: string; ext: string } {
  const normalizedMime = mimeType?.trim().toLowerCase();
  if (normalizedMime) {
    const matched = MIME_TO_EXT[normalizedMime];
    if (matched) return matched;
    throw new Error('Please choose a JPEG, PNG, WebP, or HEIC image.');
  }

  if (uri) {
    const cleanUri = uri.split('?')[0]?.split('#')[0] ?? '';
    const dotIdx = cleanUri.lastIndexOf('.');
    if (dotIdx !== -1) {
      const ext = cleanUri.slice(dotIdx + 1).toLowerCase();
      if (EXT_TO_MIME[ext]) return EXT_TO_MIME[ext];
    }
  }

  return { contentType: 'image/jpeg', ext: 'jpg' };
}

export type UploadKidAvatarInput = {
  familyId: string;
  kidId: string;
  uri: string;
  mimeType?: string | null;
  fileSize?: number | null;
  previousAvatarPath?: string | null;
};

export type UploadKidAvatarResult = {
  kidId: string;
  storagePath: string;
  signedUrl: string | null;
};

export async function uploadKidAvatar({
  familyId,
  kidId,
  uri,
  mimeType,
  fileSize,
  previousAvatarPath,
}: UploadKidAvatarInput): Promise<UploadKidAvatarResult> {
  if (typeof fileSize === 'number' && fileSize > MAX_AVATAR_BYTES) {
    throw new Error('Profile photo must be smaller than 5 MB.');
  }

  const { contentType, ext } = resolveAvatarMimeAndExt(mimeType, uri);

  const response = await fetch(uri);
  if (!response.ok) {
    throw new Error('Could not read the selected image.');
  }
  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength === 0) {
    throw new Error('Selected image is empty.');
  }
  if (arrayBuffer.byteLength > MAX_AVATAR_BYTES) {
    throw new Error('Profile photo must be smaller than 5 MB.');
  }

  const storagePath = `${familyId}/${kidId}/avatar-${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(KID_AVATARS_BUCKET)
    .upload(storagePath, arrayBuffer, {
      contentType,
      upsert: true,
    });
  if (uploadError) {
    throw uploadError;
  }

  const { error: updateError } = await supabase
    .from('kids')
    .update({ avatar_url: storagePath })
    .eq('id', kidId);

  if (updateError) {
    // Best-effort cleanup so we don't leave an orphaned object behind.
    await supabase.storage
      .from(KID_AVATARS_BUCKET)
      .remove([storagePath])
      .catch(() => undefined);
    throw updateError;
  }

  // Best-effort cleanup of the superseded avatar object in this kid's folder.
  if (
    previousAvatarPath &&
    !isHttpUrl(previousAvatarPath) &&
    previousAvatarPath !== storagePath &&
    previousAvatarPath.startsWith(`${familyId}/${kidId}/`)
  ) {
    await supabase.storage
      .from(KID_AVATARS_BUCKET)
      .remove([previousAvatarPath])
      .catch(() => undefined);
  }

  const { data: signedData } = await supabase.storage
    .from(KID_AVATARS_BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);

  return {
    kidId,
    storagePath,
    signedUrl: signedData?.signedUrl ?? null,
  };
}

export async function resolveKidAvatarUrls(
  kids: ReadonlyArray<{ id: string; avatar_url: string | null }>,
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const toSign: Array<{ kidId: string; path: string }> = [];

  for (const kid of kids) {
    const raw = kid.avatar_url?.trim();
    if (!raw) continue;
    if (isHttpUrl(raw)) {
      result[kid.id] = raw;
    } else {
      toSign.push({ kidId: kid.id, path: raw });
    }
  }

  if (toSign.length === 0) return result;

  const { data, error } = await supabase.storage
    .from(KID_AVATARS_BUCKET)
    .createSignedUrls(
      toSign.map((item) => item.path),
      SIGNED_URL_TTL_SECONDS,
    );

  if (error || !data) {
    return result;
  }

  for (let i = 0; i < toSign.length; i++) {
    const signedUrl = data[i]?.signedUrl;
    if (signedUrl) {
      result[toSign[i].kidId] = signedUrl;
    }
  }

  return result;
}
