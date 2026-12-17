import type { ConversationRow } from '../engine-store';
import type { ChannelAdapter, ReconcileResult, SendResult } from './types';

/**
 * The built-in test chat. Nothing leaves the app: "sending" means the reply is
 * added to the conversation transcript, which the pipeline does once per
 * delivery. Each test conversation is its own synthetic contact, so a STOP in
 * one test chat does not silence the tester's other chats.
 *
 * Tests can inject faults to exercise the delivery checkpoint.
 */

export interface TestChannelFaults {
  /** The next send reports "unknown" (a timeout after hand-off). */
  unknownOnce?: boolean;
  /** The next send fails before anything happens. */
  failOnce?: boolean;
}

export class TestChannel implements ChannelAdapter {
  readonly channel = 'test' as const;
  readonly sent: { conversationId: string; idempotencyKey: string; text: string }[] = [];

  constructor(private readonly faults: TestChannelFaults = {}) {}

  async send(input: { conversation: ConversationRow; idempotencyKey: string; text: string }): Promise<SendResult> {
    if (this.faults.failOnce) {
      this.faults.failOnce = false;
      return { status: 'failed', retryable: true, reason: 'test_fault' };
    }
    this.sent.push({ conversationId: input.conversation.id, idempotencyKey: input.idempotencyKey, text: input.text });
    if (this.faults.unknownOnce) {
      this.faults.unknownOnce = false;
      return { status: 'unknown', reason: 'test_timeout' };
    }
    return { status: 'accepted', providerRef: `test:${input.idempotencyKey}` };
  }

  async reconcile(input: { idempotencyKey: string }): Promise<ReconcileResult> {
    return this.sent.some((s) => s.idempotencyKey === input.idempotencyKey) ? 'accepted' : 'not_sent';
  }

  suppressionKey(conversation: ConversationRow): string {
    return `test:${conversation.id}`;
  }
}
