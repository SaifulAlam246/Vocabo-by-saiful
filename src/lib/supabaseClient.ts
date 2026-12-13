import { createClient, SupabaseClient } from '@supabase/supabase-js';

const REMEMBER_ME_FLAG_KEY = 'vocabo_auth_remember_me_v1';

function cleanEnvValue(raw: unknown, expectedKeyName?: string): string {
  if (typeof raw !== 'string') return '';
  let val = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (expectedKeyName && val.startsWith(`${expectedKeyName}=`)) {
    val = val
      .slice(expectedKeyName.length + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim();
  }
  return val;
}

function isValidSupabaseHttpUrl(value: string): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'https:' && Boolean(parsed.hostname) || parsed.protocol === 'http:' && Boolean(parsed.hostname)) &&
      !value.includes('YOUR_SUPABASE') &&
      !value.includes('MY_SUPABASE')
    );
  } catch {
    return false;
  }
}

export function getAuthRememberMePreference(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const raw = window.localStorage.getItem(REMEMBER_ME_FLAG_KEY);
    return raw !== '0';
  } catch {
    return true;
  }
}

function isSupabaseAuthStorageKey(key: string): boolean {
  return (
    (key.startsWith('sb-') && key.includes('-auth-token')) ||
    key.startsWith('supabase.auth.')
  );
}

export function clearSupabaseKeysFromStorage(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && isSupabaseAuthStorageKey(k)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function clearAllSupabaseAuthTokens(): void {
  if (typeof window === 'undefined') return;
  clearSupabaseKeysFromStorage(window.localStorage);
  clearSupabaseKeysFromStorage(window.sessionStorage);
}

export function setAuthRememberMePreference(remember: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage?.setItem(REMEMBER_ME_FLAG_KEY, remember ? '1' : '0');
    if (remember) {
      clearSupabaseKeysFromStorage(window.sessionStorage);
    } else {
      clearSupabaseKeysFromStorage(window.localStorage);
    }
  } catch {
    // Ignore storage access errors
  }
}

function isPkceCodeVerifierKey(key: string): boolean {
  return key.includes('code-verifier');
}

/**
 * Dynamic Supabase session storage adapter supporting "Remember Me":
 * - When Remember Me is enabled (default), stores session tokens in localStorage (persists across restarts).
 * - When Remember Me is unchecked, stores session tokens in sessionStorage (cleared when browser closes).
 * - Temporary PKCE code-verifier keys are kept in localStorage so OAuth popups & new-tab callbacks succeed
 *   even when Remember Me is unchecked.
 * Passwords are NEVER stored anywhere.
 */
export const adaptiveSupabaseAuthStorage = {
  getItem(key: string): string | null {
    try {
      if (typeof window === 'undefined') return null;
      if (isPkceCodeVerifierKey(key)) {
        return (
          window.localStorage?.getItem(key) ??
          window.sessionStorage?.getItem(key) ??
          null
        );
      }
      const remember = getAuthRememberMePreference();
      if (remember) {
        return (
          window.localStorage?.getItem(key) ??
          window.sessionStorage?.getItem(key) ??
          null
        );
      }
      return window.sessionStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      if (typeof window === 'undefined') return;
      if (isPkceCodeVerifierKey(key)) {
        window.localStorage?.setItem(key, value);
        return;
      }
      const remember = getAuthRememberMePreference();
      if (remember) {
        window.localStorage?.setItem(key, value);
        window.sessionStorage?.removeItem(key);
      } else {
        window.sessionStorage?.setItem(key, value);
        window.localStorage?.removeItem(key);
      }
    } catch {
      // Ignore storage quota errors gracefully
    }
  },
  removeItem(key: string): void {
    try {
      if (typeof window === 'undefined') return;
      window.localStorage?.removeItem(key);
      window.sessionStorage?.removeItem(key);
    } catch {
      // Ignore storage access errors
    }
  },
};

const env = (import.meta as { env?: Record<string, unknown> }).env;
const supabaseUrl = cleanEnvValue(env?.VITE_SUPABASE_URL, 'VITE_SUPABASE_URL');
const supabaseAnonKey = cleanEnvValue(
  env?.VITE_SUPABASE_ANON_KEY,
  'VITE_SUPABASE_ANON_KEY'
);

let client: SupabaseClient | null = null;
let configError: string | null = null;
let resolvedOrigin: string | null = null;

if (supabaseUrl && supabaseAnonKey) {
  if (!isValidSupabaseHttpUrl(supabaseUrl)) {
    configError =
      'VITE_SUPABASE_URL is set, but it is not a valid http(s) URL (for example: https://your-project-ref.supabase.co).';
  } else {
    try {
      resolvedOrigin = new URL(supabaseUrl).origin;
      client = createClient(resolvedOrigin, supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: adaptiveSupabaseAuthStorage,
        },
      });
    } catch (err) {
      client = null;
      resolvedOrigin = null;
      configError =
        err instanceof Error
          ? `Unable to initialize Supabase client: ${err.message}`
          : 'Unable to initialize Supabase client.';
    }
  }
} else if (supabaseUrl && !supabaseAnonKey) {
  configError = 'VITE_SUPABASE_URL is set, but VITE_SUPABASE_ANON_KEY is missing.';
} else if (!supabaseUrl && supabaseAnonKey) {
  configError = 'VITE_SUPABASE_ANON_KEY is set, but VITE_SUPABASE_URL is missing.';
}

export function getSupabaseRestConfig(): { origin: string; anonKey: string } | null {
  if (!client || !resolvedOrigin || !supabaseAnonKey) return null;
  return { origin: resolvedOrigin, anonKey: supabaseAnonKey };
}

export const supabase: SupabaseClient | null = client;
export const isSupabaseConfigured = Boolean(client);
export const supabaseConfigError: string | null = configError;
