import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { handleAdminUsersRequest, isValidUuid, sanitizeSupabaseAuthUser, filterAndPaginateSanitizedUsers } from '../../api/_lib/adminUsersManager';
import { verifyAdminFromBearerToken, verifyAuthenticatedUserFromBearerToken, type MinimalRequest, type MinimalResponse } from '../../api/_lib/serverAuth';
import { handlePracticeEvaluateRequest } from '../../api/_lib/sentencePracticeEvaluator';
import { handlePracticeStudioGenerateRequest } from '../../api/_lib/practiceStudioGenerator';
import { handlePracticeStudioEvaluateRequest } from '../../api/_lib/practiceStudioEvaluator';
import {
  ADMIN_ONLY_ROUTES,
  clearIntendedDestination,
  describeProtectedPageLabel,
  loadIntendedDestination,
  PROTECTED_LEARNER_ROUTES,
  PUBLIC_ROUTES,
  resolvePostLoginDestination,
  resolveRouteAccess,
  saveIntendedDestination,
} from './routeGuard';
import { handleSessionValidationRequest } from '../../api/_lib/sessionValidator';
import {
  clearSessionStartMetadata,
  emitSessionExpiredEvent,
  ensureSessionStartMetadata,
  evaluateSessionLifetime,
  extractSessionIdFromJwt,
  MAX_SESSION_DURATION_MS,
  readSessionStartMetadata,
  recordFreshSessionStart,
  recordOAuthSessionStart,
  sanitizeSessionTimestampMs,
  SESSION_EXPIRED_EVENT,
  SESSION_EXPIRED_MESSAGE,
} from '../lib/sessionLifetime';
import {
  adaptiveSupabaseAuthStorage,
  clearAllSupabaseAuthTokens,
  getAuthRememberMePreference,
  setAuthRememberMePreference,
} from '../lib/supabaseClient';
import {
  AuthRateLimitError,
  clearSignupCooldown,
  fetchAdminRegisteredUsers,
  formatAuthCallbackErrorMessage,
  formatGoogleAuthErrorMessage,
  formatRateLimitMessage,
  GENERIC_PASSWORD_RESET_MESSAGE,
  inspectAuthCallbackFromLocation,
  loadSignupCooldown,
  removeRegisteredUserByAdmin,
  saveSignupCooldown,
  signInWithGoogleAccountPopup,
  validateEmailFormat,
  validatePasswordConfirmation,
  validatePasswordStrength,
} from '../services/supabaseAuthService';
import {
  ApiResponseError,
  extractApiErrorMessage,
  extractCaughtErrorMessage,
  parseJsonApiResponse,
} from './apiResponse';
import {
  MAX_SESSION_DURATION_DAYS as API_MAX_SESSION_DURATION_DAYS,
  MAX_SESSION_DURATION_MS as API_MAX_SESSION_DURATION_MS,
  SESSION_EXPIRED_MESSAGE as API_SESSION_EXPIRED_MESSAGE,
} from '../../api/_lib/sessionPolicy';
import {
  AuthCallbackView,
  ForgotPasswordView,
  LoginView,
  RegisterView,
  ResetPasswordView,
} from '../pages/AuthViews';
import { AdminLoginModal } from '../components/AdminLoginModal';
import { AdminUserManagement } from '../components/AdminUserManagement';
import { Sidebar } from '../components/Sidebar';
import { LandingView } from '../pages/LandingView';
import { SettingsView } from '../pages/SettingsView';
import { SAMPLE_LESSON_1_1 } from '../data/sampleLesson';
import { STARTER_SENTENCE_STRUCTURES } from '../data/sampleSentenceStructures';
import { DEFAULT_SETTINGS, DEFAULT_ACTIVITY } from './storage';
import {
  createDefaultPersonalProgress,
  loadPersonalProgress,
  mergePersonalProgress,
  savePersonalProgress,
} from './personalProgress';
import {
  createEmptySentenceProgressStore,
  loadSentenceProgress,
  mergeSentenceProgress,
  saveSentenceProgress,
} from './sentenceProgress';
import {
  createEmptyPracticeStudioProgress,
  loadPracticeStudioProgress,
  mergePracticeStudioProgress,
  savePracticeStudioProgress,
} from './practiceStudioProgress';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res: MinimalResponse = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown>,
    getHeaders: () => headers,
  };
}

async function runTests(): Promise<void> {
  console.log('Running Authentication & Admin User Management regression suite...');

  // -------------------------------------------------------------------------
  // 1. Validation & Anti-Enumeration Guarantees
  // -------------------------------------------------------------------------
  assert.equal(validateEmailFormat('learner@example.com'), null);
  assert.ok(validateEmailFormat(''), 'Empty email should be rejected');
  assert.ok(validateEmailFormat('not-an-email'), 'Malformed email should be rejected');

  assert.equal(validatePasswordStrength('Learn2026!'), null);
  assert.ok(validatePasswordStrength('short1'), 'Password under 8 chars should fail');
  assert.ok(validatePasswordStrength('onlyletters'), 'Password without digits should fail');
  assert.ok(validatePasswordStrength('12345678'), 'Password without letters should fail');

  assert.equal(validatePasswordConfirmation('Learn2026!', 'Learn2026!'), null);
  assert.ok(
    validatePasswordConfirmation('Learn2026!', 'Different1!'),
    'Password confirmation mismatch should fail'
  );
  assert.ok(
    GENERIC_PASSWORD_RESET_MESSAGE.toLowerCase().includes('if an account'),
    'Forgot password confirmation must be anti-enumeration'
  );

  // -------------------------------------------------------------------------
  // 2. Remember Me & Session Cleanup (no passwords stored)
  // -------------------------------------------------------------------------
  const local = new MemoryStorage();
  const session = new MemoryStorage();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: local,
    sessionStorage: session,
  };

  try {
    setAuthRememberMePreference(true);
    assert.equal(getAuthRememberMePreference(), true);
    adaptiveSupabaseAuthStorage.setItem('sb-demo-auth-token', '{"access_token":"tok_1"}');
    assert.equal(local.getItem('sb-demo-auth-token'), '{"access_token":"tok_1"}');
    assert.equal(session.getItem('sb-demo-auth-token'), null);

    setAuthRememberMePreference(false);
    assert.equal(getAuthRememberMePreference(), false);
    // Switching to Remember Me OFF clears previous persistent token
    assert.equal(local.getItem('sb-demo-auth-token'), null);
    adaptiveSupabaseAuthStorage.setItem('sb-demo-auth-token', '{"access_token":"tok_2"}');
    assert.equal(session.getItem('sb-demo-auth-token'), '{"access_token":"tok_2"}');
    assert.equal(local.getItem('sb-demo-auth-token'), null);

    // Ensure no password keys are ever persisted in storage
    for (let i = 0; i < local.length; i++) {
      const k = local.key(i) || '';
      assert.ok(!k.toLowerCase().includes('password'), 'Must never store password in localStorage');
    }
    for (let i = 0; i < session.length; i++) {
      const k = session.key(i) || '';
      assert.ok(!k.toLowerCase().includes('password'), 'Must never store password in sessionStorage');
    }

    clearAllSupabaseAuthTokens();
    assert.equal(local.getItem('sb-demo-auth-token'), null);
    assert.equal(session.getItem('sb-demo-auth-token'), null);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }

  // -------------------------------------------------------------------------
  // 3. Static Security & Preservation Checks
  // -------------------------------------------------------------------------
  const repoRoot = process.cwd();
  const srcFiles = [
    'src/lib/supabaseClient.ts',
    'src/services/supabaseAuthService.ts',
    'src/services/supabaseVocabService.ts',
    'src/pages/AuthViews.tsx',
    'src/components/AdminUserManagement.tsx',
    'src/App.tsx',
  ];
  for (const rel of srcFiles) {
    const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.ok(
      !content.includes('SERVICE_ROLE_KEY'),
      `${rel} must never reference SUPABASE_SERVICE_ROLE_KEY in frontend code`
    );
  }

  const adminUsersMgrSrc = fs.readFileSync(
    path.join(repoRoot, 'api/_lib/adminUsersManager.ts'),
    'utf8'
  );
  assert.ok(
    !adminUsersMgrSrc.includes('VITE_SUPABASE_SERVICE_ROLE_KEY'),
    'Backend must never read service role key from VITE_* variables'
  );

  // -------------------------------------------------------------------------
  // 4. UUID Validation, Sanitized User Projection & Pagination
  // -------------------------------------------------------------------------
  const adminId = '11111111-1111-4111-8111-111111111111';
  const otherAdminId = '22222222-2222-4222-8222-222222222222';
  const userAId = '33333333-3333-4333-8333-333333333333';
  const userBId = '44444444-4444-4444-8444-444444444444';

  assert.equal(isValidUuid(userAId), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(''), false);

  const adminSet = new Set([adminId, otherAdminId]);
  const rawWithSecrets = {
    id: userAId,
    email: 'student@example.com',
    created_at: '2026-11-20T10:00:00Z',
    last_sign_in_at: '2026-11-29T12:00:00Z',
    email_confirmed_at: '2026-11-20T10:05:00Z',
    encrypted_password: '$2a$10$secretHashValue',
    confirmation_token: 'secret_tok',
  };
  const sanitized = sanitizeSupabaseAuthUser(rawWithSecrets, adminSet, adminId);
  assert.ok(sanitized);
  assert.equal(sanitized.email, 'student@example.com');
  assert.equal(sanitized.isVerified, true);
  assert.equal(sanitized.isAdmin, false);
  assert.equal(sanitized.isSelf, false);
  assert.equal('encrypted_password' in sanitized, false, 'Must strip password hashes');
  assert.equal('confirmation_token' in sanitized, false, 'Must strip confirmation tokens');

  const paged = filterAndPaginateSanitizedUsers(
    [
      sanitized,
      sanitizeSupabaseAuthUser(
        { id: userBId, email: 'unverified@example.com', created_at: '2026-11-25T10:00:00Z' },
        adminSet,
        adminId
      )!,
    ],
    'unverified',
    1,
    10
  );
  assert.equal(paged.total, 1);
  assert.equal(paged.users[0]?.id, userBId);

  // -------------------------------------------------------------------------
  // 5. Backend RBAC & User Management API Behavior (/api/admin/users)
  // -------------------------------------------------------------------------
  const prevEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const prevFetch = globalThis.fetch;

  try {
    process.env.SUPABASE_URL = 'https://demo-project.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'demo-anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'demo-service-role-key';

    // 5a. Method guard (405)
    {
      const mock = createMockRes();
      await handleAdminUsersRequest(
        { method: 'POST', headers: {} },
        mock.res
      );
      assert.equal(mock.getStatus(), 405);
      assert.equal(mock.getHeaders().allow, 'GET, DELETE');
    }

    // 5b. Unauthenticated caller -> 401
    {
      const unauthCheck = await verifyAdminFromBearerToken({});
      assert.equal(unauthCheck.ok, false);
      if (!unauthCheck.ok) {
        assert.equal(unauthCheck.status, 401);
      }
    }

    // 5c. Regular user Bearer token (not in public.admin_users) -> 403
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: userAId, email: 'student@example.com' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/rest/v1/admin_users')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    {
      const regularCheck = await verifyAdminFromBearerToken({
        authorization: 'Bearer regular-user-jwt',
      });
      assert.equal(regularCheck.ok, false);
      if (!regularCheck.ok) {
        assert.equal(regularCheck.status, 403);
      }

      const mock = createMockRes();
      await handleAdminUsersRequest(
        { method: 'GET', headers: { authorization: 'Bearer regular-user-jwt' } },
        mock.res
      );
      assert.equal(mock.getStatus(), 403);
    }

    // 5d. Admin user management GET, self-delete block, admin-delete block, and regular user hard-delete
    const deletedUrls: string[] = [];
    const deletedPayloads: unknown[] = [];

    const mockSupabaseFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.includes('/rest/v1/admin_users?select=user_id,role')) {
        return new Response(
          JSON.stringify([
            { user_id: adminId, role: 'admin' },
            { user_id: otherAdminId, role: 'admin' },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (urlStr.includes('/rest/v1/admin_users?user_id=eq.')) {
        if (urlStr.includes(encodeURIComponent(otherAdminId))) {
          return new Response(JSON.stringify([{ user_id: otherAdminId, role: 'admin' }]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/auth/v1/admin/users?')) {
        return new Response(
          JSON.stringify({
            users: [
              {
                id: adminId,
                email: 'admin@saifulvocab.com',
                created_at: '2026-10-01T09:00:00Z',
                email_confirmed_at: '2026-10-01T09:01:00Z',
                encrypted_password: 'hidden',
              },
              {
                id: otherAdminId,
                email: 'backup-admin@saifulvocab.com',
                created_at: '2026-10-02T09:00:00Z',
                email_confirmed_at: '2026-10-02T09:01:00Z',
              },
              {
                id: userAId,
                email: 'learner1@example.com',
                created_at: '2026-11-28T10:00:00Z',
                email_confirmed_at: '2026-11-28T10:02:00Z',
                encrypted_password: 'hidden',
              },
              {
                id: userBId,
                email: 'learner2@example.com',
                created_at: '2026-11-29T10:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (urlStr.includes(`/auth/v1/admin/users/${userAId}`) && init?.method === 'DELETE') {
        deletedUrls.push(urlStr);
        deletedPayloads.push(init.body ? JSON.parse(String(init.body)) : null);
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const verifyAsAdmin = async () => ({
      ok: true as const,
      userId: adminId,
      email: 'admin@saifulvocab.com',
    });

    // GET list + search
    {
      const mock = createMockRes();
      const req: MinimalRequest = {
        method: 'GET',
        url: '/api/admin/users?search=learner',
        headers: { authorization: 'Bearer admin-jwt' },
      };
      await handleAdminUsersRequest(req, mock.res, {
        fetchImpl: mockSupabaseFetch,
        verifyAdmin: verifyAsAdmin,
      });
      assert.equal(mock.getStatus(), 200);
      const body = mock.getBody();
      const users = body.users as Array<Record<string, unknown>>;
      assert.equal(users.length, 2);
      assert.equal(body.adminCount, 2);
      assert.equal(body.verifiedCount, 3);
      for (const u of users) {
        assert.equal('encrypted_password' in u, false);
      }
    }

    // Invalid UUID -> 400
    {
      const mock = createMockRes();
      await handleAdminUsersRequest(
        { method: 'DELETE', headers: { authorization: 'Bearer admin-jwt' }, body: { userId: 'bad-id' } },
        mock.res,
        { fetchImpl: mockSupabaseFetch, verifyAdmin: verifyAsAdmin }
      );
      assert.equal(mock.getStatus(), 400);
    }

    // Self-delete -> 403
    {
      const mock = createMockRes();
      await handleAdminUsersRequest(
        { method: 'DELETE', headers: { authorization: 'Bearer admin-jwt' }, body: { userId: adminId } },
        mock.res,
        { fetchImpl: mockSupabaseFetch, verifyAdmin: verifyAsAdmin }
      );
      assert.equal(mock.getStatus(), 403);
    }

    // Other admin delete -> 403
    {
      const mock = createMockRes();
      await handleAdminUsersRequest(
        {
          method: 'DELETE',
          headers: { authorization: 'Bearer admin-jwt' },
          body: { userId: otherAdminId },
        },
        mock.res,
        { fetchImpl: mockSupabaseFetch, verifyAdmin: verifyAsAdmin }
      );
      assert.equal(mock.getStatus(), 403);
    }

    // Regular user hard-delete -> 200 + should_soft_delete: false + sharedContentPreserved: true
    {
      const mock = createMockRes();
      await handleAdminUsersRequest(
        {
          method: 'DELETE',
          headers: { authorization: 'Bearer admin-jwt' },
          body: { userId: userAId },
        },
        mock.res,
        { fetchImpl: mockSupabaseFetch, verifyAdmin: verifyAsAdmin }
      );
      assert.equal(mock.getStatus(), 200);
      const body = mock.getBody();
      assert.equal(body.deletedUserId, userAId);
      assert.equal(body.sharedContentPreserved, true);
      assert.equal(deletedUrls.length, 1);
      assert.deepEqual(deletedPayloads[0], { should_soft_delete: false });
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevEnv.SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevEnv.SUPABASE_URL;
    if (prevEnv.SUPABASE_ANON_KEY === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevEnv.SUPABASE_ANON_KEY;
    if (prevEnv.SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevEnv.SUPABASE_SERVICE_ROLE_KEY;
  }

  // -------------------------------------------------------------------------
  // 6. SSR Rendering Smoke Tests for All Auth & User Management Components
  // -------------------------------------------------------------------------
  const noop = () => {};
  const loginHtml = renderToStaticMarkup(
    React.createElement(LoginView, {
      configured: true,
      redirectNotice: 'Sign in to access Learning Dashboard.',
      onNavigate: noop,
      onLoginSuccess: noop,
      onOpenAdminLogin: noop,
    })
  );
  assert.ok(loginHtml.includes('Remember Me'));
  assert.ok(loginHtml.includes('Forgot Password?'));
  assert.ok(loginHtml.includes('Admin Login'));
  assert.ok(loginHtml.includes('Sign in to access Learning Dashboard.'));

  const registerHtml = renderToStaticMarkup(
    React.createElement(RegisterView, {
      configured: true,
      onNavigate: noop,
      onRegisterSignedIn: noop,
    })
  );
  assert.ok(registerHtml.includes('Create Your Account'));
  assert.ok(registerHtml.includes('Confirm Password'));
  assert.ok(registerHtml.includes('8+ characters'));

  const forgotHtml = renderToStaticMarkup(
    React.createElement(ForgotPasswordView, {
      configured: true,
      onNavigate: noop,
    })
  );
  assert.ok(forgotHtml.includes('Forgot Password?'));
  assert.ok(forgotHtml.includes('Send Reset Link'));

  const resetHtml = renderToStaticMarkup(
    React.createElement(ResetPasswordView, {
      configured: true,
      hasRecoverySession: true,
      onNavigate: noop,
      onPasswordUpdated: noop,
    })
  );
  assert.ok(resetHtml.includes('Reset Your Password'));
  assert.ok(resetHtml.includes('Save New Password'));

  const resetExpiredHtml = renderToStaticMarkup(
    React.createElement(ResetPasswordView, {
      configured: true,
      hasRecoverySession: false,
      onNavigate: noop,
      onPasswordUpdated: noop,
    })
  );
  assert.ok(resetExpiredHtml.includes('Recovery Session Required'));

  const userMgmtHtml = renderToStaticMarkup(
    React.createElement(AdminUserManagement, {
      adminEmail: 'admin@saifulvocab.com',
      onShowToast: noop,
    })
  );
  assert.ok(userMgmtHtml.includes('Registered User Management'));
  assert.ok(userMgmtHtml.includes('Shared vocabulary'));

  const landingSignedOutHtml = renderToStaticMarkup(
    React.createElement(LandingView, {
      lessons: [SAMPLE_LESSON_1_1],
      partRecords: [],
      lessonsPerPart: 5,
      theme: 'light',
      isAdmin: false,
      adminEmail: null,
      isAuthenticated: false,
      userEmail: null,
      isLoadingData: false,
      onToggleTheme: noop,
      onNavigate: noop,
      onOpenLesson: noop,
      onOpenAdminLogin: noop,
      onSignOutAdmin: noop,
      onSignOutUser: noop,
    })
  );
  assert.ok(landingSignedOutHtml.includes('Sign In'));
  assert.ok(landingSignedOutHtml.includes('Register'));

  const sidebarRegularUserHtml = renderToStaticMarkup(
    React.createElement(Sidebar, {
      currentPage: 'dashboard',
      onNavigate: noop,
      theme: 'light',
      onToggleTheme: noop,
      mobileOpen: false,
      onSetMobileOpen: noop,
      canManageContent: false,
      isAdmin: false,
      adminEmail: null,
      isAuthenticated: true,
      userEmail: 'learner@example.com',
      onOpenAdminLogin: noop,
      onSignOutAdmin: noop,
      onSignOutUser: noop,
      counts: {
        parts: 1,
        lessons: 1,
        words: 10,
        structures: STARTER_SENTENCE_STRUCTURES.length,
        favorites: 0,
        dueRevision: 0,
      },
    })
  );
  assert.ok(sidebarRegularUserHtml.includes('learner@example.com'));
  assert.ok(sidebarRegularUserHtml.includes('Log Out'));
  assert.ok(!sidebarRegularUserHtml.includes('Admin Dashboard'));

  const settingsUserHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      storeData: {
        version: 1,
        lessons: [SAMPLE_LESSON_1_1],
        settings: { ...DEFAULT_SETTINGS },
        activity: { ...DEFAULT_ACTIVITY },
      },
      supabaseConfigured: true,
      isAdmin: false,
      adminEmail: null,
      isAuthenticated: true,
      userEmail: 'learner@example.com',
      emailVerified: true,
      syncing: false,
      onVerifyDatabaseSetup: async () => null,
      onRefreshSupabase: async () => {},
      onOpenAdminLogin: noop,
      onOpenAdminDashboard: noop,
      onNavigateLogin: noop,
      onNavigateRegister: noop,
      onSignOutUser: noop,
      onUpdateSettings: noop,
      onImportBackup: noop,
      onRestoreSample: noop,
      onRequestDeleteAll: noop,
      onShowToast: noop,
    })
  );
  assert.ok(settingsUserHtml.includes('learner@example.com'));
  assert.ok(settingsUserHtml.includes('Verified'));
  assert.ok(settingsUserHtml.includes('Log Out'));

  // -------------------------------------------------------------------------
  // 7. Mandatory Authentication & Global Route Protection (Scenarios 1–12)
  // -------------------------------------------------------------------------
  // Scenario 1: Public routes accessible without login
  for (const pubPage of PUBLIC_ROUTES) {
    const decision = resolveRouteAccess({
      page: pubPage,
      authLoading: false,
      isAuthenticated: false,
      isAdmin: false,
    });
    assert.equal(decision.decision, 'allow', `Public route ${pubPage} must allow unauthenticated visitors`);
  }

  // Scenarios 2–5: ALL protected learner routes redirect to /login when unauthenticated
  // and wait with 'loading' while authLoading is true (no protected content flash)
  for (const learnerPage of PROTECTED_LEARNER_ROUTES) {
    const whileLoading = resolveRouteAccess({
      page: learnerPage,
      authLoading: true,
      isAuthenticated: false,
      isAdmin: false,
    });
    assert.equal(
      whileLoading.decision,
      'loading',
      `Protected route ${learnerPage} must show loading while session is verifying`
    );

    const whenLoggedOut = resolveRouteAccess({
      page: learnerPage,
      lessonTarget: learnerPage === 'lesson-detail' ? '1.1' : null,
      authLoading: false,
      isAuthenticated: false,
      isAdmin: false,
    });
    assert.equal(whenLoggedOut.decision, 'redirect', `Protected route ${learnerPage} must redirect`);
    assert.equal(whenLoggedOut.targetPage, 'login');
    assert.equal(whenLoggedOut.rememberIntendedTarget, true);
  }

  // Admin-only routes redirect to /login when logged out and to /dashboard when regular user
  for (const adminPage of ADMIN_ONLY_ROUTES) {
    const unauthAdmin = resolveRouteAccess({
      page: adminPage,
      authLoading: false,
      isAuthenticated: false,
      isAdmin: false,
    });
    assert.equal(unauthAdmin.decision, 'redirect');
    assert.equal(unauthAdmin.targetPage, 'login');

    const regularUserAdmin = resolveRouteAccess({
      page: adminPage,
      authLoading: false,
      isAuthenticated: true,
      isAdmin: false,
    });
    assert.equal(regularUserAdmin.decision, 'redirect');
    assert.equal(regularUserAdmin.targetPage, 'dashboard');
    assert.equal(regularUserAdmin.reason, 'admin_required');

    const trueAdmin = resolveRouteAccess({
      page: adminPage,
      authLoading: false,
      isAuthenticated: true,
      isAdmin: true,
    });
    assert.equal(trueAdmin.decision, 'allow');
  }

  // Scenarios 7 & 8: Authenticated learner accesses all learner features & stays allowed on refresh
  for (const learnerPage of PROTECTED_LEARNER_ROUTES) {
    const allowed = resolveRouteAccess({
      page: learnerPage,
      authLoading: false,
      isAuthenticated: true,
      isAdmin: false,
    });
    assert.equal(allowed.decision, 'allow', `Authenticated user must access ${learnerPage}`);
  }

  // Authenticated user visiting /login or /register redirects cleanly unless in recovery
  assert.equal(
    resolveRouteAccess({
      page: 'login',
      authLoading: false,
      isAuthenticated: true,
      isAdmin: false,
    }).targetPage,
    'dashboard'
  );
  assert.equal(
    resolveRouteAccess({
      page: 'reset-password',
      authLoading: false,
      isAuthenticated: true,
      isAdmin: false,
      passwordRecoverySession: true,
    }).decision,
    'allow'
  );

  // Intended post-login redirect resolution & storage safety
  const guardLocal = new MemoryStorage();
  const guardSession = new MemoryStorage();
  const prevWinForGuard = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: guardLocal,
    sessionStorage: guardSession,
  };
  try {
    saveIntendedDestination({ page: 'sentence-structures' });
    assert.deepEqual(loadIntendedDestination(), { page: 'sentence-structures', lessonTarget: null });
    assert.deepEqual(resolvePostLoginDestination(loadIntendedDestination(), false), {
      page: 'sentence-structures',
    });

    // Regular user cannot be redirected into admin route even if intended was 'admin'
    saveIntendedDestination({ page: 'admin' });
    assert.deepEqual(resolvePostLoginDestination(loadIntendedDestination(), false), {
      page: 'dashboard',
    });
    assert.deepEqual(resolvePostLoginDestination(loadIntendedDestination(), true), {
      page: 'admin',
    });

    saveIntendedDestination({ page: 'lesson-detail', lessonTarget: '1.1' });
    assert.deepEqual(resolvePostLoginDestination(loadIntendedDestination(), false), {
      page: 'lesson-detail',
      lessonTarget: '1.1',
    });

    assert.equal(describeProtectedPageLabel('library'), 'Vocabulary Library');
    clearIntendedDestination();
    assert.equal(loadIntendedDestination(), null);
  } finally {
    if (prevWinForGuard === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWinForGuard;
    }
  }

  // Learner AI API endpoints require valid Bearer JWT (401 when unauthenticated)
  {
    const unauthUserToken = await verifyAuthenticatedUserFromBearerToken({});
    assert.equal(unauthUserToken.ok, false);
    if (!unauthUserToken.ok) assert.equal(unauthUserToken.status, 401);

    const m1 = createMockRes();
    await handlePracticeEvaluateRequest({ method: 'POST', headers: {}, body: {} }, m1.res);
    assert.equal(m1.getStatus(), 401);

    const m2 = createMockRes();
    await handlePracticeStudioGenerateRequest({ method: 'POST', headers: {}, body: {} }, m2.res);
    assert.equal(m2.getStatus(), 401);

    const m3 = createMockRes();
    await handlePracticeStudioEvaluateRequest({ method: 'POST', headers: {}, body: {} }, m3.res);
    assert.equal(m3.getStatus(), 401);
  }

  // -------------------------------------------------------------------------
  // 8. Strict 30-Day Automatic Logout Tests (Client + Server + Admin Exempt)
  // -------------------------------------------------------------------------
  {
    assert.equal(SESSION_EXPIRED_MESSAGE, 'Your 30-day session has expired. Please log in again.');

    const baseLoginMs = Date.UTC(2026, 10, 1, 8, 0, 0);
    const day0Eval = evaluateSessionLifetime({ startedAtMs: baseLoginMs, nowMs: baseLoginMs });
    assert.equal(day0Eval.expired, false);
    assert.equal(day0Eval.remainingMs, MAX_SESSION_DURATION_MS);

    // Day 29 23h 59m -> still valid
    const day29Ms = baseLoginMs + MAX_SESSION_DURATION_MS - 60_000;
    const day29Eval = evaluateSessionLifetime({ startedAtMs: baseLoginMs, nowMs: day29Ms });
    assert.equal(day29Eval.expired, false);
    assert.equal(day29Eval.remainingMs, 60_000);

    // Exact 30 days (720 hours) -> expired
    const day30Ms = baseLoginMs + MAX_SESSION_DURATION_MS;
    const day30Eval = evaluateSessionLifetime({ startedAtMs: baseLoginMs, nowMs: day30Ms });
    assert.equal(day30Eval.expired, true);
    assert.equal(day30Eval.remainingMs, 0);

    // Corrupted / missing / future-tampered timestamps handled safely
    assert.equal(evaluateSessionLifetime({ startedAtMs: NaN, nowMs: baseLoginMs }).expired, true);
    assert.equal(evaluateSessionLifetime({ startedAtMs: -10, nowMs: baseLoginMs }).expired, true);
    const futureClamped = sanitizeSessionTimestampMs(baseLoginMs + 60 * 60 * 1000, baseLoginMs);
    assert.equal(futureClamped, baseLoginMs, 'Future clock tamper must clamp safely to now');

    // Refresh / browser restart / Remember Me / JWT token refresh MUST NOT reset 30-day countdown
    const memLocal = new MemoryStorage();
    const memSession = new MemoryStorage();
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: memLocal,
      sessionStorage: memSession,
    };

    const fakeHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const fakePayload = Buffer.from(JSON.stringify({ sub: userAId, session_id: 'sess-alpha-1' })).toString('base64url');
    const fakeJwt = `${fakeHeader}.${fakePayload}.sig`;

    try {
      assert.equal(extractSessionIdFromJwt(fakeJwt), 'sess-alpha-1');
      const recorded = recordFreshSessionStart({
        userId: userAId,
        sessionId: 'sess-alpha-1',
        nowMs: baseLoginMs,
      });
      assert.equal(recorded.startedAtMs, baseLoginMs);

      // Page refresh 10 days later -> preserves exact startedAtMs
      const day10Ms = baseLoginMs + 10 * 24 * 60 * 60 * 1000;
      const afterRefresh = ensureSessionStartMetadata({
        userId: userAId,
        sessionId: 'sess-alpha-1',
        nowMs: day10Ms,
      });
      assert.equal(afterRefresh.startedAtMs, baseLoginMs);

      // Google/Supabase TOKEN_REFRESHED with same session_id -> preserves exact startedAtMs
      const afterTokenRefresh = recordOAuthSessionStart({
        userId: userAId,
        sessionId: 'sess-alpha-1',
        nowMs: baseLoginMs + 25 * 24 * 60 * 60 * 1000,
      });
      assert.equal(afterTokenRefresh.startedAtMs, baseLoginMs);

      // Re-reading storage simulates browser restart
      const afterRestart = readSessionStartMetadata(day10Ms);
      assert.equal(afterRestart?.startedAtMs, baseLoginMs);

      // Manual logout clears metadata cleanly
      clearSessionStartMetadata();
      assert.equal(readSessionStartMetadata(day10Ms), null);
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }

    // Server-side enforcement on /api/auth/session & protected learner APIs
    const prevEnvS = {
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    };
    const prevFetchS = globalThis.fetch;
    try {
      process.env.SUPABASE_URL = 'https://demo-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'demo-anon-key';

      const loginIso = new Date(baseLoginMs).toISOString();
      const day29Now = baseLoginMs + MAX_SESSION_DURATION_MS - 30_000;
      const day30Now = baseLoginMs + MAX_SESSION_DURATION_MS + 1_000;

      // Mock regular user (not in admin_users) with RPC session_started_at
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('/auth/v1/user')) {
          return new Response(
            JSON.stringify({ id: userAId, email: 'learner@example.com', last_sign_in_at: loginIso }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (u.includes('/rest/v1/rpc/get_current_session_age_status')) {
          return new Response(
            JSON.stringify({ is_valid: true, session_started_at: loginIso }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (u.includes('/rest/v1/admin_users')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Not found', { status: 404 });
      }) as typeof fetch;

      // Day 29 -> /api/auth/session returns 200 valid
      {
        const mock = createMockRes();
        await handleSessionValidationRequest(
          { method: 'GET', headers: { authorization: 'Bearer regular-jwt' } },
          mock.res,
          { nowMs: day29Now }
        );
        assert.equal(mock.getStatus(), 200);
        assert.equal(mock.getBody().valid, true);
        assert.equal(mock.getBody().expired, false);
      }

      // Day 30 -> /api/auth/session rejects with 401 + exact expired message
      {
        const mock = createMockRes();
        await handleSessionValidationRequest(
          { method: 'GET', headers: { authorization: 'Bearer regular-jwt' } },
          mock.res,
          { nowMs: day30Now }
        );
        assert.equal(mock.getStatus(), 401);
        assert.equal(mock.getBody().expired, true);
        assert.equal(mock.getBody().error, SESSION_EXPIRED_MESSAGE);
      }

      // Admin user > 30 days -> exempt from regular-user lockout
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('/auth/v1/user')) {
          return new Response(
            JSON.stringify({ id: adminId, email: 'admin@saifulvocab.com', last_sign_in_at: loginIso }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (u.includes('/rest/v1/rpc/get_current_session_age_status')) {
          return new Response(
            JSON.stringify({ is_valid: false, session_started_at: loginIso }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (u.includes('/rest/v1/admin_users')) {
          return new Response(JSON.stringify([{ user_id: adminId, role: 'admin' }]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Not found', { status: 404 });
      }) as typeof fetch;

      const adminAfter30 = await verifyAuthenticatedUserFromBearerToken(
        { authorization: 'Bearer admin-jwt' },
        { nowMs: day30Now }
      );
      assert.equal(adminAfter30.ok, true, 'Admin session exemption must remain intact');

      const adminCheckPreserved = await verifyAdminFromBearerToken({
        authorization: 'Bearer admin-jwt',
      });
      assert.equal(adminCheckPreserved.ok, true);
    } finally {
      globalThis.fetch = prevFetchS;
      if (prevEnvS.SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevEnvS.SUPABASE_URL;
      if (prevEnvS.SUPABASE_ANON_KEY === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevEnvS.SUPABASE_ANON_KEY;
    }
  }

  // -------------------------------------------------------------------------
  // 9. Signup Cooldown, Rate-Limit Messaging & Auth Callback Inspection
  // -------------------------------------------------------------------------
  {
    const memLocal = new MemoryStorage();
    const memSession = new MemoryStorage();
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: memLocal,
      sessionStorage: memSession,
    };
    try {
      saveSignupCooldown({
        untilMs: Date.now() + 90_000,
        email: 'learner@gmail.com',
        reason: 'rate_limited',
      });
      const loaded = loadSignupCooldown();
      assert.equal(loaded?.email, 'learner@gmail.com');
      assert.equal(loaded?.reason, 'rate_limited');
      clearSignupCooldown();
      assert.equal(loadSignupCooldown(), null);
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }

    const rateErr = new AuthRateLimitError(formatRateLimitMessage('signup', 120), 120);
    assert.ok(rateErr.message.includes('Too many signup attempts'));
    assert.ok(rateErr.message.includes('অনেকবার সাইন-আপ'));

    const cbPkce = inspectAuthCallbackFromLocation('/auth/callback', '?code=abc-123', '');
    assert.equal(cbPkce.isCallbackRoute, true);
    assert.equal(cbPkce.hasPkceCode, true);
    assert.equal(cbPkce.isOAuthCallback, true);
    assert.equal(cbPkce.isRecovery, false);

    const cbOtp = inspectAuthCallbackFromLocation(
      '/auth/callback',
      '?token_hash=th_1&type=signup',
      ''
    );
    assert.equal(cbOtp.isSignupConfirmation, true);
    assert.equal(cbOtp.isOAuthCallback, false);

    const cbRec = inspectAuthCallbackFromLocation('/reset-password', '', '#type=recovery');
    assert.equal(cbRec.isRecovery, true);

    const cbErr = inspectAuthCallbackFromLocation(
      '/auth/callback',
      '',
      '#error=access_denied&error_code=otp_expired'
    );
    assert.equal(cbErr.errorCode, 'otp_expired');
    assert.ok(formatAuthCallbackErrorMessage(cbErr.errorCode, cbErr.errorDescription).includes('expired'));

    const cbHtml = renderToStaticMarkup(
      React.createElement(AuthCallbackView, { errorMessage: null, onNavigate: noop })
    );
    assert.ok(cbHtml.includes('Completing Sign-In'));

    const loginBannerHtml = renderToStaticMarkup(
      React.createElement(LoginView, {
        configured: true,
        authBanner: { type: 'info', message: SESSION_EXPIRED_MESSAGE },
        onNavigate: noop,
        onLoginSuccess: noop,
        onOpenAdminLogin: noop,
      })
    );
    assert.ok(loginBannerHtml.includes(SESSION_EXPIRED_MESSAGE));
  }

  // -------------------------------------------------------------------------
  // 10. Google Sign-In UI, Account Selection Popup, Fallback & Error Tests
  // -------------------------------------------------------------------------
  {
    // Both LoginView and RegisterView render Continue with Google + official Google logo
    assert.ok(loginHtml.includes('Continue with Google'));
    assert.ok(loginHtml.includes('#4285F4'));
    assert.ok(registerHtml.includes('Continue with Google'));
    assert.ok(registerHtml.includes('#4285F4'));

    assert.ok(
      formatGoogleAuthErrorMessage({ message: 'Unsupported provider: provider is not enabled' }).includes(
        'not enabled in Supabase Authentication'
      )
    );
    assert.ok(
      formatGoogleAuthErrorMessage({ message: 'access_denied' }).toLowerCase().includes('cancelled')
    );

    // PKCE code-verifier works in localStorage even when Remember Me is unchecked
    const memLocal = new MemoryStorage();
    const memSession = new MemoryStorage();
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: memLocal,
      sessionStorage: memSession,
      location: { origin: 'https://vocabo-by-saiful.vercel.app', assign: () => {} },
      addEventListener(type: string, fn: (ev: unknown) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
    };

    try {
      setAuthRememberMePreference(false);
      adaptiveSupabaseAuthStorage.setItem('sb-demo-auth-token-code-verifier', 'pkce_verifier_123');
      assert.equal(memLocal.getItem('sb-demo-auth-token-code-verifier'), 'pkce_verifier_123');
      assert.equal(
        adaptiveSupabaseAuthStorage.getItem('sb-demo-auth-token-code-verifier'),
        'pkce_verifier_123'
      );

      // 10a. Successful Google popup flow + session transfer + 30-day timestamp creation
      const googleHeader = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
      const googlePayload = Buffer.from(
        JSON.stringify({ sub: userBId, session_id: 'google-sess-1' })
      ).toString('base64url');
      const googleJwt = `${googleHeader}.${googlePayload}.sig`;

      let navigatedPopupUrl = '';
      const mockPopup = {
        closed: false,
        close() {
          this.closed = true;
        },
        location: {
          href: '',
          replace(url: string) {
            navigatedPopupUrl = url;
            this.href = url;
          },
        },
      };

      let transferredTokens: { accessToken: string; refreshToken: string } | null = null;
      const promiseSuccess = signInWithGoogleAccountPopup({
        rememberMe: true,
        deps: {
          createOAuthUrl: async (cbUrl) => ({
            url: `https://fshucvoqdsnynogytaqy.supabase.co/auth/v1/authorize?provider=google&prompt=select_account&redirect_to=${encodeURIComponent(cbUrl || '')}`,
            error: null,
          }),
          openPopup: () => mockPopup,
          transferSession: async (tokens) => {
            transferredTokens = tokens;
            return { userId: userBId, email: 'google-learner@gmail.com' };
          },
          popupPollIntervalMs: 10,
          popupCloseGraceMs: 20,
        },
      });

      // Wait tick for createOAuthUrl to resolve and register message listener
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(navigatedPopupUrl.includes('prompt=select_account'));
      assert.ok(decodeURIComponent(navigatedPopupUrl).includes('/auth/callback'));

      for (const fn of listeners.get('message') ?? []) {
        fn({
          origin: 'https://vocabo-by-saiful.vercel.app',
          data: {
            type: 'VOCABO_OAUTH_CALLBACK_RESULT',
            ok: true,
            accessToken: googleJwt,
            refreshToken: 'refresh-google-1',
            userId: userBId,
            email: 'google-learner@gmail.com',
          },
        });
      }

      const outcome = await promiseSuccess;
      assert.equal(outcome.status, 'signed_in');
      if (outcome.status === 'signed_in') {
        assert.equal(outcome.userId, userBId);
        assert.equal(outcome.email, 'google-learner@gmail.com');
      }
      assert.deepEqual(transferredTokens, {
        accessToken: googleJwt,
        refreshToken: 'refresh-google-1',
      });
      const storedMeta = readSessionStartMetadata();
      assert.equal(storedMeta?.userId, userBId);
      assert.equal(storedMeta?.sessionId, 'google-sess-1');

      // 10b. Cancelled popup closes cleanly without error
      const cancelPopup = {
        closed: false,
        close() {
          this.closed = true;
        },
        location: { href: '', replace() {} },
      };
      const cancelPromise = signInWithGoogleAccountPopup({
        rememberMe: true,
        deps: {
          createOAuthUrl: async () => ({
            url: 'https://accounts.google.com/o/oauth2/v2/auth',
            error: null,
          }),
          openPopup: () => cancelPopup,
          getActiveSession: async () => null,
          popupPollIntervalMs: 10,
          popupCloseGraceMs: 15,
        },
      });
      await new Promise((r) => setTimeout(r, 15));
      cancelPopup.closed = true;
      const cancelledOutcome = await cancelPromise;
      assert.equal(cancelledOutcome.status, 'cancelled');

      // 10c. Popup-blocked fallback redirects cleanly
      let redirectedTo = '';
      const fallbackOutcome = await signInWithGoogleAccountPopup({
        rememberMe: true,
        deps: {
          createOAuthUrl: async () => ({
            url: 'https://fshucvoqdsnynogytaqy.supabase.co/auth/v1/authorize?provider=google',
            error: null,
          }),
          openPopup: () => null,
          redirectToUrl: (target) => {
            redirectedTo = target;
          },
        },
      });
      assert.equal(fallbackOutcome.status, 'redirecting');
      assert.ok(redirectedTo.includes('provider=google'));

      // 10d. Provider not enabled error handled gracefully
      await assert.rejects(
        () =>
          signInWithGoogleAccountPopup({
            deps: {
              createOAuthUrl: async () => ({
                url: null,
                error: { message: 'Unsupported provider: provider is not enabled' },
              }),
              openPopup: () => ({
                closed: false,
                close() {
                  this.closed = true;
                },
                location: { href: '' },
              }),
            },
          }),
        /not enabled in Supabase Authentication/
      );
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  }

  // -------------------------------------------------------------------------
  // 11. User-Scoped LocalStorage Isolation & Non-Destructive Cloud Merge
  // -------------------------------------------------------------------------
  {
    const ls = new MemoryStorage();
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = ls;

    try {
      const storeA = createDefaultPersonalProgress();
      storeA.lessonProgressByKey['code:1.1'] = { completed: true };
      savePersonalProgress(storeA, userAId);

      const storeB = createDefaultPersonalProgress();
      storeB.lessonProgressByKey['code:2.1'] = { completed: true };
      savePersonalProgress(storeB, userBId);

      assert.equal(loadPersonalProgress(userAId).lessonProgressByKey['code:1.1']?.completed, true);
      assert.equal(loadPersonalProgress(userAId).lessonProgressByKey['code:2.1'], undefined);
      assert.equal(loadPersonalProgress(userBId).lessonProgressByKey['code:2.1']?.completed, true);

      // Cloud populated + empty local must NEVER overwrite cloud
      const emptyLocal = createDefaultPersonalProgress();
      const mergedFromCloud = mergePersonalProgress(storeA, emptyLocal);
      assert.equal(mergedFromCloud.lessonProgressByKey['code:1.1']?.completed, true);

      // Disjoint union merge preserves both
      const mergedBoth = mergePersonalProgress(storeA, storeB);
      assert.equal(mergedBoth.lessonProgressByKey['code:1.1']?.completed, true);
      assert.equal(mergedBoth.lessonProgressByKey['code:2.1']?.completed, true);

      // Sentence progress isolation & merge
      const sA = createEmptySentenceProgressStore();
      sA.progressById['struct-1'] = {
        status: 'completed',
        isFavorite: true,
        attempts: 3,
        correctCount: 3,
      };
      saveSentenceProgress(sA, userAId);
      assert.equal(loadSentenceProgress(userBId).progressById['struct-1'], undefined);
      const sMerged = mergeSentenceProgress(sA, createEmptySentenceProgressStore());
      assert.equal(sMerged.progressById['struct-1']?.status, 'completed');

      // Practice studio merge deduplicates sessions by ID without double counting
      const psCloud = createEmptyPracticeStudioProgress();
      psCloud.totalAttempted = 5;
      psCloud.totalCorrect = 4;
      psCloud.sessions = [
        {
          id: 'ps_1',
          date: '2026-11-30T10:05:00Z',
          category: 'mixed',
          startingDifficulty: 'medium',
          endingDifficulty: 'medium',
          scopeLabel: 'All Vocabulary & Structures',
          questionCount: 5,
          correctCount: 4,
          incorrectCount: 1,
          retriedSolvedCount: 0,
          accuracy: 80,
          durationSeconds: 95,
          weakWordIds: [],
          weakStructureIds: [],
          missedItems: [],
        },
      ];
      savePracticeStudioProgress(psCloud, userAId);
      assert.equal(loadPracticeStudioProgress(userBId).totalAttempted, 0);

      const psLocalDup = { ...psCloud };
      const psMergedDup = mergePracticeStudioProgress(psCloud, psLocalDup);
      assert.equal(psMergedDup.sessions.length, 1);
      assert.equal(psMergedDup.totalAttempted, 5);
    } finally {
      if (prevLs === undefined) delete (globalThis as { localStorage?: Storage }).localStorage;
      else (globalThis as { localStorage?: Storage }).localStorage = prevLs;
    }
  }

  // -------------------------------------------------------------------------
  // 12. Post-Login Intended Destination Resolution (No Dashboard Race Override)
  // -------------------------------------------------------------------------
  {
    const intendedStructures = resolveRouteAccess({
      page: 'login',
      authLoading: false,
      isAuthenticated: true,
      isAdmin: false,
      intendedDestination: { page: 'sentence-structures' },
    });
    assert.equal(intendedStructures.decision, 'redirect');
    assert.equal(intendedStructures.reason, 'already_authenticated');
    assert.equal(intendedStructures.targetPage, 'sentence-structures');

    const intendedLesson = resolveRouteAccess({
      page: 'register',
      authLoading: false,
      isAuthenticated: true,
      isAdmin: false,
      intendedDestination: { page: 'lesson-detail', lessonTarget: '1.1' },
    });
    assert.equal(intendedLesson.decision, 'redirect');
    assert.equal(intendedLesson.targetPage, 'lesson-detail');
    assert.equal(intendedLesson.targetLesson, '1.1');

    const nonAdminIntendedAdmin = resolveRouteAccess({
      page: 'login',
      authLoading: false,
      isAuthenticated: true,
      isAdmin: false,
      intendedDestination: { page: 'admin' },
    });
    assert.equal(nonAdminIntendedAdmin.decision, 'redirect');
    assert.equal(nonAdminIntendedAdmin.targetPage, 'dashboard');
  }

  // -------------------------------------------------------------------------
  // 13. Server 401 + expired:true Propagation & SESSION_EXPIRED_EVENT Dispatch
  // -------------------------------------------------------------------------
  {
    const expiredVerifyUser = async () => ({
      ok: false as const,
      status: 401,
      error: SESSION_EXPIRED_MESSAGE,
      expired: true,
    });

    for (const handler of [
      handlePracticeStudioGenerateRequest,
      handlePracticeStudioEvaluateRequest,
      handlePracticeEvaluateRequest,
    ]) {
      const mock = createMockRes();
      await handler(
        { method: 'POST', headers: { authorization: 'Bearer expired-jwt' }, body: {} },
        mock.res,
        { verifyUser: expiredVerifyUser }
      );
      assert.equal(mock.getStatus(), 401);
      assert.equal(mock.getBody().expired, true);
      assert.equal(mock.getBody().error, SESSION_EXPIRED_MESSAGE);
    }

    const prevWin = (globalThis as { window?: unknown }).window;
    let receivedEventCount = 0;
    class StubEvent {
      readonly type: string;
      constructor(type: string) {
        this.type = type;
      }
    }
    (globalThis as { window?: unknown }).window = {
      Event: StubEvent,
      dispatchEvent(evt: { type: string }) {
        if (evt.type === SESSION_EXPIRED_EVENT) {
          receivedEventCount += 1;
        }
        return true;
      },
    };
    try {
      emitSessionExpiredEvent();
      assert.equal(receivedEventCount, 1);
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  }

  // -------------------------------------------------------------------------
  // 14. OAuth Popup Blocked/Manual-Close Fallback UI Verification
  // -------------------------------------------------------------------------
  {
    const popupDoneHtml = renderToStaticMarkup(
      React.createElement(AuthCallbackView, {
        errorMessage: null,
        popupCompleted: true,
        onContinueFromPopup: noop,
        onNavigate: noop,
      })
    );
    assert.ok(popupDoneHtml.includes('Signed In Successfully'));
    assert.ok(popupDoneHtml.includes('Continue to Learning Dashboard'));
  }

  // -------------------------------------------------------------------------
  // 15. Responsive Touch Targets & Dark/Light Mode Class Verification
  // -------------------------------------------------------------------------
  {
    const authHtml = renderToStaticMarkup(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(LoginView, {
          configured: true,
          onNavigate: noop,
          onLoginSuccess: noop,
          onOpenAdminLogin: noop,
        }),
        React.createElement(RegisterView, {
          configured: true,
          onNavigate: noop,
          onRegisterSignedIn: noop,
        }),
        React.createElement(ForgotPasswordView, {
          configured: true,
          onNavigate: noop,
        }),
        React.createElement(ResetPasswordView, {
          configured: true,
          hasRecoverySession: true,
          onNavigate: noop,
          onPasswordUpdated: noop,
        })
      )
    );
    assert.ok(authHtml.includes('min-h-[44px]'));
    assert.ok(authHtml.includes('min-h-[46px]'));
    assert.ok(authHtml.includes('dark:bg-[#0B1120]'));
    assert.ok(authHtml.includes('dark:bg-[#111827]'));

    const adminModalHtml = renderToStaticMarkup(
      React.createElement(AdminLoginModal, {
        open: true,
        configured: true,
        onClose: noop,
        onLogin: async () => undefined,
      })
    );
    assert.ok(adminModalHtml.includes('Admin Login'));
    assert.ok(adminModalHtml.includes('min-h-[42px]'));
    assert.ok(adminModalHtml.includes('dark:bg-[#111827]'));

    const landingHtml = renderToStaticMarkup(
      React.createElement(LandingView, {
        lessons: [SAMPLE_LESSON_1_1],
        partRecords: [],
        lessonsPerPart: 5,
        theme: 'dark',
        isAdmin: false,
        adminEmail: null,
        isAuthenticated: false,
        userEmail: null,
        isLoadingData: false,
        onToggleTheme: noop,
        onNavigate: noop,
        onOpenLesson: noop,
        onOpenAdminLogin: noop,
        onSignOutAdmin: noop,
      })
    );
    assert.ok(landingHtml.includes('dark:bg-[#0B1120]'));

    const sidebarHtml = renderToStaticMarkup(
      React.createElement(Sidebar, {
        currentPage: 'dashboard',
        onNavigate: noop,
        theme: 'light',
        onToggleTheme: noop,
        mobileOpen: false,
        onSetMobileOpen: noop,
        canManageContent: false,
        isAdmin: false,
        adminEmail: null,
        isAuthenticated: true,
        userEmail: 'learner@example.com',
        onOpenAdminLogin: noop,
        onSignOutAdmin: noop,
        onSignOutUser: noop,
        counts: { parts: 1, lessons: 1, words: 10, structures: 4, favorites: 0, dueRevision: 0 },
      })
    );
    assert.ok(sidebarHtml.includes('learner@example.com'));
    assert.ok(sidebarHtml.includes('Log Out'));
  }

  // -------------------------------------------------------------------------
  // 16. Source Hygiene: Zero Hardcoded Localhost OAuth URLs or Private Keys in src/
  // -------------------------------------------------------------------------
  {
    const collectTsFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === 'dist') continue;
          out.push(...collectTsFiles(full));
        } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.regression.ts')) {
          out.push(full);
        }
      }
      return out;
    };

    const srcRoot = path.resolve(process.cwd(), 'src');
    const apiRoot = path.resolve(process.cwd(), 'api');
    for (const filePath of [...collectTsFiles(srcRoot), ...collectTsFiles(apiRoot)]) {
      const source = fs.readFileSync(filePath, 'utf8');
      assert.ok(
        !/https?:\/\/localhost(?::\d+)?\/(?:auth|reset-password)/i.test(source),
        `Hardcoded localhost auth URL found in ${filePath}`
      );
    }

    for (const filePath of collectTsFiles(srcRoot)) {
      const sourceWithoutComments = fs
        .readFileSync(filePath, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      assert.ok(
        !/SUPABASE_SERVICE_ROLE_KEY|GEMINI_API_KEY|VITE_SUPABASE_SERVICE_ROLE_KEY/.test(
          sourceWithoutComments
        ),
        `Forbidden private secret reference found in client source ${filePath}`
      );
    }
  }

  // -------------------------------------------------------------------------
  // 17. Production API Error Parsing, [object Object] Prevention & NodeNext ESM Hygiene
  // -------------------------------------------------------------------------
  {
    // 17a. Verify server sessionPolicy constants stay synchronized with client sessionLifetime
    assert.equal(API_MAX_SESSION_DURATION_DAYS, 30);
    assert.equal(API_MAX_SESSION_DURATION_MS, MAX_SESSION_DURATION_MS);
    assert.equal(API_SESSION_EXPIRED_MESSAGE, SESSION_EXPIRED_MESSAGE);

    // 17b. Verify nested gateway object errors & raw [object Object] strings never reach UI
    assert.equal(
      extractApiErrorMessage(
        { error: { code: '500', message: 'A server error has occurred' } },
        'Fallback'
      ),
      'A server error has occurred'
    );
    assert.equal(
      extractApiErrorMessage(
        { success: false, error: { message: 'Unable to load users.' } },
        'Fallback'
      ),
      'Unable to load users.'
    );
    assert.equal(
      extractApiErrorMessage(
        { errorDetail: { message: 'Supabase Auth Admin API refused request.' } },
        'Fallback'
      ),
      'Supabase Auth Admin API refused request.'
    );
    assert.equal(extractApiErrorMessage('[object Object]', 'Safe Fallback'), 'Safe Fallback');
    assert.equal(extractCaughtErrorMessage(new Error('[object Object]'), 'Safe Caught'), 'Safe Caught');
    assert.equal(
      extractCaughtErrorMessage({ error: { message: 'Readable nested object error' } }, 'Safe Caught'),
      'Readable nested object error'
    );

    // 17c. Verify parseJsonApiResponse catches HTTP 200 SPA HTML and cookie-check HTML cleanly
    const htmlSpaRes = new Response('<!doctype html><html><body>SPA</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    await assert.rejects(
      () => parseJsonApiResponse(htmlSpaRes, '/api/practice-studio/generate'),
      (err: unknown) =>
        err instanceof ApiResponseError &&
        err.isHtmlResponse === true &&
        err.message.includes('returned HTML instead of JSON (HTTP 200)')
    );

    const cookieCheckHtmlRes = new Response(
      '<html><body>Enabling cookies... <form action="/__cookie_check"></form></body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } }
    );
    await assert.rejects(
      () => parseJsonApiResponse(cookieCheckHtmlRes, '/api/admin/users'),
      (err: unknown) =>
        err instanceof ApiResponseError &&
        err.isHtmlResponse === true &&
        err.message.includes('authentication cookie check')
    );

    // 17d. Verify fetchAdminRegisteredUsers & removeRegisteredUserByAdmin reject cleanly without "[object Object]"
    const prevFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: false,
            error: { code: '500', message: 'A server error has occurred' },
          }),
          { status: 500, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch;

      await assert.rejects(
        () => fetchAdminRegisteredUsers({ page: 1 }, { getToken: async () => 'jwt_admin' }),
        (err: unknown) =>
          err instanceof Error &&
          err.message === 'A server error has occurred' &&
          !err.message.includes('[object Object]')
      );

      await assert.rejects(
        () =>
          removeRegisteredUserByAdmin('00000000-0000-4000-8000-000000000002', {
            getToken: async () => 'jwt_admin',
          }),
        (err: unknown) =>
          err instanceof Error &&
          err.message === 'A server error has occurred' &&
          !err.message.includes('[object Object]')
      );

      // Empty user list returns clean zero counts
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: true,
            users: [],
            total: 0,
            page: 1,
            perPage: 50,
            totalPages: 1,
            adminCount: 0,
            verifiedCount: 0,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch;

      const emptyList = await fetchAdminRegisteredUsers(
        { page: 1 },
        { getToken: async () => 'jwt_admin' }
      );
      assert.equal(emptyList.users.length, 0);
      assert.equal(emptyList.total, 0);
    } finally {
      globalThis.fetch = prevFetch;
    }

    // 17e. Verify handleAdminUsersRequest sanitizes upstream Supabase HTML/JSON errors cleanly
    const prevEnvUrl = process.env.SUPABASE_URL;
    const prevEnvKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'demo-service-role-secret-for-test';
    try {
      const upstreamHtmlFailRes = createMockRes();
      await handleAdminUsersRequest(
        { method: 'GET', url: '/api/admin/users?page=1', headers: { authorization: 'Bearer a' } },
        upstreamHtmlFailRes.res,
        {
          verifyAdmin: async () => ({
            ok: true,
            userId: '00000000-0000-4000-8000-000000000001',
            email: 'admin@example.com',
            token: 'a',
            supabaseOrigin: 'https://demo.supabase.co',
            supabaseAnonKey: 'anon',
          }),
          fetchImpl: (async (url: string | URL | Request) => {
            const urlStr = String(url);
            if (urlStr.includes('admin_users')) {
              return new Response(JSON.stringify([{ user_id: '00000000-0000-4000-8000-000000000001', role: 'admin' }]), {
                status: 200,
                headers: { 'content-type': 'application/json' },
              });
            }
            return new Response('<html><body>Bad Gateway</body></html>', {
              status: 502,
              headers: { 'content-type': 'text/html' },
            });
          }) as typeof fetch,
        }
      );
      assert.equal(upstreamHtmlFailRes.getStatus(), 502);
      const body502 = upstreamHtmlFailRes.getBody() as Record<string, unknown>;
      assert.equal(body502.success, false);
      assert.equal(typeof body502.error, 'string');
      assert.ok(!(body502.error as string).includes('<html>'));
      assert.ok(!(body502.error as string).includes('[object Object]'));
    } finally {
      if (prevEnvUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevEnvUrl;
      if (prevEnvKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevEnvKey;
    }

    // 17f. Static NodeNext ESM hygiene guard across all files in api/
    const collectApiTsFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...collectApiTsFiles(full));
        else if (entry.name.endsWith('.ts')) out.push(full);
      }
      return out;
    };

    const apiFiles = collectApiTsFiles(path.resolve(process.cwd(), 'api'));
    assert.ok(apiFiles.length >= 16);
    const relativeImportExportRe = /(?:from|import)\s+['"](\.\.?\/[^'"]+)['"]/g;
    for (const apiFile of apiFiles) {
      const src = fs.readFileSync(apiFile, 'utf8');
      assert.ok(
        !/['"][^'"]*\/src\//.test(src),
        `Forbidden import referencing src/ found in serverless module ${apiFile}`
      );
      let match: RegExpExecArray | null;
      while ((match = relativeImportExportRe.exec(src)) !== null) {
        const spec = match[1];
        assert.ok(
          spec.endsWith('.js'),
          `Relative import/export "${spec}" in ${apiFile} must end with ".js" for NodeNext ESM compatibility`
        );
      }
    }
  }

  console.log('All Authentication & Admin User Management regression checks passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
