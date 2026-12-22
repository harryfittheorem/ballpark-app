import { ownerRoute } from '@/lib/owner/scope';
import { jsonError, noStore, requireOwnerVideoApi } from '@/lib/playerVideos/access';
import { getPlayerVideoById } from '@/lib/playerVideos/queries';
import { parseUuid, PlayerVideoError } from '@/lib/playerVideos/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onDELETE(
  _req: Request,
  ctx: { params: Promise<{ playerVideoId: string; annotationId: string }> },
) {
  try {
    const auth = await requireOwnerVideoApi();
    if (!auth.ok) return auth.response;
    const { playerVideoId, annotationId } = await ctx.params;
    const videoId = parseUuid(playerVideoId, 'player video id');
    const id = parseUuid(annotationId, 'annotation id');
    await getPlayerVideoById(auth.service, auth.tenantId, videoId);

    const deleted = await auth.service
      .from('video_annotations')
      .delete()
      .eq('tenant_id', auth.tenantId)
      .eq('player_video_id', videoId)
      .eq('id', id)
      .select('id')
      .maybeSingle();
    if (deleted.error) throw new PlayerVideoError('Unable to delete annotation.', 500);
    if (!deleted.data) throw new PlayerVideoError('Annotation not found.', 404);
    return noStore({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}

export const DELETE = ownerRoute(onDELETE);
