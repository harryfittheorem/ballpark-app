import { AgentAuthError, exchangeCode, publicOrigin, rotateRefresh } from '@/lib/agent/grants';
import { AgentUnavailableError } from '@/lib/agent/unavailable';
import { CORS } from '@/lib/agent/oauthMetadata';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readParams(request: Request): Promise<Record<string, string>> {
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  }
  return Object.fromEntries(new URLSearchParams(await request.text()));
}

export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  if (!checkRateLimit(`oauth-token:${ip}`, 60, 60_000).allowed) return Response.json({ error: 'slow_down' }, { status: 429, headers: CORS });
  const params = await readParams(request);
  const origin = publicOrigin(request);
  try {
    if (params.grant_type === 'authorization_code') {
      if (!params.code || !params.client_id || !params.redirect_uri) throw new AgentAuthError(400, 'invalid_request', 'code, client_id and redirect_uri are required');
      const tokens = await exchangeCode({ code: params.code, verifier: params.code_verifier, clientId: params.client_id, redirectUri: params.redirect_uri, origin, resource: params.resource });
      return Response.json(tokens, { headers: { ...CORS, Pragma: 'no-cache' } });
    }
    if (params.grant_type === 'refresh_token') {
      if (!params.refresh_token || !params.client_id) throw new AgentAuthError(400, 'invalid_request', 'refresh_token and client_id are required');
      const tokens = await rotateRefresh({ refreshToken: params.refresh_token, clientId: params.client_id, origin });
      return Response.json(tokens, { headers: { ...CORS, Pragma: 'no-cache' } });
    }
    return Response.json({ error: 'unsupported_grant_type' }, { status: 400, headers: CORS });
  } catch (error) {
    if (error instanceof AgentAuthError) return Response.json({ error: error.code, error_description: error.message }, { status: 400, headers: CORS });
    if (error instanceof AgentUnavailableError) {
      console.error('[oauth] temporarily unavailable:', error.stage, error.code);
      return Response.json({ error: 'temporarily_unavailable', error_description: error.message }, { status: 503, headers: { ...CORS, 'Retry-After': '5' } });
    }
    console.error('[oauth] token failed:', error instanceof Error ? error.message : error);
    return Response.json({ error: 'server_error' }, { status: 500, headers: CORS });
  }
}
export function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }
