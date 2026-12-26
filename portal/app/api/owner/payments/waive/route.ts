import { ownerRoute } from '@/lib/owner/scope';
import { NextResponse } from 'next/server';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { WAIVE_REFUSAL } from '@/lib/payments/waivePolicy';

async function onPOST() {
  await requireOwnerContext();
  return NextResponse.json({
    error: WAIVE_REFUSAL,
  }, { status: 409 });
}

export const POST = ownerRoute(onPOST);
