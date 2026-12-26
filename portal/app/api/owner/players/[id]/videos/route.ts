import { ownerRoute } from '@/lib/owner/scope';
import { jsonError, noStore, requireOwnerVideoApi, requireScopedPlayer } from '@/lib/playerVideos/access';
import { createPlayerVideoUpload } from '@/lib/playerVideos/mux';
import { listDemoClips, listPlayerVideos } from '@/lib/playerVideos/queries';
import { parseCreateVideoBody, PlayerVideoError } from '@/lib/playerVideos/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onGET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireOwnerVideoApi();
    if (!auth.ok) return auth.response;
    const { id } = await ctx.params;
    const player = await requireScopedPlayer(auth.tenantId, id, auth.client);
    const videos = await listPlayerVideos(auth.service, auth.tenantId, player.kid.id);
    const includeDemos = new URL(req.url).searchParams.get('includeDemos') === '1';
    const demos = includeDemos ? await listDemoClips(auth.service, auth.tenantId) : undefined;
    return noStore({ ok: true, videos, demos });
  } catch (err) {
    return jsonError(err);
  }
}

async function onPOST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireOwnerVideoApi();
    if (!auth.ok) return auth.response;
    const { id } = await ctx.params;
    const player = await requireScopedPlayer(auth.tenantId, id, auth.client);
    const body = parseCreateVideoBody(await req.json().catch(() => null));

    const family = await auth.service
      .from('families')
      .select('primary_location_id')
      .eq('tenant_id', auth.tenantId)
      .eq('id', player.kid.family_id)
      .maybeSingle();
    if (family.error) throw new PlayerVideoError('Unable to verify player location.', 500);

    const origin = req.headers.get('origin') || '*';
    const upload = await createPlayerVideoUpload(origin, crypto.randomUUID());

    const insertedVideo = await auth.service
      .from('videos')
      .insert({
        tenant_id: auth.tenantId,
        uploaded_by_user_id: auth.userId,
        mux_asset_id: upload.uploadId,
        status: 'uploading',
        purpose: 'player_video',
        title: body.title,
      })
      .select('id')
      .single();
    if (insertedVideo.error || !insertedVideo.data) {
      throw new PlayerVideoError('Unable to create video record.', 500);
    }

    const insertedPlayerVideo = await auth.service
      .from('player_videos')
      .insert({
        tenant_id: auth.tenantId,
        location_id: family.data?.primary_location_id ?? null,
        kid_id: player.kid.id,
        video_id: insertedVideo.data.id,
        title: body.title,
        tag: body.tag,
        camera_angle: body.camera_angle,
        recorded_at: body.recorded_at,
        notes: body.notes,
        uploaded_by: auth.userId,
      })
      .select('id')
      .single();
    if (insertedPlayerVideo.error || !insertedPlayerVideo.data) {
      await auth.service.from('videos').delete().eq('id', insertedVideo.data.id).eq('tenant_id', auth.tenantId);
      throw new PlayerVideoError('Unable to create player video record. Apply the player videos migration if this table is missing.', 500);
    }

    return noStore({
      ok: true,
      upload_url: upload.uploadUrl,
      video_id: insertedVideo.data.id,
      player_video_id: insertedPlayerVideo.data.id,
      mp4_requested: upload.mp4Requested,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export const GET = ownerRoute(onGET, { ids: { id: 'kid' } });
export const POST = ownerRoute(onPOST, { ids: { id: 'kid' } });
