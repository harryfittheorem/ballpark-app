import { ChecklistAuthError, checklistDb, type ChecklistActor } from './access';
import type { ChecklistDb } from './db';
import { rowsOf, text } from './db';
import type { LocationTarget } from './queries';

export async function setChecklistItem(
  actor: ChecklistActor,
  location: LocationTarget,
  itemId: string,
  completed: boolean,
  db: ChecklistDb = checklistDb(),
) {
  const rows = rowsOf(await db.from('gm_checklist_items')
    .select('id, tenant_id, location_id, source_key, booking_id, title, completed_at')
    .eq('id', itemId)
    .limit(1), 'checklist item');
  const item = rows[0];
  if (!item || item.tenant_id !== location.tenantId || item.location_id !== location.id) {
    throw new ChecklistAuthError(404, 'That checklist item was not found.');
  }
  const now = new Date().toISOString();
  rowsOf(await db.from('gm_checklist_items').update({
    completed_at: completed ? now : null,
    completed_by: completed ? actor.userId : null,
  }).eq('id', itemId).eq('tenant_id', location.tenantId), 'update checklist item');

  if (item.source_key === 'appointments_to_confirm' && text(item.booking_id)) {
    rowsOf(await db.from('bookings').update({
      confirmed_with_family_at: completed ? now : null,
      confirmed_with_family_by: completed ? actor.userId : null,
    }).eq('id', item.booking_id).eq('tenant_id', location.tenantId).eq('location_id', location.id), 'confirm appointment');
  }
  return { id: itemId, title: String(item.title), completed };
}
