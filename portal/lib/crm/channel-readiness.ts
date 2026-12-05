import { vaultReady } from './credentialVault';
import type { CRMContext } from './http';

export type ChannelReadiness = {
  ready: boolean;
  encryption: boolean;
  database: boolean;
  oauth: boolean;
  blockers: string[];
};
export async function channelReadiness(ctx: CRMContext, channel: 'twilio' | 'gmail'): Promise<ChannelReadiness> {
  const encryption = await vaultReady(ctx.preview);
  let database = ctx.preview;
  if (!ctx.preview) {
    try {
      const { createServiceClient } = await import('../supabase/serviceClient');
      const result = await createServiceClient().rpc('crm_channel_release_readiness');
      database = !result.error && result.data?.[channel] === true;
    } catch { database = false; }
  }
  // Local configuration can establish registration intent, not Google's actual
  // callback acceptance, publishing status or an individual mailbox's consent.
  const oauth = channel !== 'gmail' || Boolean(
    process.env.CRM_GOOGLE_CLIENT_ID && process.env.CRM_GOOGLE_CLIENT_SECRET &&
    process.env.CRM_GOOGLE_PROJECT_NUMBER &&
    process.env.CRM_GOOGLE_CLIENT_ID.startsWith(process.env.CRM_GOOGLE_PROJECT_NUMBER + '-') &&
    (ctx.preview || process.env.CRM_GOOGLE_NORMAL_CALLBACK_APPROVED === 'true'));
  const blockers = [
    ...(!encryption ? ['Clubhouse credential protection is not provisioned. Engineering must recover or provision the platform key before credentials can be entered. Existing protected credentials must not be reset.'] : []),
    ...(!database ? ['Clubhouse channel database setup is missing or could not be verified. Engineering must release the connection locks and secure channel storage; provider credentials have not been checked.'] : []),
    ...(!oauth ? ['The Google application and callback for regular locations have not been confirmed. Engineering must verify registration before Google sign-in can start.'] : []),
  ];
  return { ready: encryption && database && oauth, encryption, database, oauth, blockers };
}
