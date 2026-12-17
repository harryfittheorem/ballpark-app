/**
 * POST /api/owner/enroll/check-email
 *
 * Verifies a parent email address on Step 1 (Family & Athlete) of enrollment
 * before staff and parents proceed to plan selection and agreement signing.
 *
 * Auth: owner or admin only (cookie or Bearer token via enrollmentAuth).
 * Body: { email: string }
 * Returns:
 *   200 { available: true }
 *   409 { available: false, error: string }  — account already exists
 *   422 { available: false, error: string }  — invalid or missing email
 */
import { NextRequest, NextResponse } from 'next/server';
import { enrollmentAuth } from '@/lib/enrollmentAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { checkMemberEmailAvailability } from '@/lib/memberEmailValidation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const { session } = await enrollmentAuth(req);
  if (!session) {
    return NextResponse.json({ available: false, error: 'Unauthorized' }, { status: 401 });
  }

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') {
    return NextResponse.json({ available: false, error: 'Forbidden' }, { status: 403 });
  }

  const tenantId = readTenantId(session);
  if (!tenantId) {
    return NextResponse.json({ available: false, error: 'No tenant in session' }, { status: 401 });
  }

  let body: { email?: string };
  try {
    body = await req.json() as { email?: string };
  } catch {
    return NextResponse.json({ available: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const result = await checkMemberEmailAvailability({
    email: body.email,
    tenantId,
    context: 'enroll',
  });

  if (!result.available) {
    return NextResponse.json(
      { available: false, error: result.error },
      { status: result.status },
    );
  }

  return NextResponse.json({ available: true });
}
