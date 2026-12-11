import { MAX_SESSION_DURATION_DAYS } from './sessionPolicy.js';
import {
  buildApiErrorBody,
  MinimalRequest,
  MinimalResponse,
  verifyAuthenticatedUserFromBearerToken,
} from './serverAuth.js';

export async function handleSessionValidationRequest(
  req: MinimalRequest,
  res: MinimalResponse,
  options?: {
    verifyUser?: typeof verifyAuthenticatedUserFromBearerToken;
    nowMs?: number;
  }
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader?.('Allow', 'GET');
    res.status(405).json(buildApiErrorBody('Method not allowed. Use GET.', { code: 'METHOD_NOT_ALLOWED' }));
    return;
  }

  const verifyUser = options?.verifyUser ?? verifyAuthenticatedUserFromBearerToken;
  const authResult = await verifyUser(req.headers, { nowMs: options?.nowMs });

  if (!authResult.ok) {
    res.status(authResult.status).json({
      valid: false,
      expired: Boolean(authResult.expired),
      ...buildApiErrorBody(authResult.error, {
        code: authResult.expired ? 'SESSION_EXPIRED' : 'UNAUTHORIZED',
      }),
    });
    return;
  }

  res.status(200).json({
    success: true,
    valid: true,
    expired: false,
    userId: authResult.userId,
    sessionStartedAt: authResult.sessionStartedAt ?? null,
    sessionExpiresAt: authResult.sessionExpiresAt ?? null,
    remainingMs: authResult.remainingMs ?? null,
    maxSessionDays: MAX_SESSION_DURATION_DAYS,
  });
}
