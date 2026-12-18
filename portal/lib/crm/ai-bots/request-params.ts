import type Anthropic from '@anthropic-ai/sdk';
import type { CatalogModel, Effort } from './catalog';

/**
 * Builds Messages API parameters from catalog capabilities. This is the only
 * place model differences turn into request fields, so a request the API
 * would reject with a 400 is refused here first, with a clear reason.
 */

export type ThinkingMode = 'adaptive' | 'off';

export type ToolChoice = { type: 'auto' } | { type: 'none' } | { type: 'any' } | { type: 'tool'; name: string };

export interface ModelRequest {
  /** Stable, cacheable system blocks first; the caller sets cache_control. */
  system: Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.Tool[];
  /** Defaults to auto. Forced choices need catalog support. */
  toolChoice?: ToolChoice;
  effort: Effort;
  thinking: ThinkingMode;
  maxTokens: number;
}

export class RequestConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestConfigError';
  }
}

function thinkingParam(model: CatalogModel, mode: ThinkingMode, effort: Effort): Anthropic.ThinkingConfigParam {
  const caps = model.capabilities;
  if (mode === 'adaptive') return { type: 'adaptive' };
  if (caps.thinking_off === null) throw new RequestConfigError(`${model.model_id} cannot run with thinking off; use adaptive thinking with a low effort`);
  if (!caps.thinking_off_efforts.includes(effort)) {
    throw new RequestConfigError(`${model.model_id} accepts thinking off only at effort ${caps.thinking_off_efforts.join(', ')}`);
  }
  return caps.thinking_off === 'between_tools' ? { type: 'between_tools' } : { type: 'disabled' };
}

/**
 * Returns non-streaming create params. Never includes temperature, top_p or
 * top_k: the catalog marks every current model as not accepting them, and
 * AI Bots has no sampling controls.
 */
export function buildRequestParams(model: CatalogModel, request: ModelRequest): Anthropic.MessageCreateParamsNonStreaming {
  const caps = model.capabilities;
  if (!caps.efforts.includes(request.effort)) {
    throw new RequestConfigError(`${model.model_id} does not accept effort ${request.effort}`);
  }
  if (!Number.isInteger(request.maxTokens) || request.maxTokens < 1 || request.maxTokens > caps.max_output_tokens) {
    throw new RequestConfigError(`max tokens must be between 1 and ${caps.max_output_tokens} for ${model.model_id}`);
  }
  if (request.messages.length === 0) throw new RequestConfigError('A request needs at least one message');
  if (request.messages[0].role !== 'user') throw new RequestConfigError('The first message must come from the user');
  // Prefill is a 400 on current models: a request must end with a user turn.
  if (request.messages[request.messages.length - 1].role !== 'user') {
    throw new RequestConfigError('A request must end with a user turn (assistant prefill is not supported)');
  }

  const choice = request.toolChoice ?? { type: 'auto' };
  if ((choice.type === 'any' || choice.type === 'tool') && !caps.forced_tool_choice) {
    throw new RequestConfigError(`${model.model_id} does not accept a forced tool choice; use auto and say in the prompt when to call the tool`);
  }
  if (choice.type === 'tool' && !request.tools?.some((tool) => tool.name === choice.name)) {
    throw new RequestConfigError(`Tool ${choice.name} is not in the request`);
  }

  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model: model.model_id,
    max_tokens: request.maxTokens,
    system: request.system,
    messages: request.messages,
    thinking: thinkingParam(model, request.thinking, request.effort),
    output_config: { effort: request.effort },
  };
  if (request.tools && request.tools.length > 0) {
    params.tools = request.tools;
    params.tool_choice = choice;
  }
  return params;
}
