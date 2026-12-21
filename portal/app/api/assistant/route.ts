/**
 * Ask or jump assistant.
 *  GET  → whether the assistant is available, plus approved questions to suggest.
 *  POST → { question, request, thread?, version, scope } answers and acts using the SAME MCP registry,
 *         dispatch, ledger and limits as external agents, in-process, as the
 *         signed-in person. Executed changes come back with their ledger status.
 */
import { createHash } from 'node:crypto';
import { AssistantAccessError, assistantContextFromBearer, assistantContextFromCookies, type AssistantContext } from '@/lib/assistant/context';
import { askAssistant, assistantConfigured, AssistantUnavailableError, type AskTurn, type AskResult, type ExecutedAction } from '@/lib/assistant/agent';
import { approvedKnowledge, canReview } from '@/lib/assistant/knowledge';
import { checkRateLimit } from '@/lib/rateLimit';
import { failure, json } from '@/lib/assistant/http';
import { history, modelHistory, saveTurn, uncertain, uuid } from '@/lib/assistant/history';
import { publicOrigin } from '@/lib/agent/grants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Keep temporary context from crossing accounts on pre-migration portals.
function temporaryScope(ctx: AssistantContext) {
  return createHash('sha256').update(JSON.stringify([ctx.userId, ctx.tenantId, ctx.role, ctx.coachId, ctx.isStaff])).digest('hex');
}

async function assistantContextFromRequest(request: Request): Promise<AssistantContext> {
  const authorization = request.headers.get('authorization');
  if (authorization !== null) {
    const token = authorization.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) throw new AssistantAccessError(401, 'Please sign in again.');
    return assistantContextFromBearer(token);
  }
  return assistantContextFromCookies();
}

function taskError(status: number) {
  return json({ error: status === 409 ? 'This request was already submitted or the task has changed. Reopen it to check the result.'
    : 'This task is unavailable with your current access.' }, status);
}

export async function GET(request: Request) {
  try {
    const ctx = await assistantContextFromRequest(request);
    const params = new URL(request.url).searchParams;
    if (params.has('history')) {
      const thread = params.get('thread');
      const offset = Number(params.get('offset') ?? '0');
      if ((thread !== null && !uuid.test(thread)) || !Number.isSafeInteger(offset) || offset < 0) return taskError(400);
      const page = await history(ctx, { thread, offset, size: params.has('all') ? 20 : 5 });
      if (!page) return json({ installed: false, scope: temporaryScope(ctx) });
      return page.status ? taskError(page.status) : json(page);
    }
    const knowledge = await approvedKnowledge(ctx, 6);
    return json({ enabled: assistantConfigured(), canReview: canReview(ctx), suggestions: knowledge.map(item => item.question).slice(0, 4) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const ctx = await assistantContextFromRequest(request);
    const limit = checkRateLimit(`assistant:${ctx.userId}`, 20, 5 * 60_000);
    if (!limit.allowed) return json({ error: `Too many questions. Try again in ${limit.retryAfterSec} seconds.` }, 429);
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) return json({ error: 'Type a question.' }, 400);
    if (question.length > 1000) return json({ error: 'Please keep questions under 1,000 characters.' }, 400);
    if (body.client === 'mobile') {
      if (!assistantConfigured()) return json({ error: 'The assistant is not configured.' }, 503);
      const holdWrites = body.confirmed !== true;
      const result = await askAssistant(ctx, question, [], publicOrigin(request), { holdWrites });
      return json({
        ...result,
        pending_actions: result.pendingActions ?? [],
      });
    }
    const { thread, request: id, scope, version } = body;
    if ((thread != null && (typeof thread !== 'string' || !uuid.test(thread))) || typeof id !== 'string' || !uuid.test(id)
      || !Number.isSafeInteger(version) || typeof scope !== 'string') return taskError(400);
    if (!assistantConfigured()) return json({ error: 'The assistant is not configured.' }, 503);
    const page = await history(ctx, { thread, request: id, scope, version, question });
    if (page) {
      if (page.status) return taskError(page.status);
      const tools: string[] = [];
      let actions: ExecutedAction[] = [];
      let result: AskResult | undefined;
      try {
        result = await askAssistant(ctx, question, modelHistory(page.turns ?? [], question), publicOrigin(request), {
          recording: {
            tools,
            onProgress: async completed => { actions = completed; await saveTurn(ctx, id, actions); },
          },
        });
      } catch {
        // Persist partial outcomes even if a later model call failed.
      }
      await saveTurn(ctx, id, result?.actions ?? actions, { result, tools });
      const saved = await history(ctx, { thread: page.thread, scope });
      if (!saved) return json({ error: uncertain }, 503);
      return saved.status ? taskError(saved.status) : json(saved);
    }
    if (thread || scope !== temporaryScope(ctx)) return taskError(503);
    // Keep temporary chat only for portals without the history migration.
    const previous: AskTurn[] = Array.isArray(body.history)
      ? body.history.filter((turn): turn is AskTurn => !!turn && typeof turn.question === 'string' && typeof turn.answer === 'string').slice(-24)
      : [];
    return json(await askAssistant(ctx, question, previous, publicOrigin(request)));
  } catch (error) {
    if (error instanceof AssistantUnavailableError) return json({ error: error.message }, 503);
    return failure(error, 'The assistant could not answer right now.');
  }
}
