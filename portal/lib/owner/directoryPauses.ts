import type { SupabaseClient } from '@supabase/supabase-js';
import type { OwnerMember } from '@/lib/supabase/ownerQueries';
import { currentPause, hasPause, type PauseDetails } from './pauseDetails';

// Only the authenticated owner directory needs these notes, not every consumer
// of getOwnerMembers. Return just the current summary, never previous records.
export async function directoryPauses(db: SupabaseClient, tenantId: string, members: OwnerMember[]) {
  const relevant = members.filter(hasPause);
  const result: Record<string, PauseDetails> = {};
  for (let i = 0; i < relevant.length; i += 80) {
    const batch = relevant.slice(i, i + 80);
    const remaining = new Map(batch.map(m => [m.id, m]));
    for (let offset = 0; remaining.size; offset += 200) {
      const { data, error } = await db.from('membership_admin_events')
        .select('membership_id,event_type,note,created_by')
        .eq('tenant_id', tenantId).in('membership_id', batch.map(m => m.id))
        .in('event_type', ['pause', 'resume']).order('created_at', { ascending: false }).order('id')
        .range(offset, offset + 199);
      if (error) throw new Error('Unable to load pause details. Please retry.');
      for (const row of data ?? []) {
        const member = remaining.get(row.membership_id);
        if (!member) continue;
        result[member.id] = currentPause(member, [{ eventType: row.event_type, note: row.note, createdBy: row.created_by }])!;
        remaining.delete(member.id);
      }
      if (!data || data.length < 200) break;
    }
  }
  return result;
}
