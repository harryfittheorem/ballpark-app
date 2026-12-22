import { ownerRoute } from '@/lib/owner/scope';
import { z } from 'zod';
import { importKnowledgeFile, KnowledgeImportError, MAX_FILE_BYTES } from '@/lib/crm/ai-bots/knowledge-import';
import { canEdit, EDIT_DENIED, json, loadBot, staffContext, type BotParams } from '@/lib/crm/ai-bots/manager';
import { createServiceClient } from '@/lib/supabase/serviceClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST multipart { file } -> the file's text, split into knowledge entries,
 * with a token estimate and warnings, for the manager to review and edit.
 * Nothing is saved here: the reviewed text is saved with the draft, and goes
 * through the publish check and rollback like any other setting. The file
 * itself is not kept. Owners and location admins only.
 */
async function onPOST(request: Request, { params }: BotParams) {
  const ctx = await staffContext(request);
  if (ctx instanceof Response) return ctx;
  if (!canEdit(ctx)) return json({ error: EDIT_DENIED }, 403);
  const botId = z.string().uuid().safeParse((await params).botId);
  if (!botId.success) return json({ error: 'Bot not found.' }, 404);
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > MAX_FILE_BYTES + 64 * 1024) return json({ error: 'Files must be 5 MB or smaller.' }, 413);
  try {
    const bot = await loadBot(ctx, botId.data, createServiceClient());
    if (!bot) return json({ error: 'Bot not found.' }, 404);
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') return json({ error: 'Choose a .txt, .docx or .pdf file.' }, 400);
    if (file.size > MAX_FILE_BYTES) return json({ error: 'Files must be 5 MB or smaller.' }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await importKnowledgeFile({ fileName: file.name.slice(0, 200), bytes });
    return json(result);
  } catch (error) {
    if (error instanceof KnowledgeImportError) return json({ error: error.message, code: error.code }, error.code === 'too_large' ? 413 : 422);
    return json({ error: 'That file could not be read. Try again, or copy the text in instead.' }, 503);
  }
}

export const POST = ownerRoute(onPOST, { crm: true });
