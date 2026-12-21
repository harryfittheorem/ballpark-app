import { createServiceClient } from '@/lib/supabase/serviceClient';
import { isAllowedHref } from './catalogue';
import type { AssistantContext } from './context';
import type { AskResult, AskTurn, ExecutedAction } from './agent';
import type { AskTurnState } from '@/components/navigation/AssistantThread';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const uncertain = 'The assistant could not finish. Check the record before repeating any change.';
interface Row {
  id: string; question: string; answer: string | null; outcome: string;
  pending: boolean; stalled: boolean; presentation: Pick<AskResult, 'actions' | 'needs' | 'links'> | null;
}
interface Page {
  scope: string; thread: string; rows?: Row[]; status?: number;
  tasks?: { id: string; title: string; activity: string }[]; more?: boolean;
}
export async function history(ctx: AssistantContext, args: Record<string, unknown>) {
  const { data, error } = await createServiceClient().rpc('agent_assistant_history', {
    p_user: ctx.userId, p_tenant: ctx.tenantId, p_role: ctx.role, p_coach: ctx.coachId, p_staff: ctx.isStaff, p_args: {...args,agent_scope:ctx.effectiveLocationIds},
  });
  // Only a missing history function permits the pre-migration chat path.
  if (error?.code === 'PGRST202') return null;
  if (error || !data) throw new Error('Task history is unavailable.');
  const { rows, ...page } = data as Page;
  const turns = rows?.map((row): AskTurnState => {
    const failed = row.outcome === 'error' || row.stalled;
    const visible = row.presentation;
    return {
      question: row.question, status: failed ? 'error' : row.pending ? 'loading' : 'done',
      error: failed ? uncertain : undefined,
      result: row.answer || visible?.actions?.length ? {
        answer: row.answer || 'Recorded changes:', confident: row.outcome === 'answered' && !row.pending,
        interactionId: row.pending ? null : row.id, actions: visible?.actions ?? [], needs: visible?.needs ?? [],
        links: visible?.links.filter(link => isAllowedHref(ctx, link.href)) ?? [],
      } : undefined,
    };
  });
  return { ...page, turns, locked: rows?.at(-1)?.pending };
}

/** Reserve the opening request and recent turns; prioritize intervening actions
 * and keyword matches for very long tasks. Never send executable tool blocks. */
export function modelHistory(turns: AskTurnState[], question: string): AskTurn[] {
  const terms = new Set(question.toLowerCase().match(/[\p{L}\d]{3,}/gu));
  return turns.map(({ question, result, error }, index) => {
    const actions = result?.actions ?? [];
    const answer = [
      error,
      ...actions.map(a => `Ran: ${a.title} (${a.status})${a.error ? `: ${a.error.slice(0, 120)}` : ''}`),
      ...result?.needs?.map(n => `Asked for: ${n.label} ${n.options?.join(', ') ?? ''}`) ?? [],
      result?.answer,
    ].filter(Boolean).join('\n');
    const matches = [...terms].filter(t => `${question} ${answer}`.toLowerCase().includes(t)).length;
    const priority = !index || index >= turns.length - 10 ? 10000 : (actions.length ? 100 : 0) + matches;
    return { index, priority, question, answer };
  }).sort((a,b) => b.priority-a.priority || b.index-a.index).slice(0,24)
    .sort((a,b) => a.index-b.index).map(({ question, answer }) => ({ question, answer }));
}

export async function saveTurn(ctx: AssistantContext, request: string, actions: ExecutedAction[], final?: { result?: AskResult; tools: string[] }) {
  const result = final?.result;
  const { data, error } = await createServiceClient().from('assistant_interactions').update({
    presentation: { actions, links: result?.links ?? [], needs: result?.needs ?? [] },
    activity_at: new Date().toISOString(),
    ...(final && { answer: result?.answer ?? null, outcome: result ? result.confident ? 'answered' : 'unsure' : 'error',
      tools: final.tools.slice(0,30), pending: false }),
  }).eq('user_id',ctx.userId).eq('request_id',request).eq('pending',true).select('id').single();
  if (error || !data) throw new Error(uncertain);
  return data.id as string;
}
