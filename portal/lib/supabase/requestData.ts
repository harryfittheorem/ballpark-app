import { cache } from 'react';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getTenantName } from '@/lib/supabase/ownerQueries';

/** One tenant-name lookup per server request (owner layout and dashboards share it). */
export const getRequestTenantName = cache((tenantId: string) => getTenantName(createServiceClient(), tenantId));
