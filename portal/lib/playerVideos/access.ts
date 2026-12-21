import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getScopedPlayer } from '@/lib/supabase/playerProfile';
import { parseUuid, PlayerVideoError } from './validation';

export async function requireOwnerVideoApi() {
  const { user, session, client } = await getRequestAuth();
  if (!user || !session) {
    return { ok: false as const, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') {
    return { ok: false as const, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  const tenantId = readTenantId(session);
  if (!tenantId) {
    return { ok: false as const, response: NextResponse.json({ error: 'No tenant in session' }, { status: 401 }) };
  }
  return {
    ok: true as const,
    user,
    session,
    client,
    tenantId,
    userId: user.id,
    service: createServiceClient(),
  };
}

export async function requireScopedPlayer(tenantId: string, kidId: string, client: Parameters<typeof getScopedPlayer>[0]) {
  const id = parseUuid(kidId, 'player id');
  const player = await getScopedPlayer(client, tenantId, id);
  if (!player) throw new PlayerVideoError('Player not found.', 404);
  return player;
}

export function jsonError(err: unknown) {
  if (err instanceof PlayerVideoError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const message = err instanceof Error ? err.message : 'Unexpected error';
  return NextResponse.json({ error: message }, { status: 500 });
}

export function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}
