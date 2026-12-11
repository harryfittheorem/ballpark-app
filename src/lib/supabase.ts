/**
 * Supabase client for Ballpark.
 *
 * - Reads URL + anon key from EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY.
 * - Persists auth session in expo-secure-store (encrypted on-device).
 * - Uses the PKCE auth flow so email confirmation links return a `code`
 *   query param that the app exchanges for a session via
 *   `supabase.auth.exchangeCodeForSession` (see `useAuth.tsx`'s deep link
 *   handler). `detectSessionInUrl` stays off because React Native has no
 *   `window.location` for supabase-js to inspect; we drive the exchange
 *   ourselves from the `Linking` listener.
 */

import 'react-native-url-polyfill/auto';
import { createClient, type SupabaseClient, type SupportedStorage } from '@supabase/supabase-js';

import type { DatabaseExt } from '@/types/databaseExt';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type { Database } from '@/types/database';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  // Fail loudly — silent fallbacks here would mask a missing-secrets bug.
  throw new Error(
    'Supabase env vars missing. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in Replit Secrets.',
  );
}

/**
 * SecureStore-backed storage adapter for Supabase auth.
 *
 * SecureStore is unavailable on web; fall back to localStorage there so the
 * Expo web preview still works for development. In cross-origin iframes where
 * third-party storage is blocked, localStorage throws a SecurityError — fall
 * back to an in-memory map so sign-in still succeeds in the preview pane.
 */
const webMemoryStorage = new Map<string, string>();

const secureStorage: SupportedStorage = {
  getItem: (key) => {
    if (Platform.OS === 'web') {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return Promise.resolve(window.localStorage.getItem(key));
        }
      } catch {
        // Blocked by browser iframe storage policy; use in-memory fallback.
      }
      return Promise.resolve(webMemoryStorage.get(key) ?? null);
    }
    return SecureStore.getItemAsync(key);
  },
  setItem: (key, value) => {
    if (Platform.OS === 'web') {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(key, value);
          return Promise.resolve();
        }
      } catch {
        // Blocked by browser iframe storage policy; use in-memory fallback.
      }
      webMemoryStorage.set(key, value);
      return Promise.resolve();
    }
    return SecureStore.setItemAsync(key, value);
  },
  removeItem: (key) => {
    if (Platform.OS === 'web') {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(key);
          return Promise.resolve();
        }
      } catch {
        // Blocked by browser iframe storage policy; use in-memory fallback.
      }
      webMemoryStorage.delete(key);
      return Promise.resolve();
    }
    return SecureStore.deleteItemAsync(key);
  },
};

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: secureStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

/**
 * Typed view of the same client that knows about the columns added by
 * migration `20260509000000_v07_parent_to_coach_messages.sql`. Used by
 * `src/api/parentMessages.ts` so we never reach for `as any`. Drop this
 * extension and re-export `supabase` directly once `src/types/database.ts`
 * is regenerated.
 */
export const supabaseExt = supabase as unknown as SupabaseClient<DatabaseExt>;
