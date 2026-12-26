import { assistantContextFromCookies } from '@/lib/assistant/context';
import { json, failure } from '@/lib/assistant/http';
import { createHeaderTokenConnection, publicOrigin, revokeGrant, setStopped } from '@/lib/agent/grants';
import { dashboard, issuance, teamIssuance } from '@/lib/agent/connectors';
export const dynamic = 'force-dynamic';
export async function GET(request:Request) {
  try {
    return json(await dashboard(await assistantContextFromCookies(),undefined,new URL(request.url).searchParams.get('before')));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    const origin = publicOrigin(request);
    if (request.headers.get('origin') && request.headers.get('origin') !== origin)
      return json({ error: 'Cross-site request refused.' }, 403);
    const ctx = await assistantContextFromCookies();
    const b = await request.json().catch(() => null);
    if (b?.action === 'create_header_token') {
      // Naming a role, even an empty or unknown one, always asks for a team token.
      const team = b.team_role !== undefined;
      if (!team && b.location_ids === undefined && new URL(request.url).pathname === '/api/owner/agents')
        b.location_ids = ctx.effectiveLocationIds;
      const settings = team ? teamIssuance(ctx, b) : issuance(ctx, b);
      const label = typeof b.label === 'string' ? b.label.trim() : '';
      const clientName = typeof b.client_name === 'string' ? b.client_name.trim() : label;
      if (!settings || !label || label.length > 120 || !clientName || clientName.length > 120)
        return json({ error: 'Choose a valid name, scope, limit and lifetime.' }, 400);
      const created = await createHeaderTokenConnection({
        ...settings,
        userId: ctx.userId,
        tenantId: team ? null : ctx.tenantId,
        label,
        clientName,
        origin,
      });
      return json({
        ...created,
        tokenPrefix: created.accessToken.slice(0, 12),
        effectiveRole: team ? b.team_role : ctx.effectiveRole,
        label,
        locationNames: ctx.allowedLocations
          .filter((l) => !settings.locationIds || settings.locationIds.includes(l.id))
          .map((l) => l.name),
      });
    }
    if (!['stop', 'resume', 'revoke'].includes(b?.action) || typeof b.grant_id !== 'string' || !b.grant_id)
      return json({ error: 'Invalid action.' }, 400);
    const d = await dashboard(ctx, b.grant_id);
    if (
      ![...d.myConnections, ...d.managedConnections, ...d.teamConnections].some(
        (g) => g.id === b.grant_id && g.canManage && !g.revoked,
      )
    )
      return json({ error: 'Forbidden' }, 403);
    if (b.action === 'revoke') await revokeGrant(b.grant_id, ctx.userId, 'revoked in Clubhouse');
    else await setStopped(b.grant_id, ctx.userId, b.action === 'stop');
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
