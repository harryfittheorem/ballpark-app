import { publicOrigin } from '@/lib/agent/grants';
import { CORS, authorizationServerMetadata } from '@/lib/agent/oauthMetadata';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return Response.json(authorizationServerMetadata(publicOrigin(request)), { headers: CORS });
}
export function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }
