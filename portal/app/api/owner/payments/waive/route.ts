import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { requireOwnerContext } from '@/lib/ownerAccess';

async function onPOST() {
  await requireOwnerContext();
  return NextResponse.json({
    error: 'Waiving a failed attempt does not stop Stripe collection. Invoice void, write-off, credit and refund have different financial effects. No waiver policy is approved; finance review is required. Nothing was changed or cancelled.',
  }, { status: 409 });
}

export const POST = ownerRoute(onPOST);
