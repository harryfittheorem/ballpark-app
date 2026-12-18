import { checkoutPageHtml, signTextCheckout, supabaseCheckoutStore, type CheckoutStore } from '@/lib/textCheckout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Public checkout page. GET shows the unsigned waiver. POST stores the
 * signature and leaves the membership pending_enrollment.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }, deps?: { store?: CheckoutStore }) {
  const { id } = await ctx.params;
  const store = deps?.store ?? (await defaultStore(new URL(req.url).origin));
  const record = store ? await store.load(id) : null;
  if (!record) return new Response('That checkout link was not found. Nothing was signed.', { status: 404 });
  return new Response(checkoutPageHtml(record), { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }, deps?: { store?: CheckoutStore }) {
  const { id } = await ctx.params;
  const store = deps?.store ?? (await defaultStore(new URL(req.url).origin));
  if (!store) return new Response('The waiver was not signed.', { status: 503 });
  const signature = await readSignature(req);
  const result = await signTextCheckout({ id, signaturePng: signature, store });
  if (!result.ok) return new Response(result.message, { status: result.status });
  return new Response(checkoutPageHtml(result.record), {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

async function readSignature(req: Request): Promise<string | undefined> {
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = await req.json().catch(() => null) as { signature_image_data?: string } | null;
    return body?.signature_image_data;
  }
  const form = await req.formData().catch(() => null);
  const value = form?.get('signature_image_data');
  return typeof value === 'string' ? value : undefined;
}

async function defaultStore(origin: string): Promise<CheckoutStore | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { createServiceClient } = await import('@/lib/supabase/serviceClient');
  return supabaseCheckoutStore(createServiceClient() as never, origin);
}
