import { GoogleGenAI } from '@google/genai';
import {
  classifyGeminiError,
  parseRetryAfterSeconds,
} from './geminiErrorClassifier.js';
import {
  evaluateSessionLifetime,
  SESSION_EXPIRED_MESSAGE,
} from './sessionPolicy.js';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

export interface MinimalRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  ip?: string;
}

export interface MinimalResponse {
  status: (code: number) => MinimalResponse;
  json: (payload: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}

export function cleanEnvValue(raw: unknown, candidateKeyNames: string[] = []): string {
  if (typeof raw !== 'string') return '';
  let val = raw.trim().replace(/^["']|["']$/g, '').trim();

  for (const keyName of candidateKeyNames) {
    const prefix = `${keyName}=`;
    if (val.startsWith(prefix)) {
      val = val
        .slice(prefix.length)
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim();
      break;
    }
  }

  return val;
}

export function normalizeSupabaseOrigin(rawUrl: unknown): string | null {
  const cleaned = cleanEnvValue(rawUrl, ['SUPABASE_URL', 'VITE_SUPABASE_URL']);
  if (!cleaned) return null;

  try {
    const parsed = new URL(cleaned);
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      !parsed.hostname ||
      cleaned.includes('YOUR_SUPABASE') ||
      cleaned.includes('MY_SUPABASE')
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildSupabaseApiUrl(origin: string, apiPath: string): string {
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  return new URL(normalizedPath, origin).toString();
}

export function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v[0] ?? '';
      return v ?? '';
    }
  }
  return '';
}

export function getClientIp(req: MinimalRequest): string {
  const forwarded = getHeader(req.headers, 'x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = getHeader(req.headers, 'x-real-ip').trim();
  if (realIp) return realIp;
  return req.ip || 'unknown';
}

export function getServerGeminiClient(): GoogleGenAI {
  const apiKey = cleanEnvValue(process.env.GEMINI_API_KEY, ['GEMINI_API_KEY']);
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw Object.assign(
      new Error(
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your server environment settings.'
      ),
      { statusCode: 503 }
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface SessionAgeRpcRow {
  is_valid?: boolean;
  session_started_at?: string | null;
  expires_at?: string | null;
}

export async function verifyAuthenticatedUserFromBearerToken(
  headers: Record<string, string | string[] | undefined>,
  options?: { nowMs?: number; skipMaxSessionAgeCheck?: boolean }
): Promise<
  | {
      ok: true;
      userId: string;
      email: string;
      token: string;
      supabaseOrigin: string;
      supabaseAnonKey: string;
      sessionStartedAt?: string | null;
      sessionExpiresAt?: string | null;
      remainingMs?: number | null;
    }
  | { ok: false; status: number; error: string; expired?: boolean }
> {
  const authHeader = getHeader(headers, 'authorization');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() ?? '';
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Please sign in to use this feature.',
    };
  }

  const supabaseOrigin =
    normalizeSupabaseOrigin(process.env.SUPABASE_URL) ||
    normalizeSupabaseOrigin(process.env.VITE_SUPABASE_URL);
  const supabaseAnonKey =
    cleanEnvValue(process.env.SUPABASE_ANON_KEY, ['SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY']) ||
    cleanEnvValue(process.env.VITE_SUPABASE_ANON_KEY, [
      'VITE_SUPABASE_ANON_KEY',
      'SUPABASE_ANON_KEY',
    ]);

  if (!supabaseOrigin || !supabaseAnonKey) {
    return {
      ok: false,
      status: 503,
      error:
        'Valid Supabase URL and Anon Key are required on the server to verify authentication.',
    };
  }

  // Cryptographically verify the JWT with Supabase Auth
  const authUserUrl = buildSupabaseApiUrl(supabaseOrigin, '/auth/v1/user');
  const userRes = await fetch(authUserUrl, {
    method: 'GET',
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!userRes.ok) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid or expired session. Please sign in again.',
    };
  }

  const userData = (await userRes.json()) as {
    id?: string;
    email?: string;
    last_sign_in_at?: string | null;
  };
  const userId = userData?.id;
  if (!userId) {
    return {
      ok: false,
      status: 401,
      error: 'Unable to resolve authenticated user from session token.',
    };
  }

  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();

  let sessionStartedAtIso: string | null = userData.last_sign_in_at ?? null;
  let sessionExpiresAtIso: string | null = null;
  let remainingMs: number | null = null;
  let checkedViaRpc = false;

  let isRegularSessionExpired = false;

  if (!options?.skipMaxSessionAgeCheck) {
    // Prefer per-session creation time via auth.sessions (get_current_session_age_status RPC) when deployed
    try {
      const rpcUrl = buildSupabaseApiUrl(
        supabaseOrigin,
        '/rest/v1/rpc/get_current_session_age_status'
      );
      const rpcRes = await fetch(rpcUrl, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: '{}',
      });

      if (rpcRes.ok) {
        const rawRpc = (await rpcRes.json()) as SessionAgeRpcRow | SessionAgeRpcRow[];
        const row = Array.isArray(rawRpc) ? rawRpc[0] : rawRpc;
        if (row && typeof row === 'object') {
          checkedViaRpc = true;
          if (row.session_started_at) {
            sessionStartedAtIso = row.session_started_at;
            const startedAtMs = Date.parse(row.session_started_at);
            if (Number.isFinite(startedAtMs) && startedAtMs > 0) {
              const evalRes = evaluateSessionLifetime({ startedAtMs, nowMs });
              sessionExpiresAtIso = new Date(evalRes.expiresAtMs).toISOString();
              remainingMs = evalRes.remainingMs;
              if (evalRes.expired) {
                isRegularSessionExpired = true;
              }
            }
          } else if (row.is_valid === false) {
            isRegularSessionExpired = true;
          }
        }
      }
    } catch {
      // Gracefully fall back to auth user last_sign_in_at when RPC is not deployed or unreachable
    }

    if (!checkedViaRpc && sessionStartedAtIso) {
      const lastSignInMs = Date.parse(sessionStartedAtIso);
      if (Number.isFinite(lastSignInMs) && lastSignInMs > 0) {
        const evalRes = evaluateSessionLifetime({ startedAtMs: lastSignInMs, nowMs });
        sessionExpiresAtIso = new Date(evalRes.expiresAtMs).toISOString();
        remainingMs = evalRes.remainingMs;
        if (evalRes.expired) {
          isRegularSessionExpired = true;
        }
      }
    }

    if (isRegularSessionExpired) {
      // Preserve existing Admin authorization: do not expire Admin sessions via regular-user 30-day rule
      try {
        const adminCheckUrl = buildSupabaseApiUrl(
          supabaseOrigin,
          `/rest/v1/admin_users?user_id=eq.${encodeURIComponent(userId)}&select=user_id,role`
        );
        const adminRes = await fetch(adminCheckUrl, {
          method: 'GET',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        });
        if (adminRes.ok) {
          const rows = (await adminRes.json()) as Array<{ user_id: string; role: string }>;
          const isAdmin =
            Array.isArray(rows) && rows.some((r) => r.user_id === userId && r.role === 'admin');
          if (isAdmin) {
            isRegularSessionExpired = false;
          }
        }
      } catch {
        // Ignore admin lookup failure and treat regular session as expired
      }

      if (isRegularSessionExpired) {
        return {
          ok: false,
          status: 401,
          error: SESSION_EXPIRED_MESSAGE,
          expired: true,
        };
      }
    }
  }

  return {
    ok: true,
    userId,
    email: userData.email ?? '',
    token,
    supabaseOrigin,
    supabaseAnonKey,
    sessionStartedAt: sessionStartedAtIso,
    sessionExpiresAt: sessionExpiresAtIso,
    remainingMs,
  };
}

export async function verifyAdminFromBearerToken(
  headers: Record<string, string | string[] | undefined>
): Promise<
  | {
      ok: true;
      userId: string;
      email: string;
      token?: string;
      supabaseOrigin?: string;
      supabaseAnonKey?: string;
    }
  | { ok: false; status: number; error: string }
> {
  const userCheck = await verifyAuthenticatedUserFromBearerToken(headers, {
    skipMaxSessionAgeCheck: true,
  });
  if (!userCheck.ok) {
    return userCheck;
  }

  const { userId, email, token, supabaseOrigin, supabaseAnonKey } = userCheck;

  // Verify Admin role in public.admin_users using RLS with the caller's own JWT
  const adminCheckUrl = buildSupabaseApiUrl(
    supabaseOrigin,
    `/rest/v1/admin_users?user_id=eq.${encodeURIComponent(userId)}&select=user_id,role`
  );
  const adminRes = await fetch(adminCheckUrl, {
    method: 'GET',
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!adminRes.ok) {
    return {
      ok: false,
      status: 403,
      error: 'Unable to verify Admin permissions against Supabase.',
    };
  }

  const rows = (await adminRes.json()) as Array<{ user_id: string; role: string }>;
  const isAdmin = Array.isArray(rows) && rows.some((r) => r.user_id === userId && r.role === 'admin');

  if (!isAdmin) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: Only authenticated Admins can access this endpoint.',
    };
  }

  return {
    ok: true,
    userId,
    email,
    token,
    supabaseOrigin,
    supabaseAnonKey,
  };
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, active);
      return { allowed: false, retryAfterSeconds };
    }

    active.push(now);
    this.buckets.set(key, active);

    // Opportunistic cleanup so map cannot grow unboundedly
    if (this.buckets.size > 1000) {
      for (const [bucketKey, timestamps] of this.buckets.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(bucketKey);
        }
      }
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export interface StructuredApiErrorBody {
  success: false;
  error: string;
  errorDetail: {
    message: string;
    code?: string;
  };
  expired?: boolean;
}

export function buildApiErrorBody(
  message: unknown,
  options?: { code?: string; expired?: boolean; fallback?: string }
): StructuredApiErrorBody {
  const safeMessage = extractErrorMessage(
    message,
    options?.fallback || 'An unexpected server error occurred.'
  );
  return {
    success: false,
    error: safeMessage,
    errorDetail: {
      message: safeMessage,
      ...(options?.code ? { code: options.code } : {}),
    },
    ...(options?.expired ? { expired: true } : {}),
  };
}

function extractMessageFromParsedObject(obj: Record<string, unknown>): string | null {
  const directCandidates = [obj.message, obj.msg, obj.error_description, obj.detail];
  for (const cand of directCandidates) {
    if (typeof cand === 'string' && cand.trim()) {
      return cand.trim();
    }
  }
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return obj.error.trim();
  }
  if (obj.error && typeof obj.error === 'object' && !Array.isArray(obj.error)) {
    const nested = extractMessageFromParsedObject(obj.error as Record<string, unknown>);
    if (nested) return nested;
  }
  if (obj.errorDetail && typeof obj.errorDetail === 'object' && !Array.isArray(obj.errorDetail)) {
    const nested = extractMessageFromParsedObject(obj.errorDetail as Record<string, unknown>);
    if (nested) return nested;
  }
  return null;
}

export function extractUpstreamErrorMessage(rawText: string, fallback: string): string {
  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
  if (!trimmed) return fallback;
  if (trimmed.startsWith('<') || /<!doctype html/i.test(trimmed)) {
    return fallback;
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const msg = extractMessageFromParsedObject(parsed as Record<string, unknown>);
        if (msg) return msg.slice(0, 320);
      }
    } catch {
      // Fall through to sanitized plain text
    }
  }
  return trimmed.slice(0, 320);
}

export function extractStatusCode(err: unknown, fallback = 500): number {
  const statusCode =
    typeof (err as { statusCode?: unknown })?.statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : fallback;
  return statusCode >= 400 && statusCode < 600 ? statusCode : fallback;
}

export function extractErrorMessage(err: unknown, fallback: string): string {
  let raw = '';
  if (typeof err === 'string') {
    raw = err.trim();
  } else if (err instanceof Error) {
    raw = err.message.trim();
  } else if (err && typeof err === 'object' && !Array.isArray(err)) {
    raw = extractMessageFromParsedObject(err as Record<string, unknown>) ?? '';
  }

  if (!raw || raw === '[object Object]') return fallback;
  if (raw.startsWith('<') || /<!doctype html/i.test(raw)) return fallback;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const nested = extractMessageFromParsedObject(parsed as Record<string, unknown>);
        if (nested && nested !== '[object Object]') {
          return nested;
        }
      }
    } catch {
      // Keep raw string
    }
  }
  return raw;
}

export interface GeminiRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  operationName?: string;
  retryOnRateLimitOrOverload?: boolean;
}

function isNonRetryableGeminiError(err: unknown): boolean {
  const classified = classifyGeminiError(err);
  if (classified.category === 'config_error' || classified.category === 'quota_exhausted') {
    return true;
  }
  return false;
}

function isTransientGeminiError(err: unknown, allowRateLimitOrOverloadRetry: boolean): boolean {
  if (isNonRetryableGeminiError(err)) return false;
  const classified = classifyGeminiError(err);
  if (
    !allowRateLimitOrOverloadRetry &&
    (classified.category === 'rate_limited' || classified.category === 'model_overloaded')
  ) {
    // Do not burst-retry 429/503 after 500ms while the model is unavailable; let the caller apply exponential backoff / Retry-After.
    return false;
  }
  const code = extractStatusCode(err, 0);
  if (code === 429 || code === 502 || code === 503 || code === 504 || code === 408) {
    return true;
  }
  return (
    classified.category === 'network_error' ||
    classified.category === 'rate_limited' ||
    classified.category === 'model_overloaded' ||
    (err instanceof Error && err.message.toLowerCase().includes('empty response'))
  );
}

export async function callGeminiWithTimeoutAndRetry(
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  options: GeminiRetryOptions = {}
) {
  const timeoutMs = options.timeoutMs ?? 45_000;
  const maxRetries = options.maxRetries ?? 1;
  const operationName = options.operationName ?? 'Gemini request';
  const allowOverloadRetry = options.retryOnRateLimitOrOverload === true;
  const ai = getServerGeminiClient();

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        ai.models.generateContent(params),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(
              Object.assign(
                new Error(
                  `${operationName} timed out after ${Math.round(timeoutMs / 1000)}s. Please try again.`
                ),
                { statusCode: 504 }
              )
            );
          }, timeoutMs);
        }),
      ]);

      const rawText = (response.text ?? '').trim();
      if (!rawText && attempt < maxRetries) {
        const blockReason = response.promptFeedback?.blockReason;
        if (!blockReason) {
          throw Object.assign(new Error(`${operationName} returned an empty response.`), {
            statusCode: 502,
          });
        }
      }

      return response;
    } catch (err) {
      lastErr = err;
      const retryAfterSeconds = parseRetryAfterSeconds(err);
      if (retryAfterSeconds !== null && err && typeof err === 'object') {
        const rec = err as Record<string, unknown>;
        if (typeof rec.retryAfterSeconds !== 'number') {
          try {
            rec.retryAfterSeconds = retryAfterSeconds;
          } catch {
            // Non-extensible error object; classifier parses headers/message directly
          }
        }
      }

      if (attempt < maxRetries && isTransientGeminiError(err, allowOverloadRetry)) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastErr;
}

