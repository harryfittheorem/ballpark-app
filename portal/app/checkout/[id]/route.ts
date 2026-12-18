import {
  chargeStripeTestCard,
  checkoutPageHtml,
  payTextCheckout,
  signTextCheckout,
  supabaseCheckoutStore,
  type CheckoutCharge,
  type CheckoutStore,
} from '@/lib/textCheckout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface CheckoutPageDeps {
  store?: CheckoutStore;
  charge?: CheckoutCharge;
}

/**
 * Public checkout page. The id is the checkout token, not a membership id.
 * GET shows the waiver. POST either saves a drawn signature or takes the
 * Stripe test payment. The membership stays pending until both are done.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }, deps?: CheckoutPageDeps) {
  const { id } = await ctx.params;
  const store = deps?.store ?? (await defaultStore(new URL(req.url).origin));
  const record = store ? await store.load(id) : null;
  if (!record) return new Response('That checkout link was not found. Nothing was signed.', { status: 404 });
  return html(checkoutPageHtml(record));
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }, deps?: CheckoutPageDeps) {
  const { id } = await ctx.params;
  const store = deps?.store ?? (await defaultStore(new URL(req.url).origin));
  if (!store) return new Response('Checkout is not available.', { status: 503 });
  const fields = await readFields(req);
  if (fields.card_number) {
    const result = await payTextCheckout({
      token: id,
      cardNumber: fields.card_number,
      store,
      charge: deps?.charge ?? chargeStripeTestCard,
    });
    if (!result.ok) return new Response(result.message, { status: result.status });
    return html(checkoutPageHtml(result.record));
  }
  const result = await signTextCheckout({ id, signaturePng: fields.signature_image_data, store });
  if (!result.ok) return new Response(result.message, { status: result.status });
  return html(checkoutPageHtml(result.record));
}

function html(body: string): Response {
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function readFields(req: Request): Promise<{ signature_image_data?: string; card_number?: string }> {
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = await req.json().catch(() => null) as { signature_image_data?: string; card_number?: string } | null;
    return body ?? {};
  }
  const form = await req.formData().catch(() => null);
  const signature = form?.get('signature_image_data');
  const card = form?.get('card_number');
  return {
    signature_image_data: typeof signature === 'string' ? signature : undefined,
    card_number: typeof card === 'string' ? card : undefined,
  };
}

async function defaultStore(origin: string): Promise<CheckoutStore | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { createServiceClient } = await import('@/lib/supabase/serviceClient');
  return supabaseCheckoutStore(createServiceClient() as never, origin);
}
