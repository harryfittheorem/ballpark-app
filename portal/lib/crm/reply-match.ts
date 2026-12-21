/** Fuzzy inbound-reply matching shared by the workflow trigger UI and runner. */

export type ReplyIntent = "positive" | "negative" | "neutral";

export const BUILTIN_POSITIVE_REPLIES = [
  "yes",
  "yeah",
  "yep",
  "yup",
  "ok",
  "okay",
  "sure",
  "interested",
  "start",
  "confirm",
  "confirmed",
  "absolutely",
];

export const BUILTIN_NEGATIVE_REPLIES = [
  "no",
  "nope",
  "nah",
  "stop",
  "cancel",
  "cancelled",
  "canceled",
  "not interested",
  "unsubscribe",
];

export function normalizeReplyText(input: string | null | undefined): string {
  return String(input || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function replyEditDistance(left: string, right: string): number {
  const a = left;
  const b = right;
  if (a === b) return 0;
  if (!a.length || !b.length) return Math.max(a.length, b.length);
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > 2) return 3;
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function fuzzyKeywordHit(body: string | null | undefined, keyword: string | null | undefined): boolean {
  const normKey = normalizeReplyText(keyword);
  if (!normKey) return false;
  const normBody = normalizeReplyText(body);
  if (!normBody) return false;
  if (normBody === normKey || normBody.includes(normKey)) return true;
  const keyCollapsed = normKey.replace(/ /g, "");
  const bodyCollapsed = normBody.replace(/ /g, "");
  if (bodyCollapsed === keyCollapsed || bodyCollapsed.includes(keyCollapsed)) return true;
  const maxDist = normKey.length <= 4 ? 1 : 2;
  const words = normBody.split(" ").filter(Boolean);
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (Math.abs(word.length - keyCollapsed.length) <= maxDist && replyEditDistance(word, keyCollapsed) <= maxDist) {
      return true;
    }
    if (i + 1 < words.length) {
      const pair = `${word} ${words[i + 1]}`;
      if (pair === normKey) return true;
      if (Math.abs(pair.length - normKey.length) <= maxDist && replyEditDistance(pair, normKey) <= maxDist) return true;
    }
  }
  return Math.abs(bodyCollapsed.length - keyCollapsed.length) <= maxDist
    && replyEditDistance(bodyCollapsed, keyCollapsed) <= maxDist;
}

export function splitReplyKeywords(raw: string | string[] | null | undefined): string[] {
  const source = Array.isArray(raw) ? raw.join(",") : String(raw || "");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of source.split(/[\n,]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = normalizeReplyText(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function firstHit(body: string, keywords: string[]): string | null {
  for (const keyword of keywords) {
    if (fuzzyKeywordHit(body, keyword)) return keyword;
  }
  return null;
}

export function classifyReplyIntent(
  body: string | null | undefined,
  positiveKeywords: string[] = [],
  negativeKeywords: string[] = [],
): ReplyIntent {
  const positive = positiveKeywords.length ? positiveKeywords : BUILTIN_POSITIVE_REPLIES;
  const negative = negativeKeywords.length ? negativeKeywords : BUILTIN_NEGATIVE_REPLIES;
  const posHit = firstHit(String(body || ""), positive);
  const negHit = firstHit(String(body || ""), negative);
  if (posHit && negHit) {
    return normalizeReplyText(posHit).length >= normalizeReplyText(negHit).length ? "positive" : "negative";
  }
  if (posHit) return "positive";
  if (negHit) return "negative";
  return "neutral";
}

export function replyKeywordsMatch(
  body: string | null | undefined,
  lists: { phrases?: string[]; positive?: string[]; negative?: string[] },
): boolean {
  const phrases = lists.phrases || [];
  const positive = lists.positive || [];
  const negative = lists.negative || [];
  if (phrases.length + positive.length + negative.length === 0) return true;
  return Boolean(firstHit(String(body || ""), [...phrases, ...positive, ...negative]));
}
