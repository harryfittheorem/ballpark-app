import AsyncStorage from '@react-native-async-storage/async-storage';
import { Moon, Sun } from 'lucide-react-native';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { ownerHit, ownerLight, paletteFor, type OwnerPalette, type OwnerThemeName } from './ownerBright';

const STORAGE_KEY = 'owner-theme-v1';

interface OwnerThemeApi {
  theme: OwnerThemeName;
  palette: OwnerPalette;
  setTheme: (theme: OwnerThemeName) => void;
  toggleTheme: () => void;
}

const OwnerThemeContext = createContext<OwnerThemeApi | null>(null);

export function OwnerThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<OwnerThemeName>('light');

  useEffect(() => {
    let cancelled = false;
    void AsyncStorage.getItem(STORAGE_KEY).then((value) => {
      if (cancelled) return;
      if (value === 'dark' || value === 'light') setThemeState(value);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const setTheme = useCallback((next: OwnerThemeName) => {
    setThemeState(next);
    void AsyncStorage.setItem(STORAGE_KEY, next).catch(() => undefined);
  }, []);

  const api = useMemo<OwnerThemeApi>(() => ({
    theme,
    palette: paletteFor(theme),
    setTheme,
    toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
  }), [setTheme, theme]);

  return <OwnerThemeContext.Provider value={api}>{children}</OwnerThemeContext.Provider>;
}

export function useOwnerTheme(): OwnerThemeApi {
  const value = useContext(OwnerThemeContext);
  if (value) return value;
  return {
    theme: 'light',
    palette: ownerLight,
    setTheme: () => undefined,
    toggleTheme: () => undefined,
  };
}

export function useOwnerPalette(): OwnerPalette {
  return useOwnerTheme().palette;
}

export function ThemeToggle() {
  const { theme, palette, toggleTheme } = useOwnerTheme();
  const dark = theme === 'dark';
  return (
    <Pressable
      testID="theme-toggle"
      accessibilityRole="button"
      accessibilityLabel={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      onPress={toggleTheme}
      style={[styles.toggle, { backgroundColor: palette.card, borderColor: palette.hairline }]}
    >
      {dark ? <Sun color={palette.gold} size={18} strokeWidth={2.2} /> : <Moon color={palette.ink} size={18} strokeWidth={2.2} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toggle: {
    width: ownerHit.min,
    height: ownerHit.min,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});
