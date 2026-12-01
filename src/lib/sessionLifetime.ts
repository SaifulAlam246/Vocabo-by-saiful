export const MAX_SESSION_DURATION_DAYS = 30;
export const MAX_SESSION_DURATION_MS = MAX_SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000;
export const SESSION_EXPIRED_MESSAGE = 'Your 30-day session has expired. Please log in again.';
export const SESSION_META_STORAGE_KEY = 'vocabo_auth_session_meta_v1';
export const SESSION_EXPIRED_EVENT = 'vocabo:session-expired';

export function emitSessionExpiredEvent(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      const EventCtor = window.CustomEvent ?? window.Event;
      if (EventCtor) {
        window.dispatchEvent(new EventCtor(SESSION_EXPIRED_EVENT));
      }
    }
  } catch {
    // Ignore event dispatch errors in restricted environments
  }
}

export interface SessionLifetimeEvaluation {
  expired: boolean;
  startedAtMs: number;
  expiresAtMs: number;
  remainingMs: number;
}

export interface StoredSessionLifetimeMeta {
  userId: string;
  startedAtMs: number;
  sessionId?: string | null;
}

const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Normalizes a potentially missing, NaN, negative, or future-tampered timestamp safely.
 */
export function sanitizeSessionTimestampMs(rawMs: unknown, nowMs: number): number | null {
  if (typeof rawMs !== 'number' || !Number.isFinite(rawMs) || rawMs <= 0) {
    return null;
  }
  if (rawMs > nowMs + CLOCK_SKEW_TOLERANCE_MS) {
    return nowMs;
  }
  return rawMs;
}

/**
 * Pure deterministic evaluator for the 30-day (720-hour) maximum session duration.
 * Enforces expiration regardless of continuous user activity, token refreshes, or Remember Me.
 */
export function evaluateSessionLifetime(params: {
  startedAtMs: number;
  nowMs?: number;
  maxDurationMs?: number;
}): SessionLifetimeEvaluation {
  const nowMs =
    typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) && params.nowMs > 0
      ? params.nowMs
      : Date.now();
  const maxDurationMs =
    typeof params.maxDurationMs === 'number' && params.maxDurationMs > 0
      ? params.maxDurationMs
      : MAX_SESSION_DURATION_MS;

  const safeStarted = sanitizeSessionTimestampMs(params.startedAtMs, nowMs);
  if (safeStarted === null) {
    // Missing/corrupted timestamp must be treated as expired/invalid cleanly rather than returning NaN
    return {
      expired: true,
      startedAtMs: 0,
      expiresAtMs: 0,
      remainingMs: 0,
    };
  }

  const expiresAtMs = safeStarted + maxDurationMs;
  const remainingMs = Math.max(0, expiresAtMs - nowMs);
  const expired = nowMs >= expiresAtMs;

  return {
    expired,
    startedAtMs: safeStarted,
    expiresAtMs,
    remainingMs,
  };
}

function decodeBase64Url(input: string): string {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  if (typeof atob === 'function') {
    return atob(padded);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function extractSessionIdFromJwt(token?: string | null): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const jsonStr = decodeBase64Url(parts[1]);
    const payload = JSON.parse(jsonStr) as { session_id?: unknown };
    return typeof payload.session_id === 'string' && payload.session_id.trim()
      ? payload.session_id.trim()
      : null;
  } catch {
    return null;
  }
}

export function readSessionStartMetadata(nowMs = Date.now()): StoredSessionLifetimeMeta | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SESSION_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSessionLifetimeMeta>;
    if (!parsed || typeof parsed.userId !== 'string' || !parsed.userId.trim()) {
      return null;
    }
    const safeStarted = sanitizeSessionTimestampMs(parsed.startedAtMs, nowMs);
    if (safeStarted === null) {
      return null;
    }
    return {
      userId: parsed.userId.trim(),
      startedAtMs: safeStarted,
      sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : null,
    };
  } catch {
    return null;
  }
}

export function writeSessionStartMetadata(meta: StoredSessionLifetimeMeta): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      SESSION_META_STORAGE_KEY,
      JSON.stringify({
        userId: meta.userId,
        startedAtMs: meta.startedAtMs,
        ...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
      })
    );
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function clearSessionStartMetadata(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(SESSION_META_STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully
  }
}

/**
 * Records a brand-new login session start timestamp (overwriting any prior metadata).
 * Called strictly on explicit login / signup confirmation.
 */
export function recordFreshSessionStart(params: {
  userId: string;
  sessionId?: string | null;
  nowMs?: number;
}): StoredSessionLifetimeMeta {
  const nowMs =
    typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) && params.nowMs > 0
      ? params.nowMs
      : Date.now();
  const meta: StoredSessionLifetimeMeta = {
    userId: params.userId,
    startedAtMs: nowMs,
    sessionId: params.sessionId ?? null,
  };
  writeSessionStartMetadata(meta);
  return meta;
}

/**
 * Records a fresh 30-day session anchor for an OAuth sign-in while preserving
 * any earlier anchor if the exact same Supabase session_id is already active (e.g. token refresh).
 */
export function recordOAuthSessionStart(params: {
  userId: string;
  sessionId?: string | null;
  nowMs?: number;
}): StoredSessionLifetimeMeta {
  const nowMs =
    typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) && params.nowMs > 0
      ? params.nowMs
      : Date.now();
  const existing = readSessionStartMetadata(nowMs);
  if (
    existing &&
    existing.userId === params.userId &&
    params.sessionId &&
    existing.sessionId === params.sessionId
  ) {
    return existing;
  }
  return recordFreshSessionStart({
    userId: params.userId,
    sessionId: params.sessionId,
    nowMs,
  });
}

/**
 * Resolves or initializes persistent session start metadata without ever resetting
 * the 30-day timer across page refreshes, browser restarts, or token refreshes.
 */
export function ensureSessionStartMetadata(params: {
  userId: string;
  sessionId?: string | null;
  fallbackStartedAtIso?: string | null;
  nowMs?: number;
}): StoredSessionLifetimeMeta {
  const nowMs =
    typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) && params.nowMs > 0
      ? params.nowMs
      : Date.now();
  const existing = readSessionStartMetadata(nowMs);

  const parsedFallback = params.fallbackStartedAtIso ? Date.parse(params.fallbackStartedAtIso) : NaN;
  const safeFallback = sanitizeSessionTimestampMs(parsedFallback, nowMs);

  if (existing && existing.userId === params.userId) {
    // Same Supabase login session (even after refresh / browser restart / TOKEN_REFRESHED)
    if (!params.sessionId || !existing.sessionId || existing.sessionId === params.sessionId) {
      const anchoredStart =
        safeFallback !== null ? Math.min(existing.startedAtMs, safeFallback) : existing.startedAtMs;
      if (
        anchoredStart !== existing.startedAtMs ||
        (params.sessionId && !existing.sessionId)
      ) {
        const updated: StoredSessionLifetimeMeta = {
          userId: existing.userId,
          startedAtMs: anchoredStart,
          sessionId: params.sessionId ?? existing.sessionId ?? null,
        };
        writeSessionStartMetadata(updated);
        return updated;
      }
      return existing;
    }
  }

  const startedAtMs = safeFallback !== null ? safeFallback : nowMs;

  const created: StoredSessionLifetimeMeta = {
    userId: params.userId,
    startedAtMs,
    sessionId: params.sessionId ?? null,
  };
  writeSessionStartMetadata(created);
  return created;
}
