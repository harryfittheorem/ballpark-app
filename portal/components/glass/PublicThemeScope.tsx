import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { THEME_COOKIE, THEME_PREFERENCES, type ThemePreference } from '@/lib/theme';

/**
 * Public pages for families and prospects follow the visitor's system theme.
 * A visitor who has already chosen a portal theme (cookie) keeps that choice.
 * Visual only: scopes the theme tokens to this subtree via data-theme.
 */
export async function PublicThemeScope({ children }: { children: ReactNode }) {
  const stored = (await cookies()).get(THEME_COOKIE)?.value ?? '';
  const theme: ThemePreference = (THEME_PREFERENCES as readonly string[]).includes(stored) ? (stored as ThemePreference) : 'system';
  return <div data-theme={theme} className="gx-theme-scope">{children}</div>;
}
