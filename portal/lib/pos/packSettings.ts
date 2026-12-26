import type { SupabaseClient } from '@supabase/supabase-js';

export type PackSettings = { pack_session_type_id: string | null; pack_sessions: number | null };
export const NO_PACK: PackSettings = { pack_session_type_id: null, pack_sessions: null };

/**
 * Pack settings belong to 'sessions' products. Both values or neither; a pack
 * with neither is saved but cannot be sold.
 */
export async function resolvePackSettings(
  db: SupabaseClient,
  tenantId: string,
  category: string,
  input: Partial<PackSettings>,
): Promise<PackSettings | { error: string }> {
  if (category !== 'sessions') return NO_PACK;
  const typeId = input.pack_session_type_id?.trim() || null;
  const sessions = input.pack_sessions == null || String(input.pack_sessions) === '' ? null : Number(input.pack_sessions);
  if (!typeId && sessions === null) return NO_PACK;
  if (!typeId || sessions === null) return { error: 'A session pack needs both a session type and a number of sessions.' };
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > 52) return { error: 'Sessions per pack must be between 1 and 52.' };
  const { data } = await db.from('session_types').select('id').eq('id', typeId).eq('tenant_id', tenantId).maybeSingle();
  if (!data) return { error: 'Session type not found.' };
  return { pack_session_type_id: typeId, pack_sessions: sessions };
}
