import type { AssistantContext } from './context';

export interface LogFields {
  http_status?: number; user_id?: string; role?: string; locations?: string[]; network?: boolean;
  thread_id?: string | null; request_id?: string | null; tool?: string; operation_id?: string | null;
  confirmation_id?: string | null; changed?: string; reference?: string | null;
  source?: string; outcome?: string; reason?: string; detail?: string;
}

export const who = (ctx: Pick<AssistantContext, 'userId' | 'effectiveRole' | 'effectiveLocationIds' | 'network'>): LogFields =>
  ({ user_id: ctx.userId, role: ctx.effectiveRole, locations: ctx.effectiveLocationIds, network: ctx.network });

/** One structured line per error, refusal and confirmation event. Ids and codes only: never message text, tokens or card data. */
export function logEvent(code: string, fields: LogFields = {}) {
  console.info(`[ask] ${JSON.stringify({ code, ...fields })}`);
}
