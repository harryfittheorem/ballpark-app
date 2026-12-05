import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { runReportingSync } from '@/lib/marketing/meta/syncWorker';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Service-to-service only. Never accepts a browser session or caller-supplied
 * account/key, so callers cannot use the worker to bypass location grants. */
export async function POST(request: Request) {
  const expected = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const supplied = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  if (!expected || left.length !== right.length || !timingSafeEqual(left, right)) {
    return NextResponse.json({ error: 'Service authorization required' }, { status: 401 });
  }
  try {
    return NextResponse.json(await runReportingSync());
  } catch {
    return NextResponse.json({ error: 'Reporting sync queue is unavailable' }, { status: 503 });
  }
}
