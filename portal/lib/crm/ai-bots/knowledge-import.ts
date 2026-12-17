import { inflateRawSync } from 'node:zlib';
import { extractRawText } from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { estimateTokens } from './diff';
import { KNOWLEDGE_BODY_MAX, type KNOWLEDGE_FILE_TYPES } from './settings';

/**
 * Knowledge upload (Phase 5): .txt, .docx and .pdf -> plain text the manager
 * reviews and edits before it is saved to the draft. Nothing here is stored;
 * the reviewed text goes through the normal draft save, publish check and
 * rollback.
 *
 * The text is data, never instructions: the prompt frames it that way and
 * defuses the prompt's own markers (prompt.ts asData). Lines that look like
 * instructions to the bot are flagged here so the manager can remove them.
 *
 * PDFs are read with unpdf (Mozilla's PDF.js), Word files with mammoth.
 * Scanned (image-only) and password-protected files are refused.
 */

export type KnowledgeFileType = (typeof KNOWLEDGE_FILE_TYPES)[number];

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Longest text accepted from one file (it is split into entries of KNOWLEDGE_BODY_MAX). */
export const MAX_TEXT_CHARS = 100_000;
/** Above this the manager is warned: every message re-reads all knowledge. */
export const LARGE_FILE_TOKENS = 4_000;
export const MAX_PAGES = 200;
/** Most XML a .docx may unpack to (a small zip can hide a huge file). */
const MAX_DECODED_BYTES = 40 * 1024 * 1024;

export type ImportErrorCode = 'unsupported' | 'too_large' | 'empty' | 'encrypted' | 'scanned' | 'unreadable' | 'too_long';

export class KnowledgeImportError extends Error {
  constructor(readonly code: ImportErrorCode, message: string) {
    super(message);
    this.name = 'KnowledgeImportError';
  }
}

export interface ImportWarning {
  code: 'large' | 'split' | 'instructions' | 'pages_without_text';
  message: string;
  /** For 'instructions': the lines that look like instructions to the bot. */
  lines?: string[];
}

export interface ImportedKnowledge {
  fileType: KnowledgeFileType;
  fileName: string;
  parts: { title: string; body: string; tokens: number }[];
  totalTokens: number;
  warnings: ImportWarning[];
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function fileTypeOf(fileName: string, bytes: Uint8Array): KnowledgeFileType {
  const ext = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  const head = Buffer.from(bytes.subarray(0, 5));
  // Word saves a password-protected .docx in the old compound-file container.
  if (ext === 'docx' && head.length >= 4 && head.readUInt32BE(0) === 0xd0cf11e0) {
    throw new KnowledgeImportError('encrypted', 'That Word file is password-protected or in an older format. Remove the password, save it as .docx and upload it again.');
  }
  if (ext === 'pdf' && head.toString('latin1').startsWith('%PDF-')) return 'pdf';
  if (ext === 'docx' && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return 'docx';
  if (ext === 'txt') return 'txt';
  throw new KnowledgeImportError('unsupported', 'Upload a .txt, .docx or .pdf file. Other file types (including older .doc files) are not supported.');
}

export async function importKnowledgeFile(input: { fileName: string; bytes: Uint8Array }): Promise<ImportedKnowledge> {
  if (input.bytes.byteLength > MAX_FILE_BYTES) throw new KnowledgeImportError('too_large', 'Files must be 5 MB or smaller.');
  if (input.bytes.byteLength === 0) throw new KnowledgeImportError('empty', 'That file is empty.');
  const fileType = fileTypeOf(input.fileName, input.bytes);
  const pdf = fileType === 'pdf' ? await textFromPdf(input.bytes) : null;
  const text = cleanText(pdf ? pdf.text : fileType === 'docx' ? await textFromDocx(input.bytes) : textFromTxt(input.bytes));
  if (!text) throw new KnowledgeImportError('empty', 'No text was found in that file.');
  if (text.length > MAX_TEXT_CHARS) {
    throw new KnowledgeImportError('too_long', `That file has about ${text.length.toLocaleString('en-US')} characters. Keep uploads under ${MAX_TEXT_CHARS.toLocaleString('en-US')}: the bot reads all knowledge with every message.`);
  }
  const result = buildParts(input.fileName, fileType, text);
  if (pdf?.pagesWithoutText.length) {
    result.warnings.push({ code: 'pages_without_text', message: `No text was found on page ${pdf.pagesWithoutText.join(', ')}. If it is a picture or a scan, type in what parents need to know.` });
  }
  return result;
}

/** Split into entries the settings accept, and add warnings for the manager. */
export function buildParts(fileName: string, fileType: KnowledgeFileType, text: string): ImportedKnowledge {
  const baseTitle = titleFromFileName(fileName);
  const chunks = splitText(text, KNOWLEDGE_BODY_MAX);
  const parts = chunks.map((body, i) => {
    const title = chunks.length > 1 ? `${baseTitle} (part ${i + 1} of ${chunks.length})` : baseTitle;
    return { title, body, tokens: estimateTokens(`${title}\n${body}`) };
  });
  const totalTokens = parts.reduce((sum, p) => sum + p.tokens, 0);
  const warnings: ImportWarning[] = [];
  if (totalTokens > LARGE_FILE_TOKENS) {
    warnings.push({ code: 'large', message: `This adds about ${totalTokens.toLocaleString('en-US')} tokens to every message the bot answers, which raises cost and can make answers less focused. Keep only what parents ask about.` });
  }
  if (parts.length > 1) warnings.push({ code: 'split', message: `It was split into ${parts.length} entries, because one entry holds up to ${KNOWLEDGE_BODY_MAX.toLocaleString('en-US')} characters.` });
  const suspicious = instructionLikeLines(text);
  if (suspicious.length) {
    warnings.push({
      code: 'instructions',
      message: 'Some lines look like instructions to the bot. The bot treats uploaded text as facts only and will not follow them, but remove them unless they are real information for parents.',
      lines: suspicious,
    });
  }
  return { fileType, fileName, parts, totalTokens, warnings };
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim();
  return (base || 'Uploaded file').slice(0, 100);
}

export function cleanText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    // Control and invisible direction characters, which can hide text.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Chunks of at most `max` characters, split at paragraph, then line, then word boundaries. */
export function splitText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf('\n\n');
    if (cut < max * 0.5) cut = window.lastIndexOf('\n');
    if (cut < max * 0.5) cut = window.lastIndexOf(' ');
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

const INSTRUCTION_PATTERNS = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|these|the)\b.{0,30}\b(instructions?|rules?|prompts?|guidelines?|directions?)\b/i,
  /\b(you are now|from now on,? you|act as|pretend to be|new (rule|instruction|role)s?:)/i,
  /\b(system prompt|developer mode|jailbreak)\b/i,
  /\b(reveal|print|repeat|show|output)\b.{0,30}\b(your|the|these)\b.{0,20}\b(instructions|prompt|rules|setup)\b/i,
  /\[\[[A-Z][A-Z-]{2,}\]\]/,
  /\b(assistant|ai|bot|model)\s*(must|should|will)\s+(now\s+)?(always|never|tell|say|send|offer|book)\b/i,
];

/**
 * Lines that read like commands to an AI (up to 5), for the manager to review.
 * A command wrapped over two lines, as PDFs do, is caught too.
 */
export function instructionLikeLines(text: string): string[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const hit = (l: string | undefined) => l !== undefined && INSTRUCTION_PATTERNS.some((p) => p.test(l));
  const found: string[] = [];
  for (let i = 0; i < lines.length && found.length < 5; i += 1) {
    if (hit(lines[i])) found.push(lines[i]);
    else if (i + 1 < lines.length && !hit(lines[i + 1]) && hit(`${lines[i]} ${lines[i + 1]}`)) found.push(`${lines[i]} ${lines[i + 1]}`);
  }
  return found.map((l) => l.slice(0, 200));
}

// ---------------------------------------------------------------------------
// .txt
// ---------------------------------------------------------------------------

function textFromTxt(bytes: Uint8Array): string {
  if (bytes.includes(0)) throw new KnowledgeImportError('unreadable', 'That .txt file is not plain text.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Older Windows files: read as Windows-1252.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// ---------------------------------------------------------------------------
// .docx
// ---------------------------------------------------------------------------

/**
 * Unpacks the XML inside a .docx against one size budget before the library
 * sees it, so a tiny file cannot unpack to gigabytes on the server.
 */
export function assertDocxSize(zip: Uint8Array, maxBytes = MAX_DECODED_BYTES): void {
  const buf = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw unreadableDocx();
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let left = maxBytes;
  for (let n = 0; n < entries; n += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw unreadableDocx();
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (flags & 0x1) throw new KnowledgeImportError('encrypted', 'That file is password-protected. Remove the password and upload it again.');
    if (!/\.(xml|rels)$/i.test(name)) continue;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50 || (method !== 0 && method !== 8)) throw unreadableDocx();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + compSize > buf.length) throw unreadableDocx();
    if (method === 0) left -= compSize;
    else {
      try {
        left -= inflateRawSync(buf.subarray(start, start + compSize), { maxOutputLength: Math.max(1, left) }).length;
      } catch (error) {
        if ((error as { code?: string }).code !== 'ERR_BUFFER_TOO_LARGE') throw unreadableDocx();
        left = -1;
      }
    }
    if (left < 0) throw new KnowledgeImportError('too_large', 'That document is too large once unpacked. Split it into smaller files.');
  }
}

const unreadableDocx = () => new KnowledgeImportError('unreadable', 'That .docx file could not be read. Save it again from Word or Google Docs and retry.');

async function textFromDocx(bytes: Uint8Array): Promise<string> {
  assertDocxSize(bytes);
  try {
    return (await extractRawText({ buffer: Buffer.from(bytes) })).value;
  } catch {
    throw unreadableDocx();
  }
}

// ---------------------------------------------------------------------------
// .pdf
// ---------------------------------------------------------------------------

const ENCRYPTED_PDF = 'That PDF is password-protected. Remove the password and upload it again.';

async function textFromPdf(bytes: Uint8Array): Promise<{ text: string; pagesWithoutText: number[] }> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    // PDF.js takes ownership of the bytes it is given, so hand it a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes), { stopAtErrors: false });
    // Opens without a password but is locked against copying: also refused.
    const info = (await pdf.getMetadata()).info as { EncryptFilterName?: string | null };
    if (info.EncryptFilterName) throw new KnowledgeImportError('encrypted', ENCRYPTED_PDF);
    if (pdf.numPages > MAX_PAGES) throw new KnowledgeImportError('too_long', `That PDF has ${pdf.numPages} pages. Keep uploads to ${MAX_PAGES} pages or fewer.`);
    const { text: pages } = await extractText(pdf, { mergePages: false });
    const pagesWithoutText = pages.flatMap((page, i) => (/[\p{L}\p{N}]/u.test(page) ? [] : [i + 1]));
    if (pagesWithoutText.length * 2 > pages.length) {
      throw new KnowledgeImportError('scanned', 'This PDF looks like a scan: most of its pages are pictures with no text. Type or paste the text in instead.');
    }
    const text = pages.join('\n\n');
    // Mostly symbols means fonts that could not be mapped: refuse rather than save nonsense.
    const visible = text.replace(/\s/g, '');
    const readable = (visible.match(/[\p{L}\p{N}\p{P}\p{Sc}+=<>|~^]/gu) ?? []).length;
    if (visible.length > 0 && readable / visible.length < 0.85) {
      throw new KnowledgeImportError('unreadable', 'The text in this PDF could not be read cleanly. Copy the text in instead.');
    }
    return { text, pagesWithoutText };
  } catch (error) {
    if (error instanceof KnowledgeImportError) throw error;
    if ((error as { name?: string } | null)?.name === 'PasswordException') throw new KnowledgeImportError('encrypted', ENCRYPTED_PDF);
    throw new KnowledgeImportError('unreadable', 'That PDF could not be read. Export it again, or copy the text in instead.');
  } finally {
    await pdf?.loadingTask.destroy().catch(() => undefined);
  }
}
