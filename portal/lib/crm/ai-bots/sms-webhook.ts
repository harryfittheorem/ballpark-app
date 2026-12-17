import 'server-only';
import { after } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { acceptInbound, processEvent } from './pipeline';
import { aiBotsEnabled, createAcceptDeps, createServerPipeline } from './server';
import { forwardInboundSms, type ForwardResult } from './sms-inbound';

/**
 * Entry point from the Twilio webhook (lib/crm/messaging-callback.ts) for an
 * inbound text the CRM has already stored. Never throws; see sms-inbound.ts.
 * The text is stored for the bot straight away (no model key needed) and
 * processed after Twilio has had its answer; the sweeper finishes anything
 * that does not run.
 */
export async function forwardSmsToAiBot(locationId: string, providerId: string): Promise<ForwardResult> {
  if (!aiBotsEnabled()) return 'skipped:ai_bots_off';
  try {
    const db = createServiceClient();
    const acceptDeps = createAcceptDeps();
    return await forwardInboundSms({
      rpc: async (fn, args) => {
        const { data, error } = await db.rpc(fn, args);
        return { data, error };
      },
      accept: (message) => acceptInbound(acceptDeps, message),
      schedule: (eventId) => after(async () => {
        try {
          await processEvent(await createServerPipeline(), eventId);
        } catch {
          console.info(JSON.stringify({ scope: 'ai-bots', event: 'process_failed_left_for_sweeper', eventId }));
        }
      }),
      log: (event) => console.info(JSON.stringify(event)),
    }, { locationId, providerId });
  } catch {
    return 'error';
  }
}
