/**
 * Output sanitiser: model text becomes a plain, short message, or is rejected.
 * Runs on every reply before it is stored for delivery.
 */

export interface Guardrails {
  max_reply_chars: number;
  blocked_phrases: readonly string[];
  allowed_link_domains: readonly string[];
}

/** Section markers in the system prompt. If any reach a reply, the prompt leaked. */
export const PROMPT_MARKERS = Object.freeze(['[[BOT-RULES]]', '[[BUSINESS-KNOWLEDGE]]', '[[END-KNOWLEDGE]]']);

export type Sanitized =
  | { ok: true; text: string; changes: string[] }
  | { ok: false; reason: 'empty' | 'blocked_phrase' | 'prompt_leak' };

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>()]+/gi;

function hostAllowed(raw: string, allowed: readonly string[]): boolean {
  try {
    const url = new URL(raw.toLowerCase().startsWith('www.') ? `https://${raw}` : raw);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return allowed.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max - 1);
  const sentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (sentence >= max * 0.5) return slice.slice(0, sentence + 1);
  const space = slice.lastIndexOf(' ');
  return `${(space >= max * 0.5 ? slice.slice(0, space) : slice).trimEnd()}…`;
}

export function sanitizeReply(raw: string, guardrails: Guardrails): Sanitized {
  const changes: string[] = [];
  if (PROMPT_MARKERS.some((marker) => raw.includes(marker))) return { ok: false, reason: 'prompt_leak' };

  let text = raw.normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  const beforeTags = text;
  text = text.replace(/<(thinking|reasoning|scratchpad)>[\s\S]*?<\/\1>/gi, '').replace(/<\/?[a-z][^>]*>/gi, '');
  if (text !== beforeTags) changes.push('removed_tags');

  const beforeMarkdown = text;
  text = text
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1')
    .replace(/(^|\s)\*(\S[^*]*?)\*(?=\s|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 $2');
  if (text !== beforeMarkdown) changes.push('removed_formatting');

  text = text.replace(URL_PATTERN, (url) => {
    const clean = url.replace(/[.,!?;:]+$/, '');
    if (hostAllowed(clean, guardrails.allowed_link_domains)) return url;
    changes.push('removed_link');
    return url.slice(clean.length);
  });

  const lower = text.toLowerCase();
  if (guardrails.blocked_phrases.some((phrase) => lower.includes(phrase.toLowerCase()))) return { ok: false, reason: 'blocked_phrase' };

  text = text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > guardrails.max_reply_chars) {
    text = cut(text, guardrails.max_reply_chars);
    changes.push('shortened');
  }
  if (!text) return { ok: false, reason: 'empty' };
  return { ok: true, text, changes: [...new Set(changes)] };
}
