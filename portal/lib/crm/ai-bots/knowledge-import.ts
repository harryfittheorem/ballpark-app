import { inflateRawSync } from 'node:zlib';
import {
  decodePDFRawStream, EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, type PDFObject,
} from 'pdf-lib';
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
 * Built only on Node's zlib and pdf-lib (already a dependency). PDF support
 * covers text PDFs, including the ToUnicode maps that Word and Google Docs
 * exports use; scanned PDFs (images) have no text and are refused.
 */

export type KnowledgeFileType = (typeof KNOWLEDGE_FILE_TYPES)[number];

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Longest text accepted from one file (it is split into entries of KNOWLEDGE_BODY_MAX). */
export const MAX_TEXT_CHARS = 100_000;
/** Above this the manager is warned: every message re-reads all knowledge. */
export const LARGE_FILE_TOKENS = 4_000;
const MAX_PAGES = 200;
const MAX_DECODED_BYTES = 40 * 1024 * 1024;

export type ImportErrorCode = 'unsupported' | 'too_large' | 'empty' | 'encrypted' | 'unreadable' | 'too_long';

export class KnowledgeImportError extends Error {
  constructor(readonly code: ImportErrorCode, message: string) {
    super(message);
    this.name = 'KnowledgeImportError';
  }
}

export interface ImportWarning {
  code: 'large' | 'split' | 'instructions';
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
  if (ext === 'pdf' && head.toString('latin1').startsWith('%PDF-')) return 'pdf';
  if (ext === 'docx' && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return 'docx';
  if (ext === 'txt') return 'txt';
  throw new KnowledgeImportError('unsupported', 'Upload a .txt, .docx or .pdf file. Other file types (including older .doc files) are not supported.');
}

export async function importKnowledgeFile(input: { fileName: string; bytes: Uint8Array }): Promise<ImportedKnowledge> {
  if (input.bytes.byteLength > MAX_FILE_BYTES) throw new KnowledgeImportError('too_large', 'Files must be 5 MB or smaller.');
  if (input.bytes.byteLength === 0) throw new KnowledgeImportError('empty', 'That file is empty.');
  const fileType = fileTypeOf(input.fileName, input.bytes);
  const raw = fileType === 'txt' ? textFromTxt(input.bytes) : fileType === 'docx' ? textFromDocx(input.bytes) : await textFromPdf(input.bytes);
  const text = cleanText(raw);
  if (!text) throw new KnowledgeImportError('empty', fileType === 'pdf' ? 'No text was found in this PDF. It may be a scan; copy the text in instead.' : 'No text was found in that file.');
  if (text.length > MAX_TEXT_CHARS) {
    throw new KnowledgeImportError('too_long', `That file has about ${text.length.toLocaleString('en-US')} characters. Keep uploads under ${MAX_TEXT_CHARS.toLocaleString('en-US')}: the bot reads all knowledge with every message.`);
  }
  return buildParts(input.fileName, fileType, text);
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

/** Lines that read like commands to an AI (up to 5), for the manager to review. */
export function instructionLikeLines(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && INSTRUCTION_PATTERNS.some((p) => p.test(l))).slice(0, 5).map((l) => l.slice(0, 200));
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
// .docx (a zip with word/document.xml)
// ---------------------------------------------------------------------------

/** One file from a zip (stored or deflated); null when absent. */
export function readZipEntry(zip: Uint8Array, wanted: string, maxBytes: number): Buffer | null {
  const buf = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const corrupt = () => new KnowledgeImportError('unreadable', 'That .docx file could not be read. Save it again from Word or Google Docs and retry.');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw corrupt();
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw corrupt();
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== wanted) continue;
    if (flags & 0x1) throw new KnowledgeImportError('encrypted', 'That file is password-protected. Remove the password and upload it again.');
    if (compSize === 0xffffffff || local === 0xffffffff || local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw corrupt();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + compSize > buf.length) throw corrupt();
    const data = buf.subarray(start, start + compSize);
    if (method === 0) return data.length > maxBytes ? (() => { throw corrupt(); })() : Buffer.from(data);
    if (method !== 8) throw corrupt();
    try {
      return inflateRawSync(data, { maxOutputLength: maxBytes });
    } catch {
      throw new KnowledgeImportError('too_large', 'That document is too large once unpacked. Split it into smaller files.');
    }
  }
  return null;
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return XML_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Paragraph text from WordprocessingML (body text only). */
export function docxXmlToText(xml: string): string {
  const out: string[] = [];
  for (const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g)) {
    if (m[1] !== undefined) out.push(decodeXmlEntities(m[1]));
    else if (m[0].startsWith('<w:tab')) out.push('\t');
    else out.push('\n');
  }
  return out.join('');
}

function textFromDocx(bytes: Uint8Array): string {
  const xml = readZipEntry(bytes, 'word/document.xml', MAX_DECODED_BYTES);
  if (!xml) throw new KnowledgeImportError('unreadable', 'That .docx file has no document text. Save it again from Word or Google Docs and retry.');
  return docxXmlToText(xml.toString('utf8'));
}

// ---------------------------------------------------------------------------
// .pdf (text PDFs)
// ---------------------------------------------------------------------------

interface CMap { width: 1 | 2; map: Map<number, string> }

function hexToUnicode(hex: string): string {
  const units: number[] = [];
  for (let i = 0; i + 4 <= hex.length; i += 4) units.push(parseInt(hex.slice(i, i + 4), 16));
  if (hex.length % 4 === 2) units.push(parseInt(hex.slice(-2), 16));
  return String.fromCharCode(...units);
}

/** A ToUnicode CMap: bfchar and bfrange entries, and the code width. */
export function parseToUnicodeCMap(text: string): CMap {
  const map = new Map<number, string>();
  const space = /begincodespacerange\s*<([0-9a-f]+)>/i.exec(text);
  const width: 1 | 2 = space && space[1].length <= 2 ? 1 : 2;
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/gi)) {
    for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]*)>/gi)) map.set(parseInt(m[1], 16), hexToUnicode(m[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/gi)) {
    for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(<([0-9a-f]+)>|\[([^\]]*)\])/gi)) {
      const lo = parseInt(m[1], 16);
      const hi = Math.min(parseInt(m[2], 16), lo + 0xffff);
      if (m[4] !== undefined) {
        const base = m[4];
        const last = parseInt(base.slice(-4) || base, 16);
        const prefix = base.length > 4 ? hexToUnicode(base.slice(0, -4)) : '';
        for (let c = lo; c <= hi; c += 1) map.set(c, prefix + String.fromCharCode(last + (c - lo)));
      } else {
        const list = [...(m[5] ?? '').matchAll(/<([0-9a-f]*)>/gi)].map((x) => hexToUnicode(x[1]));
        for (let c = lo; c <= hi && c - lo < list.length; c += 1) map.set(c, list[c - lo]);
      }
    }
  }
  return { width, map };
}

/** Bytes of a shown string -> text, through the font's ToUnicode map when it has one. */
export function decodeShownBytes(bytes: number[], cmap: CMap | null): string {
  if (!cmap) return String.fromCharCode(...bytes);
  let out = '';
  for (let i = 0; i + cmap.width <= bytes.length; i += cmap.width) {
    const code = cmap.width === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
    out += cmap.map.get(code) ?? '';
  }
  return out;
}

type Token = { t: 'num'; v: number } | { t: 'name'; v: string } | { t: 'str'; v: number[] } | { t: 'op'; v: string } | { t: 'arr'; v: Token[] };

/** Tokens of a content stream (enough for text operators; images and dictionaries are skipped). */
export function tokenizeContent(src: Uint8Array): Token[] {
  const s = src;
  let i = 0;
  const isWs = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
  const isDelim = (c: number) => c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;
  const stack: Token[][] = [[]];
  const push = (tok: Token) => stack[stack.length - 1].push(tok);
  while (i < s.length) {
    const c = s[i];
    if (isWs(c)) { i += 1; continue; }
    if (c === 0x25) { while (i < s.length && s[i] !== 0x0a && s[i] !== 0x0d) i += 1; continue; }
    if (c === 0x28) { // literal string
      const bytes: number[] = [];
      let depth = 1;
      i += 1;
      while (i < s.length && depth > 0) {
        const ch = s[i];
        if (ch === 0x5c) {
          const nx = s[i + 1];
          const esc: Record<number, number> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12, 0x28: 0x28, 0x29: 0x29, 0x5c: 0x5c };
          if (nx >= 0x30 && nx <= 0x37) {
            let oct = '';
            let j = i + 1;
            while (j < s.length && oct.length < 3 && s[j] >= 0x30 && s[j] <= 0x37) { oct += String.fromCharCode(s[j]); j += 1; }
            bytes.push(parseInt(oct, 8) & 0xff);
            i = j;
            continue;
          }
          if (nx === 0x0d || nx === 0x0a) { i += nx === 0x0d && s[i + 2] === 0x0a ? 3 : 2; continue; }
          if (esc[nx] !== undefined) bytes.push(esc[nx]);
          i += 2;
          continue;
        }
        if (ch === 0x28) depth += 1;
        if (ch === 0x29) { depth -= 1; if (depth === 0) { i += 1; break; } }
        bytes.push(ch);
        i += 1;
      }
      push({ t: 'str', v: bytes });
      continue;
    }
    if (c === 0x3c && s[i + 1] === 0x3c) { // dictionary: skip to the matching >>
      let depth = 0;
      while (i < s.length) {
        if (s[i] === 0x3c && s[i + 1] === 0x3c) { depth += 1; i += 2; continue; }
        if (s[i] === 0x3e && s[i + 1] === 0x3e) { depth -= 1; i += 2; if (depth === 0) break; continue; }
        i += 1;
      }
      continue;
    }
    if (c === 0x3c) { // hex string
      let hex = '';
      i += 1;
      while (i < s.length && s[i] !== 0x3e) { const ch = String.fromCharCode(s[i]); if (/[0-9a-f]/i.test(ch)) hex += ch; i += 1; }
      i += 1;
      if (hex.length % 2) hex += '0';
      const bytes: number[] = [];
      for (let k = 0; k < hex.length; k += 2) bytes.push(parseInt(hex.slice(k, k + 2), 16));
      push({ t: 'str', v: bytes });
      continue;
    }
    if (c === 0x5b) { stack.push([]); i += 1; continue; }
    if (c === 0x5d) { const arr = stack.length > 1 ? stack.pop()! : []; push({ t: 'arr', v: arr }); i += 1; continue; }
    if (c === 0x2f) { // name
      let j = i + 1;
      while (j < s.length && !isWs(s[j]) && !isDelim(s[j])) j += 1;
      push({ t: 'name', v: Buffer.from(s.subarray(i + 1, j)).toString('latin1') });
      i = j;
      continue;
    }
    let j = i;
    while (j < s.length && !isWs(s[j]) && !isDelim(s[j])) j += 1;
    if (j === i) { i += 1; continue; }
    const word = Buffer.from(s.subarray(i, j)).toString('latin1');
    i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { push({ t: 'num', v: Number(word) }); continue; }
    if (word === 'ID') { // inline image data: skip to EI
      while (i < s.length - 2 && !(isWs(s[i]) && s[i + 1] === 0x45 && s[i + 2] === 0x49 && (i + 3 >= s.length || isWs(s[i + 3])))) i += 1;
      i += 3;
      continue;
    }
    push({ t: 'op', v: word });
  }
  return stack[0];
}

/** Text from a content stream's tokens, using the page's fonts. */
export function textFromTokens(tokens: Token[], fonts: Map<string, CMap | null>): string {
  let out = '';
  let font: CMap | null = null;
  let operands: Token[] = [];
  const show = (tok: Token | undefined) => { if (tok?.t === 'str') out += decodeShownBytes(tok.v, font); };
  const newline = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  for (const tok of tokens) {
    if (tok.t !== 'op') { operands.push(tok); continue; }
    switch (tok.v) {
      case 'Tf': { const name = operands[operands.length - 2]; font = name?.t === 'name' ? fonts.get(name.v) ?? null : null; break; }
      case 'Tj': show(operands[operands.length - 1]); break;
      case "'": case '"': newline(); show(operands[operands.length - 1]); break;
      case 'TJ': {
        const arr = operands[operands.length - 1];
        if (arr?.t === 'arr') {
          for (const item of arr.v) {
            if (item.t === 'str') show(item);
            else if (item.t === 'num' && item.v < -250 && !out.endsWith(' ')) out += ' ';
          }
        }
        break;
      }
      case 'Td': case 'TD': { const ty = operands[operands.length - 1]; if (ty?.t === 'num' && ty.v !== 0) newline(); else if (out && !out.endsWith(' ') && !out.endsWith('\n')) out += ' '; break; }
      case 'T*': case 'Tm': case 'ET': newline(); break;
      default: break;
    }
    operands = [];
  }
  return out;
}

function streamBytes(obj: PDFObject | undefined, budget: { left: number }): Uint8Array | null {
  if (!(obj instanceof PDFRawStream)) return null;
  const bytes = decodePDFRawStream(obj).decode();
  budget.left -= bytes.byteLength;
  if (budget.left < 0) throw new KnowledgeImportError('too_large', 'That PDF is too large once unpacked. Split it into smaller files.');
  return bytes;
}

async function textFromPdf(bytes: Uint8Array): Promise<string> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  } catch (error) {
    if (error instanceof EncryptedPDFError) throw new KnowledgeImportError('encrypted', 'That PDF is password-protected. Remove the password and upload it again.');
    throw new KnowledgeImportError('unreadable', 'That PDF could not be read. Export it again, or copy the text in instead.');
  }
  const budget = { left: MAX_DECODED_BYTES };
  const pages = doc.getPages().slice(0, MAX_PAGES);
  const text: string[] = [];
  try {
    for (const page of pages) {
      const fonts = new Map<string, CMap | null>();
      const fontDict = page.node.Resources()?.lookup(PDFName.of('Font'));
      if (fontDict instanceof PDFDict) {
        for (const [name, ref] of fontDict.entries()) {
          const font = doc.context.lookup(ref);
          let cmap: CMap | null = null;
          if (font instanceof PDFDict) {
            const toUnicode = streamBytes(font.lookup(PDFName.of('ToUnicode')), budget);
            if (toUnicode) cmap = parseToUnicodeCMap(Buffer.from(toUnicode).toString('latin1'));
          }
          fonts.set(name.asString().replace(/^\//, ''), cmap);
        }
      }
      const contents = page.node.Contents();
      const streams: PDFObject[] = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref) as PDFObject) : contents ? [contents] : [];
      for (const stream of streams) {
        const data = streamBytes(stream, budget);
        if (data) text.push(textFromTokens(tokenizeContent(data), fonts));
      }
      text.push('\n\n');
    }
  } catch (error) {
    if (error instanceof KnowledgeImportError) throw error;
    throw new KnowledgeImportError('unreadable', 'That PDF could not be read. Export it again, or copy the text in instead.');
  }
  const joined = text.join('\n');
  // Text that is mostly symbols means fonts we could not map: refuse rather than save nonsense.
  const visible = joined.replace(/\s/g, '');
  const readable = (visible.match(/[\p{L}\p{N}.,;:!?'"()$%&@#\-/]/gu) ?? []).length;
  if (visible.length > 0 && readable / visible.length < 0.85) {
    throw new KnowledgeImportError('unreadable', 'The text in this PDF could not be read cleanly. Copy the text in instead.');
  }
  return joined;
}
