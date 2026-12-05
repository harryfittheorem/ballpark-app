import { revokeByToken } from '@/lib/agent/grants';
import { CORS } from '@/lib/agent/oauthMetadata';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** RFC 7009. Always 200 so token validity is not disclosed. */
export async function POST(request: Request) {
  const type = request.headers.get('content-type') ?? '';
  const params = type.includes('application/json')
    ? await request.json().catch(() => ({})) as Record<string, unknown>
    : Object.fromEntries(new URLSearchParams(await request.text()));
  if (typeof params.token === 'string' && params.token.length < 200) await revokeByToken(params.token);
  return new Response(null, { status: 200, headers: CORS });
}
export function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }
