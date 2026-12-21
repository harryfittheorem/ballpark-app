import { initials } from './format';
import type { MessageThread } from './types';

/** crm_snapshot / GET /api/crm may return the state object, a JSON string, or `{ state }`. */
export function unwrapCrmSnapshot(snapshot: unknown): Record<string, unknown> | null {
  if (!snapshot) return null;
  if (typeof snapshot === 'string') {
    try {
      return unwrapCrmSnapshot(JSON.parse(snapshot) as unknown);
    } catch {
      return null;
    }
  }
  if (typeof snapshot !== 'object') return null;
  const row = snapshot as Record<string, unknown>;
  if (row.state && typeof row.state === 'object') return unwrapCrmSnapshot(row.state);
  return row;
}

export function readSnapshotThreads(snapshot: unknown, locationName: string): MessageThread[] {
  const root = unwrapCrmSnapshot(snapshot);
  const raw = root?.threads;
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const thread = row as Record<string, unknown>;
    const events = Array.isArray(thread.events) ? thread.events as Record<string, unknown>[] : [];
    const last = events[events.length - 1];
    const name = typeof thread.parent === 'string' && thread.parent
      ? thread.parent
      : typeof thread.name === 'string' && thread.name
        ? thread.name
        : 'Lead';
    const stage = typeof thread.stage === 'string' ? thread.stage : 'New inquiry';
    const unreplied = !last || last.author === 'parent' || last.author === 'lead' || last.from === 'them';
    return {
      id: String(thread.id ?? ''),
      name,
      initials: initials(name),
      phone: typeof thread.phone === 'string' ? thread.phone : '',
      locationLabel: locationName,
      stage,
      atLabel: typeof last?.at === 'string' ? last.at : '',
      channel: 'SMS',
      unreplied,
      isNewLead: /new|inquiry|lead/i.test(stage),
      revision: typeof thread.revision === 'number' ? thread.revision : 0,
      familyId: typeof thread.family_id === 'string' ? thread.family_id : null,
      kidId: typeof thread.kid_id === 'string' ? thread.kid_id : null,
      messages: events.slice(-20).map((event, index) => ({
        id: String(event.id ?? `${thread.id}-${index}`),
        from: event.author === 'staff' || event.from === 'us' ? 'us' as const : 'them' as const,
        text: typeof event.body === 'string' ? event.body : typeof event.text === 'string' ? event.text : '',
        atLabel: typeof event.at === 'string' ? event.at : '',
      })),
    };
  }).filter((thread) => thread.id);
}
