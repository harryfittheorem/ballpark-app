import { initials } from './format';
import type { MemberProfile, MessageThread } from './types';

function parseAtMs(value: unknown): number {
  if (typeof value !== 'string' || !value.trim()) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatThreadTime(value: string): string {
  if (!value) return '';
  if (!/\d{4}-\d{2}-\d{2}T/.test(value)) return value;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
}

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
    const lastAtRaw = typeof last?.at === 'string' ? last.at : '';
    return {
      id: String(thread.id ?? ''),
      name,
      initials: initials(name),
      phone: typeof thread.phone === 'string' ? thread.phone : '',
      locationLabel: locationName,
      stage,
      atLabel: formatThreadTime(lastAtRaw),
      lastAtMs: parseAtMs(lastAtRaw),
      channel: 'SMS',
      unreplied,
      isNewLead: /new|inquiry|lead/i.test(stage),
      revision: typeof thread.revision === 'number' ? thread.revision : 0,
      familyId: typeof thread.family_id === 'string' ? thread.family_id : null,
      kidId: typeof thread.kid_id === 'string' ? thread.kid_id : null,
      messages: events.slice(-20).map((event, index) => {
        const atRaw = typeof event.at === 'string' ? event.at : '';
        return {
          id: String(event.id ?? `${thread.id}-${index}`),
          from: event.author === 'staff' || event.from === 'us' ? 'us' as const : 'them' as const,
          text: typeof event.body === 'string' ? event.body : typeof event.text === 'string' ? event.text : '',
          atLabel: formatThreadTime(atRaw),
        };
      }),
    };
  }).filter((thread) => thread.id);
}

export function extractThreadFromSnapshot(
  snapshot: unknown,
  threadId: string,
  locationName = '',
): MessageThread | null {
  return readSnapshotThreads(snapshot, locationName).find((thread) => thread.id === threadId) ?? null;
}

export function isRevisionConflictError(status: number, message: string): boolean {
  return status === 409 && /conversation changed|revision/i.test(message);
}

export function resolveThreadChannel(thread: Pick<MessageThread, 'id' | 'channel'>): 'app' | 'sms' {
  if (thread.channel.trim().toLowerCase() === 'app' || thread.id.startsWith('app:')) {
    return 'app';
  }
  return 'sms';
}

export interface AppMessageRow {
  id: string;
  created_at: string;
  sender_user_id: string;
  sender_display: string | null;
  recipient_family_id: string;
  recipient_kid_id: string | null;
  recipient_coach_user_id: string | null;
  message_text: string | null;
  viewed_at?: string | null;
  recipient_kid?:
    | { first_name?: string | null; last_name?: string | null }
    | { first_name?: string | null; last_name?: string | null }[]
    | null;
  recipient_family?:
    | {
        primary_location_id?: string | null;
        parent_first_name?: string | null;
        parent_last_name?: string | null;
        parent_phone?: string | null;
      }
    | {
        primary_location_id?: string | null;
        parent_first_name?: string | null;
        parent_last_name?: string | null;
        parent_phone?: string | null;
      }[]
    | null;
}

function firstJoined<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function formatMemberThreadName(parentName: string, kidName: string, fallback = 'Family'): string {
  const parent = parentName.trim();
  const kid = kidName.trim();
  if (parent && kid && parent.toLowerCase() !== kid.toLowerCase()) {
    return `${parent} (${kid})`;
  }
  return parent || kid || fallback;
}

export function buildAppMessageThreads(
  rows: AppMessageRow[],
  locationId: string,
  locationName: string,
): MessageThread[] {
  const grouped = new Map<string, { rows: AppMessageRow[]; threadId: string }>();

  for (const row of rows) {
    const family = firstJoined(row.recipient_family);
    if (locationId && family?.primary_location_id !== locationId) continue;
    const key = row.recipient_kid_id || row.recipient_family_id;
    if (!key) continue;
    const threadId = `app:${key}`;
    const bucket = grouped.get(threadId);
    if (bucket) {
      bucket.rows.push(row);
    } else {
      grouped.set(threadId, { threadId, rows: [row] });
    }
  }

  const threads: MessageThread[] = [];
  for (const { threadId, rows: threadRows } of grouped.values()) {
    const ordered = [...threadRows].sort((a, b) => parseAtMs(a.created_at) - parseAtMs(b.created_at));
    const latest = ordered[ordered.length - 1];
    if (!latest) continue;

    const family = firstJoined(latest.recipient_family);
    const kid = firstJoined(latest.recipient_kid);
    const parentName = [family?.parent_first_name, family?.parent_last_name].filter(Boolean).join(' ');
    const kidName = [kid?.first_name, kid?.last_name].filter(Boolean).join(' ');
    const inboundDisplay = ordered.find((item) => item.recipient_coach_user_id && item.sender_display?.trim())?.sender_display?.trim() ?? '';
    const name = formatMemberThreadName(parentName, kidName, inboundDisplay || 'Family');
    const messages = ordered.slice(-20).map((row) => ({
      id: row.id,
      from: row.recipient_coach_user_id ? ('them' as const) : ('us' as const),
      text: row.message_text?.trim() || '',
      atLabel: formatThreadTime(row.created_at),
    }));
    const lastMessage = messages[messages.length - 1];

    threads.push({
      id: threadId,
      name,
      initials: initials(name),
      phone: family?.parent_phone ?? '',
      locationLabel: locationName,
      stage: 'Member',
      atLabel: formatThreadTime(latest.created_at),
      lastAtMs: parseAtMs(latest.created_at),
      channel: 'App',
      unreplied: lastMessage?.from === 'them',
      isNewLead: false,
      revision: 0,
      familyId: latest.recipient_family_id,
      kidId: latest.recipient_kid_id,
      messages,
    });
  }

  return threads.sort((a, b) => (b.lastAtMs ?? 0) - (a.lastAtMs ?? 0));
}

export function mergeLocationThreads(
  crmThreads: MessageThread[],
  appThreads: MessageThread[],
): MessageThread[] {
  const merged = new Map<string, MessageThread>();
  for (const thread of [...crmThreads, ...appThreads]) {
    if (!thread.id || merged.has(thread.id)) continue;
    merged.set(thread.id, thread);
  }
  return Array.from(merged.values()).sort((a, b) => (b.lastAtMs ?? 0) - (a.lastAtMs ?? 0));
}

export function buildAppThreadForMember(
  member: MemberProfile,
  locationName: string,
  nowLabel = 'Just now',
): MessageThread {
  const threadKey = member.kidId || member.familyId || member.id;
  const name = formatMemberThreadName(member.parentName || '', member.name || '', 'Family');
  return {
    id: `app:${threadKey}`,
    name,
    initials: initials(name),
    phone: member.phone ?? '',
    locationLabel: locationName,
    stage: 'Member',
    atLabel: nowLabel,
    lastAtMs: Date.now(),
    channel: 'App',
    unreplied: false,
    isNewLead: false,
    revision: 0,
    familyId: member.familyId ?? (member.contactKind === 'lead' ? null : member.id),
    kidId: member.kidId || null,
    messages: [],
  };
}
