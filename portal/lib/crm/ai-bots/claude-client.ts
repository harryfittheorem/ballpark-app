import Anthropic from '@anthropic-ai/sdk';
import { CatalogError, type CatalogModel, type ModelCatalog } from './catalog';
import { costOf, estimateMaxCost, normalizeUsage, requestBytes } from './cost';
import type { UsageContext, UsageEntry, UsageLedger, UsagePurpose } from './ledger';
import { buildRequestParams, RequestConfigError, type ModelRequest } from './request-params';
import type { SpendGuard } from './spend';

/**
 * The single wrapper every AI Bots model call goes through.
 *
 * - Builds parameters from catalog capabilities only.
 * - Reserves worst-case spend before every API send, settles after.
 * - Parses responses by block type; thinking blocks are kept for the tool loop
 *   but never read as the reply.
 * - max_tokens with no usable text: one retry with a higher limit.
 * - refusal: returned as its own outcome, with no text, never retried.
 * - Retries only errors where the API did no billable work (429, 529), once.
 *   Timeouts, dropped connections and 5xx are not retried here: the request
 *   may already have run and been billed. SDK retries are always off.
 * - Records every response's usage in the ledger. Logs carry IDs and numbers,
 *   never message text or keys.
 */

/** The part of the SDK client this wrapper uses; tests pass a fake. */
export interface MessagesClient {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming, options?: Anthropic.RequestOptions): Promise<Anthropic.Message>;
  };
}

export type ClaudeErrorCode =
  | 'config' | 'spend_cap' | 'authorization' | 'permission' | 'billing' | 'model_unavailable'
  | 'bad_request' | 'rate_limited' | 'overloaded' | 'timeout' | 'connection' | 'server' | 'aborted' | 'unknown';

export interface ClaudeLogEvent {
  event: 'claude_call' | 'claude_error' | 'max_tokens_retry' | 'refusal' | 'transient_retry' | 'ledger_write_failed' | 'spend_settle_failed' | 'spend_blocked' | 'spend_warning';
  model: string;
  purpose: UsagePurpose;
  attempt?: number;
  stopReason?: string | null;
  status?: number | null;
  code?: ClaudeErrorCode;
  category?: string | null;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: string;
  requestId?: string | null;
  conversationId?: string | null;
  detail?: string;
}

export interface ClaudeCallerDeps {
  client: MessagesClient;
  catalog: ModelCatalog;
  ledger: UsageLedger;
  spend: SpendGuard;
  log?: (event: ClaudeLogEvent) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Per-request timeout. Default 60 seconds. */
  timeoutMs?: number;
}

export interface ClaudeCall extends ModelRequest {
  model: string;
  context: UsageContext;
  /** max_tokens for the single retry when the first response ran out before any text. */
  retryMaxTokens?: number;
  signal?: AbortSignal;
}

interface Outcome {
  model: string;
  /** Ledger entries written (or attempted) for this call, in order. */
  usage: UsageEntry[];
  /** false when any ledger write failed; the caller should hand off. */
  usageRecorded: boolean;
  /** Total cost of every response in this call. */
  costUsd: string;
}

export type ClaudeResult =
  | (Outcome & {
      kind: 'ok';
      /** Text blocks joined, trimmed. Empty when the model only called tools. */
      text: string;
      toolUses: Anthropic.ToolUseBlock[];
      /** The response content exactly as returned, for appending in a tool loop. */
      assistantContent: Anthropic.ContentBlock[];
      stopReason: Anthropic.StopReason | null;
      /** true when text exists but stopped at max_tokens (may be cut off). */
      truncated: boolean;
    })
  | (Outcome & { kind: 'refusal'; category: string | null })
  | (Outcome & { kind: 'truncated' })
  | (Outcome & {
    kind: 'error'; code: ClaudeErrorCode; status: number | null; message: string; retryable: boolean; billingUnconfirmed: boolean;
    /** spend_cap only: when the blocking limits reset (null: not on its own). */
    resumeAt?: Date | null;
  });

export const DEFAULT_TIMEOUT_MS = 60_000;
/** Longest Retry-After the wrapper waits for before giving up on a 429/529. */
export const MAX_RETRY_WAIT_MS = 5_000;
const DEFAULT_RETRY_WAIT_MS = 1_000;

const MESSAGES: Record<ClaudeErrorCode, string> = {
  config: 'The bot settings do not match what this model accepts.',
  spend_cap: 'A spend cap would be exceeded, so the model was not called.',
  authorization: 'Anthropic rejected the AI Bots API key.',
  permission: 'The Anthropic account does not allow this request.',
  billing: 'Anthropic credit or billing setup is needed.',
  model_unavailable: 'This model is not available to the AI Bots Anthropic account.',
  bad_request: 'Anthropic rejected the request.',
  rate_limited: 'Anthropic rate-limited the request.',
  overloaded: 'Anthropic is overloaded right now.',
  timeout: 'The model call timed out; it may still have run and been billed.',
  connection: 'The connection to Anthropic failed; the request may have reached it.',
  server: 'Anthropic returned a server error; the request may have run.',
  aborted: 'The model call was cancelled.',
  unknown: 'The model call failed for an unknown reason.',
};

interface Classified { code: ClaudeErrorCode; status: number | null; retryable: boolean; billingUnconfirmed: boolean; waitMs: number | null }

function retryWait(headers: Headers | undefined): number | null {
  if (!headers) return DEFAULT_RETRY_WAIT_MS;
  const ms = Number(headers.get('retry-after-ms'));
  if (Number.isFinite(ms) && ms > 0) return ms;
  const seconds = Number(headers.get('retry-after'));
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  return DEFAULT_RETRY_WAIT_MS;
}

export function classifyError(error: unknown): Classified {
  const base = { status: null, retryable: false, billingUnconfirmed: false, waitMs: null };
  if (error instanceof RequestConfigError || error instanceof CatalogError) return { ...base, code: 'config' };
  if (error instanceof Anthropic.APIUserAbortError) return { ...base, code: 'aborted' };
  // Timeout is a subclass of connection error: check it first.
  if (error instanceof Anthropic.APIConnectionTimeoutError) return { ...base, code: 'timeout', retryable: true, billingUnconfirmed: true };
  if (error instanceof Anthropic.APIConnectionError) return { ...base, code: 'connection', retryable: true, billingUnconfirmed: true };
  if (!(error instanceof Anthropic.APIError)) return { ...base, code: 'unknown', billingUnconfirmed: true };
  const status = typeof error.status === 'number' ? error.status : null;
  if (error instanceof Anthropic.RateLimitError) return { ...base, status, code: 'rate_limited', retryable: true, waitMs: retryWait(error.headers) };
  if (error instanceof Anthropic.OverloadedError) return { ...base, status, code: 'overloaded', retryable: true, waitMs: retryWait(error.headers) };
  if (error instanceof Anthropic.AuthenticationError) return { ...base, status, code: 'authorization' };
  if (error instanceof Anthropic.PermissionDeniedError) return { ...base, status, code: 'permission' };
  if (error instanceof Anthropic.PaymentRequiredError) return { ...base, status, code: 'billing' };
  if (error instanceof Anthropic.NotFoundError) return { ...base, status, code: 'model_unavailable' };
  if (error instanceof Anthropic.BadRequestError) {
    // The provider's text is only matched, never logged or shown.
    const billing = /credit balance|billing/i.test(error.apiMessage ?? '');
    return { ...base, status, code: billing ? 'billing' : 'bad_request' };
  }
  if (error instanceof Anthropic.InternalServerError) return { ...base, status, code: 'server', retryable: true, billingUnconfirmed: true };
  return { ...base, status, code: 'unknown', billingUnconfirmed: true };
}

function sumUsd(entries: UsageEntry[]): string {
  const units = entries.reduce((sum, entry) => {
    const [whole, fraction = ''] = entry.costUsd.split('.');
    return sum + BigInt(whole) * BigInt(100_000_000) + BigInt(fraction.padEnd(8, '0'));
  }, BigInt(0));
  return `${units / BigInt(100_000_000)}.${(units % BigInt(100_000_000)).toString().padStart(8, '0')}`;
}

function parseBlocks(content: Anthropic.ContentBlock[]) {
  const texts: string[] = [];
  const toolUses: Anthropic.ToolUseBlock[] = [];
  for (const block of content) {
    if (block.type === 'text') texts.push(block.text);
    else if (block.type === 'tool_use') toolUses.push(block);
    // thinking / redacted_thinking and anything newer: kept in content, never read as reply.
  }
  return { text: texts.join('\n').trim(), toolUses };
}

export function createClaudeCaller(deps: ClaudeCallerDeps) {
  const log = deps.log ?? ((event: ClaudeLogEvent) => console.info('[ai-bots]', JSON.stringify(event)));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => Date.now());
  const timeout = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  /** One API send (plus at most one 429/529 retry), with spend and ledger handling. */
  async function send(model: CatalogModel, call: ClaudeCall, maxTokens: number, attempt: number, purpose: UsagePurpose, entries: UsageEntry[], state: { recorded: boolean }) {
    const params = buildRequestParams(model, { ...call, maxTokens });
    const context: UsageContext = { ...call.context, purpose };
    for (let transientTry = 0; ; transientTry++) {
      const estimate = estimateMaxCost(model, { requestBytes: requestBytes(params), maxTokens });
      const decision = await deps.spend.reserve(context, estimate.costUsd);
      if (!decision.ok) {
        log({ event: 'spend_blocked', model: model.model_id, purpose, attempt, detail: decision.reason, conversationId: context.conversationId ?? null });
        return { kind: 'blocked' as const, reason: decision.reason, resumeAt: decision.resumeAt ?? null };
      }
      for (const warning of decision.warnings) log({ event: 'spend_warning', model: model.model_id, purpose, detail: warning });

      const started = now();
      try {
        const response = await deps.client.messages.create(params, { maxRetries: 0, timeout, signal: call.signal });
        const latencyMs = now() - started;
        const usage = normalizeUsage(response.usage);
        const cost = costOf(model, usage);
        const entry: UsageEntry = {
          ...context,
          reservationId: decision.reservationId,
          model: model.model_id,
          responseId: response.id ?? null,
          attempt,
          ...usage,
          priceTier: cost.tier,
          rates: cost.rates,
          costUsd: cost.costUsd,
          latencyMs,
          stopReason: response.stop_reason ?? null,
        };
        entries.push(entry);
        try { await deps.ledger.record(entry); }
        catch {
          state.recorded = false;
          log({ event: 'ledger_write_failed', model: model.model_id, purpose, attempt, requestId: response.id ?? null });
        }
        try { await deps.spend.settle(decision.reservationId, cost.costUsd); }
        catch {
          // The reservation stays at worst case, so the cap still holds.
          log({ event: 'spend_settle_failed', model: model.model_id, purpose, attempt, requestId: response.id ?? null });
        }
        log({
          event: 'claude_call', model: model.model_id, purpose, attempt, stopReason: response.stop_reason ?? null, latencyMs,
          inputTokens: cost.promptTokens, outputTokens: usage.outputTokens, costUsd: cost.costUsd, requestId: response.id ?? null,
          conversationId: context.conversationId ?? null,
        });
        return { kind: 'response' as const, response };
      } catch (error) {
        const classified = classifyError(error);
        // Rejected before any work (429/529): nothing was billed, release the reservation.
        // Anything else may have run: keep the worst-case reservation charged.
        const nothingRan = classified.code === 'rate_limited' || classified.code === 'overloaded' || classified.code === 'aborted'
          || classified.code === 'authorization' || classified.code === 'permission' || classified.code === 'billing'
          || classified.code === 'model_unavailable' || classified.code === 'bad_request';
        try { await deps.spend.settle(decision.reservationId, nothingRan ? '0.00000000' : estimate.costUsd); }
        catch { log({ event: 'spend_settle_failed', model: model.model_id, purpose, attempt }); }
        const canRetry = (classified.code === 'rate_limited' || classified.code === 'overloaded')
          && transientTry === 0 && classified.waitMs !== null && classified.waitMs <= MAX_RETRY_WAIT_MS;
        if (canRetry) {
          log({ event: 'transient_retry', model: model.model_id, purpose, attempt, code: classified.code, status: classified.status });
          await sleep(classified.waitMs ?? DEFAULT_RETRY_WAIT_MS);
          continue;
        }
        log({ event: 'claude_error', model: model.model_id, purpose, attempt, code: classified.code, status: classified.status, conversationId: context.conversationId ?? null });
        return { kind: 'failed' as const, classified };
      }
    }
  }

  return async function callClaude(call: ClaudeCall): Promise<ClaudeResult> {
    const entries: UsageEntry[] = [];
    const state = { recorded: true };
    const outcome = () => ({ model: call.model, usage: entries, usageRecorded: state.recorded, costUsd: sumUsd(entries) });
    const fail = (classified: Classified): ClaudeResult => ({
      ...outcome(), kind: 'error', code: classified.code, status: classified.status, message: MESSAGES[classified.code],
      retryable: classified.retryable, billingUnconfirmed: classified.billingUnconfirmed,
    });

    let model: CatalogModel;
    try {
      model = deps.catalog.get(call.model);
      buildRequestParams(model, call); // validate before reserving any spend
    } catch (error) {
      return fail(classifyError(error));
    }

    const retryLimit = Math.min(call.retryMaxTokens ?? call.maxTokens * 2, model.capabilities.max_output_tokens);
    let maxTokens = call.maxTokens;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const purpose: UsagePurpose = attempt === 1 ? call.context.purpose : 'max_tokens_retry';
      let sent;
      try { sent = await send(model, call, maxTokens, attempt, purpose, entries, state); }
      catch (error) { return fail(classifyError(error)); }
      if (sent.kind === 'blocked') {
        const blocked = fail({ code: 'spend_cap', status: null, retryable: false, billingUnconfirmed: false, waitMs: null });
        return blocked.kind === 'error' ? { ...blocked, resumeAt: sent.resumeAt } : blocked;
      }
      if (sent.kind === 'failed') return fail(sent.classified);

      const response = sent.response;
      if (response.stop_reason === 'refusal') {
        const category = response.stop_details?.category ?? null;
        log({ event: 'refusal', model: model.model_id, purpose, attempt, category, requestId: response.id ?? null, conversationId: call.context.conversationId ?? null });
        return { ...outcome(), kind: 'refusal', category };
      }
      const { text, toolUses } = parseBlocks(response.content);
      if (response.stop_reason === 'max_tokens') {
        if (text) return { ...outcome(), kind: 'ok', text, toolUses: [], assistantContent: response.content, stopReason: response.stop_reason, truncated: true };
        if (attempt === 1 && retryLimit > maxTokens) {
          log({ event: 'max_tokens_retry', model: model.model_id, purpose, attempt, detail: `${maxTokens}->${retryLimit}`, requestId: response.id ?? null });
          maxTokens = retryLimit;
          continue;
        }
        return { ...outcome(), kind: 'truncated' };
      }
      return { ...outcome(), kind: 'ok', text, toolUses, assistantContent: response.content, stopReason: response.stop_reason ?? null, truncated: false };
    }
    return { ...outcome(), kind: 'truncated' };
  };
}

export type CallClaude = ReturnType<typeof createClaudeCaller>;
