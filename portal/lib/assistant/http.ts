import { NextResponse } from 'next/server';
import { AssistantAccessError } from '@/lib/assistant/context';
import { AgentUnavailableError } from '@/lib/agent/unavailable';

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export function failure(error: unknown, fallback = 'Something went wrong.') {
  if (error instanceof AssistantAccessError || error instanceof AgentUnavailableError) return json({ error: error.message }, error.status);
  return json({ error: error instanceof Error ? error.message : fallback }, 500);
}
