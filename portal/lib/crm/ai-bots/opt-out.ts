/**
 * Deterministic opt-out matching, run before any model call.
 *
 * Whole-message match only (approved): "cancel my lesson" is NOT an opt-out,
 * "Stop." and "  stop!! " are. Tolerates case, surrounding spaces and trailing
 * punctuation. The default list is the union of every list the existing CRM
 * SQL uses; bots can add keywords but never remove a default.
 *
 * FLAG FOR COMPLIANCE REVIEW: the keyword list and matching rules.
 * Note: the existing CRM SQL matches upper(trim(body)) only, so it does not
 * yet treat "Stop." as an opt-out. Phase 6 must reconcile the two for SMS.
 */

export const DEFAULT_OPT_OUT_KEYWORDS = Object.freeze([
  'STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT',
] as const);

/** Letters, digits and single spaces; 1 to 30 characters. */
export const KEYWORD_PATTERN = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/;

const TRAILING_PUNCTUATION = /[\s.!?,;:…。！？]+$/u;

export function normalizeKeywordMessage(text: string): string {
  return text.normalize('NFKC').trim().replace(TRAILING_PUNCTUATION, '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function optOutKeywords(extra: readonly string[] = []): Set<string> {
  const set = new Set<string>(DEFAULT_OPT_OUT_KEYWORDS);
  for (const keyword of extra) {
    const normal = normalizeKeywordMessage(keyword);
    if (normal && KEYWORD_PATTERN.test(normal) && normal.length <= 30) set.add(normal);
  }
  return set;
}

export function isOptOutMessage(text: string, extra: readonly string[] = []): boolean {
  const normal = normalizeKeywordMessage(text);
  return normal.length > 0 && optOutKeywords(extra).has(normal);
}
