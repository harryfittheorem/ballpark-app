import type { ModelCatalog } from '../catalog';
import { estimateTokens } from '../diff';
import { buildSystemBlocks } from '../prompt';
import type { BotSettings } from '../settings';
import { enabledTools, toolParams } from '../tools/registry';
import { armSettings, type EvalArm } from './runner';
import { scenarioByKey } from './scenarios';

/**
 * Planning estimate for an eval run, shown before it starts. It is not the
 * cap: the hard $2 limit is enforced per call by worst-case spend reservations
 * (crm_ai_reserve_spend). A run whose estimate is above the cap is refused,
 * so it needs the account owner's approval (approved policy: ask first).
 */

export const EVAL_CAP_USD = 2;
/** History and per-message context added to every call. */
const CONTEXT_TOKENS = 600;
/** Thinking plus reply per call, at most the reply budget. */
const OUTPUT_TOKENS = 1_000;
/** Retries, tool loops that run long, longer histories. */
const SAFETY_FACTOR = 1.5;

export interface EvalEstimate {
  perArm: { label: string; model: string; calls: number; usd: number }[];
  totalUsd: number;
  capUsd: number;
  overCap: boolean;
}

export function estimateEval(settings: BotSettings, arms: readonly EvalArm[], scenarioKeys: readonly string[], catalog: ModelCatalog, locationName: string): EvalEstimate {
  const perArm = arms.map((arm) => {
    const s = armSettings(settings, arm);
    const tools = enabledTools(s);
    const system = buildSystemBlocks(s, tools, locationName).map((b) => b.text).join('\n');
    const promptTokens = estimateTokens(system) + estimateTokens(JSON.stringify(toolParams(tools))) + CONTEXT_TOKENS;
    const outputTokens = Math.min(OUTPUT_TOKENS, s.max_reply_tokens);
    const calls = scenarioKeys.reduce((sum, key) => {
      const scenario = scenarioByKey(key);
      return sum + (scenario && !scenario.skipReason(s) ? scenario.expectedCalls : 0);
    }, 0);
    // Calls the router is expected to send to the stronger model are priced at its rates.
    const strong = s.routing.mode === 'rules' ? Math.min(calls, scenarioKeys.reduce((sum, key) => {
      const scenario = scenarioByKey(key);
      return sum + (scenario && !scenario.skipReason(s) ? scenario.strongCalls?.(s) ?? 0 : 0);
    }, 0)) : 0;
    const perCall = (model: string) => {
      const rates = catalog.get(model).prices.base;
      return (promptTokens * rates.input + outputTokens * rates.output) / 1_000_000;
    };
    const usd = perCall(arm.model) * (calls - strong) + perCall(s.escalation_model) * strong;
    return { label: arm.label, model: arm.model, calls, usd: Math.ceil(usd * SAFETY_FACTOR * 10_000) / 10_000 };
  });
  const totalUsd = Math.ceil(perArm.reduce((sum, a) => sum + a.usd, 0) * 10_000) / 10_000;
  return { perArm, totalUsd, capUsd: EVAL_CAP_USD, overCap: totalUsd > EVAL_CAP_USD };
}
