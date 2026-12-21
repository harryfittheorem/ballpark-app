import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_TIMEOUT_MS } from './claude-client';

/**
 * AI Bots credentials. A dedicated key, separate from the CRM_ and ASSISTANT_
 * keys, so bot spend is isolated and easy to revoke. Server only: never
 * import this from a client component. Error messages name the variable,
 * never its value.
 */
export const AI_BOTS_KEY_ENV = 'AI_BOTS_ANTHROPIC_API_KEY';
export const AI_BOTS_WORKSPACE_ENV = 'AI_BOTS_ANTHROPIC_WORKSPACE_ID';
export const ANTHROPIC_API_ORIGIN = 'https://api.anthropic.com';

export class AiBotsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiBotsConfigError';
  }
}

type Env = Record<string, string | undefined>;

export function aiBotsAnthropicConfigured(env: Env = process.env): boolean {
  return Boolean(env[AI_BOTS_KEY_ENV]?.trim());
}

/**
 * The SDK client for every AI Bots call. Retries are off (maxRetries 0): a
 * timed-out request may already have run and been billed, so the wrapper
 * decides what is safe to retry. The explicit apiKey stops the SDK from
 * falling back to other Anthropic credentials in the environment, and the
 * explicit baseURL stops ANTHROPIC_BASE_URL from redirecting traffic.
 */
export function createAiBotsAnthropicClient(env: Env = process.env): Anthropic {
  if (typeof window !== 'undefined') throw new AiBotsConfigError('AI Bots model calls run on the server only');
  const apiKey = env[AI_BOTS_KEY_ENV]?.trim();
  if (!apiKey) throw new AiBotsConfigError(`${AI_BOTS_KEY_ENV} is not set`);
  const workspace = env[AI_BOTS_WORKSPACE_ENV]?.trim();
  return new Anthropic({
    apiKey,
    baseURL: ANTHROPIC_API_ORIGIN,
    maxRetries: 0,
    timeout: DEFAULT_TIMEOUT_MS,
    ...(workspace ? { defaultHeaders: { 'anthropic-workspace-id': workspace } } : {}),
  });
}
