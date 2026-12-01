import type { AppPage } from '../types/vocab';

const INTENDED_DESTINATION_KEY = 'vocabo_intended_route_v1';

export interface IntendedDestination {
  page: AppPage;
  lessonTarget?: string | null;
}

export const PUBLIC_ROUTES: ReadonlySet<AppPage> = new Set<AppPage>([
  'landing',
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'auth-callback',
]);

export const ADMIN_ONLY_ROUTES: ReadonlySet<AppPage> = new Set<AppPage>([
  'admin',
  'add-lesson',
  'edit-lesson',
]);

export const PROTECTED_LEARNER_ROUTES: ReadonlySet<AppPage> = new Set<AppPage>([
  'dashboard',
  'parts-lessons',
  'lesson-detail',
  'library',
  'sentence-structures',
  'practice-studio',
  'flashcards',
  'quiz',
  'revision',
  'reading',
  'progress',
  'favorites',
  'settings',
]);

export function isPublicRoute(page: AppPage): boolean {
  return PUBLIC_ROUTES.has(page);
}

export function isAdminOnlyRoute(page: AppPage): boolean {
  return ADMIN_ONLY_ROUTES.has(page);
}

export function isProtectedLearnerRoute(page: AppPage): boolean {
  return PROTECTED_LEARNER_ROUTES.has(page);
}

export function isValidRedirectTarget(page: unknown): page is AppPage {
  return (
    typeof page === 'string' &&
    (PROTECTED_LEARNER_ROUTES.has(page as AppPage) || ADMIN_ONLY_ROUTES.has(page as AppPage))
  );
}

export interface RouteAccessContext {
  page: AppPage;
  lessonTarget?: string | null;
  authLoading: boolean;
  isAuthenticated: boolean;
  isAdmin: boolean;
  passwordRecoverySession?: boolean;
  intendedDestination?: IntendedDestination | null;
}

export interface RouteAccessDecision {
  decision: 'allow' | 'loading' | 'redirect';
  targetPage: AppPage;
  targetLesson?: string | null;
  reason?: 'auth_required' | 'admin_required' | 'already_authenticated';
  rememberIntendedTarget?: boolean;
}

/**
 * Centralized route access control:
 * - Public routes (`landing`, `login`, `register`, `forgot-password`, `reset-password`) are reachable without auth.
 * - Authenticated users visiting `login` or `register` (outside password recovery) redirect cleanly to their intended destination or Dashboard / Admin.
 * - All learner and admin routes wait while `authLoading` is true (never flashing protected UI),
 *   redirect unauthenticated visitors to `login` while preserving intended destination,
 *   and deny non-admin users on admin-only routes by redirecting to `dashboard`.
 */
export function resolveRouteAccess(ctx: RouteAccessContext): RouteAccessDecision {
  const {
    page,
    lessonTarget = null,
    authLoading,
    isAuthenticated,
    isAdmin,
    passwordRecoverySession = false,
    intendedDestination = null,
  } = ctx;

  if (isPublicRoute(page)) {
    if (
      (page === 'login' || page === 'register') &&
      !authLoading &&
      isAuthenticated &&
      !passwordRecoverySession
    ) {
      const resolved = resolvePostLoginDestination(intendedDestination, isAdmin);
      return {
        decision: 'redirect',
        targetPage: resolved.page,
        targetLesson: resolved.lessonTarget ?? null,
        reason: 'already_authenticated',
      };
    }

    return {
      decision: 'allow',
      targetPage: page,
      targetLesson: lessonTarget,
    };
  }

  // Protected Learner or Admin-only routes
  if (authLoading) {
    return {
      decision: 'loading',
      targetPage: page,
      targetLesson: lessonTarget,
    };
  }

  if (!isAuthenticated) {
    return {
      decision: 'redirect',
      targetPage: 'login',
      targetLesson: null,
      reason: 'auth_required',
      rememberIntendedTarget: isValidRedirectTarget(page),
    };
  }

  if (isAdminOnlyRoute(page) && !isAdmin) {
    return {
      decision: 'redirect',
      targetPage: 'dashboard',
      targetLesson: null,
      reason: 'admin_required',
    };
  }

  return {
    decision: 'allow',
    targetPage: page,
    targetLesson: lessonTarget,
  };
}

export function resolvePostLoginDestination(
  intended: IntendedDestination | null | undefined,
  isAdmin: boolean
): IntendedDestination {
  if (intended && isValidRedirectTarget(intended.page)) {
    if (isAdminOnlyRoute(intended.page)) {
      return isAdmin ? { page: intended.page } : { page: 'dashboard' };
    }
    if (intended.page === 'lesson-detail') {
      if (intended.lessonTarget && intended.lessonTarget.trim()) {
        return { page: 'lesson-detail', lessonTarget: intended.lessonTarget.trim() };
      }
      return { page: 'parts-lessons' };
    }
    return { page: intended.page };
  }

  return { page: isAdmin ? 'admin' : 'dashboard' };
}

export function saveIntendedDestination(dest: IntendedDestination | null): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (!dest || !isValidRedirectTarget(dest.page)) {
      window.sessionStorage.removeItem(INTENDED_DESTINATION_KEY);
      return;
    }
    const clean: IntendedDestination = {
      page: dest.page,
      ...(dest.page === 'lesson-detail' && dest.lessonTarget
        ? { lessonTarget: dest.lessonTarget.slice(0, 120) }
        : {}),
    };
    window.sessionStorage.setItem(INTENDED_DESTINATION_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors gracefully
  }
}

export function loadIntendedDestination(): IntendedDestination | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(INTENDED_DESTINATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IntendedDestination>;
    if (!parsed || !isValidRedirectTarget(parsed.page)) {
      window.sessionStorage.removeItem(INTENDED_DESTINATION_KEY);
      return null;
    }
    return {
      page: parsed.page,
      lessonTarget: typeof parsed.lessonTarget === 'string' ? parsed.lessonTarget : null,
    };
  } catch {
    return null;
  }
}

export function clearIntendedDestination(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(INTENDED_DESTINATION_KEY);
  } catch {
    // Ignore storage errors gracefully
  }
}

export function describeProtectedPageLabel(page: AppPage): string {
  switch (page) {
    case 'dashboard':
      return 'Learning Dashboard';
    case 'parts-lessons':
      return 'Parts & Lessons';
    case 'lesson-detail':
      return 'Lesson Details';
    case 'library':
      return 'Vocabulary Library';
    case 'sentence-structures':
      return 'Sentence Structures';
    case 'practice-studio':
      return 'AI Practice Studio';
    case 'flashcards':
      return 'Flashcards';
    case 'quiz':
      return 'Vocabulary Quiz';
    case 'revision':
      return 'Daily Revision';
    case 'reading':
      return 'Reading Mode';
    case 'progress':
      return 'Progress Tracker';
    case 'favorites':
      return 'Favorites';
    case 'settings':
      return 'Settings';
    case 'admin':
      return 'Admin Dashboard';
    case 'add-lesson':
      return 'Add New Lesson';
    case 'edit-lesson':
      return 'Edit Lesson';
    default:
      return 'Saiful’s Vocab';
  }
}
