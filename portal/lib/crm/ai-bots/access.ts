/**
 * Who may do what in the AI Bots tab (approved in Phase 0):
 * - owners and location admins edit, run checks, publish and roll back;
 * - other CRM staff can view bots and use the Test chat.
 * Location access itself comes from crmContext (owners: every location in the
 * tenant; admins and staff: their explicit location grants).
 */

export type BotPermission = 'view' | 'test' | 'edit';

const EDIT_ROLES: ReadonlySet<string> = new Set(['owner', 'super_admin', 'admin']);
const VIEW_ROLES: ReadonlySet<string> = new Set(['owner', 'super_admin', 'admin', 'coach']);

export function canEditBots(role: string): boolean {
  return EDIT_ROLES.has(role);
}

export function botPermission(role: string, permission: BotPermission): boolean {
  if (permission === 'edit') return canEditBots(role);
  return VIEW_ROLES.has(role);
}
