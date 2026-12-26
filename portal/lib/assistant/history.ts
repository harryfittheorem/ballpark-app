import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { SupabaseClient } from '@supabase/supabase-js';
import { confirmationsTable, isExpiredRow, questionHash, savedOperation, type ConfirmationRow } from '@/lib/agent/confirmations';
import { isAllowedHref } from './catalogue';
import type { AssistantContext } from './context';
import type { AskResult, AskTurn, ConfirmationCard, ExecutedAction } from './agent';
import type { AskTurnState } from '@/components/navigation/AssistantThread';
import { lostTurn } from './outcome';
import { logEvent, who } from './eventLog';
import { messageText, parseUserMessage, referenceFor, userMessage, type UserMessage } from './userMessages';

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
interface Row {
  id: string; question: string; answer: string | null; outcome: string;
  pending: boolean; stalled: boolean; presentation: Partial<Pick<AskResult, 'actions' | 'needs' | 'links' | 'notices' | 'confirmations'>> | null;
}
interface Page {
  scope: string; thread: string; rows?: Row[]; status?: number;
  tasks?: { id: string; title: string; activity: string }[]; more?: boolean;
}

/** Saved links are re-checked, because the person's role may have changed since. */
function safeMessage(ctx: AssistantContext, raw: unknown): UserMessage | undefined {
  const message = parseUserMessage(raw);
  return message && { ...message, links: message.links.filter(link => isAllowedHref(ctx, link.href)) };
}
function safeAction(ctx: AssistantContext, action: ExecutedAction): ExecutedAction {
  const message = safeMessage(ctx, action.message);
  // Turns saved before structured messages carry agent-facing text; show the status only.
  return { ...action, message, error: message ? messageText(message) : null };
}

export const cardOf = (row: ConfirmationRow, ctx?: AssistantContext): ConfirmationCard => {
  const { action, person, location, amount, consequence, confirmLabel } = row.card;
  const saved = (row.outcome as { message?: unknown } | null)?.message;
  const message = saved ? ctx ? safeMessage(ctx, saved) : parseUserMessage(saved) : null;
  return { id: row.id, status: isExpiredRow(row) ? 'expired' : row.status, action, person, location, amount, consequence, confirmLabel, expiresAt: row.expires_at, ...(message ? { message } : {}) };
};

/** Live status of the cards shown in a conversation, following replacements. */
async function liveCards(ctx: AssistantContext, ids: string[]): Promise<Map<string, ConfirmationRow>> {
  const found = new Map<string, ConfirmationRow>();
  let wanted = ids;
  for (let hop = 0; hop < 5 && wanted.length; hop += 1) {
    const { data, error } = await confirmationsTable().select('*').eq('user_id', ctx.userId).in('id', wanted);
    if (error) throw new Error('Confirmations are unavailable.');
    for (const row of (data ?? []) as ConfirmationRow[]) {
      if (row.status === 'confirmed' && !row.outcome) {
        const op = await savedOperation(row);
        row.outcome = op?.status === 'succeeded' ? { status: op.status } : { status: op?.status ?? 'unknown', message: userMessage('unknown_outcome') };
      }
      found.set(row.id, row);
    }
    wanted = [...found.values()].map(row => row.replaced_by).filter((id): id is string => !!id && !found.has(id));
  }
  return found;
}

export async function history(ctx: AssistantContext, args: Record<string, unknown>) {
  const { data, error } = await createServiceClient().rpc('agent_assistant_history', {
    p_user: ctx.userId, p_tenant: ctx.tenantId, p_role: ctx.role, p_coach: ctx.coachId, p_staff: ctx.isStaff, p_args: {...args,agent_scope:ctx.effectiveLocationIds},
  });
  // Only a missing history function permits the pre-migration chat path.
  if (error?.code === 'PGRST202') return null;
  if (error || !data) throw new Error('Task history is unavailable.');
  const { rows, ...page } = data as Page;
  const ids = [...new Set((rows ?? []).flatMap(row => row.presentation?.confirmations?.map(card => card.id) ?? []))];
  const live = ids.length ? await liveCards(ctx, ids).catch(() => null) : null;
  const turns = rows?.map((row): AskTurnState => {
    const failed = row.outcome === 'error' || row.stalled;
    const visible = row.presentation;
    const saved = visible?.actions ?? [];
    const lost = failed ? lostTurn(ctx, saved, referenceFor(row.id)) : undefined;
    const actions = saved.map(action => safeAction(ctx, failed && action.status === 'running' ? { ...action, status: 'needs_reconciliation' } : action));
    const confirmations = (visible?.confirmations ?? []).flatMap((card): ConfirmationCard[] => {
      const cards: ConfirmationCard[] = [];
      for (let id: string | null = card.id; id && cards.length < 5;) {
        const found: ConfirmationRow | undefined = live?.get(id);
        // If the live state cannot be read, never offer the button.
        cards.push(found ? cardOf(found, ctx) : { ...card, status: live ? 'expired' : 'rejected' });
        id = found?.replaced_by ?? null;
      }
      return cards;
    });
    const notices = (visible?.notices ?? []).flatMap(raw => safeMessage(ctx, raw) ?? []);
    return {
      question: row.question, status: failed ? 'error' : row.pending ? 'loading' : 'done',
      error: lost ? messageText(lost) : undefined, message: lost,
      result: row.answer || actions.length || confirmations.length ? {
        answer: row.answer || '', confident: row.outcome === 'answered' && !row.pending,
        interactionId: row.pending ? null : row.id, actions, needs: visible?.needs ?? [], notices, confirmations,
        links: visible?.links?.filter(link => isAllowedHref(ctx, link.href)) ?? [],
      } : undefined,
    };
  });
  const last = rows?.at(-1);
  return { ...page, turns, locked: !!last && last.pending && !last.stalled };
}

/** The saved conversation that already holds this request, if it was submitted before. */
export async function savedRequest(ctx: AssistantContext, request: string): Promise<string | null> {
  const { data, error } = await createServiceClient().from('assistant_interactions').select('id,thread_id').eq('user_id', ctx.userId).eq('request_id', request).maybeSingle();
  if (error) throw new Error('Task history is unavailable.');
  return data ? (data.thread_id ?? data.id) as string : null;
}

/** A turn whose server died can never finish; release it so the conversation can continue. */
export async function releaseStalled(ctx: AssistantContext, thread: string): Promise<void> {
  const { data } = await createServiceClient().from('assistant_interactions').update({ pending: false, outcome: 'error' })
    .eq('user_id', ctx.userId).eq('thread_id', thread).eq('pending', true).lt('created_at', new Date(Date.now() - 6 * 60_000).toISOString()).select('id,request_id');
  for (const row of data ?? []) logEvent('turn_stalled', { ...who(ctx), thread_id: thread, request_id: row.request_id, reference: referenceFor(row.id), changed: 'unknown' });
}

/** Cards from the phone still waiting for this exact question. */
export async function openCards(ctx: AssistantContext, question: string): Promise<ConfirmationCard[]> {
  const { data } = await confirmationsTable().select('*').eq('user_id', ctx.userId).eq('source', 'mobile').eq('question_hash', questionHash(question)).eq('status', 'pending').limit(10);
  return ((data ?? []) as ConfirmationRow[]).filter(row => !isExpiredRow(row)).map(row => cardOf(row, ctx));
}

const CARD_STATE: Record<ConfirmationCard['status'], string> = {
  pending: 'waiting for their tap, NOT run', confirmed: 'they tapped it', declined: 'they chose not to; not run', expired: 'expired; not run', replaced: 'replaced by a newer card; not run', rejected: 'refused; not run',
};

/** Reserve the opening request and recent turns; prioritize intervening actions
 * and keyword matches for very long tasks. Never send executable tool blocks. */
export function modelHistory(turns: AskTurnState[], question: string): AskTurn[] {
  const terms = new Set(question.toLowerCase().match(/[\p{L}\d]{3,}/gu));
  return turns.map(({ question, result, error }, index) => {
    const actions = result?.actions ?? [];
    const answer = [
      error,
      ...actions.map(a => `Ran: ${a.title} (${a.status})${a.error ? `: ${a.error.slice(0, 160)}` : ''}`),
      ...result?.confirmations?.map(c => `Card: ${[c.action, c.person, c.amount].filter(Boolean).join(', ')} (${CARD_STATE[c.status]}${c.status === 'confirmed' ? `; ${c.message ? messageText(c.message).slice(0, 160) : 'done'}` : ''})`) ?? [],
      ...result?.needs?.map(n => `Asked for: ${n.label} ${n.options?.join(', ') ?? ''}`) ?? [],
      result?.answer,
    ].filter(Boolean).join('\n');
    const matches = [...terms].filter(t => `${question} ${answer}`.toLowerCase().includes(t)).length;
    const priority = !index || index >= turns.length - 10 ? 10000 : (actions.length ? 100 : 0) + matches;
    return { index, priority, question, answer };
  }).sort((a,b) => b.priority-a.priority || b.index-a.index).slice(0,24)
    .sort((a,b) => a.index-b.index).map(({ question, answer }) => ({ question, answer }));
}

export async function saveTurn(ctx: AssistantContext, request: string, actions: ExecutedAction[], final?: { result?: AskResult; tools: string[] }, confirmations: ConfirmationCard[] = []) {
  const result = final?.result;
  const { data, error } = await (createServiceClient() as unknown as SupabaseClient).from('assistant_interactions').update({
    presentation: { actions, links: result?.links ?? [], needs: result?.needs ?? [], notices: result?.notices ?? [], confirmations: result?.confirmations ?? confirmations },
    activity_at: new Date().toISOString(),
    ...(final && { answer: result?.answer ?? null, outcome: result ? result.confident ? 'answered' : 'unsure' : 'error',
      tools: final.tools.slice(0,30), pending: false }),
  }).eq('user_id',ctx.userId).eq('request_id',request).eq('pending',true).select('id').single();
  if (error || !data) throw new Error('The turn could not be saved.');
  return data.id as string;
}
