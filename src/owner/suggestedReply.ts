import { askPortalAssistant } from './askAssistant';
import type { MessageThread, OwnerState } from './types';

export function previewSuggestedReply(thread: MessageThread): string {
  const last = [...thread.messages].reverse().find((message) => message.from === 'them')?.text ?? '';
  if (/eval|saturday/i.test(last)) {
    return 'Yes — we have Saturday hitting eval spots. What time works for your athlete?';
  }
  if (/move|trial|time/i.test(last)) {
    return 'I can look at that time. Reply with the day that works and I will check the schedule.';
  }
  return `Thanks for writing, ${thread.name.split(' ')[0] || 'there'}. How can we help?`;
}

export async function draftSuggestedReply(input: {
  thread: MessageThread;
  preview: boolean;
  state: OwnerState;
}): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (input.preview) return { ok: true, text: previewSuggestedReply(input.thread) };
  const transcript = input.thread.messages
    .map((message) => `${message.from === 'us' ? 'Staff' : input.thread.name}: ${message.text}`)
    .join('\n')
    .slice(0, 800);
  const result = await askPortalAssistant({
    question: `Draft one short staff SMS reply for this conversation. Do not send it. Do not change any records. Conversation:\n${transcript}`,
    preview: false,
    state: input.state,
    confirmed: false,
  });
  if (!result.ok || !result.answer.trim()) {
    return { ok: false, error: result.error || 'The assistant could not draft a reply. Nothing was sent.' };
  }
  return { ok: true, text: result.answer.trim() };
}
