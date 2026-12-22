'use server';

import { ownerAction } from '@/lib/owner/scope';
import { schedulingActor } from '@/lib/scheduling';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getOwnerMembers } from '@/lib/supabase/ownerQueries';
import { requireOwnerContext } from '@/lib/ownerAccess';

export interface FollowUpRow {
  id: string;
  kidId: string;
  name: string;
  parent: string;
  phone: string | null;
  email: string;
  days: number | null;
}

/** Owner-only, same list the Evaluations page already shows. Admins are not granted it. */
export const fetchFollowUps = ownerAction({}, async function fetchFollowUps(): Promise<{ allowed: boolean; rows: FollowUpRow[] }> {
  const actor = await schedulingActor();
  if (actor.role !== 'owner' && actor.role !== 'super_admin') return { allowed: false, rows: [] };
  const { tenantId } = await requireOwnerContext();
  const members = await getOwnerMembers(createServiceClient(), tenantId);
  return {
    allowed: true,
    rows: members.filter(member => member.noReeval === true && member.status !== 'cancelled').map(member => ({
      id: member.id,
      kidId: member.kidId,
      name: member.name,
      parent: member.parent,
      phone: member.parentPhone,
      email: member.parentEmail,
      days: member.daysSinceReeval ?? null,
    })),
  };
});
