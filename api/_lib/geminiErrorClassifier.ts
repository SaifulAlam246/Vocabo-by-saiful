export type GeminiErrorCategory =
  | 'model_overloaded'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'config_error'
  | 'network_error'
  | 'generation_error';

export interface ClassifiedGeminiError {
  category: GeminiErrorCategory;
  statusCode: number;
  retryAfterSeconds: number | null;
  safeMessage: string;
  isRetryable: boolean;
}

const MIN_RETRY_SECONDS = 1;
const MAX_RETRY_SECONDS = 86_400; // 24 hours max clamp

function readStatusCode(err: unknown): number {
  if (!err || typeof err !== 'object') return 0;
  const rec = err as Record<string, unknown>;
  const candidates = [
    rec.statusCode,
    rec.status,
    rec.code,
    (rec.response as Record<string, unknown> | undefined)?.status,
    (rec.error as Record<string, unknown> | undefined)?.code,
  ];
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c >= 400 && c < 600) {
      return c;
    }
  }
  return 0;
}

function readRawMessage(err: unknown): string {
  if (typeof err === 'string') return err.trim();
  if (err instanceof Error) return err.message.trim();
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim();
    if (typeof rec.error === 'string' && rec.error.trim()) return rec.error.trim();
  }
  return String(err ?? '').trim();
}

function tryParseJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractHumanMessage(rawMsg: string): string {
  const parsed = tryParseJson(rawMsg);
  if (parsed) {
    const innerError =
      parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
        ? (parsed.error as Record<string, unknown>)
        : parsed;
    if (typeof innerError.message === 'string' && innerError.message.trim()) {
      return innerError.message.trim().slice(0, 320);
    }
  }
  return rawMsg.slice(0, 320);
}

function parseHeaderValue(headersObj: unknown, targetName: string): string | null {
  if (!headersObj || typeof headersObj !== 'object') return null;
  const lowerTarget = targetName.toLowerCase();

  // Fetch Headers instance
  const maybeHeaders = headersObj as { get?: (name: string) => string | null };
  if (typeof maybeHeaders.get === 'function') {
    const val = maybeHeaders.get(targetName) ?? maybeHeaders.get(lowerTarget);
    if (typeof val === 'string' && val.trim()) return val.trim();
  }

  // Plain object map
  for (const [k, v] of Object.entries(headersObj as Record<string, unknown>)) {
    if (k.toLowerCase() === lowerTarget) {
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (Array.isArray(v) && typeof v[0] === 'string' && v[0].trim()) return v[0].trim();
    }
  }
  return null;
}

function parseDurationStringSeconds(raw: string, nowMs: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Numeric seconds (e.g. "45" or "42.5")
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Math.ceil(Number(trimmed));
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, secs));
    }
  }

  // Duration format such as "38s", "38.4s", "1m30s", "2m", "500ms"
  const compoundMatch = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if (compoundMatch && (compoundMatch[1] || compoundMatch[2] || compoundMatch[3])) {
    const hours = Number(compoundMatch[1] || 0);
    const mins = Number(compoundMatch[2] || 0);
    const secs = Number(compoundMatch[3] || 0);
    const total = Math.ceil(hours * 3600 + mins * 60 + secs);
    if (Number.isFinite(total) && total > 0) {
      return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, total));
    }
  }

  // HTTP-date format (e.g. "Mon, 07 Dec 2026 14:10:00 GMT")
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs) && parsedDateMs > nowMs) {
    const diffSecs = Math.ceil((parsedDateMs - nowMs) / 1000);
    return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, diffSecs));
  }

  return null;
}

function extractRetryDelayFromDetails(details: unknown, nowMs: number): number | null {
  if (!Array.isArray(details)) return null;
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.retryDelay === 'string') {
      const parsed = parseDurationStringSeconds(rec.retryDelay, nowMs);
      if (parsed !== null) return parsed;
    }
    if (typeof rec.retryAfterSeconds === 'number' && Number.isFinite(rec.retryAfterSeconds)) {
      return Math.min(
        MAX_RETRY_SECONDS,
        Math.max(MIN_RETRY_SECONDS, Math.ceil(rec.retryAfterSeconds))
      );
    }
  }
  return null;
}

/**
 * Extracts Retry-After / retryDelay seconds from HTTP headers, SDK error objects,
 * Google RPC RetryInfo details, or natural-language Gemini error messages.
 */
export function parseRetryAfterSeconds(err: unknown, nowMs = Date.now()): number | null {
  if (!err || typeof err !== 'object') {
    if (typeof err === 'string') {
      return parseRetryAfterFromMessage(err);
    }
    return null;
  }

  const rec = err as Record<string, unknown>;

  if (typeof rec.retryAfterSeconds === 'number' && Number.isFinite(rec.retryAfterSeconds) && rec.retryAfterSeconds > 0) {
    return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, Math.ceil(rec.retryAfterSeconds)));
  }

  if (typeof rec.retryAfter === 'number' && Number.isFinite(rec.retryAfter) && rec.retryAfter > 0) {
    return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, Math.ceil(rec.retryAfter)));
  }

  if (typeof rec.retryAfter === 'string') {
    const parsed = parseDurationStringSeconds(rec.retryAfter, nowMs);
    if (parsed !== null) return parsed;
  }

  // Headers directly on err or err.response
  const responseRec =
    rec.response && typeof rec.response === 'object'
      ? (rec.response as Record<string, unknown>)
      : null;

  const retryHeader =
    parseHeaderValue(rec.headers, 'retry-after') ??
    parseHeaderValue(responseRec?.headers, 'retry-after');
  if (retryHeader) {
    const parsed = parseDurationStringSeconds(retryHeader, nowMs);
    if (parsed !== null) return parsed;
  }

  // Google RPC RetryInfo on err.details or parsed JSON body inside err.message
  const detailsDelay = extractRetryDelayFromDetails(rec.details, nowMs);
  if (detailsDelay !== null) return detailsDelay;

  const rawMsg = readRawMessage(err);
  const parsedJson = tryParseJson(rawMsg);
  if (parsedJson) {
    const inner =
      parsedJson.error && typeof parsedJson.error === 'object'
        ? (parsedJson.error as Record<string, unknown>)
        : parsedJson;
    const jsonDetailsDelay = extractRetryDelayFromDetails(inner.details, nowMs);
    if (jsonDetailsDelay !== null) return jsonDetailsDelay;
  }

  return parseRetryAfterFromMessage(rawMsg);
}

function parseRetryAfterFromMessage(rawMsg: string): number | null {
  if (!rawMsg) return null;

  // e.g. "Please retry in 42.5s", "retry after 30 seconds", "try again in 2 minutes"
  const secMatch = rawMsg.match(
    /(?:retry\s+in|retry\s+after|try\s+again\s+in|wait(?:\s+at\s+least)?)\s+(?:~?\s*)(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/i
  );
  if (secMatch) {
    const secs = Math.ceil(Number(secMatch[1]));
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, secs));
    }
  }

  const minMatch = rawMsg.match(
    /(?:retry\s+in|retry\s+after|try\s+again\s+in|wait(?:\s+at\s+least)?)\s+(?:~?\s*)(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i
  );
  if (minMatch) {
    const secs = Math.ceil(Number(minMatch[1]) * 60);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(MAX_RETRY_SECONDS, Math.max(MIN_RETRY_SECONDS, secs));
    }
  }

  return null;
}

function hasQuotaExhaustedSignals(lowerMsg: string, parsedJson: Record<string, unknown> | null): boolean {
  const quotaPatterns = [
    'exceeded your current quota',
    'quota exceeded',
    'insufficient quota',
    'quota exhausted',
    'billing details',
    'plan and billing',
    'free_tier',
    'daily limit',
    'requests per day',
    'tokens per day',
    'generate_requests_per_model_per_day',
    'quota_limit_value',
    'limit: 0',
  ];

  if (quotaPatterns.some((p) => lowerMsg.includes(p))) {
    return true;
  }

  if (parsedJson) {
    const serialized = JSON.stringify(parsedJson).toLowerCase();
    if (serialized.includes('quotafailure') && !serialized.includes('per_minute')) {
      return true;
    }
    if (
      serialized.includes('perday') ||
      serialized.includes('per_day') ||
      serialized.includes('free_tier')
    ) {
      return true;
    }
  }

  return false;
}

export function classifyGeminiError(err: unknown, nowMs = Date.now()): ClassifiedGeminiError {
  const statusCode = readStatusCode(err);
  const rawMsg = readRawMessage(err);
  const safeMessage = extractHumanMessage(rawMsg) || 'Gemini API request failed.';
  const lower = `${rawMsg} ${safeMessage}`.toLowerCase();
  const parsedJson = tryParseJson(rawMsg);
  const retryAfterSeconds = parseRetryAfterSeconds(err, nowMs);

  // 1. Server configuration / authentication / invalid model errors (never retry)
  const isConfigOrAuthMessage =
    lower.includes('gemini_api_key is not configured') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('supabase credentials are missing');

  if (isConfigOrAuthMessage || statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 400) {
    if (hasQuotaExhaustedSignals(lower, parsedJson)) {
      return {
        category: 'quota_exhausted',
        statusCode: statusCode || 429,
        retryAfterSeconds,
        safeMessage,
        isRetryable: false,
      };
    }
    return {
      category: 'config_error',
      statusCode: statusCode || 503,
      retryAfterSeconds: null,
      safeMessage,
      isRetryable: false,
    };
  }

  // 2. Explicit API quota exhaustion (must NOT keep hammering with retries)
  if (hasQuotaExhaustedSignals(lower, parsedJson)) {
    return {
      category: 'quota_exhausted',
      statusCode: statusCode || 429,
      retryAfterSeconds,
      safeMessage,
      isRetryable: false,
    };
  }

  // 3. Temporary high-demand / 503 overload / timeout
  const isOverloadMessage =
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('model is overloaded') ||
    lower.includes('currently experiencing') ||
    lower.includes('service unavailable') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('unavailable') ||
    lower.includes('capacity') ||
    lower.includes('deadline exceeded') ||
    lower.includes('timed out') ||
    lower.includes('timeout');

  if (statusCode === 503 || statusCode === 504 || isOverloadMessage) {
    return {
      category: 'model_overloaded',
      statusCode: statusCode || 503,
      retryAfterSeconds,
      safeMessage,
      isRetryable: true,
    };
  }

  // 4. Temporary burst rate-limit (429 / RESOURCE_EXHAUSTED without hard quota depletion)
  if (
    statusCode === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('rate-limit') ||
    lower.includes('too many requests') ||
    lower.includes('quota')
  ) {
    return {
      category: 'rate_limited',
      statusCode: statusCode || 429,
      retryAfterSeconds,
      safeMessage,
      isRetryable: true,
    };
  }

  // 5. Transient network errors
  if (
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed') ||
    lower.includes('network error') ||
    lower.includes('socket hang up')
  ) {
    return {
      category: 'network_error',
      statusCode: statusCode || 503,
      retryAfterSeconds,
      safeMessage,
      isRetryable: true,
    };
  }

  // 6. Model output/schema validation errors (e.g. malformed JSON from model)
  return {
    category: 'generation_error',
    statusCode: statusCode || 502,
    retryAfterSeconds: null,
    safeMessage,
    isRetryable: false,
  };
}

export function computeBackoffDelaySeconds(params: {
  category: GeminiErrorCategory;
  attempt: number;
  retryAfterSeconds: number | null;
}): number {
  const { category, attempt, retryAfterSeconds } = params;
  const normalizedAttempt = Math.max(1, Math.floor(attempt));

  if (category === 'quota_exhausted') {
    if (retryAfterSeconds !== null && retryAfterSeconds > 0) {
      return Math.min(MAX_RETRY_SECONDS, retryAfterSeconds);
    }
    return 3600; // Default 1 hour cooldown guidance when daily/billing quota is depleted without Retry-After
  }

  let exponentialSeconds: number;
  if (category === 'model_overloaded' || category === 'network_error') {
    // 20s -> 40s -> 80s -> 160s (capped at 240s)
    exponentialSeconds = Math.min(240, 20 * Math.pow(2, normalizedAttempt - 1));
  } else {
    // rate_limited: 15s -> 30s -> 60s -> 120s (capped at 180s)
    exponentialSeconds = Math.min(180, 15 * Math.pow(2, normalizedAttempt - 1));
  }

  if (retryAfterSeconds !== null && retryAfterSeconds > 0) {
    return Math.min(MAX_RETRY_SECONDS, Math.max(exponentialSeconds, retryAfterSeconds));
  }
  return exponentialSeconds;
}

export function formatWaitDuration(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  const remSecs = s % 60;
  if (mins < 60) {
    return remSecs > 0 ? `${mins}m ${remSecs}s` : `${mins}m`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

export function formatRetryTimeLabel(retryAtIso: string): string {
  const ms = Date.parse(retryAtIso);
  if (!Number.isFinite(ms)) return retryAtIso;
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function buildRetryGuidanceMessage(params: {
  category: GeminiErrorCategory;
  waitSeconds: number;
  retryAtIso: string;
  paused: boolean;
  savedCount: number;
  attempt: number;
  rawError?: string;
}): string {
  const { category, waitSeconds, retryAtIso, paused, savedCount, attempt } = params;
  const waitText = formatWaitDuration(waitSeconds);
  const retryTimeText = formatRetryTimeLabel(retryAtIso);
  const preservedSuffix = `All ${savedCount.toLocaleString()} saved word(s) and completed batches are safe; Resume will continue from the first incomplete word.`;

  if (category === 'quota_exhausted') {
    const quotaTiming =
      params.waitSeconds > 0 && params.waitSeconds !== 3600
        ? `Quota recovery estimated in ~${waitText} (after ${retryTimeText}), or switch to a billing-enabled API key in Settings > Secrets before clicking Resume.`
        : `Wait for your Gemini API quota to reset (typically daily) or switch to a billing-enabled API key in Settings > Secrets, then click Resume.`;
    return `Gemini API quota exhausted (not temporary overload) — import safely paused without losing progress. ${quotaTiming} ${preservedSuffix}`;
  }

  if (category === 'config_error') {
    return `Gemini API configuration or authentication issue (${params.rawError || 'check server GEMINI_API_KEY'}). Import safely paused. ${preservedSuffix}`;
  }

  if (category === 'model_overloaded') {
    if (paused) {
      return `Gemini is temporarily overloaded / experiencing high demand — import safely paused after ${attempt} backoff attempt(s). Retry in ~${waitText} (after ${retryTimeText}). ${preservedSuffix}`;
    }
    return `Gemini is temporarily overloaded / experiencing high demand (attempt ${attempt}/2). Waiting ${waitText} (until ${retryTimeText}) before retrying cleanly.`;
  }

  if (category === 'rate_limited') {
    if (paused) {
      return `Gemini rate limit reached — import safely paused after ${attempt} backoff attempt(s). You can retry in ~${waitText} (after ${retryTimeText}). ${preservedSuffix}`;
    }
    return `Gemini rate limit reached (attempt ${attempt}/2). Waiting ${waitText} (until ${retryTimeText}) before retrying cleanly.`;
  }

  if (paused) {
    return `Temporary network interruption contacting Gemini — import safely paused. You can retry in ~${waitText} (after ${retryTimeText}). ${preservedSuffix}`;
  }
  return `Temporary network issue contacting Gemini (attempt ${attempt}/2). Waiting ${waitText} before retry.`;
}
