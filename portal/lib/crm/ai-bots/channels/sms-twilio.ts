import type { ConversationRow } from '../engine-store';
import type { ChannelAdapter, ReconcileResult, SendResult } from './types';

/**
 * Real text messages through the location's own Twilio number (Phase 6).
 *
 * Every send goes through the CRM's existing messaging records, so delivery
 * updates, the parent's next reply and the inbox timeline work exactly as for
 * staff texts:
 *   crm_ai_sms_begin   one lock: the location's texting is live, the existing
 *                      send policy (STOP, uncertain sends, phone), the bot is on
 *                      with real texts, the reply answers a text from the last
 *                      24 hours, the bot has a spending limit. Writes the
 *                      outbound record ("attempting"), keyed by the delivery.
 *   Twilio             one POST, status callback to the existing webhook.
 *   crm_ai_sms_finish  accepted / failed / unknown; Twilio error 21610 (the
 *                      number has unsubscribed) puts the contact on DND.
 *
 * A reply is never sent twice. One record per delivery: an unclear outcome
 * is checked against Twilio's message list, never resent. An unclear send
 * blocks every text at the location (existing policy), so one that Twilio
 * still does not list after RECONCILE_GIVE_UP_MS is closed as not sent.
 *
 * No phone numbers or message text are logged.
 */

export const TWILIO_UNSUBSCRIBED = '21610';
export const RECONCILE_GIVE_UP_MS = 10 * 60_000;
const SEND_TIMEOUT_MS = 15_000;
const SID = /^(?:SM|MM)[a-f0-9]{32}$/i;

export interface TwilioCredential { account: string; token: string }
export type SmsRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;

export interface TwilioSmsDeps {
  rpc: SmsRpc;
  credential(locationId: string, tenantId: string): Promise<TwilioCredential>;
  fetch: typeof fetch;
  now?: () => Date;
  log?: (event: Record<string, unknown>) => void;
}

type Begin =
  | { ok: true; attempt_id: string; sender: string; endpoint: string; body: string; callback_url: string }
  | { ok: false; existing: 'accepted'; provider_id: string | null }
  | { ok: false; existing: 'in_flight' }
  | { ok: false; reason: string; retryable: boolean };

interface Attempt {
  found: boolean;
  status?: string;
  attempt_id?: string;
  sender?: string;
  endpoint?: string;
  body?: string;
  attempted_at?: string | null;
  provider_id?: string | null;
}

const auth = (c: TwilioCredential) => 'Basic ' + Buffer.from(`${c.account}:${c.token}`).toString('base64');
const messagesUrl = (c: TwilioCredential) => `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(c.account)}/Messages.json`;

export class TwilioSmsChannel implements ChannelAdapter {
  readonly channel = 'sms' as const;

  constructor(private readonly deps: TwilioSmsDeps) {}

  private now() {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private log(event: Record<string, unknown>) {
    this.deps.log?.({ scope: 'ai-bots-sms', ...event });
  }

  private async finish(key: string, status: 'accepted' | 'failed' | 'unknown', providerId: string | null, errorCode: string | null) {
    const { error } = await this.deps.rpc('crm_ai_sms_finish', { p_key: key, p_status: status, p_provider_id: providerId, p_error_code: errorCode });
    // Left "attempting": the sweeper reconciles it with Twilio.
    if (error) this.log({ event: 'finish_failed', status });
  }

  async send(input: { conversation: ConversationRow; idempotencyKey: string; text: string }): Promise<SendResult> {
    const key = input.idempotencyKey;
    const begun = await this.deps.rpc('crm_ai_sms_begin', { p_key: key });
    if (begun.error || !begun.data) return { status: 'failed', retryable: true, reason: 'begin_unavailable' };
    const b = begun.data as Begin;
    if (!b.ok) {
      if ('existing' in b) {
        return b.existing === 'accepted' && b.provider_id
          ? { status: 'accepted', providerRef: b.provider_id }
          : { status: 'unknown', reason: 'in_flight' };
      }
      return { status: 'failed', retryable: b.retryable, reason: b.reason };
    }

    let credential: TwilioCredential;
    try {
      credential = await this.deps.credential(input.conversation.locationId, input.conversation.tenantId);
    } catch {
      await this.finish(key, 'failed', null, 'no_credential');
      return { status: 'failed', retryable: false, reason: 'sms_connection_unavailable' };
    }

    const callback = new URL(b.callback_url);
    callback.searchParams.set('attempt_id', b.attempt_id);
    let response: Response;
    try {
      response = await this.deps.fetch(messagesUrl(credential), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        headers: { Authorization: auth(credential), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ From: b.sender, To: b.endpoint, Body: b.body, StatusCallback: callback.toString() }),
      });
    } catch {
      await this.finish(key, 'unknown', null, null);
      return { status: 'unknown', reason: 'twilio_no_response' };
    }

    if (!response.ok) {
      if (response.status >= 500) {
        await this.finish(key, 'unknown', null, null);
        return { status: 'unknown', reason: `twilio_${response.status}` };
      }
      const problem = await response.json().catch(() => null) as { code?: unknown } | null;
      const code = problem && (typeof problem.code === 'number' || typeof problem.code === 'string') ? String(problem.code) : String(response.status);
      await this.finish(key, 'failed', null, code);
      return { status: 'failed', retryable: false, reason: code === TWILIO_UNSUBSCRIBED ? 'recipient_unsubscribed' : `twilio_${code}` };
    }

    const sent = await response.json().catch(() => null) as { sid?: unknown; account_sid?: unknown; to?: unknown; from?: unknown } | null;
    const sid = typeof sent?.sid === 'string' ? sent.sid : '';
    if (!sent || sent.account_sid !== credential.account || !SID.test(sid) || sent.to !== b.endpoint || sent.from !== b.sender) {
      await this.finish(key, 'unknown', null, null);
      return { status: 'unknown', reason: 'twilio_unexpected_response' };
    }
    await this.finish(key, 'accepted', sid, null);
    return { status: 'accepted', providerRef: sid };
  }

  async reconcile(input: { conversation: ConversationRow; idempotencyKey: string }): Promise<ReconcileResult> {
    const key = input.idempotencyKey;
    const read = await this.deps.rpc('crm_ai_sms_attempt', { p_key: key });
    if (read.error || !read.data) return 'unknown';
    const a = read.data as Attempt;
    if (!a.found) return 'not_sent';
    if (a.status === 'accepted' || a.status === 'delivered') return 'accepted';
    if (a.status === 'failed') return 'not_sent';
    if (!a.sender || !a.endpoint || !a.body || !a.attempted_at) return 'unknown';

    const attemptedAt = new Date(a.attempted_at);
    let credential: TwilioCredential;
    try {
      credential = await this.deps.credential(input.conversation.locationId, input.conversation.tenantId);
    } catch {
      return 'unknown';
    }
    const url = new URL(messagesUrl(credential));
    url.searchParams.set('To', a.endpoint);
    url.searchParams.set('From', a.sender);
    url.searchParams.set('DateSent>', new Date(attemptedAt.getTime() - 86_400_000).toISOString().slice(0, 10));
    url.searchParams.set('PageSize', '50');
    let listed: { sid?: unknown; body?: unknown; date_created?: unknown }[];
    try {
      const response = await this.deps.fetch(url, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(SEND_TIMEOUT_MS), headers: { Authorization: auth(credential) },
      });
      if (!response.ok) return 'unknown';
      const page = await response.json() as { messages?: unknown };
      listed = Array.isArray(page.messages) ? page.messages : [];
    } catch {
      return 'unknown';
    }
    const match = listed.find((m) => typeof m.sid === 'string' && SID.test(m.sid) && m.body === a.body
      && typeof m.date_created === 'string' && new Date(m.date_created).getTime() >= attemptedAt.getTime() - 60_000);
    if (match) {
      await this.finish(key, 'accepted', match.sid as string, null);
      return 'accepted';
    }
    if (this.now().getTime() - attemptedAt.getTime() < RECONCILE_GIVE_UP_MS) return 'unknown';
    // Twilio has no record of it: it was never sent. Close it so other texts at the location can go.
    await this.finish(key, 'failed', null, 'unconfirmed_not_found');
    this.log({ event: 'unconfirmed_closed_as_not_sent' });
    return 'not_sent';
  }

  /** Opt-outs are per contact (CRM thread). */
  suppressionKey(conversation: ConversationRow): string {
    return `sms:${conversation.threadId ?? conversation.id}`;
  }
}
