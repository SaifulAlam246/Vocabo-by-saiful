import { emitSessionExpiredEvent, SESSION_EXPIRED_MESSAGE } from '../lib/sessionLifetime';

export class ApiResponseError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly isHtmlResponse?: boolean;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; isHtmlResponse?: boolean }
  ) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = status;
    this.code = options?.code;
    this.isHtmlResponse = options?.isHtmlResponse;
  }
}

function readMessageFromRecord(obj: Record<string, unknown>, depth = 0): string | null {
  if (depth > 4) return null;

  const directCandidates = [obj.message, obj.msg, obj.error_description, obj.detail];
  for (const cand of directCandidates) {
    if (typeof cand === 'string') {
      const t = cand.trim();
      if (t && t !== '[object Object]') return t;
    }
  }

  if (typeof obj.error === 'string') {
    const t = obj.error.trim();
    if (t && t !== '[object Object]') {
      if (t.startsWith('{')) {
        try {
          const nestedParsed = JSON.parse(t) as unknown;
          if (nestedParsed && typeof nestedParsed === 'object' && !Array.isArray(nestedParsed)) {
            const nestedMsg = readMessageFromRecord(nestedParsed as Record<string, unknown>, depth + 1);
            if (nestedMsg) return nestedMsg;
          }
        } catch {
          // Keep raw string
        }
      }
      return t;
    }
  }

  if (obj.error && typeof obj.error === 'object' && !Array.isArray(obj.error)) {
    const nested = readMessageFromRecord(obj.error as Record<string, unknown>, depth + 1);
    if (nested) return nested;
  }

  if (obj.errorDetail && typeof obj.errorDetail === 'object' && !Array.isArray(obj.errorDetail)) {
    const nested = readMessageFromRecord(obj.errorDetail as Record<string, unknown>, depth + 1);
    if (nested) return nested;
  }

  return null;
}

/**
 * Extracts a clean, human-readable string message from an API payload.
 * Never returns "[object Object]" even when upstream gateways return nested error objects
 * (e.g. { error: { code: "500", message: "A server error has occurred" } }).
 */
export function extractApiErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload === 'string') {
    const t = payload.trim();
    if (!t || t === '[object Object]') return fallback;
    if (t.startsWith('{')) {
      try {
        const parsed = JSON.parse(t) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return readMessageFromRecord(parsed as Record<string, unknown>) || fallback;
        }
      } catch {
        // Keep raw string
      }
    }
    return t;
  }

  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const extracted = readMessageFromRecord(payload as Record<string, unknown>);
    if (extracted) return extracted;
  }

  return fallback;
}

/**
 * Safely converts any thrown value into a readable message for React UI state & toasts.
 * Guarantees "[object Object]" can never leak into the UI.
 */
export function extractCaughtErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'string') {
    const t = err.trim();
    return t && t !== '[object Object]' ? t : fallback;
  }
  if (err instanceof Error) {
    const t = err.message.trim();
    if (t && t !== '[object Object]') return t;
    const causeMsg = extractApiErrorMessage((err as Error & { cause?: unknown }).cause, '');
    return causeMsg || fallback;
  }
  if (err && typeof err === 'object') {
    return extractApiErrorMessage(err, fallback);
  }
  return fallback;
}

export async function parseJsonApiResponse<T>(res: Response, routeLabel: string): Promise<T> {
  const rawText = typeof res.text === 'function' ? await res.text() : '';
  const trimmed = rawText.trim();
  const contentType = (res.headers?.get('content-type') || '').toLowerCase();

  if (!trimmed) {
    if (typeof res.json === 'function' && contentType.includes('application/json')) {
      try {
        const fallbackJson = (await res.json()) as unknown;
        if (fallbackJson && typeof fallbackJson === 'object' && !Array.isArray(fallbackJson)) {
          const rec = fallbackJson as Record<string, unknown>;
          if (!res.ok || rec.success === false) {
            const msg = extractApiErrorMessage(
              rec,
              `Request to ${routeLabel} failed (HTTP ${res.status}).`
            );
            throw new ApiResponseError(msg, res.status);
          }
          return fallbackJson as T;
        }
      } catch (innerErr) {
        if (innerErr instanceof ApiResponseError) throw innerErr;
      }
    }
    throw new ApiResponseError(
      `API route ${routeLabel} returned an empty response (HTTP ${res.status}).`,
      res.status
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const looksLikeHtml =
      contentType.includes('text/html') ||
      trimmed.startsWith('<') ||
      /<!doctype html/i.test(trimmed);
    if (looksLikeHtml) {
      const isCookieProxyRedirect =
        /__cookie_check/i.test(trimmed) || /Enabling cookies/i.test(trimmed);
      const hint = isCookieProxyRedirect
        ? `API route ${routeLabel} was intercepted by an authentication cookie check (HTTP ${res.status}). Refresh the preview window and sign in again.`
        : `API route ${routeLabel} returned HTML instead of JSON (HTTP ${res.status}). Ensure the backend API server is running.`;
      throw new ApiResponseError(hint, res.status, {
        code: 'HTML_RESPONSE',
        isHtmlResponse: true,
      });
    }
    throw new ApiResponseError(
      `API route ${routeLabel} returned invalid JSON (HTTP ${res.status}).`,
      res.status,
      { code: 'INVALID_JSON' }
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiResponseError(
      `API route ${routeLabel} returned an unexpected JSON shape (HTTP ${res.status}).`,
      res.status
    );
  }

  const record = parsed as Record<string, unknown>;
  if (!res.ok || record.success === false) {
    const msg = extractApiErrorMessage(
      record,
      `Request to ${routeLabel} failed (HTTP ${res.status}).`
    );
    const errorCode =
      record.errorDetail && typeof record.errorDetail === 'object'
        ? String((record.errorDetail as { code?: unknown }).code ?? '')
        : record.error && typeof record.error === 'object'
          ? String((record.error as { code?: unknown }).code ?? '')
          : undefined;

    if (res.status === 401 && (record.expired === true || msg === SESSION_EXPIRED_MESSAGE)) {
      emitSessionExpiredEvent();
    }
    throw new ApiResponseError(msg, res.status || 500, { code: errorCode || undefined });
  }

  return parsed as T;
}
