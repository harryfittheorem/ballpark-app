import type { InboundMessage } from './channels/types';
import type { SmsRpc } from './channels/sms-twilio';

/**
 * Hand a text that the CRM has already stored (crm_messaging_receive) to the
 * location's AI bot (Phase 6). Called from the Twilio webhook after its own
 * work is done, and only when AI_BOTS_ENABLED is on.
 *
 * It never throws and never takes longer than its time limit: the webhook
 * answers Twilio exactly as it does today whatever happens here. Anything
 * lost is limited to the bot's copy; the CRM keeps the text either way.
 *
 * crm_ai_sms_inbound skips the text (nothing stored for the bot) unless the
 * location has a bot that is on with real texts and the contact is Enabled.
 */

export const FORWARD_TIMEOUT_MS = 5_000;

export interface ForwardDeps {
  rpc: SmsRpc;
  /** Store the inbound event (acceptInbound); provider resends come back as duplicates. */
  accept(message: InboundMessage): Promise<{ eventId: string; duplicate: boolean }>;
  /** Process after the response has gone (Next's after()); the sweeper is the backstop. */
  schedule(eventId: string): void;
  timeoutMs?: number;
  /** IDs and outcomes only. */
  log?: (event: { scope: 'ai-bots-sms-inbound'; outcome: string }) => void;
}

export type ForwardResult = 'forwarded' | 'duplicate' | `skipped:${string}` | 'error' | 'timeout';

interface Found { conversation_id?: unknown; body?: unknown; received_at?: unknown; skipped?: unknown }

async function forward(deps: ForwardDeps, input: { locationId: string; providerId: string }): Promise<ForwardResult> {
  const found = await deps.rpc('crm_ai_sms_inbound', { p_location: input.locationId, p_provider_id: input.providerId });
  if (found.error || !found.data) return 'error';
  const row = found.data as Found;
  if (typeof row.skipped === 'string') return `skipped:${row.skipped}`;
  if (typeof row.conversation_id !== 'string' || typeof row.body !== 'string') return 'error';
  const receivedAt = typeof row.received_at === 'string' ? new Date(row.received_at) : new Date();
  const accepted = await deps.accept({
    conversationId: row.conversation_id, externalId: input.providerId, text: row.body,
    receivedAt: Number.isNaN(receivedAt.getTime()) ? new Date() : receivedAt,
  });
  if (accepted.duplicate) return 'duplicate';
  deps.schedule(accepted.eventId);
  return 'forwarded';
}

export async function forwardInboundSms(deps: ForwardDeps, input: { locationId: string; providerId: string }): Promise<ForwardResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ForwardResult>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), deps.timeoutMs ?? FORWARD_TIMEOUT_MS);
  });
  let result: ForwardResult;
  try {
    result = await Promise.race([forward(deps, input).catch((): ForwardResult => 'error'), timeout]);
  } catch {
    result = 'error';
  } finally {
    if (timer) clearTimeout(timer);
  }
  try {
    deps.log?.({ scope: 'ai-bots-sms-inbound', outcome: result });
  } catch {
    // Logging must not fail the webhook either.
  }
  return result;
}
