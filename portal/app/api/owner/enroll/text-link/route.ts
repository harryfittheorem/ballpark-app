import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { resolveEmailBranding } from '@/lib/email';
import * as textCheckout from '@/lib/textCheckout';
import {
  resendCheckoutMail,
  publicCheckoutOrigin,
  startTextCheckout,
  supabaseCheckoutStore,
  type CheckoutMailer,
  type CheckoutStore,
  type CheckoutText,
} from '@/lib/textCheckout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface TextLinkDeps {
  store?: CheckoutStore;
  mailer?: CheckoutMailer;
  text?: CheckoutText;
}

/**
 * Emails a checkout and waiver link for a test recipient. The membership is
 * created as pending_enrollment and no family_waivers row is written here.
 */
async function onPOST(req: Request, _ctx?: unknown, lookup?: UserLookup, deps?: TextLinkDeps) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) {
    return NextResponse.json({
      ok: false,
      sent: false,
      enrolled: false,
      waiver_signed: false,
      membership_status: null,
      error: auth.error,
    }, { status: auth.status });
  }

  const body = await req.json().catch(() => null) as {
    parent_email?: string;
    parent_phone?: string;
    parent_first_name?: string;
    parent_last_name?: string;
    kid_first_name?: string;
    kid_age?: number;
    plan_id?: string;
    waiver_id?: string;
    location_id?: string;
  } | null;

  const origin = publicCheckoutOrigin(req.url);
  const store = deps?.store ?? (await defaultStore(origin));
  if (!store) {
    return NextResponse.json({
      ok: false,
      sent: false,
      enrolled: false,
      waiver_signed: false,
      membership_status: null,
      error: 'The checkout link was not texted. Nothing was enrolled.',
    }, { status: 503 });
  }

  let branding = undefined;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const { createServiceClient } = await import('@/lib/supabase/serviceClient');
      branding = await resolveEmailBranding(createServiceClient(), {
        tenantId: auth.tenantId,
        locationId: body?.location_id ?? null,
      });
    } catch {
      branding = undefined;
    }
  }

  const started = await startTextCheckout({
    body: {
      tenantId: auth.tenantId,
      email: body?.parent_email,
      phone: body?.parent_phone,
      parentFirst: body?.parent_first_name,
      parentLast: body?.parent_last_name,
      kidFirst: body?.kid_first_name,
      age: body?.kid_age,
      planId: body?.plan_id,
      waiverId: body?.waiver_id,
      locationId: body?.location_id,
      origin,
    },
    store,
    text: deps?.text ?? ((message) => textCheckout.deliverCheckoutText({
      to: message.to,
      text: message.text,
      locationId: body?.location_id,
      accessToken: auth.session.access_token,
      adultName: body?.parent_first_name,
      athleteName: body?.kid_first_name,
      age: body?.kid_age,
    })),
    mailer: deps?.mailer ?? resendCheckoutMail,
    branding,
  });
  if (!started.ok) {
    return NextResponse.json({
      ok: false,
      sent: false,
      enrolled: false,
      waiver_signed: false,
      membership_status: null,
      error: started.message,
    }, { status: started.status });
  }
  return NextResponse.json({
    ok: true,
    sent: true,
    enrolled: false,
    waiver_signed: false,
    membership_status: started.record.membershipStatus,
    channel: started.channel,
    link: started.record.link,
    message: started.message,
  });
}

async function defaultStore(origin: string): Promise<CheckoutStore | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { createServiceClient } = await import('@/lib/supabase/serviceClient');
  return supabaseCheckoutStore(createServiceClient() as never, origin);
}

export const POST = ownerRoute(onPOST);
