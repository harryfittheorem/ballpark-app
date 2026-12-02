'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, parseThemePreference, type ThemePreference } from '@/lib/theme';

type ResolvedTheme = 'dark' | 'light';

interface ThemeContextValue {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function systemTheme(): ResolvedTheme {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/**
 * Keeps the <html data-theme> attribute and the theme cookie in sync. The server
 * already renders the stored choice, so this never changes the first paint.
 */
export function ThemeProvider({ initialPreference, children }: { initialPreference: ThemePreference; children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(initialPreference);
  const [system, setSystem] = useState<ResolvedTheme>('dark');

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const update = () => setSystem(query.matches ? 'light' : 'dark');
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    const value = parseThemePreference(next);
    document.documentElement.dataset.theme = value;
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${THEME_COOKIE}=${value}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
    setPreferenceState(value);
  }, []);

  const value = useMemo<ThemeContextValue>(() => ({
    preference,
    resolved: preference === 'system' ? system : preference,
    setPreference,
  }), [preference, system, setPreference]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Current theme preference. Falls back to the <html> attribute outside the provider. */
export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context) return context;
  const preference = parseThemePreference(typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined);
  return {
    preference,
    resolved: preference === 'system' ? systemTheme() : preference,
    setPreference: () => { throw new Error('ThemeProvider is missing from the root layout.'); },
  };
}
