import { portalSend } from './moneyLive';
import type { OwnerState } from './types';

export interface AssistantPendingAction {
  tool: string;
  title: string;
}

/** One critical action the server is holding for a single tap. */
export interface AssistantConfirmation {
  id: string;
  action: string;
  person: string | null;
  location: string | null;
  amount: string | null;
  consequence: string;
  confirmLabel: string;
}

export interface AssistantAnswer {
  ok: boolean;
  answer: string;
  pendingActions: AssistantPendingAction[];
  confirmations: AssistantConfirmation[];
  needsConfirmation: boolean;
  error: string | null;
}

export const ASSISTANT_UNAVAILABLE =
  'The front desk assistant is not available from this phone. Nothing was changed.';
const LOST_ANSWER =
  "The connection dropped before the answer arrived. I couldn't confirm whether anything changed. Check the record before asking again.";
/** Routine changes run inside this request, so give it the time the portal gives itself. */
const ASK_TIMEOUT_MS = 180_000;

const plain = (answer: string, error: string | null = null): AssistantAnswer =>
  ({ ok: !error, answer: error ? '' : answer, pendingActions: [], confirmations: [], needsConfirmation: false, error });

/** The same short list the portal enforces: money, membership cancellations, deletions and bulk sends. */
const CRITICAL = /\b(charge|refund|retry|sell|waive|delete)\b|\bcancel\b.*\b(membership|plan)\b/;
const ROUTINE = /\b(cancel|pause|book|add|text|send|swap|check in|promote)\b/;

function previewAnswer(question: string, state: OwnerState): AssistantAnswer {
  const text = question.trim();
  const lower = text.toLowerCase();
  const maya = state.members.find((member) => member.name.toLowerCase().includes('maya'));
  if (CRITICAL.test(lower)) {
    const card: AssistantConfirmation = {
      id: 'preview', action: 'Confirm this change', person: null, location: null, amount: null,
      consequence: `“${text}” would change money or access for a family.`, confirmLabel: 'Confirm',
    };
    return {
      ok: true, answer: 'Check the details, then choose.', pendingActions: [{ tool: 'confirmation', title: text }],
      confirmations: [card], needsConfirmation: true, error: null,
    };
  }
  if (ROUTINE.test(lower)) return plain('This runs right away on a live account. In this preview nothing was changed.');
  if (lower.includes('maya') && maya) {
    return plain(`${maya.name} is on ${maya.packName} with ${maya.credits ?? 'unlimited'} credits. Parent: ${maya.parentName}.`);
  }
  if (lower.includes('lead')) {
    const leads = state.threads.filter((thread) => !thread.familyId).map((thread) => thread.name);
    return plain(leads.length ? `Open leads: ${leads.join(', ')}.` : 'No open leads are on file.');
  }
  if (lower.includes('how many') || lower.includes('who')) {
    return plain(`${state.members.filter((member) => member.locationId === state.locationId).length} athletes are on this location’s people list.`);
  }
  return plain(`Here is what this location shows for “${text}”.`);
}

const textOrNull = (value: unknown) => (typeof value === 'string' && value ? value : null);
function readConfirmations(value: unknown): AssistantConfirmation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const card = item as Record<string, unknown> | null;
    if (!card || typeof card.id !== 'string' || typeof card.consequence !== 'string' || (card.status && card.status !== 'pending')) return [];
    return [{
      id: card.id, action: textOrNull(card.action) ?? 'Confirm this change', person: textOrNull(card.person), location: textOrNull(card.location),
      amount: textOrNull(card.amount), consequence: card.consequence, confirmLabel: textOrNull(card.confirmLabel) ?? textOrNull(card.confirm_button) ?? 'Confirm',
    }];
  });
}

export async function askPortalAssistant(input: {
  question: string;
  preview: boolean;
  state: OwnerState;
  /** Summaries and drafts: the portal offers no tool that can change anything. */
  readOnly?: boolean;
}): Promise<AssistantAnswer> {
  const question = input.question.trim();
  if (!question) return plain('', 'Please type a question. Nothing was changed.');
  if (input.preview) return previewAnswer(question, input.state);

  const result = await portalSend('POST', '/api/assistant', {
    question,
    client: 'mobile',
    ...(input.readOnly ? { read_only: true } : {}),
  }, ASK_TIMEOUT_MS);
  if (!result.ok) return plain('', result.status === 0 && !input.readOnly ? LOST_ANSWER : result.message || ASSISTANT_UNAVAILABLE);
  const json = result.json ?? {};
  const confirmations = readConfirmations(json.confirmations);
  return {
    ok: true,
    answer: textOrNull(json.answer) ?? 'The assistant did not return an answer.',
    pendingActions: confirmations.map((card) => ({ tool: 'confirmation', title: card.action })),
    confirmations,
    needsConfirmation: confirmations.length > 0,
    error: null,
  };
}

/** Settle one card by its id. The question is never sent again, and the portal runs it at most once. */
export async function decideAssistantConfirmation(input: {
  id: string;
  decision: 'confirm' | 'decline';
  preview: boolean;
}): Promise<AssistantAnswer> {
  if (input.preview) {
    return plain(input.decision === 'confirm' ? 'Confirmed in this preview. Nothing was changed on a live account.' : 'OK, I didn’t do it. Nothing was changed.');
  }
  const result = await portalSend('POST', '/api/assistant/confirm', { confirmationId: input.id, decision: input.decision }, ASK_TIMEOUT_MS);
  if (!result.ok) {
    return plain('', result.status === 0
      ? "I couldn't check whether it went through. Check the record before asking again."
      : result.message || ASSISTANT_UNAVAILABLE);
  }
  const json = result.json ?? {};
  const card = json.card as { action?: unknown; message?: Record<string, unknown> | null } | undefined;
  const message = card?.message;
  const answer = message
    ? [message.message, message.changedText, message.nextStep].filter((part): part is string => typeof part === 'string' && !!part)
      .filter((part, index, all) => index === 0 || !all[0].toLowerCase().includes(part.toLowerCase().replace(/\.$/, ''))).join(' ')
    : `Done: ${textOrNull(card?.action) ?? 'the change'}.`;
  const replacement = json.replacement ? readConfirmations([json.replacement]) : [];
  return { ...plain(answer), pendingActions: replacement.map((item) => ({ tool: 'confirmation', title: item.action })), confirmations: replacement, needsConfirmation: replacement.length > 0 };
}

/** Names repeat, so a member is asked for by their player id, which the portal's tools accept. */
export function summaryQuestion(name: string, kidId?: string | null): string {
  const who = kidId
    ? `the player with kidId ${kidId} (${name}). Use that kidId; other players may share the name, so do not ask which one and do not mention the id`
    : name;
  return `Give a short staff summary of ${who}. Read only. Do not change or charge anything.`;
}

export async function summarizePerson(input: {
  name: string;
  /** Members only. Leads have no player record. */
  kidId?: string | null;
  preview: boolean;
  state: OwnerState;
  fallback: string;
}): Promise<string | null> {
  if (input.preview) return input.fallback;
  const result = await askPortalAssistant({
    question: summaryQuestion(input.name, input.kidId),
    preview: false,
    state: input.state,
    readOnly: true,
  });
  if (!result.ok || !result.answer) return null;
  return result.answer;
}
