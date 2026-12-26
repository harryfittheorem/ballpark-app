/**
 * The one-tap decision on a confirmation card: { confirmationId, decision }.
 * Portal cookie or mobile bearer. Ownership, expiry, single use, access and
 * the record's current state are all re-checked before anything runs.
 */
import { requestContext } from '@/lib/assistant/context';
import { asAssistant, cardFrom } from '@/lib/assistant/agent';
import { cardOf, uuid } from '@/lib/assistant/history';
import { errorMessage, json, messageJson } from '@/lib/assistant/http';
import { who, type LogFields } from '@/lib/assistant/eventLog';
import { referenceFor, userMessage } from '@/lib/assistant/userMessages';
import { loadConfirmation } from '@/lib/agent/confirmations';
import { decideConfirmation } from '@/lib/agent/tools';
import { publicOrigin } from '@/lib/agent/grants';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: Request) {
  let fields: LogFields = {};
  try {
    const origin = publicOrigin(request);
    const from = request.headers.get('origin');
    if (from && from !== origin && !request.headers.has('authorization')) return messageJson(userMessage('access_changed'), 403);
    const ctx = await requestContext(request);
    fields = who(ctx);
    const limit = checkRateLimit(`assistant-confirm:${ctx.userId}`, 30, 5 * 60_000);
    if (!limit.allowed) return messageJson(userMessage('rate_limited', { retryAfterSec: limit.retryAfterSec }), 429, fields);
    const body = await request.json().catch(() => null) as { confirmationId?: unknown; decision?: unknown } | null;
    const id = body?.confirmationId, decision = body?.decision;
    if (typeof id !== 'string' || !uuid.test(id) || (decision !== 'confirm' && decision !== 'decline')) return messageJson(userMessage('confirm_expired'), 400, fields);
    fields.confirmation_id = id;
    const row = await loadConfirmation(id);
    // Someone else's card looks exactly like one that does not exist. External agents settle their own.
    if (!row || row.user_id !== ctx.userId || row.source === 'mcp') return messageJson(userMessage('confirm_expired'), 404, fields);
    const decided = await asAssistant(ctx, origin, { mobile: row.source === 'mobile', thread: row.thread_id ?? undefined, request: row.request_id ?? undefined }, d => decideConfirmation(d, row, decision));
    const now = await loadConfirmation(id) ?? row;
    const { result, state } = decided;
    return json({
      state, card: { ...cardOf(now, ctx), message: result.message ?? null },
      ...(decided.replacement ? { replacement: cardFrom(decided.replacement) } : {}),
    });
  } catch (error) {
    const reference = referenceFor(fields.confirmation_id ?? crypto.randomUUID())!;
    const { message, status } = errorMessage(error, reference);
    // The answer was lost after the tap; the tap itself is safe to check, because it can only run once.
    return messageJson(status === 500 ? userMessage('unknown_outcome', { noun: 'that', reference }) : message, status, { ...fields, detail: error instanceof Error ? error.name : 'unknown' });
  }
}
