'use server';

import { ownerAction } from '@/lib/owner/scope';
import { revalidatePath } from 'next/cache';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { CatalogError, changeCatalog } from '@/lib/tenantOfferings';

export const saveOffering = ownerAction({ tenantWide: true, soft: true }, async function saveOffering(form: FormData) {
  const { user, session } = await getRequestAuth();
  const tenantId = readTenantId(session);
  if (
    !user ||
    user.id !== session?.user.id ||
    !tenantId ||
    !['owner', 'admin'].includes(readAppRole(session))
  )
    return { error: 'Sign in as an owner or admin to manage enrollment offerings.' };
  try {
    const catalog = await changeCatalog(createServiceClient(), tenantId, form);
    revalidatePath('/admin/memberships/plans');
    return { catalog };
  } catch (error) {
    return {
      error:
        error instanceof CatalogError
          ? error.message
          : 'Could not save the offering. Reload and try again.',
    };
  }
});
