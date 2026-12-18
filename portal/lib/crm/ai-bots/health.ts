import Anthropic from '@anthropic-ai/sdk';
import { classifyError, type ClaudeErrorCode } from './claude-client';
import type { ModelCatalog } from './catalog';

/**
 * Model availability check through GET /v1/models/{id}. Run it before relying
 * on a model: a stored key or a model in public docs does not prove the
 * account can use it. Metadata only; no messages are generated or billed.
 */

export interface ModelsClient {
  models: { retrieve(modelId: string, params?: Record<string, never>, options?: Anthropic.RequestOptions): Promise<{ id: string; display_name?: string }> };
}

export type ModelHealth =
  | { model: string; available: true; displayName: string | null }
  | { model: string; available: false; code: ClaudeErrorCode; status: number | null };

export async function checkCatalogModels(client: ModelsClient, catalog: ModelCatalog, timeoutMs = 15_000): Promise<ModelHealth[]> {
  const results: ModelHealth[] = [];
  for (const model of catalog.list()) {
    try {
      const found = await client.models.retrieve(model.model_id, {}, { maxRetries: 0, timeout: timeoutMs });
      results.push(found.id === model.model_id
        ? { model: model.model_id, available: true, displayName: found.display_name ?? null }
        : { model: model.model_id, available: false, code: 'model_unavailable', status: null });
    } catch (error) {
      const { code, status } = classifyError(error);
      results.push({ model: model.model_id, available: false, code, status });
    }
  }
  return results;
}
