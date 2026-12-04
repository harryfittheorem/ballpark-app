/**
 * Supervised learning for the assistant (owners for their location, HQ network-wide).
 *  GET  → questions to review, most-asked questions and approved answers.
 *  POST → { action: 'teach', question, answer, interactionId? } | { action: 'dismiss', interactionId } | { action: 'retire', knowledgeId }
 */
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { canReview, frequentQuestions, managedKnowledge, resolveInteraction, retireKnowledge, reviewQueue, teachAnswer } from '@/lib/assistant/knowledge';
import { failure, json } from '@/lib/assistant/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const ctx = await assistantContextFromCookies();
    if (!canReview(ctx)) return json({ error: 'Only owners and HQ can review the assistant.' }, 403);
    const [queue, frequent, knowledge] = await Promise.all([reviewQueue(ctx), frequentQuestions(ctx), managedKnowledge(ctx)]);
    return json({ scope: ctx.role === 'hq' ? 'network' : 'location', queue, frequent, knowledge });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const ctx = await assistantContextFromCookies();
    if (!canReview(ctx)) return json({ error: 'Only owners and HQ can review the assistant.' }, 403);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const text = (key: string) => (typeof body[key] === 'string' ? body[key] as string : '');
    if (body.action === 'teach') await teachAnswer(ctx, { question: text('question'), answer: text('answer'), interactionId: text('interactionId') || undefined });
    else if (body.action === 'dismiss' && text('interactionId')) await resolveInteraction(ctx, text('interactionId'), 'dismissed');
    else if (body.action === 'retire' && text('knowledgeId')) await retireKnowledge(ctx, text('knowledgeId'));
    else return json({ error: 'Unknown action.' }, 400);
    return json({ ok: true });
  } catch (error) { return failure(error); }
}
