import { PlainError } from './plainError';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { AssistantContext } from './context';

/**
 * Supervised learning: every question is logged; questions the assistant was
 * unsure about or that were marked unhelpful go to a review list; an owner
 * (their location) or HQ (whole network) writes the approved answer, which the
 * assistant uses from then on. Nothing is learned without that approval.
 */

export interface KnowledgeEntry { id: string; question: string; answer: string; scope: 'location' | 'network'; createdAt: string }
export interface ReviewItem { id: string; question: string; answer: string | null; role: string; outcome: string; rating: number | null; createdAt: string; location?: string | null }

const db = () => createServiceClient();

export async function logInteraction(ctx: AssistantContext, entry: { question: string; answer: string | null; tools: string[]; outcome: 'answered' | 'unsure' | 'error' }): Promise<string | null> {
  const { data, error } = await db().from('assistant_interactions').insert({
    tenant_id: ctx.tenantId, user_id: ctx.userId, role: ctx.role,
    question: entry.question.slice(0, 1000), answer: entry.answer?.slice(0, 8000) ?? null,
    tools: entry.tools.slice(0, 30), outcome: entry.outcome,
  }).select('id').single();
  if (error) { console.error('[assistant] could not log question:', error.message); return null; }
  return data.id;
}

/** Only the person who asked can rate their own answer. */
export async function rateInteraction(ctx: AssistantContext, id: string, rating: 1 | -1): Promise<boolean> {
  const { data, error } = await db().from('assistant_interactions').update({ rating })
    .eq('id', id).eq('user_id', ctx.userId).select('id');
  return !error && (data?.length ?? 0) > 0;
}

/** Approved answers for this person's location plus network-wide ones from HQ. */
export async function approvedKnowledge(ctx: AssistantContext, limit = 40): Promise<KnowledgeEntry[]> {
  if(!ctx.network&&!ctx.tenantWide||ctx.grant?.capabilityGroups)return [];
  let query = db().from('assistant_knowledge').select('id, tenant_id, question, answer, created_at').eq('active', true);
  query = ctx.tenantId ? query.or(`tenant_id.is.null,tenant_id.eq.${ctx.tenantId}`) : query.is('tenant_id', null);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
  if (error) { console.error('[assistant] could not load approved answers:', error.message); return []; }
  return (data ?? []).map(row => ({ id: row.id, question: row.question, answer: row.answer, scope: row.tenant_id ? 'location' : 'network', createdAt: row.created_at }));
}

export function canReview(ctx: AssistantContext) { return ctx.tenantWide || ctx.network; }

/** Owners review their location; HQ reviews every location and writes network-wide answers. */
export async function reviewQueue(ctx: AssistantContext): Promise<ReviewItem[]> {
  if (!canReview(ctx)) return [];
  let query = db().from('assistant_interactions')
    .select('id, tenant_id, question, answer, role, outcome, rating, created_at, tenants(name)')
    .eq('review_status', 'open').or('outcome.neq.answered,rating.eq.-1');
  if (ctx.role === 'owner') query = query.eq('tenant_id', ctx.tenantId!);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
  if (error) throw new PlainError('The review list could not be loaded.');
  return (data ?? []).map(row => ({
    id: row.id, question: row.question, answer: row.answer, role: row.role, outcome: row.outcome, rating: row.rating, createdAt: row.created_at,
    location: (row.tenants as unknown as { name?: string } | null)?.name ?? null,
  }));
}

/** Most-asked questions in the last 30 days, so reviewers see what people need. */
export async function frequentQuestions(ctx: AssistantContext): Promise<{ question: string; count: number }[]> {
  if (!canReview(ctx)) return [];
  let query = db().from('assistant_interactions').select('question')
    .gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString());
  if (ctx.role === 'owner') query = query.eq('tenant_id', ctx.tenantId!);
  const { data } = await query.limit(1000);
  const counts = new Map<string, { question: string; count: number }>();
  for (const row of data ?? []) {
    const key = row.question.trim().toLowerCase().replace(/[?.!\s]+$/g, '');
    const entry = counts.get(key) ?? { question: row.question.trim(), count: 0 };
    entry.count += 1; counts.set(key, entry);
  }
  return Array.from(counts.values()).filter(item => item.count > 1).sort((a, b) => b.count - a.count).slice(0, 10);
}

export async function teachAnswer(ctx: AssistantContext, input: { question: string; answer: string; interactionId?: string }): Promise<void> {
  if (!canReview(ctx)) throw new PlainError('Only owners and HQ can approve answers.');
  const question = input.question.trim(), answer = input.answer.trim();
  if (!question || !answer || question.length > 500 || answer.length > 4000) throw new PlainError('Enter a question (up to 500 characters) and an answer (up to 4,000).');
  const client = db();
  if (input.interactionId) {
    let check = client.from('assistant_interactions').select('id').eq('id', input.interactionId);
    if (ctx.role === 'owner') check = check.eq('tenant_id', ctx.tenantId!);
    const { data } = await check.maybeSingle();
    if (!data) throw new PlainError('That question was not found.');
  }
  const { error } = await client.from('assistant_knowledge').insert({
    tenant_id: ctx.role === 'owner' ? ctx.tenantId : null, question, answer,
    source_interaction_id: input.interactionId ?? null, created_by: ctx.userId,
  });
  if (error) throw new PlainError('The answer could not be saved.');
  if (input.interactionId) await resolveInteraction(ctx, input.interactionId, 'resolved');
}

export async function resolveInteraction(ctx: AssistantContext, id: string, status: 'resolved' | 'dismissed'): Promise<void> {
  if (!canReview(ctx)) throw new PlainError('Only owners and HQ can review questions.');
  let query = db().from('assistant_interactions').update({ review_status: status }).eq('id', id);
  if (ctx.role === 'owner') query = query.eq('tenant_id', ctx.tenantId!);
  const { error } = await query;
  if (error) throw new PlainError('The question could not be updated.');
}

/** Entries this reviewer manages: owners their location's, HQ the network-wide ones. */
export async function managedKnowledge(ctx: AssistantContext): Promise<KnowledgeEntry[]> {
  if (!canReview(ctx)) return [];
  const base = db().from('assistant_knowledge').select('id, tenant_id, question, answer, created_at').eq('active', true);
  const scoped = ctx.role === 'owner' ? base.eq('tenant_id', ctx.tenantId!) : base.is('tenant_id', null);
  const { data, error } = await scoped.order('created_at', { ascending: false }).limit(200);
  if (error) throw new PlainError('Approved answers could not be loaded.');
  return (data ?? []).map(row => ({ id: row.id, question: row.question, answer: row.answer, scope: row.tenant_id ? 'location' : 'network', createdAt: row.created_at }));
}

export async function retireKnowledge(ctx: AssistantContext, id: string): Promise<void> {
  if (!canReview(ctx)) throw new PlainError('Only owners and HQ can remove answers.');
  const base = db().from('assistant_knowledge').update({ active: false }).eq('id', id);
  const { error } = await (ctx.role === 'owner' ? base.eq('tenant_id', ctx.tenantId!) : base.is('tenant_id', null));
  if (error) throw new PlainError('The answer could not be removed.');
}
