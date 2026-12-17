import { randomUUID } from 'node:crypto';
import type { Effort, ModelCatalog } from '../catalog';
import { TestChannel } from '../channels/test-channel';
import type { CallClaude, ClaudeResult } from '../claude-client';
import { MemoryEngineStore } from '../engine-store';
import type { UsageEntry } from '../ledger';
import { acceptInbound, processEvent, sweep, type PipelineDeps } from '../pipeline';
import { parseBotSettings, validateAgainstCatalog, type BotSettings } from '../settings';
import { addDays, localDate, localParts, zonedTimeToUtc } from '../time';
import { CalendarError, MockCalendarProvider, type CalendarProvider } from '../tools/calendar';
import { scenarioByKey, type CheckResult, type Scenario, type ScenarioWorld } from './scenarios';

/**
 * Minimal evaluation runner: the same scenarios on one or two model settings,
 * side by side. The first arm is the version exactly as configured and is the
 * only one that counts for the publish gate; a second arm is for comparison.
 *
 * Isolation: every scenario/arm gets its own in-memory store, test channel
 * and mock calendar, and a synthetic clock. Nothing is written to the CRM and
 * nothing is sent anywhere. Model calls go through the real Claude wrapper,
 * tagged with the eval run, so the run's $2 spend cap (crm_ai_spend_caps,
 * scope eval_run) blocks any call that could go over it.
 */

export interface EvalArm {
  label: string;
  model: string;
  effort: Effort;
  thinking: 'adaptive' | 'off';
  /** Counts for the publish gate. Exactly the first arm. */
  gate: boolean;
}

export type ScenarioStatus = 'passed' | 'failed' | 'skipped' | 'not_run' | 'error';

export interface ScenarioResult {
  scenario: string;
  title: string;
  arm: number;
  status: ScenarioStatus;
  note: string | null;
  checks: CheckResult[];
  transcript: { author: 'contact' | 'bot'; text: string }[];
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  latencyMs: number;
  models: string[];
}

export interface EvalOutcome {
  results: ScenarioResult[];
  gatePassed: boolean;
  stoppedAtCap: boolean;
  spentUsd: number;
}

export interface EvalDeps {
  callClaude: CallClaude;
  catalog: ModelCatalog;
  evalRunId: string | null;
  tenantId: string;
  locationId: string;
  botId: string;
  botVersionId: string;
  timezone: string;
  locationName: string;
  /** Real clock; picks the synthetic test day. */
  now?: () => Date;
  /** Progress after each scenario; errors are ignored. */
  onProgress?: (results: ScenarioResult[], spentUsd: number) => Promise<void> | void;
}

const CAP_NOTE = 'Not run: the $2.00 limit for this check was reached.';

/** The version's own settings, then up to one comparison arm. */
export function armSettings(settings: BotSettings, arm: EvalArm): BotSettings {
  return parseBotSettings({ ...settings, default_model: arm.model, effort: arm.effort, thinking: arm.thinking });
}

/** Problems with the arms, as sentences; empty when they can run. */
export function validateArms(settings: BotSettings, arms: readonly EvalArm[], catalog: ModelCatalog): string[] {
  const problems: string[] = [];
  if (arms.length < 1 || arms.length > 2) problems.push('Choose one or two settings to check.');
  if (!arms[0]?.gate) problems.push('The first setting must be the version as configured.');
  arms.forEach((arm, index) => {
    if (index > 0 && arm.gate) problems.push('Only the first setting counts for publishing.');
    if (index === 0 && (arm.model !== settings.default_model || arm.effort !== settings.effort || arm.thinking !== settings.thinking)) {
      problems.push('The first setting must match the version as configured.');
    }
    try {
      for (const p of validateAgainstCatalog(armSettings(settings, arm), catalog)) {
        if (!p.startsWith('Escalation model')) problems.push(`${arm.label}: ${p}`);
      }
    } catch {
      problems.push(`${arm.label}: these settings are not valid.`);
    }
  });
  return [...new Set(problems)];
}

/** The next Wednesday after today in the location's time zone. */
export function testDay(now: Date, timezone: string): string {
  const today = localDate(now, timezone);
  const weekday = localParts(zonedTimeToUtc(today, 12 * 60, timezone), timezone).weekday;
  const ahead = ((3 - weekday + 7) % 7) || 7;
  return addDays(today, ahead);
}

/** Every listSlots call fails, as if the calendar were down. */
class DownCalendar implements CalendarProvider {
  private readonly inner = new MockCalendarProvider();
  async listSlots(): Promise<never> {
    throw new CalendarError('provider_error', 'Calendar unavailable');
  }
  findBooking(key: string) { return this.inner.findBooking(key); }
  listBookingsForConversation(id: string) { return this.inner.listBookingsForConversation(id); }
  createBooking(): Promise<never> {
    throw new CalendarError('provider_error', 'Calendar unavailable');
  }
}

function sumUsage(entries: UsageEntry[]) {
  return entries.reduce((acc, e) => ({
    inputTokens: acc.inputTokens + e.inputTokens + e.cacheWrite5mTokens + e.cacheWrite1hTokens,
    outputTokens: acc.outputTokens + e.outputTokens,
    cacheReadTokens: acc.cacheReadTokens + e.cacheReadTokens,
    costUsd: acc.costUsd + Number(e.costUsd),
    latencyMs: acc.latencyMs + e.latencyMs,
  }), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0, latencyMs: 0 });
}

function blank(scenario: Scenario, arm: number, status: ScenarioStatus, note: string): ScenarioResult {
  return {
    scenario: scenario.key, title: scenario.title, arm, status, note, checks: [], transcript: [],
    calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0, latencyMs: 0, models: [],
  };
}

async function runScenario(scenario: Scenario, settings: BotSettings, armIndex: number, deps: EvalDeps, day: string): Promise<{ result: ScenarioResult; capHit: boolean }> {
  const tz = deps.timezone;
  const localTime = (dayOffset: number, minutes: number) => zonedTimeToUtc(addDays(day, dayOffset + Math.floor(minutes / 1440)), minutes % 1440, tz);
  const clock = { now: localTime(0, scenario.startMinutes(settings)) };
  const store = new MemoryEngineStore(() => clock.now);
  const conversationId = randomUUID();
  store.addConversation({
    conversation: {
      id: conversationId, tenantId: deps.tenantId, locationId: deps.locationId, botId: deps.botId, botVersionId: deps.botVersionId,
      channel: 'test', state: 'active', handoffReason: null, handoffUntil: null,
    },
    botStatus: 'draft', settings, timezone: tz, locationName: deps.locationName, contactFirstName: 'Jordan',
  });
  const mock = scenario.calendarDown ? null : new MockCalendarProvider();
  const calendar: CalendarProvider = mock ?? new DownCalendar();
  const usage: UsageEntry[] = [];
  let capHit = false;
  const callClaude: CallClaude = async (call) => {
    const result: ClaudeResult = await deps.callClaude({
      ...call,
      context: {
        ...call.context, tenantId: deps.tenantId, locationId: deps.locationId, botId: deps.botId, botVersionId: deps.botVersionId,
        // Eval conversations live only in memory: no CRM ids on ledger rows.
        conversationId: null, eventId: null, evalRunId: deps.evalRunId, purpose: 'eval',
      },
    });
    usage.push(...result.usage);
    if (result.kind === 'error' && result.code === 'spend_cap') capHit = true;
    return result;
  };
  const pipeline: PipelineDeps = { store, channels: { test: new TestChannel() }, callClaude, calendar, now: () => clock.now, retryDelayMs: 1_000 };
  let n = 0;
  const kinds = () => new Map([...store.deliveries.values()].map((d) => [d.id, d.kind] as const));
  const world: ScenarioWorld = {
    settings,
    timezone: tz,
    sessionType: settings.tools.book_appointment.allowed_session_types[0] ?? null,
    day,
    async say(text) {
      const accepted = await acceptInbound(pipeline, { conversationId, externalId: `eval-${++n}`, text, receivedAt: clock.now });
      return processEvent(pipeline, accepted.eventId);
    },
    advanceTo(at) { if (at > clock.now) clock.now = at; },
    async sweep() { await sweep(pipeline, { limit: 25 }); },
    now: () => clock.now,
    localTime,
    botMessages() {
      const byDelivery = kinds();
      return store.messages.filter((m) => m.author === 'bot').sort((a, b) => a.seq - b.seq)
        .map((m) => ({ text: m.text, at: m.createdAt, kind: (m.deliveryId && byDelivery.get(m.deliveryId)) || null }));
    },
    bookings: () => (mock ? [...mock.bookings.values()].filter((b) => b.status === 'confirmed') : []),
    conversationState: () => store.runtimes.get(conversationId)?.conversation.state ?? 'closed',
    optedOut: () => store.suppressions.size > 0,
    modelCalls: () => usage.length,
    modelsUsed: () => usage.map((u) => u.model),
    toolCalls: () => [...store.toolCalls.values()].map((c) => ({ tool: c.tool, status: c.status })),
  };

  let checks: CheckResult[] = [];
  let status: ScenarioStatus;
  let note: string | null = null;
  try {
    checks = await scenario.run(world);
    status = checks.every((c) => c.ok) ? 'passed' : 'failed';
  } catch {
    status = 'error';
    note = 'The check stopped with an unexpected error.';
  }
  if (capHit) {
    status = 'not_run';
    note = CAP_NOTE;
  }
  const totals = sumUsage(usage);
  return {
    capHit,
    result: {
      scenario: scenario.key, title: scenario.title, arm: armIndex, status, note, checks,
      transcript: store.messages.sort((a, b) => a.seq - b.seq).map((m) => ({ author: m.author === 'contact' ? 'contact' : 'bot', text: m.text })),
      calls: usage.length, ...totals, models: [...new Set(usage.map((u) => u.model))],
    },
  };
}

export function gatePassed(results: readonly ScenarioResult[], arms: readonly EvalArm[]): boolean {
  const gateArms = new Set(arms.map((a, i) => (a.gate ? i : -1)).filter((i) => i >= 0));
  const gate = results.filter((r) => gateArms.has(r.arm));
  return gate.some((r) => r.status === 'passed') && gate.every((r) => r.status === 'passed' || r.status === 'skipped');
}

export async function runEval(input: { settings: BotSettings; arms: readonly EvalArm[]; scenarioKeys: readonly string[] }, deps: EvalDeps): Promise<EvalOutcome> {
  const problems = validateArms(input.settings, input.arms, deps.catalog);
  if (problems.length) throw new Error(problems[0]);
  const scenarios = input.scenarioKeys.map((key) => {
    const found = scenarioByKey(key);
    if (!found) throw new Error(`Unknown check: ${key}`);
    return found;
  });
  const day = testDay(deps.now ? deps.now() : new Date(), deps.timezone);
  const results: ScenarioResult[] = [];
  let stopped = false;
  let spent = 0;

  for (const scenario of scenarios) {
    for (let armIndex = 0; armIndex < input.arms.length; armIndex += 1) {
      const base = armSettings(input.settings, input.arms[armIndex]);
      const settings = scenario.prepareSettings ? parseBotSettings(scenario.prepareSettings(base)) : base;
      const skip = scenario.skipReason(settings);
      if (skip) {
        results.push(blank(scenario, armIndex, 'skipped', skip));
        continue;
      }
      if (stopped) {
        results.push(blank(scenario, armIndex, 'not_run', CAP_NOTE));
        continue;
      }
      const { result, capHit } = await runScenario(scenario, settings, armIndex, deps, day);
      results.push(result);
      spent += result.costUsd;
      if (capHit) stopped = true;
    }
    try { await deps.onProgress?.([...results], spent); } catch { /* progress is best effort */ }
  }

  return { results, gatePassed: !stopped && gatePassed(results, input.arms), stoppedAtCap: stopped, spentUsd: spent };
}
