import {answerStream,type Notify} from '@/lib/assistant/answerStream';
import {jump} from '@/lib/assistant/jump';
/**
 * Ask or jump assistant.
 *  GET  → whether the assistant is available, plus approved questions to suggest.
 *  POST → { question, request, thread?, version, scope } answers and acts using the SAME MCP registry,
 *         dispatch, ledger and limits as external agents, in-process, as the
 *         signed-in person. Executed changes come back with their ledger status.
 */
import { createHash } from 'node:crypto';
import { requestContext, type AssistantContext } from '@/lib/assistant/context';
import { askAssistant, assistantConfigured, AssistantUnavailableError, type AskTurn, type AskResult, type ConfirmationCard, type ExecutedAction } from '@/lib/assistant/agent';
import { approvedKnowledge, canReview } from '@/lib/assistant/knowledge';
import { checkRateLimit } from '@/lib/rateLimit';
import { errorMessage, json, messageJson } from '@/lib/assistant/http';
import { history, modelHistory, openCards, releaseStalled, savedRequest, saveTurn, uuid } from '@/lib/assistant/history';
import { logEvent, who, type LogFields } from '@/lib/assistant/eventLog';
import { referenceFor, userMessage, type MessageCode } from '@/lib/assistant/userMessages';
import { publicOrigin } from '@/lib/agent/grants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Keep temporary context from crossing accounts on pre-migration portals.
function temporaryScope(ctx: AssistantContext) {
  return createHash('sha256').update(JSON.stringify([ctx.userId, ctx.tenantId, ctx.role, ctx.coachId, ctx.isStaff,ctx.effectiveRole,ctx.effectiveLocationIds])).digest('hex');
}

const SIGN_IN = [{ label: 'Sign in', href: '/login' }];
const code = (status: number): MessageCode => status === 401 ? 'signed_out' : status === 403 ? 'access_changed' : status === 404 ? 'task_unavailable' : status === 400 ? 'invalid_input' : 'assistant_down';
function taskError(status: number, fields: LogFields = {}) {
  return messageJson(userMessage(code(status), { links: status === 401 ? SIGN_IN : [], reference: referenceFor(fields.request_id ?? crypto.randomUUID()) }), status, fields);
}
function broken(error: unknown, fields: LogFields) {
  const { message, status } = errorMessage(error, referenceFor(fields.request_id ?? crypto.randomUUID())!);
  return messageJson(message, status, { ...fields, detail: error instanceof Error ? error.name : 'unknown' });
}

/** The chat this submission was based on is out of date, or the request was already received. */
async function conflict(ctx: AssistantContext, input: { id: string; thread: string | null; scope: string; version: number; question: string }, fields: LogFields) {
  const saved = await savedRequest(ctx, input.id);
  if (saved) {
    // Same request again (a retried connection, usually): show what it did. It never runs twice.
    logEvent('task_changed', { ...fields, http_status: 200, thread_id: saved, reason: 'repeated_request', changed: 'nothing' });
    const page = await history(ctx, { thread: saved, scope: input.scope });
    return page && !page.status ? json({ ...page, repeated: true }) : taskError(page?.status ?? 503, fields);
  }
  const page = input.thread ? await history(ctx, { thread: input.thread, scope: input.scope }) : null;
  if (!page || page.status) return taskError(page?.status ?? 503, fields);
  const repeated = (page.turns ?? []).slice(input.version).some(turn => turn.question === input.question);
  const message = userMessage('chat_moved_on');
  return messageJson(message, 409, { ...fields, thread_id: page.thread, reason: page.locked ? 'turn_pending' : 'stale_version' },
    { code: 'task_changed', thread: page.thread, chat: page, ...(repeated ? { repeated: true, message: null } : {}) });
}

export async function GET(request: Request) {
  try {
    const ctx = await requestContext(request);
    const params = new URL(request.url).searchParams;
    if (params.has('history')) {
      const sent = params.get('request');
      if (sent !== null && !uuid.test(sent)) return taskError(400);
      // "Did my message arrive?" after a lost connection.
      const thread = sent ? await savedRequest(ctx, sent) : params.get('thread');
      if (sent && !thread) return json({ received: false });
      const offset = Number(params.get('offset') ?? '0');
      if ((thread !== null && !uuid.test(thread)) || !Number.isSafeInteger(offset) || offset < 0) return taskError(400);
      const page = await history(ctx, { thread, offset, size: params.has('all') ? 20 : 5 });
      const viewer = createHash('sha256').update(ctx.userId).digest('hex').slice(0, 16);
      if (!page) return json({ installed: false, scope: temporaryScope(ctx), viewer });
      return page.status ? taskError(page.status) : json({ ...page, viewer });
    }
    const [knowledge,pages] = await Promise.all([approvedKnowledge(ctx,6),jump(ctx,params.get('q')??'')]);
    return json({ ...pages,enabled: assistantConfigured(), canReview: canReview(ctx), suggestions: knowledge.map(item => item.question).slice(0, 4) });
  } catch (error) { return broken(error, {}); }
}

/** Prompts the app sends for its own summaries and drafts; they must never change anything. */
const READ_ONLY_PROMPT = /^(?:Give a short staff summary of |Draft one short staff SMS reply for this conversation\. Do not send it\.)/;
const pendingAction = (card: ConfirmationCard) => ({ tool: 'confirmation', title: [card.action, card.person, card.amount].filter(Boolean).join(' · ') });

async function mobile(request: Request, ctx: AssistantContext, question: string, body: Record<string, unknown>) {
  if (body.confirmed === true) {
    // Older apps "confirm" by resending the whole question. That never runs anything now.
    const cards = await openCards(ctx, question);
    return json({
      interactionId: null, links: [], actions: [], needs: [], notices: [], confident: true, confirmations: cards, pending_actions: cards.map(pendingAction),
      answer: cards.length ? `Not run yet: ${cards.map(card => card.consequence).join(' ')} Update the app to confirm it here, or ask for it in the web portal. Nothing was changed.`
        : 'Nothing is waiting for you to confirm. Routine changes run as soon as you ask, so check the record before asking again.',
    });
  }
  const result = await askAssistant(ctx, question, [], publicOrigin(request), { mobile: true, request: crypto.randomUUID(), readOnly: body.read_only === true || READ_ONLY_PROMPT.test(question) });
  return json({ ...result, pending_actions: (result.confirmations ?? []).map(pendingAction) });
}

export async function POST(request: Request) {
  const started=performance.now();
  let fields: LogFields = {};
  try {
    const ctx = await requestContext(request);
    fields = { ...who(ctx), source: 'ask_or_jump' };
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const { thread, request: id, scope, version } = body;
    if (typeof id === 'string' && uuid.test(id)) fields.request_id = id;
    if (typeof thread === 'string' && uuid.test(thread)) fields.thread_id = thread;
    const limit = checkRateLimit(`assistant:${ctx.userId}`, 20, 5 * 60_000);
    if (!limit.allowed) return messageJson(userMessage('rate_limited', { retryAfterSec: limit.retryAfterSec }), 429, fields);
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 1000) return messageJson(userMessage('invalid_input', { tooLong: !!question }), 400, fields);
    if (!assistantConfigured()) return taskError(503, fields);
    if (body.client === 'mobile') return await mobile(request, ctx, question, body);
    if ((thread != null && (typeof thread !== 'string' || !uuid.test(thread))) || typeof id !== 'string' || !uuid.test(id)
      || !Number.isSafeInteger(version) || typeof scope !== 'string') return messageJson(userMessage('unexpected', { reference: referenceFor(crypto.randomUUID()) }), 400, fields);
    if (typeof thread === 'string') await releaseStalled(ctx, thread);
    const page = await history(ctx, { thread, request: id, scope, version, question });
    if (page) {
      if (page.status === 409) return await conflict(ctx, { id, thread: (thread as string | null) ?? null, scope, version: version as number, question }, fields);
      if (page.status) return taskError(page.status, fields);
      fields.thread_id = page.thread;
      const finish = async (notify?:Notify) => {
        const tools: string[] = [];
        let actions: ExecutedAction[] = [];
        let cards: ConfirmationCard[] = [];
        let result: AskResult | undefined;
        let failed: string | null = null;
        try {
          result = await askAssistant(ctx, question, modelHistory(page.turns ?? [], question), publicOrigin(request), {
            thread: page.thread, request: id, notify,
            recording: {
              tools,
              onProgress: async (completed, waiting) => { actions = [...completed]; cards = [...waiting]; await saveTurn(ctx, id, actions, undefined, cards); },
            },
          });
        } catch (error) {
          // Persist partial outcomes even if a later model call failed. The saved turn explains it.
          failed = error instanceof Error ? error.constructor.name : 'unknown';
        }
        const turn = await saveTurn(ctx, id, result?.actions ?? actions, { result, tools }, cards);
        // Same reference the saved turn shows.
        if (failed) logEvent('assistant_down', { ...fields, http_status: 200, changed: actions.length ? 'unknown' : 'nothing', reference: referenceFor(turn), detail: failed });
        const saved = await history(ctx, { thread: page.thread, scope });
        if (!saved) return taskError(503, fields);
        return saved.status ? taskError(saved.status, fields) : json(saved);
      };
      if (request.headers.get('accept') === 'application/x-ndjson')
        return answerStream(notify => finish(notify).catch(error=>broken(error,fields)),started);
      return await finish();
    }
    if (thread || scope !== temporaryScope(ctx)) return taskError(503, fields);
    // Keep temporary chat only for portals without the history migration.
    const previous: AskTurn[] = Array.isArray(body.history)
      ? body.history.filter((turn): turn is AskTurn => !!turn && typeof turn.question === 'string' && typeof turn.answer === 'string').slice(-24)
      : [];
    const finishTemporary=async(notify?:Notify)=>json(await askAssistant(ctx, question, previous, publicOrigin(request), { request:id,notify }));
    if (request.headers.get('accept') === 'application/x-ndjson')
      return answerStream(notify=>finishTemporary(notify).catch(error=>error instanceof AssistantUnavailableError ? taskError(503,fields) : broken(error,fields)),started);
    return await finishTemporary();
  } catch (error) {
    if (error instanceof AssistantUnavailableError) return taskError(503, fields);
    return broken(error, fields);
  }
}
