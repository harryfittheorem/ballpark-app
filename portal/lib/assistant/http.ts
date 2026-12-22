import { NextResponse } from 'next/server';
import { AssistantAccessError } from '@/lib/assistant/context';
import { AgentUnavailableError } from '@/lib/agent/unavailable';
import { ToolInputError } from './toolKit';
import { PlainError } from './plainError';
import { messageText, referenceFor, userMessage, type UserMessage } from './userMessages';
import { logEvent, type LogFields } from './eventLog';

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** `error` stays plain text for older clients; `message` is the structured version. */
export function messageJson(message: UserMessage, status: number, fields: LogFields = {}, extra: Record<string, unknown> = {}) {
  logEvent(message.code, { ...fields, http_status: status, changed: message.changed, reference: message.reference });
  return json({ error: messageText(message), message, ...extra }, status);
}

/** What an unexpected throw means for the person. Never carries the error's own text. */
export function errorMessage(error: unknown, reference: string): { message: UserMessage; status: number } {
  if (error instanceof AssistantAccessError) return { status: error.status, message: error.status === 401
    ? userMessage('signed_out', { links: [{ label: 'Sign in', href: '/login' }], reference }) : userMessage('access_changed') };
  if (error instanceof AgentUnavailableError) return { status: error.status, message: userMessage('assistant_down', { reference }) };
  if (error instanceof ToolInputError) return { status: 409, message: userMessage(error.user?.code ?? 'unexpected', { ...error.user?.params, reference }) };
  return { status: 500, message: userMessage('unexpected', { reference }) };
}

export function failure(error: unknown, fallback = 'Something went wrong on our side. Try again.') {
  if (error instanceof AssistantAccessError || error instanceof AgentUnavailableError || error instanceof PlainError) {
    return json({ error: error.message }, error instanceof PlainError ? 500 : error.status);
  }
  const reference = referenceFor(crypto.randomUUID());
  logEvent('unexpected', { http_status: 500, reference, detail: error instanceof Error ? error.name : 'unknown' });
  return json({ error: `${fallback} (${reference})` }, 500);
}
