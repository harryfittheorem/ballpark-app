import { NextResponse } from 'next/server';

import { requireOwnerAdmin, type UserLookup } from '@/lib/mobileStaffAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/owner/voice-transcribe
 * Native Ask-bar recordings are transcribed here. Browser speech recognition
 * stays on the device. If no speech key is configured, the phone is told to type.
 */
export async function POST(req: Request, _ctx?: unknown, lookup?: UserLookup) {
  const auth = await requireOwnerAdmin(req, lookup);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null) as { audio?: string; mime?: string } | null;
  const audio = body?.audio?.trim() ?? '';
  if (!audio) return NextResponse.json({ error: 'No recording was received. Type the request.' }, { status: 400 });

  const key = process.env.OPENAI_API_KEY || process.env.VOICE_TRANSCRIBE_API_KEY || '';
  if (!key) {
    return NextResponse.json({
      error: 'Voice transcription is not configured on the front desk. Type the request. Nothing was changed.',
    }, { status: 503 });
  }

  const bytes = Buffer.from(audio, 'base64');
  const form = new FormData();
  form.set('model', 'whisper-1');
  form.set('file', new Blob([bytes], { type: body?.mime || 'audio/m4a' }), 'ask.m4a');

  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  const json = await response.json().catch(() => null) as { text?: string; error?: { message?: string } } | null;
  if (!response.ok || !json?.text) {
    return NextResponse.json({
      error: json?.error?.message || 'Voice input could not transcribe on this phone. Type the request. Nothing was changed.',
    }, { status: 502 });
  }
  return NextResponse.json({ ok: true, text: json.text });
}
