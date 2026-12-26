import { ownerRoute } from '@/lib/owner/scope';
import { jsonError, noStore, requireOwnerVideoApi, requireScopedPlayer } from '@/lib/playerVideos/access';
import { getPlayerVideo } from '@/lib/playerVideos/queries';
import { parsePatchVideoBody, parseUuid, PlayerVideoError } from '@/lib/playerVideos/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onPATCH(req: Request, ctx: { params: Promise<{ id: string; videoId: string }> }) {
  try {
    const auth = await requireOwnerVideoApi();
    if (!auth.ok) return auth.response;
    const { id, videoId } = await ctx.params;
    const player = await requireScopedPlayer(auth.tenantId, id, auth.client);
    const playerVideoId = parseUuid(videoId, 'video id');
    const patch = parsePatchVideoBody(await req.json().catch(() => null));
    await getPlayerVideo(auth.service, auth.tenantId, player.kid.id, playerVideoId);

    const { error } = await auth.service
      .from('player_videos')
      .update(patch)
      .eq('tenant_id', auth.tenantId)
      .eq('kid_id', player.kid.id)
      .eq('id', playerVideoId);
    if (error) throw new PlayerVideoError('Unable to update player video.', 500);

    if (patch.title) {
      const current = await getPlayerVideo(auth.service, auth.tenantId, player.kid.id, playerVideoId);
      await auth.service.from('videos').update({ title: patch.title }).eq('tenant_id', auth.tenantId).eq('id', current.video_id);
    }

    const video = await getPlayerVideo(auth.service, auth.tenantId, player.kid.id, playerVideoId);
    return noStore({ ok: true, video });
  } catch (err) {
    return jsonError(err);
  }
}

async function onDELETE(_req: Request, ctx: { params: Promise<{ id: string; videoId: string }> }) {
  try {
    const auth = await requireOwnerVideoApi();
    if (!auth.ok) return auth.response;
    const { id, videoId } = await ctx.params;
    const player = await requireScopedPlayer(auth.tenantId, id, auth.client);
    const playerVideoId = parseUuid(videoId, 'video id');
    const current = await getPlayerVideo(auth.service, auth.tenantId, player.kid.id, playerVideoId);

    const deleted = await auth.service
      .from('player_videos')
      .delete()
      .eq('tenant_id', auth.tenantId)
      .eq('kid_id', player.kid.id)
      .eq('id', playerVideoId);
    if (deleted.error) throw new PlayerVideoError('Unable to delete player video.', 500);

    if (current.purpose === 'player_video') {
      await auth.service.from('videos').delete().eq('tenant_id', auth.tenantId).eq('id', current.video_id);
    }

    return noStore({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}

export const PATCH = ownerRoute(onPATCH, { ids: { id: 'kid', video_id: 'player_video' } });
export const DELETE = ownerRoute(onDELETE, { ids: { id: 'kid', video_id: 'player_video' } });
