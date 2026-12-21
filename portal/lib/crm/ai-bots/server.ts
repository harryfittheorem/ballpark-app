import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { connectionCredential } from '@/lib/crm/connections';
import { buildEmailSender, resolveEmailBranding } from '@/lib/email';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { TwilioSmsChannel } from './channels/sms-twilio';
import { TestChannel } from './channels/test-channel';
import type { SendAlertEmail } from './spend-alert-email';
import { createClaudeCaller, type ClaudeLogEvent } from './claude-client';
import { SupabaseEngineStore, SupabaseMockCalendar } from './engine-store-supabase';
import { aiBotsAnthropicConfigured, createAiBotsAnthropicClient } from './env';
import type { AcceptDeps, PipelineDeps, PipelineLogEvent } from './pipeline';
import { loadModelCatalog, SupabaseSpendGuard, SupabaseUsageLedger } from './store';

/**
 * Server wiring for the AI Bots pipeline. Off unless AI_BOTS_ENABLED=true,
 * which also needs the pending crm_ai_* schema applied (not yet approved).
 * Channels: the test chat, and real texts through the location's own Twilio
 * number (Phase 6). A real text is only ever sent for a bot that is on with
 * its "real texts" switch on (checked again in crm_ai_sms_begin).
 */

export const AI_BOTS_ENABLED_ENV = 'AI_BOTS_ENABLED';

export function aiBotsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[AI_BOTS_ENABLED_ENV] === 'true';
}

export type AiBotsReadiness = { ok: true } | { ok: false; status: number; error: string };

export function aiBotsReadiness(): AiBotsReadiness {
  if (!aiBotsEnabled()) return { ok: false, status: 404, error: 'AI Bots is not switched on.' };
  if (!aiBotsAnthropicConfigured()) return { ok: false, status: 503, error: 'AI Bots needs its Anthropic key (AI_BOTS_ANTHROPIC_API_KEY) on the server.' };
  return { ok: true };
}

/** IDs and reasons only. */
function logEvent(event: PipelineLogEvent | ClaudeLogEvent): void {
  console.info(JSON.stringify({ scope: 'ai-bots', ...event }));
}

/** Real texts through the location's Twilio connection. */
export function createSmsChannel(db: SupabaseClient): TwilioSmsChannel {
  return new TwilioSmsChannel({
    rpc: async (fn, args) => {
      const { data, error } = await db.rpc(fn, args);
      return { data, error };
    },
    credential: async (locationId, tenantId) => {
      const c = await connectionCredential(locationId, tenantId, false);
      return { account: c.account, token: c.token };
    },
    fetch: (input, init) => fetch(input, init),
    log: (event) => console.info(JSON.stringify(event)),
  });
}

/**
 * Spend alert emails through Resend (RESEND_API_KEY, RESEND_FROM_EMAIL, as the
 * rest of the portal). null when Resend is not configured: alerts then stay
 * in the portal's Usage tab only. Nothing about the recipient is logged.
 */
export function createAlertEmailSender(env: NodeJS.ProcessEnv = process.env): SendAlertEmail | null {
  const key = env.RESEND_API_KEY;
  if (!key) return null;
  return async (email) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': email.idempotencyKey },
      body: JSON.stringify({ ...buildEmailSender({ businessName: 'AI Bots' }), to: email.to, subject: email.subject, text: email.text, html: email.html }),
    });
    return { ok: response.ok };
  };
}

/** Resolve the current HQ email theme and network logo for spend alert emails. */
export async function resolveAlertEmailBranding() {
  return resolveEmailBranding(createServiceClient(), { fallbackBusinessName: 'AI Bots' });
}

/** Enough to store an inbound text; needs no model key. */
export function createAcceptDeps(): AcceptDeps {
  const db = createServiceClient();
  return { store: new SupabaseEngineStore(db), channels: { test: new TestChannel(), sms: createSmsChannel(db) }, log: logEvent };
}

export async function createServerPipeline(): Promise<PipelineDeps> {
  const db = createServiceClient();
  const catalog = await loadModelCatalog(db);
  const callClaude = createClaudeCaller({
    client: createAiBotsAnthropicClient(),
    catalog,
    ledger: new SupabaseUsageLedger(db),
    spend: new SupabaseSpendGuard(db),
    log: logEvent,
  });
  return {
    store: new SupabaseEngineStore(db),
    channels: { test: new TestChannel(), sms: createSmsChannel(db) },
    callClaude,
    calendar: new SupabaseMockCalendar(db),
    log: logEvent,
  };
}
