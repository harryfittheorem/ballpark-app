import type Anthropic from '@anthropic-ai/sdk';
import type { CallClaude, ClaudeErrorCode } from './claude-client';
import type { UsageContext } from './ledger';
import type { BotSettings } from './settings';
import { runToolCall, toolParams, type Escalation, type ToolContext, type ToolDefinition } from './tools/registry';

/**
 * One bot turn: model call, tool loop, final text.
 *
 * Within the turn the message list is append-only: each assistant response is
 * appended exactly as returned (thinking blocks included, even empty ones),
 * then one user message with that response's tool results. Nothing from the
 * loop is stored except the final plain text, so thinking blocks never cross
 * turns.
 */

export interface TurnInput {
  settings: BotSettings;
  model: string;
  system: Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
  tools: readonly ToolDefinition[];
  toolContext: ToolContext;
  callClaude: CallClaude;
  usage: UsageContext;
  /** Told about every tool call's result (the router uses it for the next turn). */
  onToolRun?: (tool: string, ok: boolean) => void;
}

export type HandoffReason = 'escalate_tool' | 'refusal' | 'loop_limit' | 'spend_cap' | 'ledger_failed' | 'model_error';

export type TurnResult =
  | { kind: 'reply'; text: string; model: string; truncated: boolean; toolCalls: number }
  | { kind: 'handoff'; reason: HandoffReason; escalation?: Escalation; refusalCategory?: string | null; errorCode?: ClaudeErrorCode; resumeAt?: Date | null }
  | { kind: 'fallback'; reason: 'max_tokens' | 'empty' }
  | { kind: 'retry_later'; errorCode: ClaudeErrorCode };

/** Errors worth another attempt later; the rest go to a person. */
const RETRY_LATER: ReadonlySet<ClaudeErrorCode> = new Set(['rate_limited', 'overloaded', 'timeout', 'connection', 'server', 'aborted', 'unknown']);

/** The response content, passed back unchanged as the assistant turn. */
function asAssistantTurn(content: Anthropic.ContentBlock[]): Anthropic.MessageParam {
  // Response blocks are valid request blocks; the cast only bridges the SDK's
  // separate response/request types. The content is not modified.
  return { role: 'assistant', content: content as unknown as Anthropic.ContentBlockParam[] };
}

export async function runTurn(input: TurnInput): Promise<TurnResult> {
  const messages = [...input.messages];
  const tools = toolParams(input.tools);
  let toolCalls = 0;

  for (let loop = 0; loop <= input.settings.max_tool_loops; loop += 1) {
    const result = await input.callClaude({
      model: input.model,
      system: input.system,
      messages,
      tools,
      effort: input.settings.effort,
      thinking: input.settings.thinking,
      maxTokens: input.settings.max_reply_tokens,
      context: input.usage,
    });

    if (result.kind === 'error') {
      if (result.code === 'spend_cap') return { kind: 'handoff', reason: 'spend_cap', errorCode: result.code, resumeAt: result.resumeAt ?? null };
      if (RETRY_LATER.has(result.code)) return { kind: 'retry_later', errorCode: result.code };
      return { kind: 'handoff', reason: 'model_error', errorCode: result.code };
    }
    if (!result.usageRecorded) return { kind: 'handoff', reason: 'ledger_failed' };
    if (result.kind === 'refusal') return { kind: 'handoff', reason: 'refusal', refusalCategory: result.category };
    if (result.kind === 'truncated') return { kind: 'fallback', reason: 'max_tokens' };

    if (result.toolUses.length === 0) {
      if (!result.text) return { kind: 'fallback', reason: 'empty' };
      return { kind: 'reply', text: result.text, model: result.model, truncated: result.truncated, toolCalls };
    }
    if (loop === input.settings.max_tool_loops) return { kind: 'handoff', reason: 'loop_limit' };

    messages.push(asAssistantTurn(result.assistantContent));
    const results: Anthropic.ToolResultBlockParam[] = [];
    let escalation: Escalation | undefined;
    for (const use of result.toolUses) {
      const run = await runToolCall(use, input.tools, input.toolContext);
      toolCalls += 1;
      input.onToolRun?.(use.name, run.ok);
      results.push(run.block);
      if (run.escalate) escalation = run.escalate;
    }
    messages.push({ role: 'user', content: results });
    if (escalation) return { kind: 'handoff', reason: 'escalate_tool', escalation };
  }
  return { kind: 'handoff', reason: 'loop_limit' };
}
