import { portalSend } from './moneyLive';
import type { OwnerState } from './types';

export interface AssistantPendingAction {
  tool: string;
  title: string;
}

export interface AssistantAnswer {
  ok: boolean;
  answer: string;
  pendingActions: AssistantPendingAction[];
  needsConfirmation: boolean;
  error: string | null;
}

export const ASSISTANT_UNAVAILABLE =
  'The front desk assistant is not available from this phone. Nothing was changed.';

function previewAnswer(question: string, state: OwnerState, confirmed = false): AssistantAnswer {
  const text = question.trim();
  const lower = text.toLowerCase();
  const mutating = /\b(charge|refund|cancel|pause|book|add|retry|sell|text|send|delete|waive|swap|check in)\b/.test(lower);
  const maya = state.members.find((member) => member.name.toLowerCase().includes('maya'));
  let answer = `Here is what this location shows for “${text}”.`;
  if (lower.includes('maya') && maya) {
    answer = `${maya.name} is on ${maya.packName} with ${maya.credits ?? 'unlimited'} credits. Parent: ${maya.parentName}.`;
  } else if (lower.includes('lead')) {
    const leads = state.threads.filter((thread) => !thread.familyId).map((thread) => thread.name);
    answer = leads.length ? `Open leads: ${leads.join(', ')}.` : 'No open leads are on file.';
  } else if (lower.includes('how many') || lower.includes('who')) {
    answer = `${state.members.filter((member) => member.locationId === state.locationId).length} athletes are on this location’s people list.`;
  }
  if (mutating && !confirmed) {
    return {
      ok: true,
      answer: `${answer} This would change data or charge money. Confirm before it runs.`,
      pendingActions: [{ tool: 'preview-write', title: text }],
      needsConfirmation: true,
      error: null,
    };
  }
  if (mutating && confirmed) {
    return {
      ok: true,
      answer: 'Confirmed in this preview. Nothing was changed on a live account.',
      pendingActions: [],
      needsConfirmation: false,
      error: null,
    };
  }
  return { ok: true, answer, pendingActions: [], needsConfirmation: false, error: null };
}

export async function askPortalAssistant(input: {
  question: string;
  preview: boolean;
  state: OwnerState;
  confirmed?: boolean;
}): Promise<AssistantAnswer> {
  const question = input.question.trim();
  if (!question) {
    return { ok: false, answer: '', pendingActions: [], needsConfirmation: false, error: 'Type a question. Nothing was changed.' };
  }
  if (input.preview) return previewAnswer(question, input.state, !!input.confirmed);

  const result = await portalSend('POST', '/api/assistant', {
    question,
    client: 'mobile',
    hold_writes: !input.confirmed,
    confirmed: !!input.confirmed,
  });
  if (!result.ok) {
    return {
      ok: false,
      answer: '',
      pendingActions: [],
      needsConfirmation: false,
      error: result.message || ASSISTANT_UNAVAILABLE,
    };
  }
  const json = result.json ?? {};
  const answer = typeof json.answer === 'string' ? json.answer : '';
  const pending = Array.isArray(json.pending_actions)
    ? json.pending_actions.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const row = item as { tool?: unknown; title?: unknown };
      if (typeof row.tool !== 'string') return [];
      return [{ tool: row.tool, title: typeof row.title === 'string' ? row.title : row.tool }];
    })
    : [];
  return {
    ok: true,
    answer: answer || 'The assistant did not return an answer.',
    pendingActions: pending,
    needsConfirmation: pending.length > 0 && !input.confirmed,
    error: null,
  };
}

export async function summarizePerson(input: {
  name: string;
  preview: boolean;
  state: OwnerState;
  fallback: string;
}): Promise<string | null> {
  if (input.preview) return input.fallback;
  const result = await askPortalAssistant({
    question: `Give a short staff summary of ${input.name}. Read only. Do not change or charge anything.`,
    preview: false,
    state: input.state,
    confirmed: false,
  });
  if (!result.ok || !result.answer) return null;
  return result.answer;
}
