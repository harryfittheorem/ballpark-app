'use server';

import { activeOwnerScope } from '@/lib/owner/scopeStore';
import { ownerAction } from '@/lib/owner/scope';
import { requireSchedulingLocation, schedulingActor } from '@/lib/scheduling';
import { ANNOUNCEMENT_CATEGORIES } from '@/lib/announcementCategories';

export type AnnouncementCategory = 'announcement' | 'location_update' | 'news' | 'camp';

export type AnnouncementRow = {
  id: string;
  tenant_id: string;
  location_id: string | null;
  category: AnnouncementCategory;
  title: string;
  body: string;
  camp_event_id: string | null;
  is_pinned: boolean;
  is_published: boolean;
  published_at: string;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AnnouncementCampOption = {
  id: string;
  name: string;
  location_id: string;
  offering_category: string;
  status: string;
  sales_enabled: boolean;
  price_cents: number | null;
};

export type AnnouncementOptions = {
  locations: { id: string; name: string }[];
  camps: AnnouncementCampOption[];
  canManage: boolean;
};

export type SaveAnnouncementInput = {
  id: string | null;
  locationId: string | null;
  category: AnnouncementCategory;
  title: string;
  body: string;
  campEventId: string | null;
  isPinned: boolean;
  isPublished: boolean;
  expiresAt: string | null;
};

type ActionResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

export const getAnnouncementOptions = ownerAction({}, async function getAnnouncementOptions(): Promise<AnnouncementOptions> {
  const { client, tenantId, role } = await schedulingActor();
  const canManage = ['owner', 'admin', 'super_admin'].includes(role);

  const [{ data: locs, error: locErr }, { data: camps, error: campErr }] = await Promise.all([
    client
      .from('locations')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .order('name', { ascending: true }),
    client
      .from('camp_events')
      .select('id, name, location_id, offering_category, status, sales_enabled, price_cents')
      .eq('tenant_id', tenantId)
      .neq('status', 'archived')
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  if (locErr) throw new Error('Locations could not be loaded.');
  if (campErr) throw new Error('Camps could not be loaded.');

  return {
    locations: (locs ?? []) as { id: string; name: string }[],
    camps: (camps ?? []) as AnnouncementCampOption[],
    canManage,
  };
});

export const fetchAnnouncements = ownerAction({ args: ['location_id'] }, async function fetchAnnouncements(locationFilter: string = 'all'): Promise<AnnouncementRow[]> {
  const { client, tenantId } = await schedulingActor();
  let query = client
    .from('announcements')
    .select(
      'id, tenant_id, location_id, category, title, body, camp_event_id, is_pinned, is_published, published_at, expires_at, created_at, updated_at',
    )
    .eq('tenant_id', tenantId)
    .order('is_pinned', { ascending: false })
    .order('published_at', { ascending: false })
    .limit(150);

  if (locationFilter === 'tenant_wide') {
    query = query.is('location_id', null);
  } else if (locationFilter && locationFilter !== 'all') {
    await requireSchedulingLocation(locationFilter, true);
    query = query.or(`location_id.is.null,location_id.eq.${locationFilter}`);
  }

  const { data, error } = await query;
  if (error) throw new Error('Announcements could not be loaded.');
  return (data ?? []) as AnnouncementRow[];
});

export const saveAnnouncement = ownerAction({ ids: { id: 'announcement' }, soft: true }, async function saveAnnouncement(input: SaveAnnouncementInput): Promise<ActionResult<{ id: string }>> {
  try {
    const actor = input.locationId
      ? await requireSchedulingLocation(input.locationId)
      : await schedulingActor();

    if (!['owner', 'admin', 'super_admin'].includes(actor.role)) {
      return { ok: false, error: 'Only owners and location admins can publish announcements.' };
    }

    if (!input.locationId && activeOwnerScope()) {
      return { ok: false, error: 'Choose one of your locations. Only an owner with access to all locations can publish everywhere.' };
    }

    const title = input.title.trim();
    const body = input.body.trim();
    if (!title || title.length > 160) {
      return { ok: false, error: 'Title must be between 1 and 160 characters.' };
    }
    if (!body || body.length > 2000) {
      return { ok: false, error: 'Body must be between 1 and 2,000 characters.' };
    }
    if (!(ANNOUNCEMENT_CATEGORIES as readonly string[]).includes(input.category)) {
      return { ok: false, error: `Invalid announcement category "${String(input.category)}". Use one of: ${ANNOUNCEMENT_CATEGORIES.join(', ')}.` };
    }

    let expiresIso: string | null = null;
    if (input.expiresAt && input.expiresAt.trim()) {
      const parsed = Date.parse(input.expiresAt);
      if (!Number.isFinite(parsed)) {
        return { ok: false, error: 'Invalid expiration date.' };
      }
      expiresIso = new Date(parsed).toISOString();
    }

    const nowIso = new Date().toISOString();

    if (input.id) {
      const { data, error } = await actor.client
        .from('announcements')
        .update({
          location_id: input.locationId || null,
          category: input.category,
          title,
          body,
          camp_event_id: input.campEventId || null,
          is_pinned: input.isPinned,
          is_published: input.isPublished,
          expires_at: expiresIso,
          updated_by: actor.userId,
          updated_at: nowIso,
        })
        .eq('id', input.id)
        .eq('tenant_id', actor.tenantId)
        .select('id')
        .maybeSingle();

      if (error || !data) {
        return { ok: false, error: error?.message ?? 'Announcement could not be updated.' };
      }
      return { ok: true, data: { id: data.id as string } };
    }

    const { data, error } = await actor.client
      .from('announcements')
      .insert({
        tenant_id: actor.tenantId,
        location_id: input.locationId || null,
        category: input.category,
        title,
        body,
        camp_event_id: input.campEventId || null,
        is_pinned: input.isPinned,
        is_published: input.isPublished,
        published_at: nowIso,
        expires_at: expiresIso,
        created_by: actor.userId,
        updated_by: actor.userId,
      })
      .select('id')
      .single();

    if (error || !data) {
      return { ok: false, error: error?.message ?? 'Announcement could not be created.' };
    }
    return { ok: true, data: { id: data.id as string } };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Not authorized or could not save announcement.',
    };
  }
});

export const toggleAnnouncementPublished = ownerAction({ args: ['announcement_id'], soft: true }, async function toggleAnnouncementPublished(
  id: string,
  isPublished: boolean,
): Promise<ActionResult> {
  try {
    const actor = await schedulingActor();
    if (!['owner', 'admin', 'super_admin'].includes(actor.role)) {
      return { ok: false, error: 'Only owners and admins can change publication status.' };
    }
    const { error } = await actor.client
      .from('announcements')
      .update({
        is_published: isPublished,
        updated_by: actor.userId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('tenant_id', actor.tenantId);

    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not update publication status.' };
  }
});

export const deleteAnnouncement = ownerAction({ args: ['announcement_id'], soft: true }, async function deleteAnnouncement(id: string): Promise<ActionResult> {
  try {
    const actor = await schedulingActor();
    if (!['owner', 'admin', 'super_admin'].includes(actor.role)) {
      return { ok: false, error: 'Only owners and admins can delete announcements.' };
    }
    const { error } = await actor.client
      .from('announcements')
      .delete()
      .eq('id', id)
      .eq('tenant_id', actor.tenantId);

    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not delete announcement.' };
  }
});
