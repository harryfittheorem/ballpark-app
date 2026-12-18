import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { completeTextCheckout, startTextCheckout } from '@/lib/textCheckout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sends a checkout and waiver link, or records the signature when the
 * member opens that link. The start step never writes a signed waiver.
 */
export async function POST(req: Request, _ctx?: unknown, lookup?: UserLookup) {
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
    action?: string;
    parent_email?: string;
    parent_phone?: string;
    id?: string;
    signature_image_data?: string;
  } | null;

  if (body?.action === 'complete') {
    const result = completeTextCheckout({ id: body.id, signature_image_data: body.signature_image_data });
    if (!result.ok) {
      return NextResponse.json({
        ok: false,
        waiver_signed: false,
        membership_status: null,
        error: result.message,
      }, { status: result.status });
    }
    return NextResponse.json({
      ok: true,
      sent: false,
      enrolled: result.record.membershipStatus === 'active',
      waiver_signed: result.record.waiverSigned,
      membership_status: result.record.membershipStatus,
      id: result.record.id,
      message: result.message,
    });
  }

  const started = startTextCheckout({ email: body?.parent_email, phone: body?.parent_phone, id: body?.id });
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
    sent: started.sent,
    enrolled: false,
    waiver_signed: false,
    membership_status: started.record.membershipStatus,
    id: started.record.id,
    link: started.record.link,
    message: started.message,
  });
}
