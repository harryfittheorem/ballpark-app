import { metaWebhook } from '@/lib/crm/ingress';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  return metaWebhook(request);
}
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams, token = process.env.CRM_META_VERIFY_TOKEN;
  if (token && p.get('hub.mode') === 'subscribe' && p.get('hub.verify_token') === token) {
    return new Response(p.get('hub.challenge') || '', { headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response('Verification not configured', { status: 403 });
}
