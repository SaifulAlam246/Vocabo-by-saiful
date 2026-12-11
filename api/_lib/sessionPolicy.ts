export const MAX_SESSION_DURATION_DAYS = 30;
export const MAX_SESSION_DURATION_MS = MAX_SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000;
export const SESSION_EXPIRED_MESSAGE = 'Your 30-day session has expired. Please log in again.';

export interface SessionLifetimeEvaluation {
  expired: boolean;
  startedAtMs: number;
  expiresAtMs: number;
  remainingMs: number;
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
