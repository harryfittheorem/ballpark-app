import { publicOrigin } from '@/lib/agent/grants';
import { CORS, protectedResourceMetadata } from '@/lib/agent/oauthMetadata';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return Response.json(protectedResourceMetadata(publicOrigin(request)), { headers: CORS });
}
export function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }
