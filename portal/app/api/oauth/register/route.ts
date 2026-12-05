import { registerClient } from '@/lib/agent/grants';
import { CORS } from '@/lib/agent/oauthMetadata';
import { validRedirectUri } from '@/lib/agent/tokens';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * RFC 7591 dynamic client registration (public clients, PKCE only).
 * Registering a client grants nothing; a signed-in person must still
 * approve it on the consent page before it can act.
 */
export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  if (!checkRateLimit(`oauth-register:${ip}`, 20, 60 * 60_000).allowed) {
    return Response.json({ error: 'too_many_requests' }, { status: 429, headers: CORS });
  }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const name = typeof body?.client_name === 'string' ? body.client_name.trim().slice(0, 120) : '';
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];
  if (!name) return Response.json({ error: 'invalid_client_metadata', error_description: 'client_name is required' }, { status: 400, headers: CORS });
  if (!uris.length || uris.length > 10 || !uris.every(validRedirectUri)) {
    return Response.json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris must be https (or http on localhost) without fragments' }, { status: 400, headers: CORS });
  }
  const method = body?.token_endpoint_auth_method;
  if (method !== undefined && method !== 'none') {
    return Response.json({ error: 'invalid_client_metadata', error_description: 'Only public clients (token_endpoint_auth_method "none") with PKCE are supported' }, { status: 400, headers: CORS });
  }
  const client = await registerClient({ clientName: name, redirectUris: uris as string[], softwareId: typeof body?.software_id === 'string' ? body.software_id.slice(0, 120) : null });
  return Response.json({
    client_id: client.id,
    client_id_issued_at: Math.floor(new Date(client.created_at).getTime() / 1000),
    client_name: client.client_name,
    redirect_uris: client.redirect_uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, { status: 201, headers: CORS });
}
export function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }
