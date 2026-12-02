/**
 * Small fuzzy matcher for the command palette. Returns 0 when the query does not
 * match; higher scores rank first. Substring matches beat scattered letters, and
 * letters at word starts or in a run score higher.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 1;
  const direct = t.indexOf(q);
  if (direct >= 0) {
    const wordStart = direct === 0 || /[\s/·\-_&]/.test(t[direct - 1]);
    return 1000 - direct + (wordStart ? 200 : 0);
  }
  // Every word of the query must appear (as a substring) somewhere.
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every(word => t.includes(word))) return 600;
  // Otherwise fall back to an in-order subsequence match.
  let score = 0;
  let position = 0;
  let run = 0;
  for (const char of q.replace(/\s+/g, '')) {
    const found = t.indexOf(char, position);
    if (found < 0) return 0;
    run = found === position ? run + 1 : 0;
    const boundary = found === 0 || /[\s/·\-_&]/.test(t[found - 1]);
    score += 1 + run * 2 + (boundary ? 4 : 0) - Math.min(found - position, 6) * 0.3;
    position = found + 1;
  }
  return Math.max(1, score);
}

/** Rank items by the best score across their searchable fields (label weighted highest). */
export function rankByQuery<T>(items: T[], query: string, fields: (item: T) => { label: string; extra?: string }): T[] {
  if (!query.trim()) return items;
  return items
    .map(item => {
      const { label, extra = '' } = fields(item);
      const score = Math.max(fuzzyScore(query, label) * 1.5, fuzzyScore(query, `${label} ${extra}`));
      return { item, score };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.item);
}

const RECENT_LIMIT = 6;
const recentKey = (scope: string) => `portal-recent-pages:${scope}`;

/** Recently opened pages (hrefs), newest first. Browser-only; safe to call anywhere. */
export function readRecentPages(scope: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(recentKey(scope)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string').slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function recordRecentPage(scope: string, href: string): string[] {
  if (typeof window === 'undefined') return [];
  const next = [href, ...readRecentPages(scope).filter(item => item !== href)].slice(0, RECENT_LIMIT);
  try { window.localStorage.setItem(recentKey(scope), JSON.stringify(next)); } catch { /* storage unavailable */ }
  return next;
}
