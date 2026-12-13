import { checklistDb, type ChecklistActor } from './access';
import type { ChecklistDb } from './db';
import { text } from './db';
import { effectiveRules, localClock, type EffectiveRule, type Priority, type SourceKey } from './logic';
import { itemLinks, type ChecklistLink } from './links';
import { loadItems, loadStoredRules, runForDate, type LocationTarget } from './queries';

export interface ChecklistItemView {
  id: string;
  sourceKey: SourceKey | string;
  section: string;
  priority: Priority | string;
  title: string;
  detail: string | null;
  completed: boolean;
  completedAt: string | null;
  kidId: string | null;
  membershipId: string | null;
  bookingId: string | null;
  paymentEventId: string | null;
  links: ChecklistLink[];
}

export interface ChecklistSectionView {
  section: string;
  items: ChecklistItemView[];
}

export interface ChecklistView {
  locationId: string;
  locationName: string;
  timezone: string;
  date: string;
  generatedAt: string | null;
  pending: boolean;
  progress: { done: number; total: number; mustDoDone: number; mustDoTotal: number };
  sections: ChecklistSectionView[];
  rules: EffectiveRule[];
  canEdit: boolean;
}

export async function readChecklist(actor: ChecklistActor, location: LocationTarget, db: ChecklistDb = checklistDb(), now = new Date()): Promise<ChecklistView> {
  const clock = localClock(now, location.timezone);
  const stored = actor.tenantId ? await loadStoredRules(db, location.id, actor.tenantId) : [];
  const rules = effectiveRules(stored, location.id);
  const run = await runForDate(db, location.id, clock.date);
  const raw = run ? await loadItems(db, String(run.id)) : [];
  const items = raw.map(row => presentItem(actor.role, row)).sort((a, b) => Number(a.completed) - Number(b.completed));
  const sections: ChecklistSectionView[] = [];
  for (const item of items) {
    const section = sections.find(group => group.section === item.section);
    if (section) section.items.push(item);
    else sections.push({ section: item.section, items: [item] });
  }
  const must = items.filter(item => item.priority === 'must_do');
  return {
    locationId: location.id,
    locationName: location.name,
    timezone: location.timezone,
    date: clock.date,
    generatedAt: text(run?.generated_at),
    pending: !run,
    progress: {
      done: items.filter(item => item.completed).length,
      total: items.length,
      mustDoDone: must.filter(item => item.completed).length,
      mustDoTotal: must.length,
    },
    sections,
    rules,
    canEdit: actor.role === 'owner' || actor.role === 'admin',
  };
}

function presentItem(role: ChecklistActor['role'], row: Record<string, unknown>): ChecklistItemView {
  const kidId = text(row.kid_id);
  const membershipId = text(row.membership_id);
  const sourceKey = String(row.source_key);
  return {
    id: String(row.id),
    sourceKey,
    section: String(row.section),
    priority: String(row.priority),
    title: String(row.title),
    detail: text(row.detail),
    completed: typeof row.completed_at === 'string',
    completedAt: text(row.completed_at),
    kidId,
    membershipId,
    bookingId: text(row.booking_id),
    paymentEventId: text(row.payment_event_id),
    links: itemLinks(role, { sourceKey, kidId, membershipId }),
  };
}
