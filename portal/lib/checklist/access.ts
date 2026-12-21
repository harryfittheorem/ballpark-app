import {agentTarget} from '@/lib/agent/requestScope';
import { cookies } from 'next/headers';
import { getCoachCapabilities, readAppRole, readTenantId, type AppRole } from '@/lib/auth';
import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';
import { pickPortalLocation, PORTAL_LOCATION_COOKIE } from '@/lib/portalLocation';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { ChecklistDb } from './db';
import { rowsOf, text } from './db';
import type { LocationTarget } from './queries';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ChecklistAuthError extends Error {
  constructor(public status: 400 | 401 | 403 | 404, message: string) { super(message); }
}

export interface ChecklistActor {
  userId: string;
  role: 'owner' | 'admin' | 'coach' | 'hq';
  tenantId: string | null;
  isStaff: boolean;
}

export function checklistDb(): ChecklistDb {
  return createServiceClient() as unknown as ChecklistDb;
}

export function assertUuid(value: string, label: string): string {
  if (!UUID.test(value)) throw new ChecklistAuthError(400, `${label} is not a valid id.`);
  return value;
}

/** Owners and managers edit location rules. Front desk can view and check items. HQ edits defaults. */
export async function requireChecklistUser(
  permission: 'view' | 'check' | 'edit' | 'hq',
  req?: Request,
  lookup?: UserLookup,
): Promise<ChecklistActor> {
  if (req && req.headers.get('authorization') !== null) {
    const auth = await requireOwnerAdmin(req, lookup);
    if (!auth.ok) throw new ChecklistAuthError(auth.status, auth.error);
    if (permission === 'hq') throw new ChecklistAuthError(403, 'Only HQ can edit the network checklist defaults.');
    return { userId: auth.userId, role: auth.role, tenantId: auth.tenantId, isStaff: false };
  }
  const { client, user, session } = await getRequestAuth();
  if (!user) throw new ChecklistAuthError(401, 'Please sign in again.');
  let role: AppRole = readAppRole(session);
  const meta = user.app_metadata?.app_role;
  if (role === 'parent' && typeof meta === 'string' && ['owner', 'admin', 'coach', 'super_admin'].includes(meta)) role = meta as AppRole;

  const target=agentTarget(user.id);
  if(target&&permission!=='hq')return {role:target.role,userId:user.id,tenantId:target.tenantId,isStaff:target.isStaff};
  if (role === 'super_admin') {
    const { data } = await createServiceClient().from('super_admins').select('id').eq('user_id', user.id).maybeSingle();
    if (!data) throw new ChecklistAuthError(403, 'HQ access could not be verified.');
    if(target&&!target.network)throw new ChecklistAuthError(403,'No network access.');
    if (permission !== 'hq') throw new ChecklistAuthError(403, 'HQ edits the network checklist defaults.');
    return { userId: user.id, role: 'hq', tenantId: null, isStaff: false };
  }

  const tenantId = readTenantId(session);
  if ((role !== 'owner' && role !== 'admin' && role !== 'coach') || !tenantId) {
    throw new ChecklistAuthError(403, 'Checklist is available to location staff.');
  }
  const isStaff = role === 'coach' && (await getCoachCapabilities(client, user.id)).preset === 'staff';
  const frontDesk = role === 'owner' || role === 'admin' || isStaff;
  if ((permission === 'view' || permission === 'check') && !frontDesk) {
    throw new ChecklistAuthError(403, 'Your account can view the checklist only with front-desk access.');
  }
  if (permission === 'edit' && role !== 'owner' && role !== 'admin') {
    throw new ChecklistAuthError(403, 'Only a location owner or manager can edit checklist rules.');
  }
  if (permission === 'hq') throw new ChecklistAuthError(403, 'Only HQ can edit the network checklist defaults.');
  return { userId: user.id, role, tenantId, isStaff };
}

export async function allowedLocations(actor: ChecklistActor): Promise<LocationTarget[]> {
  if (!actor.tenantId) return [];
  const db = checklistDb();
  const locations = rowsOf(await db.from('locations')
    .select('id, tenant_id, name, timezone')
    .eq('tenant_id', actor.tenantId)
    .eq('is_active', true)
    .order('name')
    .limit(100), 'locations').map(mapLocation);
  const scoped=agentTarget(actor.userId);
  if(scoped)return locations.filter(l=>scoped.effectiveLocationIds.includes(l.id));
  if (actor.role === 'owner') return locations;
  const grants = rowsOf(await db.from('staff_locations')
    .select('location_id')
    .eq('user_id', actor.userId)
    .eq('tenant_id', actor.tenantId)
    .limit(100), 'staff locations');
  const allowed = new Set(grants.map(row => String(row.location_id)));
  return locations.filter(location => allowed.has(location.id));
}

export async function resolveLocation(actor: ChecklistActor, requested?: string | null): Promise<LocationTarget> {
  const locations = await allowedLocations(actor);
  if (!locations.length) throw new ChecklistAuthError(403, 'No location is assigned to this account.');
  if (requested) {
    const id = assertUuid(requested, 'locationId');
    const match = locations.find(location => location.id === id);
    if (!match) throw new ChecklistAuthError(403, 'That location is not assigned to this account.');
    return match;
  }
  const cookie = (await cookies()).get(PORTAL_LOCATION_COOKIE)?.value;
  const picked = pickPortalLocation(locations, cookie);
  const match = locations.find(location => location.id === picked);
  if (!match) throw new ChecklistAuthError(403, 'No location is assigned to this account.');
  return match;
}

export async function resolveHqLocation(locationId: string): Promise<LocationTarget> {
  const id = assertUuid(locationId, 'locationId');
  const row = rowsOf(await checklistDb().from('locations')
    .select('id, tenant_id, name, timezone, is_active')
    .eq('id', id)
    .limit(1), 'location')[0];
  if (!row || row.is_active === false) throw new ChecklistAuthError(404, 'That location was not found.');
  return mapLocation(row);
}

function mapLocation(row: Record<string, unknown>): LocationTarget {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    name: text(row.name) ?? 'Location',
    timezone: text(row.timezone) || 'America/Chicago',
  };
}
