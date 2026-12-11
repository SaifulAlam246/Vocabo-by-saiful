import {
  buildApiErrorBody,
  buildSupabaseApiUrl,
  cleanEnvValue,
  extractErrorMessage,
  extractUpstreamErrorMessage,
  getClientIp,
  normalizeSupabaseOrigin,
  SlidingWindowRateLimiter,
  verifyAdminFromBearerToken,
  type MinimalRequest,
  type MinimalResponse,
} from './serverAuth.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const adminUsersLimiter = new SlidingWindowRateLimiter(60, 60_000);

export interface RawSupabaseAdminUser {
  id?: string;
  email?: string | null;
  created_at?: string | null;
  last_sign_in_at?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
}

export interface SanitizedAdminUser {
  id: string;
  email: string;
  createdAt: string | null;
  lastSignInAt: string | null;
  emailConfirmedAt: string | null;
  isVerified: boolean;
  isAdmin: boolean;
  isSelf: boolean;
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function sanitizeSupabaseAuthUser(
  raw: RawSupabaseAdminUser,
  adminUserIds: ReadonlySet<string>,
  currentAdminUserId: string
): SanitizedAdminUser | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;
  const email = typeof raw.email === 'string' ? raw.email.trim() : '';
  const emailConfirmedAt = raw.email_confirmed_at ?? raw.confirmed_at ?? null;
  return {
    id,
    email,
    createdAt: raw.created_at ?? null,
    lastSignInAt: raw.last_sign_in_at ?? null,
    emailConfirmedAt,
    isVerified: Boolean(emailConfirmedAt),
    isAdmin: adminUserIds.has(id),
    isSelf: id === currentAdminUserId,
  };
}

export function filterAndPaginateSanitizedUsers(
  users: SanitizedAdminUser[],
  search: string,
  page: number,
  perPage: number
): {
  users: SanitizedAdminUser[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
} {
  const q = search.trim().toLowerCase();
  const sorted = [...users].sort((a, b) => {
    const tA = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tB = b.createdAt ? Date.parse(b.createdAt) : 0;
    return tB - tA;
  });

  const filtered = q
    ? sorted.filter(
        (u) => u.email.toLowerCase().includes(q) || u.id.toLowerCase().includes(q)
      )
    : sorted;

  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / safePerPage));
  const safePage = Math.max(1, Math.min(totalPages, Math.floor(page)));
  const start = (safePage - 1) * safePerPage;

  return {
    users: filtered.slice(start, start + safePerPage),
    total,
    page: safePage,
    perPage: safePerPage,
    totalPages,
  };
}

function getQueryParam(req: MinimalRequest, key: string): string {
  if (req.query && key in req.query) {
    const val = req.query[key];
    if (Array.isArray(val)) return String(val[0] ?? '');
    if (typeof val === 'string') return val;
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return parsed.searchParams.get(key) ?? '';
    } catch {
      return '';
    }
  }
  return '';
}

function getServerSupabaseAdminConfig():
  | { ok: true; supabaseOrigin: string; serviceRoleKey: string }
  | { ok: false; status: number; error: string } {
  const supabaseOrigin =
    normalizeSupabaseOrigin(process.env.SUPABASE_URL) ||
    normalizeSupabaseOrigin(process.env.VITE_SUPABASE_URL);

  // Strictly read server-only SUPABASE_SERVICE_ROLE_KEY (never read VITE_* for service role)
  const serviceRoleKey = cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY, [
    'SUPABASE_SERVICE_ROLE_KEY',
  ]);

  if (!supabaseOrigin) {
    return {
      ok: false,
      status: 503,
      error: 'Valid SUPABASE_URL is required on the server for User Management.',
    };
  }

  if (!serviceRoleKey) {
    return {
      ok: false,
      status: 503,
      error:
        'SUPABASE_SERVICE_ROLE_KEY is not configured on the server. Add SUPABASE_SERVICE_ROLE_KEY in your server environment variables to manage registered users.',
    };
  }

  return {
    ok: true,
    supabaseOrigin,
    serviceRoleKey,
  };
}

export async function handleAdminUsersRequest(
  req: MinimalRequest,
  res: MinimalResponse,
  options?: {
    targetUserId?: string;
    fetchImpl?: typeof fetch;
    verifyAdmin?: typeof verifyAdminFromBearerToken;
  }
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'DELETE') {
    res.setHeader?.('Allow', 'GET, DELETE');
    res.status(405).json(
      buildApiErrorBody('Method not allowed. Use GET or DELETE.', { code: 'METHOD_NOT_ALLOWED' })
    );
    return;
  }

  try {
    const verifyAdmin = options?.verifyAdmin ?? verifyAdminFromBearerToken;
    const authCheck = await verifyAdmin(req.headers);
    if (!authCheck.ok) {
      res.status(authCheck.status).json(
        buildApiErrorBody(authCheck.error, {
          code: authCheck.status === 401 ? 'UNAUTHORIZED' : authCheck.status === 403 ? 'FORBIDDEN' : 'AUTH_UNAVAILABLE',
        })
      );
      return;
    }

    const rate = adminUsersLimiter.check(`${authCheck.userId}:${getClientIp(req)}`);
    if (!rate.allowed) {
      res.setHeader?.('Retry-After', String(rate.retryAfterSeconds));
      res.status(429).json(
        buildApiErrorBody(
          `Too many user-management requests. Retry in ${rate.retryAfterSeconds}s.`,
          { code: 'RATE_LIMITED' }
        )
      );
      return;
    }

    const config = getServerSupabaseAdminConfig();
    if (!config.ok) {
      res.status(config.status).json(buildApiErrorBody(config.error, { code: 'CONFIG_ERROR' }));
      return;
    }

    const fetchFn = options?.fetchImpl ?? fetch;
    const adminHeaders = {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
      Accept: 'application/json',
    };

    if (method === 'GET') {
      const search = getQueryParam(req, 'search').slice(0, 120);
      const rawPage = Number.parseInt(getQueryParam(req, 'page') || '1', 10);
      const rawPerPage = Number.parseInt(getQueryParam(req, 'perPage') || '50', 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const perPage = Number.isFinite(rawPerPage) && rawPerPage > 0 ? Math.min(100, rawPerPage) : 50;

      // Fetch protected admin allowlist first so every admin is flagged and protected
      const adminsUrl = buildSupabaseApiUrl(
        config.supabaseOrigin,
        '/rest/v1/admin_users?select=user_id,role'
      );
      const adminRes = await fetchFn(adminsUrl, {
        method: 'GET',
        headers: adminHeaders,
      });

      const adminUserIds = new Set<string>([authCheck.userId]);
      if (adminRes.ok) {
        const adminRows = (await adminRes.json()) as Array<{ user_id?: string; role?: string }>;
        if (Array.isArray(adminRows)) {
          for (const row of adminRows) {
            if (row?.user_id && row.role === 'admin') {
              adminUserIds.add(row.user_id);
            }
          }
        }
      }

      // Fetch registered users from Supabase Auth Admin API (server-side only)
      const collected: SanitizedAdminUser[] = [];
      let authPage = 1;
      const maxPagesToScan = 10; // supports up to 10,000 users cleanly
      while (authPage <= maxPagesToScan) {
        const listUrl = buildSupabaseApiUrl(
          config.supabaseOrigin,
          `/auth/v1/admin/users?page=${authPage}&per_page=1000`
        );
        const listRes = await fetchFn(listUrl, {
          method: 'GET',
          headers: adminHeaders,
        });

        if (!listRes.ok) {
          const errText = await listRes.text().catch(() => '');
          const safeMsg = extractUpstreamErrorMessage(
            errText,
            'Failed to load registered users from Supabase Auth Admin API.'
          );
          const mappedStatus =
            listRes.status === 401 || listRes.status === 403 ? 503 : 502;
          res.status(mappedStatus).json(
            buildApiErrorBody(
              mappedStatus === 503
                ? `Supabase Admin API authorization failed: ${safeMsg}`
                : safeMsg,
              { code: 'SUPABASE_ADMIN_LIST_FAILED' }
            )
          );
          return;
        }

        const payload = (await listRes.json()) as
          | { users?: RawSupabaseAdminUser[] }
          | RawSupabaseAdminUser[];
        const batch = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.users)
            ? payload.users
            : [];

        for (const rawUser of batch) {
          const sanitized = sanitizeSupabaseAuthUser(rawUser, adminUserIds, authCheck.userId);
          if (sanitized) collected.push(sanitized);
        }

        if (batch.length < 1000) break;
        authPage++;
      }

      const result = filterAndPaginateSanitizedUsers(collected, search, page, perPage);
      res.status(200).json({
        success: true,
        ...result,
        adminCount: collected.filter((u) => u.isAdmin).length,
        verifiedCount: collected.filter((u) => u.isVerified).length,
      });
      return;
    }

    // DELETE: Remove a regular user account cleanly
    let rawBody: unknown = req.body;
    if (typeof rawBody === 'string' && rawBody.trim()) {
      try {
        rawBody = JSON.parse(rawBody);
      } catch {
        res.status(400).json(
          buildApiErrorBody('Invalid JSON request body.', { code: 'INVALID_JSON' })
        );
        return;
      }
    }

    const bodyObj = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
      userId?: unknown;
    };
    const candidateUserId =
      options?.targetUserId ||
      (typeof bodyObj.userId === 'string' ? bodyObj.userId : '') ||
      getQueryParam(req, 'userId');

    const targetUserId = candidateUserId.trim();
    if (!isValidUuid(targetUserId)) {
      res.status(400).json(
        buildApiErrorBody('A valid Supabase Auth User ID (UUID) is required.', {
          code: 'INVALID_USER_ID',
        })
      );
      return;
    }

    // 1. Prevent an admin from deleting their own account
    if (targetUserId.toLowerCase() === authCheck.userId.toLowerCase()) {
      res.status(403).json(
        buildApiErrorBody(
          'Safety block: You cannot delete your own active Administrator account.',
          { code: 'SELF_DELETE_BLOCKED' }
        )
      );
      return;
    }

    // 2. Protect ALL existing admin accounts in public.admin_users
    const targetAdminCheckUrl = buildSupabaseApiUrl(
      config.supabaseOrigin,
      `/rest/v1/admin_users?user_id=eq.${encodeURIComponent(targetUserId)}&select=user_id,role`
    );
    const targetAdminRes = await fetchFn(targetAdminCheckUrl, {
      method: 'GET',
      headers: adminHeaders,
    });

    if (!targetAdminRes.ok) {
      res.status(503).json(
        buildApiErrorBody(
          'Unable to verify target user admin protection status before removal.',
          { code: 'ADMIN_CHECK_UNAVAILABLE' }
        )
      );
      return;
    }

    const targetAdminRows = (await targetAdminRes.json()) as Array<{
      user_id?: string;
      role?: string;
    }>;
    if (Array.isArray(targetAdminRows) && targetAdminRows.length > 0) {
      res.status(403).json(
        buildApiErrorBody(
          'Safety block: Protected Administrator accounts cannot be deleted through User Management.',
          { code: 'ADMIN_DELETE_BLOCKED' }
        )
      );
      return;
    }

    // 3. Hard-delete the regular user from Supabase Auth (prevents any future login)
    const deleteUrl = buildSupabaseApiUrl(
      config.supabaseOrigin,
      `/auth/v1/admin/users/${encodeURIComponent(targetUserId)}`
    );
    const deleteRes = await fetchFn(deleteUrl, {
      method: 'DELETE',
      headers: {
        ...adminHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ should_soft_delete: false }),
    });

    if (deleteRes.status === 404) {
      res.status(404).json(
        buildApiErrorBody('User account not found or already deleted.', {
          code: 'USER_NOT_FOUND',
        })
      );
      return;
    }

    if (!deleteRes.ok) {
      const errText = await deleteRes.text().catch(() => '');
      const safeMsg = extractUpstreamErrorMessage(
        errText,
        'Failed to delete user account from Supabase Auth.'
      );
      res.status(502).json(
        buildApiErrorBody(safeMsg, { code: 'SUPABASE_ADMIN_DELETE_FAILED' })
      );
      return;
    }

    res.status(200).json({
      success: true,
      deletedUserId: targetUserId,
      sharedContentPreserved: true,
      message:
        'User account permanently removed from Supabase Auth. Shared vocabulary, lessons, stories, and sentence structures were preserved.',
    });
  } catch (err) {
    const message = extractErrorMessage(
      err,
      'Unexpected server error in admin user management.'
    );
    res.status(500).json(buildApiErrorBody(message, { code: 'INTERNAL_ERROR' }));
  }
}
