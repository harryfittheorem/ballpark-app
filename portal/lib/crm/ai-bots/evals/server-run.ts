import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { createClaudeCaller, type ClaudeLogEvent } from '../claude-client';
import { createAiBotsAnthropicClient } from '../env';
import { parseBotSettings } from '../settings';
import { loadModelCatalog, SupabaseSpendGuard, SupabaseUsageLedger } from '../store';
import { locationInfo } from '../manager';
import { runEval, type EvalArm } from './runner';

/**
 * Runs one queued eval run to completion (called after the start request has
 * returned). The run row is claimed with a compare-and-set, so a run executes
 * at most once. Every model call carries the run id, so the database spend
 * cap for the run ($2, created with it) blocks any call that could exceed it.
 */

function logEvent(event: ClaudeLogEvent): void {
  console.info(JSON.stringify({ scope: 'ai-bots-eval', ...event }));
}

const round = (usd: number) => Math.round(usd * 1e8) / 1e8;

export async function executeEvalRun(runId: string, db: SupabaseClient = createServiceClient()): Promise<void> {
  const { data: run, error } = await db.from('crm_ai_eval_runs')
    .update({ status: 'running', started_at: new Date().toISOString() })
    .eq('id', runId).eq('status', 'queued')
    .select('id, tenant_id, location_id, bot_id, bot_version_id, content_hash, arms, scenario_keys')
    .maybeSingle();
  if (error || !run) return; // already claimed, finished or gone

  const fail = async (message: string) => {
    await db.from('crm_ai_eval_runs').update({ status: 'error', error: message, finished_at: new Date().toISOString(), gate_passed: false })
      .eq('id', runId).is('finished_at', null);
  };

  try {
    const [{ data: version, error: versionError }, catalog, location] = await Promise.all([
      db.from('crm_ai_bot_versions').select('settings').eq('id', run.bot_version_id).single(),
      loadModelCatalog(db),
      locationInfo(run.location_id, db),
    ]);
    if (versionError || !version) throw new Error('version');
    const settings = parseBotSettings(version.settings);
    const callClaude = createClaudeCaller({
      client: createAiBotsAnthropicClient(), catalog, ledger: new SupabaseUsageLedger(db), spend: new SupabaseSpendGuard(db), log: logEvent,
    });
    const outcome = await runEval(
      { settings, arms: run.arms as EvalArm[], scenarioKeys: run.scenario_keys as string[] },
      {
        callClaude, catalog, evalRunId: run.id, tenantId: run.tenant_id, locationId: run.location_id, botId: run.bot_id,
        botVersionId: run.bot_version_id, timezone: location.timezone, locationName: location.name,
        onProgress: async (results, spent) => {
          await db.from('crm_ai_eval_runs').update({ results, spent_usd: round(spent) }).eq('id', runId).is('finished_at', null);
        },
      },
    );
    const status = outcome.stoppedAtCap ? 'stopped' : outcome.gatePassed ? 'passed' : 'failed';
    await db.from('crm_ai_eval_runs').update({
      status, gate_passed: outcome.gatePassed, results: outcome.results, spent_usd: round(outcome.spentUsd),
      finished_at: new Date().toISOString(), error: outcome.stoppedAtCap ? 'Stopped at the $2.00 limit for this check.' : null,
    }).eq('id', runId).is('finished_at', null);
  } catch {
    await fail('The check could not finish. Try again shortly.');
  }
}
