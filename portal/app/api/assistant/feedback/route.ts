/** POST { interactionId, rating: 1 | -1 } — the asker marks an answer helpful or not. */
import { assistantContextFromCookies } from '@/lib/assistant/context';
import { rateInteraction } from '@/lib/assistant/knowledge';
import { failure, json } from '@/lib/assistant/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const ctx = await assistantContextFromCookies();
    const body = await request.json().catch(() => ({})) as { interactionId?: unknown; rating?: unknown };
    if (typeof body.interactionId !== 'string' || (body.rating !== 1 && body.rating !== -1)) return json({ error: 'interactionId and rating (1 or -1) are required.' }, 400);
    const ok = await rateInteraction(ctx, body.interactionId, body.rating);
    return ok ? json({ ok: true }) : json({ error: 'That answer was not found.' }, 404);
  } catch (error) { return failure(error); }
}
