import { ownerRoute } from '@/lib/owner/scope';
import { jsonError, noStore, requireOwnerVideoApi } from '@/lib/playerVideos/access';
import { getPlayerVideoById, listAnnotations } from '@/lib/playerVideos/queries';
import { parseAnnotationPayload, parseUuid, PlayerVideoError } from '@/lib/playerVideos/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onGET(_req: Request, ctx: { params: Promise<{ playerVideoId: string }> }) {
  try {
    const auth = await requireOwnerVideoApi();
    if (!auth.ok) return auth.response;
    const { playerVideoId } = await ctx.params;
    const id = parseUuid(playerVideoId, 'player video id');
    await getPlayerVideoById(auth.service, auth.tenantId, id);
    const annotations = await listAnnotations(auth.service, auth.tenantId, id);
    return noStore({ ok: true, annotations });
  } catch (err) {
    return jsonError(err);
  }
}

async function onPOST(req: Request, ctx: { params: Promise<{ playerVideoId: string }> }) {
  try {
    const auth = await requireOwnerVideoApi();
    if (!auth.ok) return auth.response;
    const { playerVideoId } = await ctx.params;
    const id = parseUuid(playerVideoId, 'player video id');
    const playerVideo = await getPlayerVideoById(auth.service, auth.tenantId, id);
    const payload = parseAnnotationPayload(await req.json().catch(() => null));

    if (payload.comparison_video_id) {
      const comparison = await auth.service
        .from('player_videos')
        .select('id')
        .eq('tenant_id', auth.tenantId)
        .eq('id', payload.comparison_video_id)
        .maybeSingle();
      if (comparison.error || !comparison.data) throw new PlayerVideoError('Comparison clip not found.', 404);
    }
    if (payload.comparison_source_video_id) {
      const source = await auth.service
        .from('videos')
        .select('id')
        .eq('tenant_id', auth.tenantId)
        .eq('id', payload.comparison_source_video_id)
        .maybeSingle();
      if (source.error || !source.data) throw new PlayerVideoError('Comparison source video not found.', 404);
    }

    const row = {
      tenant_id: auth.tenantId,
      player_video_id: playerVideo.id,
      comparison_video_id: payload.comparison_video_id,
      comparison_source_video_id: payload.comparison_source_video_id,
      timestamp_ms: payload.timestamp_ms,
      right_offset_ms: payload.right_offset_ms,
      side: payload.side,
      drawings: payload.drawings,
      note: payload.note,
      created_by: auth.userId,
    };

    if (payload.id) {
      const updated = await auth.service
        .from('video_annotations')
        .update(row)
        .eq('tenant_id', auth.tenantId)
        .eq('player_video_id', playerVideo.id)
        .eq('id', payload.id)
        .select('*')
        .maybeSingle();
      if (updated.error) throw new PlayerVideoError('Unable to update annotation.', 500);
      if (!updated.data) throw new PlayerVideoError('Annotation not found.', 404);
      return noStore({ ok: true, annotation: updated.data });
    }

    const inserted = await auth.service
      .from('video_annotations')
      .insert(row)
      .select('*')
      .single();
    if (inserted.error || !inserted.data) throw new PlayerVideoError('Unable to save annotation.', 500);
    return noStore({ ok: true, annotation: inserted.data }, 201);
  } catch (err) {
    return jsonError(err);
  }
}

export const GET = ownerRoute(onGET);
export const POST = ownerRoute(onPOST);
