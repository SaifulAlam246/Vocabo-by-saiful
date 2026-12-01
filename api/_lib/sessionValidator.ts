import { MAX_SESSION_DURATION_DAYS } from '../../src/lib/sessionLifetime';
import {
  MinimalRequest,
  MinimalResponse,
  verifyAuthenticatedUserFromBearerToken,
} from './serverAuth';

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
    res.status(405).json({ error: 'Method not allowed. Use GET.' });
    return;
  }

  const verifyUser = options?.verifyUser ?? verifyAuthenticatedUserFromBearerToken;
  const authResult = await verifyUser(req.headers, { nowMs: options?.nowMs });

  if (!authResult.ok) {
    res.status(authResult.status).json({
      valid: false,
      expired: Boolean(authResult.expired),
      error: authResult.error,
    });
    return;
  }

  res.status(200).json({
    valid: true,
    expired: false,
    userId: authResult.userId,
    sessionStartedAt: authResult.sessionStartedAt ?? null,
    sessionExpiresAt: authResult.sessionExpiresAt ?? null,
    remainingMs: authResult.remainingMs ?? null,
    maxSessionDays: MAX_SESSION_DURATION_DAYS,
  });
}
