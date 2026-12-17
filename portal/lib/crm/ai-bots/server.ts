import 'server-only';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { TestChannel } from './channels/test-channel';
import { createClaudeCaller, type ClaudeLogEvent } from './claude-client';
import { SupabaseEngineStore, SupabaseMockCalendar } from './engine-store-supabase';
import { aiBotsAnthropicConfigured, createAiBotsAnthropicClient } from './env';
import type { PipelineDeps, PipelineLogEvent } from './pipeline';
import { loadModelCatalog, SupabaseSpendGuard, SupabaseUsageLedger } from './store';

/**
 * Server wiring for the AI Bots pipeline. Off unless AI_BOTS_ENABLED=true,
 * which also needs the pending crm_ai_* schema applied (not yet approved).
 * Phase 2 has the test channel only; no real messages are sent anywhere.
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
    channels: { test: new TestChannel() },
    callClaude,
    calendar: new SupabaseMockCalendar(db),
    log: logEvent,
  };
}
