import { portalSend } from './moneyLive';

export interface CallRecap {
  callId: string;
  threadId: string;
  personName: string;
  summary: string;
  outcome: string;
  followUp: string;
  atLabel: string;
}

export function previewCallRecap(threadId: string, personName: string): CallRecap {
  return {
    callId: `preview-${threadId}`,
    threadId,
    personName,
    summary: `${personName} asked about the next opening and whether a Saturday eval is available.`,
    outcome: 'Follow up',
    followUp: `Text ${personName} the Saturday eval times. Do not send until staff press Send.`,
    atLabel: 'Just now',
  };
}

export function recapFromVoiceSession(session: {
  id?: string;
  thread_id?: string;
  phase?: string;
  messages?: Array<{ kind?: string; text?: string }>;
}, personName: string): CallRecap | null {
  const messages = session.messages ?? [];
  const recap = messages.find((item) => item.kind === 'recap')?.text?.trim() ?? '';
  const followUp = messages.find((item) => item.kind === 'followup')?.text?.trim() ?? '';
  if (!recap && !followUp) return null;
  return {
    callId: String(session.id ?? ''),
    threadId: String(session.thread_id ?? ''),
    personName,
    summary: recap || 'The call ended. No recap text was stored yet.',
    outcome: session.phase === 'ended' ? 'Call ended' : (session.phase || 'Unknown'),
    followUp: followUp || 'No follow-up draft was stored. Nothing was sent.',
    atLabel: 'Just now',
  };
}

export async function loadCallRecap(input: {
  preview: boolean;
  locationId: string;
  threadId: string;
  callId: string | null;
  personName: string;
}): Promise<CallRecap> {
  if (input.preview || !input.callId) return previewCallRecap(input.threadId, input.personName);
  const result = await portalSend(
    'GET',
    `/api/crm/calls/session?location_id=${encodeURIComponent(input.locationId)}&call_id=${encodeURIComponent(input.callId)}`,
  );
  const session = result.json?.session;
  if (result.ok && session && typeof session === 'object') {
    const parsed = recapFromVoiceSession(session as { id?: string; thread_id?: string; phase?: string; messages?: Array<{ kind?: string; text?: string }> }, input.personName);
    if (parsed) return parsed;
  }
  return {
    callId: input.callId,
    threadId: input.threadId,
    personName: input.personName,
    summary: result.ok
      ? 'The call ended. The portal has not stored a recap for this call yet.'
      : (result.message || 'The call recap could not be loaded.'),
    outcome: 'Call ended',
    followUp: 'No follow-up was sent. Draft one in Messages if you want to reply.',
    atLabel: 'Just now',
  };
}
