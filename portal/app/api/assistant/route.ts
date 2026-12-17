/**
 * Ask or jump assistant.
 *  GET  → whether the assistant is available, plus approved questions to suggest.
 *  POST → { question, history? } answers and acts using the SAME MCP registry,
 *         dispatch, ledger and limits as external agents, in-process, as the
 *         signed-in person. Executed changes come back with their ledger status.
 */
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { askAssistant, assistantConfigured, AssistantUnavailableError, type AskTurn } from '@/lib/assistant/agent';
import { approvedKnowledge, canReview } from '@/lib/assistant/knowledge';
import { checkRateLimit } from '@/lib/rateLimit';
import { failure, json } from '@/lib/assistant/http';
import { publicOrigin } from '@/lib/agent/grants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET() {
  try {
    const ctx = await assistantContextFromCookies();
    const knowledge = await approvedKnowledge(ctx, 6);
    return json({ enabled: assistantConfigured(), canReview: canReview(ctx), suggestions: knowledge.map(item => item.question).slice(0, 4) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const ctx = await assistantContextFromCookies();
    const limit = checkRateLimit(`assistant:${ctx.userId}`, 20, 5 * 60_000);
    if (!limit.allowed) return json({ error: `Too many questions. Try again in ${limit.retryAfterSec} seconds.` }, 429);
    const body = await request.json().catch(() => ({})) as { question?: unknown; history?: unknown };
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return json({ error: 'Type a question.' }, 400);
    if (question.length > 1000) return json({ error: 'Please keep questions under 1,000 characters.' }, 400);
    const history: AskTurn[] = Array.isArray(body.history)
      ? body.history.filter((turn): turn is AskTurn => !!turn && typeof turn.question === 'string' && typeof turn.answer === 'string').slice(-4)
      : [];
    return json(await askAssistant(ctx, question, history, publicOrigin(request)));
  } catch (error) {
    if (error instanceof AssistantUnavailableError) return json({ error: error.message }, 503);
    return failure(error, 'The assistant could not answer right now.');
  }
}
