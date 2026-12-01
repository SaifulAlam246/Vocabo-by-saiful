import {
  clearAllSupabaseAuthTokens,
  getAuthRememberMePreference,
  isSupabaseConfigured,
  setAuthRememberMePreference,
  supabase,
} from '../lib/supabaseClient';
import {
  clearSessionStartMetadata,
  ensureSessionStartMetadata,
  evaluateSessionLifetime,
  extractSessionIdFromJwt,
  recordFreshSessionStart,
  recordOAuthSessionStart,
  SESSION_EXPIRED_MESSAGE,
} from '../lib/sessionLifetime';
import { AdminAuthState, ManagedUserSummary } from '../types/vocab';
import { verifyAdminSession } from './supabaseVocabService';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SIGNUP_COOLDOWN_KEY = 'vocabo_signup_cooldown_v1';

export class AuthRateLimitError extends Error {
  readonly retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds = 180) {
    super(message);
    this.name = 'AuthRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface SignupCooldownState {
  untilMs: number;
  email: string;
  reason: 'sent' | 'rate_limited';
}

export function loadSignupCooldown(): SignupCooldownState | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(SIGNUP_COOLDOWN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SignupCooldownState>;
    if (!parsed || typeof parsed.untilMs !== 'number' || parsed.untilMs <= Date.now()) {
      window.sessionStorage.removeItem(SIGNUP_COOLDOWN_KEY);
      return null;
    }
    return {
      untilMs: parsed.untilMs,
      email: typeof parsed.email === 'string' ? parsed.email : '',
      reason: parsed.reason === 'rate_limited' ? 'rate_limited' : 'sent',
    };
  } catch {
    return null;
  }
}

export function saveSignupCooldown(state: SignupCooldownState): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(SIGNUP_COOLDOWN_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSignupCooldown(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(SIGNUP_COOLDOWN_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function isSupabaseRateLimitError(err: { message?: string; status?: number; code?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.status === 429) return true;
  const lower = `${err.code ?? ''} ${err.message ?? ''}`.toLowerCase();
  return (
    lower.includes('rate limit') ||
    lower.includes('over_email_send_rate_limit') ||
    lower.includes('over_request_rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('for security purposes, you can only request this after')
  );
}

export function extractRateLimitCooldownSeconds(message: string, fallbackSeconds = 180): number {
  const match = message.match(/after\s+(\d+)\s+second/i) || message.match(/wait\s+(\d+)\s+second/i);
  if (match && match[1]) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(600, Math.max(15, parsed));
    }
  }
  return fallbackSeconds;
}

export function formatRateLimitMessage(
  context: 'signup' | 'resend' | 'login' | 'reset',
  retryAfterSeconds = 180
): string {
  const waitLabel =
    retryAfterSeconds >= 90
      ? `${Math.ceil(retryAfterSeconds / 60)} minutes`
      : `${retryAfterSeconds} seconds`;

  if (context === 'login') {
    return `Too many login attempts. Please wait ${waitLabel} and try again. (অনেকবার ভুল চেষ্টা করা হয়েছে — অনুগ্রহ করে একটু পর আবার চেষ্টা করুন।)`;
  }
  if (context === 'reset') {
    return `Too many password reset requests. Please wait ${waitLabel} and try again. (অনেকবার পাসওয়ার্ড রিসেট অনুরোধ করা হয়েছে — অনুগ্রহ করে একটু পর আবার চেষ্টা করুন।)`;
  }
  if (context === 'resend') {
    return `Too many confirmation email requests. Please wait ${waitLabel} before requesting another email, and check your Gmail Inbox/Spam folder. (অনেকবার ভেরিফিকেশন ইমেইল পাঠানো হয়েছে — অনুগ্রহ করে ${waitLabel} অপেক্ষা করুন।)`;
  }
  return `Too many signup attempts. Please wait a few minutes (${waitLabel}) and try again. (অনেকবার সাইন-আপ চেষ্টা করা হয়েছে — অনুগ্রহ করে কয়েক মিনিট অপেক্ষা করে আবার চেষ্টা করুন এবং Gmail ইনবক্স/স্প্যাম চেক করুন।)`;
}

export function getAuthRedirectUrl(path: '/auth/callback' | '/reset-password'): string | undefined {
  if (typeof window === 'undefined' || !window.location?.origin) return undefined;
  return `${window.location.origin}${path}`;
}

export function validateEmailFormat(email: string): string | null {
  const clean = email.trim();
  if (!clean) {
    return 'Please enter your email address.';
  }
  if (clean.length > 254 || !EMAIL_REGEX.test(clean)) {
    return 'Please enter a valid email address (for example, name@example.com).';
  }
  return null;
}

export function validatePasswordStrength(password: string): string | null {
  if (!password) {
    return 'Please enter a password.';
  }
  if (password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

export function validatePasswordConfirmation(
  password: string,
  confirmPassword: string
): string | null {
  if (!confirmPassword) {
    return 'Please confirm your password.';
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match. Please enter the same password in both fields.';
  }
  return null;
}

export interface AuthCallbackInspection {
  isCallbackRoute: boolean;
  hasAuthParams: boolean;
  hasPkceCode: boolean;
  hasAccessToken: boolean;
  tokenHash: string | null;
  tokenType: string | null;
  isRecovery: boolean;
  isSignupConfirmation: boolean;
  isOAuthCallback: boolean;
  errorCode: string | null;
  errorDescription: string | null;
}

export function inspectAuthCallbackFromLocation(
  pathname: string,
  search: string,
  hash: string
): AuthCallbackInspection {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawHash = hash.startsWith('#') ? hash.slice(1) : hash;
  const hashQuery = rawHash.startsWith('/') ? '' : rawHash;
  const hashParams = new URLSearchParams(hashQuery);

  const errorCode =
    searchParams.get('error_code') ||
    hashParams.get('error_code') ||
    searchParams.get('error') ||
    hashParams.get('error');
  const errorDescription =
    searchParams.get('error_description') || hashParams.get('error_description');

  const tokenHash = searchParams.get('token_hash');
  const tokenType = (searchParams.get('type') || hashParams.get('type') || '').toLowerCase() || null;
  const hasPkceCode = Boolean(searchParams.get('code'));
  const hasAccessToken = Boolean(hashParams.get('access_token') || hashParams.get('refresh_token'));

  const isCallbackRoute =
    cleanPath === '/auth/callback' || rawHash === '/auth/callback' || rawHash === 'auth/callback';

  const isRecovery = tokenType === 'recovery' || cleanPath === '/reset-password';
  const isOAuthCallback =
    !isRecovery &&
    !tokenHash &&
    tokenType !== 'signup' &&
    tokenType !== 'email' &&
    tokenType !== 'magiclink' &&
    (isCallbackRoute || hasPkceCode || hasAccessToken);
  const isSignupConfirmation =
    !isRecovery &&
    (tokenType === 'signup' ||
      tokenType === 'email' ||
      tokenType === 'magiclink' ||
      (isCallbackRoute && (hasPkceCode || hasAccessToken || Boolean(tokenHash))));

  const hasAuthParams = Boolean(
    hasPkceCode || tokenHash || hasAccessToken || errorCode || errorDescription
  );

  return {
    isCallbackRoute,
    hasAuthParams,
    hasPkceCode,
    hasAccessToken,
    tokenHash,
    tokenType,
    isRecovery,
    isSignupConfirmation,
    isOAuthCallback,
    errorCode,
    errorDescription,
  };
}

export function formatAuthCallbackErrorMessage(
  errorCode?: string | null,
  errorDescription?: string | null
): string {
  const combined = `${errorCode ?? ''} ${errorDescription ?? ''}`.toLowerCase();
  if (combined.includes('expired') || combined.includes('otp_expired')) {
    return 'Your email verification link has expired or was already used. Please sign in or request a new verification email. (ইমেইল ভেরিফিকেশন লিংকটির মেয়াদ শেষ হয়েছে বা আগেই ব্যবহার করা হয়েছে — অনুগ্রহ করে লগইন করুন অথবা নতুন ভেরিফিকেশন ইমেইল পাঠান।)';
  }
  if (combined.includes('provider') && combined.includes('not enabled')) {
    return 'Google sign-in is not enabled in Supabase Authentication yet. Please enable the Google provider in Supabase Dashboard or sign in with email and password.';
  }
  if (
    combined.includes('access_denied') ||
    combined.includes('cancelled') ||
    combined.includes('canceled')
  ) {
    return 'Sign-in was cancelled or denied before completion. Please try again whenever you are ready.';
  }
  if (combined.includes('invalid')) {
    return 'The sign-in callback is invalid or already used. Please try signing in again.';
  }
  return (
    errorDescription ||
    'Unable to complete authentication callback. Please try signing in again.'
  );
}

const inFlightOtpVerifications = new Map<string, Promise<{ ok: boolean; error?: string }>>();

export async function verifyOtpCallbackIfPresent(
  tokenHash: string,
  tokenType: string | null
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase || !tokenHash) {
    return { ok: false, error: 'Authentication service is unavailable.' };
  }

  const existingPromise = inFlightOtpVerifications.get(tokenHash);
  if (existingPromise) {
    return existingPromise;
  }

  const normalizedType =
    tokenType === 'recovery' || tokenType === 'email_change' || tokenType === 'magiclink'
      ? tokenType
      : 'signup';

  const task = (async () => {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: normalizedType,
    });

    if (error) {
      inFlightOtpVerifications.delete(tokenHash);
      return { ok: false, error: formatAuthCallbackErrorMessage(error.code, error.message) };
    }

    if (data.session?.user?.id) {
      recordFreshSessionStart({
        userId: data.session.user.id,
        sessionId: extractSessionIdFromJwt(data.session.access_token),
      });
    }

    return { ok: true };
  })();

  inFlightOtpVerifications.set(tokenHash, task);
  return task;
}

export interface RegistrationResult {
  status: 'signed_in' | 'verification_required';
  email: string;
  userId?: string;
  message: string;
}

export async function registerUserAccount(
  email: string,
  password: string,
  confirmPassword: string
): Promise<RegistrationResult> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Authentication is unavailable because Supabase is not configured.');
  }

  const emailErr = validateEmailFormat(email);
  if (emailErr) throw new Error(emailErr);

  const pwErr = validatePasswordStrength(password);
  if (pwErr) throw new Error(pwErr);

  const confirmErr = validatePasswordConfirmation(password, confirmPassword);
  if (confirmErr) throw new Error(confirmErr);

  const cleanEmail = email.trim().toLowerCase();
  const redirectTo = getAuthRedirectUrl('/auth/callback');

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
  });

  if (error) {
    const lower = error.message.toLowerCase();
    if (
      lower.includes('already registered') ||
      lower.includes('already exists') ||
      lower.includes('user already')
    ) {
      throw new Error(
        'An account with this email address already exists. Please log in instead.'
      );
    }
    if (isSupabaseRateLimitError(error)) {
      const waitSeconds = extractRateLimitCooldownSeconds(error.message, 180);
      saveSignupCooldown({
        untilMs: Date.now() + waitSeconds * 1000,
        email: cleanEmail,
        reason: 'rate_limited',
      });
      throw new AuthRateLimitError(formatRateLimitMessage('signup', waitSeconds), waitSeconds);
    }
    throw new Error(error.message || 'Unable to create account.');
  }

  // Supabase returns empty identities when email confirmation is enabled and the email is already registered
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error(
      'An account with this email address is already registered. Please log in instead.'
    );
  }

  if (data.session && data.user?.id) {
    clearSignupCooldown();
    recordFreshSessionStart({
      userId: data.user.id,
      sessionId: extractSessionIdFromJwt(data.session.access_token),
    });
    return {
      status: 'signed_in',
      email: data.user.email ?? cleanEmail,
      userId: data.user.id,
      message: 'Account created successfully! Welcome to Saiful’s Vocab.',
    };
  }

  saveSignupCooldown({
    untilMs: Date.now() + 60 * 1000,
    email: cleanEmail,
    reason: 'sent',
  });

  return {
    status: 'verification_required',
    email: data.user?.email ?? cleanEmail,
    userId: data.user?.id,
    message:
      'Account created! Please check your Gmail inbox (and Spam/Promotions folder) and click the verification link to sign in automatically.',
  };
}

export async function resendSignupConfirmation(email: string): Promise<{
  message: string;
  cooldownSeconds: number;
}> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Authentication is unavailable because Supabase is not configured.');
  }

  const emailErr = validateEmailFormat(email);
  if (emailErr) throw new Error(emailErr);

  const cleanEmail = email.trim().toLowerCase();
  const redirectTo = getAuthRedirectUrl('/auth/callback');

  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: cleanEmail,
    options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
  });

  if (error) {
    if (isSupabaseRateLimitError(error)) {
      const waitSeconds = extractRateLimitCooldownSeconds(error.message, 180);
      saveSignupCooldown({
        untilMs: Date.now() + waitSeconds * 1000,
        email: cleanEmail,
        reason: 'rate_limited',
      });
      throw new AuthRateLimitError(formatRateLimitMessage('resend', waitSeconds), waitSeconds);
    }
    throw new Error(error.message || 'Unable to resend verification email.');
  }

  const cooldownSeconds = 60;
  saveSignupCooldown({
    untilMs: Date.now() + cooldownSeconds * 1000,
    email: cleanEmail,
    reason: 'sent',
  });

  return {
    message: `A fresh verification link has been sent to ${cleanEmail}. Please check your inbox and spam folder.`,
    cooldownSeconds,
  };
}

export async function loginUserAccount(
  email: string,
  password: string,
  rememberMe: boolean
): Promise<AdminAuthState> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Authentication is unavailable because Supabase is not configured.');
  }

  const emailErr = validateEmailFormat(email);
  if (emailErr) throw new Error(emailErr);

  if (!password) {
    throw new Error('Please enter your password.');
  }

  const cleanEmail = email.trim().toLowerCase();
  setAuthRememberMePreference(rememberMe);

  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error) {
    const lower = error.message.toLowerCase();
    if (lower.includes('email not confirmed')) {
      throw new Error(
        'Your email address has not been verified yet. Please click the verification link sent to your inbox or resend it below.'
      );
    }
    if (lower.includes('invalid login credentials')) {
      throw new Error('Invalid email or password. Please check your credentials and try again.');
    }
    if (isSupabaseRateLimitError(error)) {
      const waitSeconds = extractRateLimitCooldownSeconds(error.message, 120);
      throw new AuthRateLimitError(formatRateLimitMessage('login', waitSeconds), waitSeconds);
    }
    throw new Error(error.message || 'Unable to sign in.');
  }

  if (!data.session || !data.user) {
    throw new Error('Authentication did not return an active session.');
  }

  recordFreshSessionStart({
    userId: data.user.id,
    sessionId: extractSessionIdFromJwt(data.session.access_token),
  });

  // Always check database-backed admin status from public.admin_users (never trust client state)
  return verifyAdminSession();
}

export const OAUTH_POPUP_WINDOW_NAME = 'vocabo_google_oauth';
export const OAUTH_BROADCAST_CHANNEL = 'vocabo_google_oauth_channel';
export const OAUTH_STORAGE_SIGNAL_KEY = 'vocabo_oauth_popup_signal_v1';

export type GoogleOAuthPopupOutcome =
  | { status: 'signed_in'; userId?: string; email?: string }
  | { status: 'redirecting' }
  | { status: 'cancelled'; message: string };

export interface OAuthPopupResultMessage {
  type: 'VOCABO_OAUTH_CALLBACK_RESULT';
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  accessToken?: string;
  refreshToken?: string;
  userId?: string;
  email?: string;
  nonce?: number;
}

export interface PopupWindowLike {
  closed: boolean;
  close: () => void;
  location: { replace?: (url: string) => void; href: string };
  document?: {
    open?: () => void;
    write?: (html: string) => void;
    close?: () => void;
  };
}

export interface GoogleOAuthPopupDeps {
  createOAuthUrl?: (
    redirectTo?: string
  ) => Promise<{ url: string | null; error: { message?: string; status?: number; code?: string } | null }>;
  openPopup?: (url: string) => PopupWindowLike | null;
  redirectToUrl?: (url: string) => void;
  transferSession?: (tokens: {
    accessToken: string;
    refreshToken: string;
  }) => Promise<{ userId?: string; email?: string; error?: string }>;
  getActiveSession?: () => Promise<{
    userId?: string;
    email?: string;
    accessToken?: string;
  } | null>;
  popupPollIntervalMs?: number;
  popupCloseGraceMs?: number;
}

export function formatGoogleAuthErrorMessage(err: unknown): string {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : String(err ?? '');
  const lower = rawMessage.toLowerCase();

  if (
    (lower.includes('provider') && lower.includes('not enabled')) ||
    lower.includes('unsupported provider')
  ) {
    return 'Google sign-in is not enabled in Supabase Authentication yet. Please enable the Google provider in Supabase Dashboard or sign in with your email and password.';
  }
  if (lower.includes('access_denied') || lower.includes('cancelled') || lower.includes('canceled')) {
    return 'Google sign-in was cancelled. You can choose an account again whenever you are ready.';
  }
  if (lower.includes('popup')) {
    return rawMessage;
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('timeout')
  ) {
    return 'Unable to connect to Google Sign-In right now. Please check your internet connection and try again.';
  }
  if (isSupabaseRateLimitError(err as { message?: string; status?: number; code?: string })) {
    return formatRateLimitMessage(
      'login',
      extractRateLimitCooldownSeconds(rawMessage, 120)
    );
  }
  return rawMessage.trim() || 'Unable to sign in with Google right now. Please try again.';
}

export function isOAuthPopupWindow(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.name === OAUTH_POPUP_WINDOW_NAME) return true;
    return Boolean(window.opener && window.opener !== window);
  } catch {
    return false;
  }
}

export function openBlankGoogleOAuthPopup(): PopupWindowLike | null {
  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    return null;
  }
  const availW = window.screen?.availWidth ?? 1024;
  const availH = window.screen?.availHeight ?? 768;
  const width = Math.min(500, Math.max(360, availW - 32));
  const height = Math.min(660, Math.max(520, availH - 48));
  const left = Math.max(0, Math.round((window.screenX ?? 0) + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round((window.screenY ?? 0) + (window.outerHeight - height) / 2));

  const features = [
    'popup=yes',
    `width=${width}`,
    `height=${height}`,
    `left=${left}`,
    `top=${top}`,
    'resizable=yes',
    'scrollbars=yes',
  ].join(',');

  const popup = window.open('about:blank', OAUTH_POPUP_WINDOW_NAME, features);
  if (!popup || popup.closed) return null;

  try {
    if (popup.document?.open && popup.document?.write && popup.document?.close) {
      popup.document.open();
      popup.document.write(
        '<!doctype html><html><head><meta charset="utf-8"><title>Google Sign-In — Saiful’s Vocab</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#F7F7F4;color:#0F172A;text-align:center;padding:24px}.card{background:#fff;border:1px solid #E7E5E4;border-radius:16px;padding:24px 28px;max-width:320px}.spinner{width:28px;height:28px;border:3px solid #E2E8F0;border-top-color:#1D4ED8;border-radius:50%;animation:s .8s linear infinite;margin:0 auto 14px}@keyframes s{to{transform:rotate(360deg)}}</style></head><body><div class="card"><div class="spinner"></div><div style="font-weight:600;font-size:15px">Opening Google Account Chooser...</div><div style="margin-top:6px;font-size:12px;color:#64748B">Please wait a moment.</div></div></body></html>'
      );
      popup.document.close();
    }
  } catch {
    // Ignore cross-origin document write restriction if browser already restricted about:blank
  }

  return popup;
}

export function notifyOpenerOfOAuthResult(result: OAuthPopupResultMessage): boolean {
  if (typeof window === 'undefined') return false;
  const payload: OAuthPopupResultMessage = {
    ...result,
    type: 'VOCABO_OAUTH_CALLBACK_RESULT',
    nonce: Date.now(),
  };

  let notified = false;

  try {
    if (window.opener && window.opener !== window) {
      window.opener.postMessage(payload, window.location.origin);
      notified = true;
    }
  } catch {
    // Opener may be closed or COOP-isolated; fall back to BroadcastChannel & localStorage signal
  }

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
      ch.postMessage(payload);
      ch.close();
      notified = true;
    }
  } catch {
    // Ignore BroadcastChannel unavailability
  }

  try {
    window.localStorage?.setItem(OAUTH_STORAGE_SIGNAL_KEY, JSON.stringify(payload));
    window.localStorage?.removeItem(OAUTH_STORAGE_SIGNAL_KEY);
    notified = true;
  } catch {
    // Ignore storage errors
  }

  try {
    window.close();
  } catch {
    // Ignore if browser restricts window.close()
  }

  return notified;
}

/**
 * Initiates Google OAuth sign-in via Supabase with Google's official account selection popup (`prompt=select_account`).
 * Automatically falls back to a full-page Supabase redirect when browser popups are blocked or unsupported.
 */
export async function signInWithGoogleAccountPopup(options?: {
  rememberMe?: boolean;
  deps?: GoogleOAuthPopupDeps;
}): Promise<GoogleOAuthPopupOutcome> {
  if (!options?.deps?.createOAuthUrl && (!isSupabaseConfigured || !supabase)) {
    throw new Error('Authentication is unavailable because Supabase is not configured.');
  }

  const rememberMe = options?.rememberMe ?? getAuthRememberMePreference();
  setAuthRememberMePreference(rememberMe);

  const redirectTo = getAuthRedirectUrl('/auth/callback');

  // Synchronously open a popup inside the user click gesture before async network awaits
  const openPopupFn = options?.deps?.openPopup ?? openBlankGoogleOAuthPopup;
  const popup = openPopupFn('');

  const createOAuthUrlFn =
    options?.deps?.createOAuthUrl ??
    (async (cbUrl?: string) => {
      const { data, error } = await supabase!.auth.signInWithOAuth({
        provider: 'google',
        options: {
          ...(cbUrl ? { redirectTo: cbUrl } : {}),
          skipBrowserRedirect: true,
          queryParams: {
            prompt: 'select_account',
            access_type: 'online',
          },
        },
      });
      return { url: data?.url ?? null, error };
    });

  let oauthUrl: string | null = null;
  try {
    const res = await createOAuthUrlFn(redirectTo);
    if (res.error) {
      try {
        popup?.close();
      } catch {
        // Ignore close error
      }
      throw new Error(formatGoogleAuthErrorMessage(res.error));
    }
    oauthUrl = res.url;
  } catch (err) {
    try {
      popup?.close();
    } catch {
      // Ignore close error
    }
    throw new Error(formatGoogleAuthErrorMessage(err));
  }

  if (!oauthUrl) {
    try {
      popup?.close();
    } catch {
      // Ignore close error
    }
    throw new Error('Unable to obtain Google Sign-In URL from Supabase.');
  }

  // Reliable redirect fallback if popup was blocked or unsupported
  if (!popup || popup.closed) {
    const redirectFn =
      options?.deps?.redirectToUrl ??
      ((target: string) => {
        if (typeof window !== 'undefined') {
          window.location.assign(target);
        }
      });
    redirectFn(oauthUrl);
    return { status: 'redirecting' };
  }

  try {
    if (typeof popup.location.replace === 'function') {
      popup.location.replace(oauthUrl);
    } else {
      popup.location.href = oauthUrl;
    }
  } catch {
    try {
      popup.close();
    } catch {
      // Ignore
    }
    const redirectFn =
      options?.deps?.redirectToUrl ??
      ((target: string) => {
        if (typeof window !== 'undefined') {
          window.location.assign(target);
        }
      });
    redirectFn(oauthUrl);
    return { status: 'redirecting' };
  }

  const transferSessionFn =
    options?.deps?.transferSession ??
    (async (tokens: { accessToken: string; refreshToken: string }) => {
      if (!supabase) return { error: 'Supabase client is unavailable.' };
      const { data, error } = await supabase.auth.setSession({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
      });
      if (error) return { error: error.message };
      return {
        userId: data.session?.user?.id,
        email: data.session?.user?.email,
      };
    });

  const getActiveSessionFn =
    options?.deps?.getActiveSession ??
    (async () => {
      if (!supabase) return null;
      const { data } = await supabase.auth.getSession();
      if (!data.session?.user?.id) return null;
      return {
        userId: data.session.user.id,
        email: data.session.user.email,
        accessToken: data.session.access_token,
      };
    });

  const pollIntervalMs = options?.deps?.popupPollIntervalMs ?? 350;
  const closeGraceMs = options?.deps?.popupCloseGraceMs ?? 700;

  return new Promise<GoogleOAuthPopupOutcome>((resolve, reject) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: BroadcastChannel | null = null;

    const cleanup = () => {
      if (pollTimer !== null) clearInterval(pollTimer);
      if (graceTimer !== null) clearTimeout(graceTimer);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('message', handleWindowMessage);
        window.removeEventListener('storage', handleStorageSignal);
      }
      try {
        channel?.close();
      } catch {
        // Ignore
      }
    };

    const resolveWithSession = async (payload: OAuthPopupResultMessage) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (!payload.ok) {
        if (payload.cancelled) {
          resolve({
            status: 'cancelled',
            message:
              payload.error ||
              'Google sign-in was cancelled. You can choose an account again whenever you are ready.',
          });
          return;
        }
        reject(new Error(formatGoogleAuthErrorMessage(payload.error || 'Google sign-in failed.')));
        return;
      }

      if (payload.accessToken && payload.refreshToken) {
        const transferred = await transferSessionFn({
          accessToken: payload.accessToken,
          refreshToken: payload.refreshToken,
        });
        if (transferred.error) {
          reject(new Error(formatGoogleAuthErrorMessage(transferred.error)));
          return;
        }
        const resolvedUserId = transferred.userId || payload.userId;
        if (resolvedUserId) {
          recordOAuthSessionStart({
            userId: resolvedUserId,
            sessionId: extractSessionIdFromJwt(payload.accessToken),
          });
        }
        resolve({
          status: 'signed_in',
          userId: resolvedUserId,
          email: transferred.email || payload.email,
        });
        return;
      }

      const active = await getActiveSessionFn();
      if (active?.userId) {
        recordOAuthSessionStart({
          userId: active.userId,
          sessionId: extractSessionIdFromJwt(active.accessToken),
        });
        resolve({
          status: 'signed_in',
          userId: active.userId,
          email: active.email,
        });
        return;
      }

      reject(new Error('Google sign-in completed, but no active session was returned.'));
    };

    const handleWindowMessage = (event: MessageEvent) => {
      if (typeof window !== 'undefined' && window.location?.origin) {
        if (event.origin && event.origin !== window.location.origin) return;
      }
      const data = event.data as Partial<OAuthPopupResultMessage> | undefined;
      if (data?.type !== 'VOCABO_OAUTH_CALLBACK_RESULT') return;
      void resolveWithSession(data as OAuthPopupResultMessage);
    };

    const handleStorageSignal = (event: StorageEvent) => {
      if (event.key !== OAUTH_STORAGE_SIGNAL_KEY || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as Partial<OAuthPopupResultMessage>;
        if (parsed?.type === 'VOCABO_OAUTH_CALLBACK_RESULT') {
          void resolveWithSession(parsed as OAuthPopupResultMessage);
        }
      } catch {
        // Ignore malformed signal
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('message', handleWindowMessage);
      window.addEventListener('storage', handleStorageSignal);
    }

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
        channel.onmessage = (ev) => {
          const data = ev.data as Partial<OAuthPopupResultMessage> | undefined;
          if (data?.type === 'VOCABO_OAUTH_CALLBACK_RESULT') {
            void resolveWithSession(data as OAuthPopupResultMessage);
          }
        };
      }
    } catch {
      // Ignore BroadcastChannel restrictions
    }

    pollTimer = setInterval(() => {
      if (settled) return;
      if (popup.closed) {
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        graceTimer = setTimeout(() => {
          if (settled) return;
          void getActiveSessionFn()
            .then((active) => {
              if (settled) return;
              if (active?.userId) {
                settled = true;
                cleanup();
                recordOAuthSessionStart({
                  userId: active.userId,
                  sessionId: extractSessionIdFromJwt(active.accessToken),
                });
                resolve({
                  status: 'signed_in',
                  userId: active.userId,
                  email: active.email,
                });
                return;
              }
              settled = true;
              cleanup();
              resolve({
                status: 'cancelled',
                message:
                  'Google sign-in was cancelled. You can choose an account again whenever you are ready.',
              });
            })
            .catch(() => {
              if (settled) return;
              settled = true;
              cleanup();
              resolve({
                status: 'cancelled',
                message:
                  'Google sign-in was cancelled. You can choose an account again whenever you are ready.',
              });
            });
        }, closeGraceMs);
      }
    }, pollIntervalMs);
  });
}

export const GENERIC_PASSWORD_RESET_MESSAGE =
  'If an account with that email address exists, we have sent a password reset link. Please check your inbox and spam folder.';

export async function requestPasswordReset(email: string): Promise<string> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Password reset is unavailable because Supabase is not configured.');
  }

  const emailErr = validateEmailFormat(email);
  if (emailErr) throw new Error(emailErr);

  const cleanEmail = email.trim().toLowerCase();
  const redirectTo = getAuthRedirectUrl('/reset-password');

  const { error } = await supabase.auth.resetPasswordForEmail(
    cleanEmail,
    redirectTo ? { redirectTo } : undefined
  );

  if (error) {
    if (isSupabaseRateLimitError(error)) {
      const waitSeconds = extractRateLimitCooldownSeconds(error.message, 180);
      throw new AuthRateLimitError(formatRateLimitMessage('reset', waitSeconds), waitSeconds);
    }
    // Never reveal whether an email address is registered
  }

  return GENERIC_PASSWORD_RESET_MESSAGE;
}

export async function completePasswordReset(
  newPassword: string,
  confirmPassword: string
): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Password reset is unavailable because Supabase is not configured.');
  }

  const pwErr = validatePasswordStrength(newPassword);
  if (pwErr) throw new Error(pwErr);

  const confirmErr = validatePasswordConfirmation(newPassword, confirmPassword);
  if (confirmErr) throw new Error(confirmErr);

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) {
    throw new Error(
      'Your password reset link is missing or has expired. Please request a new reset email.'
    );
  }

  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (error) {
    throw new Error(error.message || 'Unable to update your password.');
  }
}

export async function logoutCurrentUser(): Promise<void> {
  try {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      }
    }
  } catch {
    await supabase?.auth.signOut({ scope: 'local' }).catch(() => undefined);
  } finally {
    clearAllSupabaseAuthTokens();
    clearSessionStartMetadata();
  }
}

export interface SessionAgeCheckResult {
  valid: boolean;
  expired: boolean;
  startedAtMs?: number;
  expiresAtMs?: number;
  error?: string;
}

/**
 * Validates the 30-day maximum session duration using both persistent local metadata
 * and server-side verification (/api/auth/session or Supabase RPC get_current_session_age_status).
 */
export async function validateActiveSessionLifetime(params: {
  userId: string;
  accessToken?: string | null;
  lastSignInAt?: string | null;
}): Promise<SessionAgeCheckResult> {
  const { userId, accessToken, lastSignInAt } = params;
  const sessionId = extractSessionIdFromJwt(accessToken);

  const localMeta = ensureSessionStartMetadata({
    userId,
    sessionId,
    fallbackStartedAtIso: lastSignInAt,
  });

  const localEval = evaluateSessionLifetime({ startedAtMs: localMeta.startedAtMs });
  if (localEval.expired) {
    return {
      valid: false,
      expired: true,
      startedAtMs: localEval.startedAtMs,
      expiresAtMs: localEval.expiresAtMs,
      error: SESSION_EXPIRED_MESSAGE,
    };
  }

  // Server-side validation via /api/auth/session (and RPC fallback if static preview lacks /api)
  if (accessToken && typeof fetch === 'function') {
    try {
      const res = await fetch('/api/auth/session', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      });

      const contentType = res.headers.get('content-type') || '';
      if (contentType.toLowerCase().includes('application/json')) {
        const body = (await res.json()) as {
          valid?: boolean;
          expired?: boolean;
          sessionStartedAt?: string | null;
          sessionExpiresAt?: string | null;
          error?: string;
        };

        if (res.status === 401 && body.expired) {
          return {
            valid: false,
            expired: true,
            error: body.error || SESSION_EXPIRED_MESSAGE,
          };
        }

        if (res.ok && body.valid) {
          const serverStartedMs = body.sessionStartedAt ? Date.parse(body.sessionStartedAt) : NaN;
          if (Number.isFinite(serverStartedMs) && serverStartedMs > 0) {
            const earliestStartedMs = Math.min(localMeta.startedAtMs, serverStartedMs);
            const mergedEval = evaluateSessionLifetime({ startedAtMs: earliestStartedMs });
            if (mergedEval.expired) {
              return {
                valid: false,
                expired: true,
                startedAtMs: mergedEval.startedAtMs,
                expiresAtMs: mergedEval.expiresAtMs,
                error: SESSION_EXPIRED_MESSAGE,
              };
            }
            return {
              valid: true,
              expired: false,
              startedAtMs: mergedEval.startedAtMs,
              expiresAtMs: mergedEval.expiresAtMs,
            };
          }
        }
      }
    } catch {
      // Transient network errors or non-API static dev mode fall through to RPC/local check
    }
  }

  // Direct Supabase RPC check (enforces auth.sessions.created_at inside PostgreSQL)
  if (isSupabaseConfigured && supabase) {
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc('get_current_session_age_status');
      if (!rpcError && rpcData) {
        const row = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as
          | { is_valid?: boolean; session_started_at?: string | null }
          | undefined;
        if (row) {
          if (row.is_valid === false) {
            return { valid: false, expired: true, error: SESSION_EXPIRED_MESSAGE };
          }
          if (row.session_started_at) {
            const rpcStartedMs = Date.parse(row.session_started_at);
            if (Number.isFinite(rpcStartedMs) && rpcStartedMs > 0) {
              const mergedEval = evaluateSessionLifetime({
                startedAtMs: Math.min(localMeta.startedAtMs, rpcStartedMs),
              });
              if (mergedEval.expired) {
                return {
                  valid: false,
                  expired: true,
                  startedAtMs: mergedEval.startedAtMs,
                  expiresAtMs: mergedEval.expiresAtMs,
                  error: SESSION_EXPIRED_MESSAGE,
                };
              }
              return {
                valid: true,
                expired: false,
                startedAtMs: mergedEval.startedAtMs,
                expiresAtMs: mergedEval.expiresAtMs,
              };
            }
          }
        }
      }
    } catch {
      // Gracefully keep local evaluation if RPC isn't deployed yet
    }
  }

  return {
    valid: true,
    expired: false,
    startedAtMs: localEval.startedAtMs,
    expiresAtMs: localEval.expiresAtMs,
  };
}

export interface AdminUsersListResponse {
  users: ManagedUserSummary[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
  adminCount: number;
  verifiedCount: number;
}

async function getAccessToken(): Promise<string> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new Error('Admin session expired. Please sign in again.');
  }
  return data.session.access_token;
}

export async function fetchAdminRegisteredUsers(params?: {
  search?: string;
  page?: number;
  perPage?: number;
}): Promise<AdminUsersListResponse> {
  const token = await getAccessToken();
  const qs = new URLSearchParams();
  if (params?.search?.trim()) qs.set('search', params.search.trim());
  if (params?.page) qs.set('page', String(params.page));
  if (params?.perPage) qs.set('perPage', String(params.perPage));

  const queryStr = qs.toString();
  const res = await fetch(`/api/admin/users${queryStr ? `?${queryStr}` : ''}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error('Admin user management API returned an unexpected non-JSON response.');
  }

  const payload = (await res.json()) as Partial<AdminUsersListResponse> & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Failed to load users (HTTP ${res.status}).`);
  }

  return {
    users: Array.isArray(payload.users) ? payload.users : [],
    total: Number(payload.total ?? 0),
    page: Number(payload.page ?? 1),
    perPage: Number(payload.perPage ?? 50),
    totalPages: Number(payload.totalPages ?? 1),
    adminCount: Number(payload.adminCount ?? 0),
    verifiedCount: Number(payload.verifiedCount ?? 0),
  };
}

export async function removeRegisteredUserByAdmin(userId: string): Promise<{
  deletedUserId: string;
  message: string;
}> {
  const token = await getAccessToken();
  const res = await fetch('/api/admin/users', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ userId }),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error('Admin user removal API returned an unexpected non-JSON response.');
  }

  const payload = (await res.json()) as {
    deletedUserId?: string;
    message?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || `Failed to remove user (HTTP ${res.status}).`);
  }

  return {
    deletedUserId: payload.deletedUserId || userId,
    message: payload.message || 'User account removed.',
  };
}
