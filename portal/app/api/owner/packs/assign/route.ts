import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { readIdempotencyKey } from '@/lib/actionGuard';
import { assignPackIdempotent, type AssignPackInput } from '@/lib/packs/assignPack';

async function onPOST(req: NextRequest) {
  try {
    const { tenantId } = await requireOwnerContext();
    const body = await req.json() as AssignPackInput & { idempotencyKey?: string };
    const result = await assignPackIdempotent(
      createServiceClient(),
      tenantId,
      body,
      readIdempotencyKey(req, body),
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}

export const POST = ownerRoute(onPOST);
