import type { Channel } from '../checks';
import type { ConversationRow } from '../engine-store';

/**
 * Channel adapter interface. The engine never names a provider: it asks the
 * adapter for the conversation's channel. Recipients come only from the
 * conversation record, never from model output.
 */

export type SendResult =
  | { status: 'accepted'; providerRef: string }
  /** Definitely not sent; safe to try again later. */
  | { status: 'failed'; retryable: boolean; reason: string }
  /** May or may not have been sent (timeout after hand-off). Never resent blindly. */
  | { status: 'unknown'; reason: string };

export type ReconcileResult = 'accepted' | 'not_sent' | 'unknown';

export interface InboundMessage {
  /** Provider message ID; the dedupe key is `${channel}:${externalId}`. */
  externalId: string;
  conversationId: string;
  text: string;
  receivedAt: Date;
}

export interface ChannelAdapter {
  readonly channel: Channel;
  /** Webhook signature check. The test channel has no webhook. */
  verifyWebhook?(request: Request, rawBody: string): Promise<boolean>;
  send(input: { conversation: ConversationRow; idempotencyKey: string; text: string }): Promise<SendResult>;
  /** After a crash or timeout mid-send: did the provider take the message? */
  reconcile(input: { conversation: ConversationRow; idempotencyKey: string }): Promise<ReconcileResult>;
  /** Opt-out state is per contact; this names the contact. */
  suppressionKey(conversation: ConversationRow): string;
}
