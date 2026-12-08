import type { CRMContext } from './http';
import { assertUUID, literal, localSQL } from './local';
import type { ReviewRequestRecord, ReviewRequestSettings, ReviewsPage } from './reviews-types';

export type ReviewDocument = {
  state?: string; grant?: string; mapping?: { account: string; location: string };
  oauth?: { hash: string; actor: string; session: string; verifier: string; redirect: string; expires: string };
  temporary?: string; temporary_expires?: string;
  last_successful_sync?: string; next_refresh_at?: string; failures?: number; error?: string;
  operation?: { id: string; reviewId: string; kind: 'put' | 'delete'; expected: string; baseline: string;
    status: 'attempting' | 'unknown' | 'confirmed' | 'conflict'; expires: string };
  last_provider_call?: string;
  receipts?: { id: string; expires: string }[];
  request_settings?: ReviewRequestSettings;
  request_log?: ReviewRequestRecord[];
};
export type ReviewTemporary = {
  pages: Record<string, { data: ReviewsPage; observed: string; expires: string; token: string }>;
  accounts?: { name: string; accountName?: string }[]; accounts_next?: string;
  locations?: { name: string; title?: string }[]; locations_next?: string; account?: string;
  inventory_expires?: string;
};
export type ReviewStored = { revision: number; document: ReviewDocument };
export type ReviewStore = (ctx: CRMContext, location: string, action: 'read' | 'acquire' | 'save' | 'release', lease?: string, doc?: ReviewDocument) => Promise<ReviewStored | null>;
export const reviewStore: ReviewStore = async (ctx, location, action, lease, doc) => {
  const args = { p_action: action, p_location: assertUUID(location), p_tenant: assertUUID(ctx.tenantId), p_lease: lease || null, p_doc: doc || null };
  try {
    if (ctx.preview) return await localSQL(`SELECT crm_reviews_store(${literal(action)}#>>'{}','${args.p_location}',
      '${args.p_tenant}',${lease ? `'${assertUUID(lease)}'` : 'NULL'},${doc ? literal(doc) : 'NULL'});`);
    const { createServiceClient } = await import('../supabase/serviceClient');
    const { data, error } = await createServiceClient().rpc('crm_reviews_store', args);
    if (error) throw new Error();
    return data;
  } catch {
    // No raw SQL, ciphertext, grants or provider content in errors or logs.
    throw new Error('Reviews storage is not ready, busy, or changed in another session. Refresh before continuing.');
  }
};
