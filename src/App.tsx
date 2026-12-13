import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import {
  ActivityStats,
  AdminAuthState,
  AppPage,
  AppSettings,
  Lesson,
  MigrationConflictMode,
  MigrationReport,
  PartRecord,
  QuizAttemptRecord,
  RevisionSessionRecord,
  SupabaseSetupStatus,
  ToastMessage,
  VocabStoreData,
  VocabWord,
} from './types/vocab';
import {
  SentenceStructure,
  SentenceStructureCategory,
  SentenceStructureProgressStore,
  SentenceStructureSetupStatus,
  StructureLearningStatus,
} from './types/sentenceStructures';
import {
  PracticeQuestionAttempt,
  PracticeSessionRecord,
  PracticeStudioProgressStore,
} from './types/practiceStudio';
import { SAMPLE_LESSON_1_1 } from './data/sampleLesson';
import {
  STARTER_SENTENCE_CATEGORIES,
  STARTER_SENTENCE_STRUCTURES,
} from './data/sampleSentenceStructures';
import { isSupabaseConfigured, supabase, supabaseConfigError } from './lib/supabaseClient';
import {
  AiLessonSupplement,
  AiSaveDestination,
  deleteLessonInSupabase,
  deletePartInSupabase,
  deleteWordInSupabase,
  fetchLessonRawInputFromSupabase,
  fetchSharedCurriculumFromSupabase,
  formatSupabaseError,
  isMissingTableError,
  migrateLocalLessonsToSupabase,
  saveApprovedAiWordsToSupabase,
  saveLessonToSupabase,
  saveStoryAndReviewInSupabase,
  signInAdmin,
  signOutAdmin,
  upsertPartInSupabase,
  upsertWordInSupabase,
  verifyAdminSession,
  verifySupabaseDatabaseSetup,
} from './services/supabaseVocabService';
import {
  clearSessionStartMetadata,
  evaluateSessionLifetime,
  extractSessionIdFromJwt,
  readSessionStartMetadata,
  recordFreshSessionStart,
  recordOAuthSessionStart,
  SESSION_EXPIRED_EVENT,
  SESSION_EXPIRED_MESSAGE,
} from './lib/sessionLifetime';
import {
  formatAuthCallbackErrorMessage,
  inspectAuthCallbackFromLocation,
  isOAuthPopupWindow,
  logoutCurrentUser,
  notifyOpenerOfOAuthResult,
  validateActiveSessionLifetime,
  verifyOtpCallbackIfPresent,
} from './services/supabaseAuthService';
import {
  fetchUserCloudProgress,
  flushUserCloudProgressKeepalive,
  upsertUserCloudProgress,
} from './services/supabaseProgressService';
import {
  clearIntendedDestination,
  describeProtectedPageLabel,
  IntendedDestination,
  isAdminOnlyRoute,
  isPublicRoute,
  loadIntendedDestination,
  resolvePostLoginDestination,
  resolveRouteAccess,
  saveIntendedDestination,
} from './utils/routeGuard';
import { getAdjacentLessons, groupLessonsIntoParts, sortLessons } from './utils/numbering';
import { computeNextWordReviewState, isWordDueForReview } from './utils/spacedRepetition';
import { DEFAULT_ACTIVITY, getLocalDateString, loadStore, saveStore } from './utils/storage';
import {
  applyPersonalProgressToLessons,
  clearPersonalProgress,
  createDefaultPersonalProgress,
  getLessonProgressKeys,
  getWordProgressKeys,
  hasMeaningfulPersonalProgress,
  isCurriculumCacheFresh,
  loadCachedSupabaseCurriculum,
  loadCloudSyncMeta,
  loadPersonalProgress,
  markCloudProgressDirty,
  markCloudProgressSynced,
  mergePersonalProgress,
  PersonalProgressStore,
  saveCachedSupabaseCurriculum,
  savePersonalProgress,
} from './utils/personalProgress';
import {
  deleteSentenceCategory,
  deleteSentenceStructure,
  fetchSentenceModuleFromSupabase,
  saveSentenceStructure,
  seedStarterSentenceStructures,
  upsertSentenceCategory,
  verifySentenceTablesSetup,
} from './services/supabaseSentenceService';
import {
  createEmptySentenceProgressStore,
  hasMeaningfulSentenceProgress,
  loadCachedSentenceModule,
  loadSentenceProgress,
  mergeSentenceProgress,
  recordStructurePracticeAttempt,
  saveCachedSentenceModule,
  saveSentenceProgress,
  toggleStructureFavorite,
  updateStructureStatus,
} from './utils/sentenceProgress';
import {
  createEmptyPracticeStudioProgress,
  hasMeaningfulPracticeStudioProgress,
  loadPracticeStudioProgress,
  mergePracticeStudioProgress,
  recordPracticeSessionResult,
  savePracticeStudioProgress,
} from './utils/practiceStudioProgress';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/ToastContainer';
import { ConfirmModal } from './components/ConfirmModal';
import { AdminLoginModal } from './components/AdminLoginModal';
import { WordDetailModal, WordOccurrence } from './components/WordDetailModal';
import { LandingView } from './pages/LandingView';
import type { AdminTab } from './pages/AdminDashboardView';
import type { LoginBannerNotice } from './pages/AuthViews';

const DashboardView = lazy(() =>
  import('./pages/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const PartsAndLessonsView = lazy(() =>
  import('./pages/PartsAndLessonsView').then((m) => ({ default: m.PartsAndLessonsView }))
);
const LessonDetailView = lazy(() =>
  import('./pages/LessonDetailView').then((m) => ({ default: m.LessonDetailView }))
);
const AddEditLessonView = lazy(() =>
  import('./pages/AddEditLessonView').then((m) => ({ default: m.AddEditLessonView }))
);
const AdminAiVocabGenerator = lazy(() =>
  import('./components/AdminAiVocabGenerator').then((m) => ({ default: m.AdminAiVocabGenerator }))
);
const AdminDashboardView = lazy(() =>
  import('./pages/AdminDashboardView').then((m) => ({ default: m.AdminDashboardView }))
);
const VocabularyLibraryView = lazy(() =>
  import('./pages/VocabularyLibraryView').then((m) => ({ default: m.VocabularyLibraryView }))
);
const FlashcardsView = lazy(() =>
  import('./pages/FlashcardsView').then((m) => ({ default: m.FlashcardsView }))
);
const QuizView = lazy(() =>
  import('./pages/QuizView').then((m) => ({ default: m.QuizView }))
);
const DailyRevisionView = lazy(() =>
  import('./pages/DailyRevisionView').then((m) => ({ default: m.DailyRevisionView }))
);
const ReadingModeView = lazy(() =>
  import('./pages/ReadingModeView').then((m) => ({ default: m.ReadingModeView }))
);
const ProgressTrackerView = lazy(() =>
  import('./pages/ProgressTrackerView').then((m) => ({ default: m.ProgressTrackerView }))
);
const FavoritesView = lazy(() =>
  import('./pages/FavoritesView').then((m) => ({ default: m.FavoritesView }))
);
const SettingsView = lazy(() =>
  import('./pages/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const SentenceStructuresView = lazy(() =>
  import('./pages/SentenceStructuresView').then((m) => ({ default: m.SentenceStructuresView }))
);
const PracticeStudioView = lazy(() =>
  import('./pages/PracticeStudioView').then((m) => ({ default: m.PracticeStudioView }))
);
const LoginView = lazy(() =>
  import('./pages/AuthViews').then((m) => ({ default: m.LoginView }))
);
const RegisterView = lazy(() =>
  import('./pages/AuthViews').then((m) => ({ default: m.RegisterView }))
);
const ForgotPasswordView = lazy(() =>
  import('./pages/AuthViews').then((m) => ({ default: m.ForgotPasswordView }))
);
const ResetPasswordView = lazy(() =>
  import('./pages/AuthViews').then((m) => ({ default: m.ResetPasswordView }))
);
const AuthCallbackView = lazy(() =>
  import('./pages/AuthViews').then((m) => ({ default: m.AuthCallbackView }))
);

const PageSkeleton = () => (
  <div className="space-y-4 animate-pulse" aria-label="Loading view">
    <div className="h-8 w-52 rounded-lg bg-stone-200/80 dark:bg-slate-800" />
    <div className="h-4 w-72 rounded bg-stone-200/60 dark:bg-slate-800/70" />
    <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-6 space-y-4">
      <div className="h-5 w-40 rounded bg-stone-200/70 dark:bg-slate-800" />
      <div className="h-24 rounded-lg bg-stone-100 dark:bg-slate-900" />
      <div className="h-24 rounded-lg bg-stone-100 dark:bg-slate-900" />
    </div>
  </div>
);

const ROUTABLE_PAGES: ReadonlySet<AppPage> = new Set([
  'landing',
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'auth-callback',
  'dashboard',
  'parts-lessons',
  'library',
  'sentence-structures',
  'practice-studio',
  'flashcards',
  'quiz',
  'revision',
  'reading',
  'progress',
  'favorites',
  'add-lesson',
  'edit-lesson',
  'admin',
  'settings',
]);

function isSupabaseAuthFragment(rawHash: string): boolean {
  const lower = rawHash.toLowerCase();
  return (
    lower.includes('access_token=') ||
    lower.includes('refresh_token=') ||
    lower.includes('type=recovery') ||
    lower.includes('type=signup') ||
    lower.includes('type=email') ||
    lower.includes('error_description=') ||
    lower.includes('error_code=')
  );
}

function parseRouteFromLocation(): { page: AppPage; lessonTarget: string | null } {
  if (typeof window === 'undefined') {
    return { page: 'landing', lessonTarget: null };
  }

  const callbackInfo = inspectAuthCallbackFromLocation(
    window.location.pathname,
    window.location.search,
    window.location.hash
  );

  if (callbackInfo.isRecovery) {
    return { page: 'reset-password', lessonTarget: null };
  }

  if (
    callbackInfo.isCallbackRoute ||
    callbackInfo.isSignupConfirmation ||
    callbackInfo.hasAuthParams
  ) {
    return { page: 'auth-callback', lessonTarget: null };
  }

  const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
  const rawPath = window.location.pathname.replace(/^\/+/, '').trim();

  const route = rawHash || rawPath;

  if (!route || route === 'home' || route === 'landing') {
    return { page: 'landing', lessonTarget: null };
  }

  if (route === 'vocabulary') {
    return { page: 'library', lessonTarget: null };
  }

  if (route.startsWith('lesson/')) {
    const target = decodeURIComponent(route.slice('lesson/'.length)).trim();
    if (target) {
      return { page: 'lesson-detail', lessonTarget: target };
    }
    return { page: 'parts-lessons', lessonTarget: null };
  }

  if (ROUTABLE_PAGES.has(route as AppPage)) {
    return { page: route as AppPage, lessonTarget: null };
  }

  return { page: 'landing', lessonTarget: null };
}

function buildHashForRoute(page: AppPage, lessonTarget?: string | null): string {
  if (page === 'landing') return '';
  if (page === 'lesson-detail' && lessonTarget) {
    return `#/lesson/${encodeURIComponent(lessonTarget)}`;
  }
  if (page === 'edit-lesson') {
    return '#/parts-lessons';
  }
  return `#/${page}`;
}

function recordActivityDay(prev: ActivityStats, delta = 1): ActivityStats {
  const today = getLocalDateString();
  const activeDates = prev.activeDates.includes(today)
    ? prev.activeDates
    : [...prev.activeDates, today];
  return {
    ...prev,
    activeDates,
    dailyActivityCounts: {
      ...prev.dailyActivityCounts,
      [today]: (prev.dailyActivityCounts[today] ?? 0) + delta,
    },
  };
}

export default function App() {
  // Local fallback store (used only when Supabase env vars are not configured)
  const [localStore, setLocalStore] = useState<VocabStoreData>(() => loadStore());

  // Personal per-user progress store (initialized cleanly; scoped per authenticated userId once resolved)
  const [personalProgress, setPersonalProgress] = useState<PersonalProgressStore>(() =>
    isSupabaseConfigured ? createDefaultPersonalProgress() : loadPersonalProgress()
  );

  // Shared Supabase curriculum state
  const initialCache = useMemo(
    () => (isSupabaseConfigured ? loadCachedSupabaseCurriculum() : null),
    []
  );
  const [sharedParts, setSharedParts] = useState<PartRecord[]>(() => initialCache?.parts ?? []);
  const [sharedLessons, setSharedLessons] = useState<Lesson[]>(
    () => initialCache?.lessons ?? []
  );
  const [supabaseLoading, setSupabaseLoading] = useState<boolean>(
    isSupabaseConfigured &&
      !(initialCache && initialCache.lessons.length > 0 && isCurriculumCacheFresh(initialCache))
  );
  const [supabaseSyncing, setSupabaseSyncing] = useState<boolean>(false);
  const [supabaseError, setSupabaseError] = useState<string | null>(null);
  const [supabaseSetupStatus, setSupabaseSetupStatus] = useState<SupabaseSetupStatus | null>(null);
  const inFlightVocabSyncRef = useRef<Promise<void> | null>(null);
  const inFlightSentenceSyncRef = useRef<Promise<void> | null>(null);

  // Admin & User auth state (always verified against public.admin_users in Supabase)
  const [adminAuth, setAdminAuth] = useState<AdminAuthState>({
    configured: isSupabaseConfigured,
    loading: isSupabaseConfigured,
    userId: null,
    email: null,
    isAdmin: false,
    error: null,
  });
  const [adminLoginOpen, setAdminLoginOpen] = useState<boolean>(false);
  const [passwordRecoverySession, setPasswordRecoverySession] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const cb = inspectAuthCallbackFromLocation(
      window.location.pathname,
      window.location.search,
      window.location.hash
    );
    return cb.isRecovery;
  });
  const [intendedDestination, setIntendedDestination] = useState<IntendedDestination | null>(() =>
    loadIntendedDestination()
  );
  const [authBanner, setAuthBanner] = useState<LoginBannerNotice | null>(null);
  const [callbackError, setCallbackError] = useState<string | null>(null);
  const [oauthPopupCompleted, setOAuthPopupCompleted] = useState<boolean>(false);

  const authSeqRef = useRef(0);
  const currentUserIdRef = useRef<string | null>(null);
  const latestAccessTokenRef = useRef<string | null>(null);
  const hydratedCloudUserIdRef = useRef<string | null>(null);
  const lastSyncedServerUpdatedAtRef = useRef<string | null>(null);
  const pendingCloudSyncRef = useRef(false);
  const cloudSyncDebounceRef = useRef<number | null>(null);
  const inFlightCloudHydrationRef = useRef<Promise<void> | null>(null);
  const inFlightCloudFlushRef = useRef<Promise<boolean> | null>(null);
  const queuedCloudFlushRef = useRef(false);
  const sessionExpiresAtRef = useRef<number | null>(null);
  const expiringSessionRef = useRef(false);
  const [cloudProgressState, setCloudProgressState] = useState<{
    status: 'idle' | 'loading' | 'hydrated' | 'error' | 'missing_table';
    syncing: boolean;
    error: string | null;
    lastSyncedAt: string | null;
  }>({
    status: 'idle',
    syncing: false,
    error: null,
    lastSyncedAt: null,
  });
  const callbackHandledRef = useRef(false);
  const callbackModeRef = useRef<boolean>(
    typeof window !== 'undefined'
      ? (() => {
          const cb = inspectAuthCallbackFromLocation(
            window.location.pathname,
            window.location.search,
            window.location.hash
          );
          return !cb.isRecovery && (cb.isCallbackRoute || cb.hasAuthParams);
        })()
      : false
  );

  const initialRoute = useMemo(() => parseRouteFromLocation(), []);
  const [currentPage, setCurrentPage] = useState<AppPage>(initialRoute.page);
  const [pendingLessonTarget, setPendingLessonTarget] = useState<string | null>(
    initialRoute.lessonTarget
  );
  const [activeLessonId, setActiveLessonId] = useState<string | null>(null);
  const [preferredPartNumber, setPreferredPartNumber] = useState<number | undefined>(undefined);
  const [revisionFilterFavorites, setRevisionFilterFavorites] = useState<boolean>(false);
  const [readingFocusMode, setReadingFocusMode] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [modalWordOccurrences, setModalWordOccurrences] = useState<WordOccurrence[] | null>(null);
  const [lessonToDelete, setLessonToDelete] = useState<Lesson | null>(null);
  const [confirmDeleteAllOpen, setConfirmDeleteAllOpen] = useState<boolean>(false);
  const [savingLesson, setSavingLesson] = useState<boolean>(false);
  const [editingLessonRawInput, setEditingLessonRawInput] = useState<string | undefined>(undefined);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTab | undefined>(undefined);

  // Sentence Structures state (independent Phase 3 module)
  const initialSentenceCache = useMemo(() => loadCachedSentenceModule(), []);
  const [sentenceProgress, setSentenceProgress] = useState<SentenceStructureProgressStore>(() =>
    isSupabaseConfigured ? createEmptySentenceProgressStore() : loadSentenceProgress()
  );
  // Phase 4 Practice Studio state
  const [practiceStudioProgress, setPracticeStudioProgress] =
    useState<PracticeStudioProgressStore>(() =>
      isSupabaseConfigured ? createEmptyPracticeStudioProgress() : loadPracticeStudioProgress()
    );
  const [localSentenceCategories, setLocalSentenceCategories] = useState<
    SentenceStructureCategory[]
  >(() =>
    initialSentenceCache && initialSentenceCache.categories.length > 0
      ? initialSentenceCache.categories
      : STARTER_SENTENCE_CATEGORIES
  );
  const [localSentenceStructures, setLocalSentenceStructures] = useState<SentenceStructure[]>(
    () =>
      initialSentenceCache && initialSentenceCache.structures.length > 0
        ? initialSentenceCache.structures
        : STARTER_SENTENCE_STRUCTURES
  );
  const [supabaseSentenceCategories, setSupabaseSentenceCategories] = useState<
    SentenceStructureCategory[]
  >(() => (isSupabaseConfigured ? (initialSentenceCache?.categories ?? []) : []));
  const [supabaseSentenceStructures, setSupabaseSentenceStructures] = useState<
    SentenceStructure[]
  >(() => (isSupabaseConfigured ? (initialSentenceCache?.structures ?? []) : []));
  const [sentenceLoading, setSentenceLoading] = useState<boolean>(isSupabaseConfigured);
  const [sentenceTablesMissing, setSentenceTablesMissing] = useState<boolean>(false);
  const [sentenceSetupStatus, setSentenceSetupStatus] =
    useState<SentenceStructureSetupStatus | null>(null);

  const canManageContent = isSupabaseConfigured ? adminAuth.isAdmin : true;

  // Effective lessons, settings, and activity depending on mode
  const effectiveSettings: AppSettings = isSupabaseConfigured
    ? personalProgress.settings
    : localStore.settings;

  const effectiveActivity: ActivityStats = isSupabaseConfigured
    ? personalProgress.activity
    : localStore.activity;

  const effectiveLessons: Lesson[] = useMemo(() => {
    if (!isSupabaseConfigured) return localStore.lessons;
    return applyPersonalProgressToLessons(sharedLessons, personalProgress);
  }, [localStore.lessons, sharedLessons, personalProgress]);

  const effectiveStoreForBackup: VocabStoreData = useMemo(
    () => ({
      version: 2,
      lessons: effectiveLessons,
      settings: effectiveSettings,
      activity: effectiveActivity,
    }),
    [effectiveLessons, effectiveSettings, effectiveActivity]
  );

  const latestProgressRef = useRef({
    personal: personalProgress,
    sentence: sentenceProgress,
    studio: practiceStudioProgress,
  });
  latestProgressRef.current = {
    personal: personalProgress,
    sentence: sentenceProgress,
    studio: practiceStudioProgress,
  };

  // Persist local store ONLY in non-Supabase mode so legacy localStorage is never overwritten when Supabase is active
  useEffect(() => {
    if (!isSupabaseConfigured) {
      saveStore(localStore);
    }
  }, [localStore]);

  // Safety mirror: persist personal/sentence/studio progress whenever React state settles (covers edge cases)
  useEffect(() => {
    if (isSupabaseConfigured) {
      if (adminAuth.userId) {
        savePersonalProgress(personalProgress, adminAuth.userId);
      }
    } else {
      savePersonalProgress(personalProgress);
    }
  }, [personalProgress, adminAuth.userId]);

  useEffect(() => {
    if (isSupabaseConfigured) {
      if (adminAuth.userId) {
        saveSentenceProgress(sentenceProgress, adminAuth.userId);
      }
    } else {
      saveSentenceProgress(sentenceProgress);
    }
  }, [sentenceProgress, adminAuth.userId]);

  useEffect(() => {
    if (isSupabaseConfigured) {
      if (adminAuth.userId) {
        savePracticeStudioProgress(practiceStudioProgress, adminAuth.userId);
      }
    } else {
      savePracticeStudioProgress(practiceStudioProgress);
    }
  }, [practiceStudioProgress, adminAuth.userId]);

  // Persist local Sentence Structures in non-Supabase mode
  useEffect(() => {
    if (!isSupabaseConfigured) {
      saveCachedSentenceModule(localSentenceCategories, localSentenceStructures);
    }
  }, [localSentenceCategories, localSentenceStructures]);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (effectiveSettings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [effectiveSettings.theme]);

  const showToast = useCallback(
    (type: ToastMessage['type'], message: string) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev, { id, type, message }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const verifyDatabaseSetup = useCallback(
    async (silent = false): Promise<SupabaseSetupStatus | null> => {
      if (!isSupabaseConfigured) return null;
      try {
        const status = await verifySupabaseDatabaseSetup();
        setSupabaseSetupStatus(status);
        if (!silent) {
          showToast(
            status.allTablesReady ? 'success' : 'warning',
            status.summary
          );
        }
        return status;
      } catch (err) {
        const msg = formatSupabaseError(err);
        if (!silent) showToast('error', `Database verification failed: ${msg}`);
        return null;
      }
    },
    [showToast]
  );

  const refreshFromSupabase = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured) return;
      if (inFlightVocabSyncRef.current) {
        return inFlightVocabSyncRef.current;
      }

      const task = (async () => {
        setSupabaseSyncing(true);
        setSupabaseError(null);
        try {
          const { parts, lessons } = await fetchSharedCurriculumFromSupabase();
          setSharedParts(parts);
          setSharedLessons(lessons);
          saveCachedSupabaseCurriculum(parts, lessons);
        } catch (err) {
          if (isMissingTableError(err)) {
            const status = await verifySupabaseDatabaseSetup().catch(() => null);
            if (status) setSupabaseSetupStatus(status);
            const missingMsg =
              'Database tables have not been created in Supabase yet. Run supabase/migrations/001_vocabo_schema.sql in Supabase SQL Editor, then click Retry Sync.';
            setSupabaseError(missingMsg);
            if (!silent) {
              showToast('warning', missingMsg);
            }
          } else {
            const msg = formatSupabaseError(err);
            setSupabaseError(msg);
            if (!silent) {
              showToast('error', `Sync failed: ${msg}`);
            }
          }
        } finally {
          setSupabaseLoading(false);
          setSupabaseSyncing(false);
          inFlightVocabSyncRef.current = null;
        }
      })();

      inFlightVocabSyncRef.current = task;
      return task;
    },
    [showToast]
  );

  const refreshSentenceModule = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setSentenceLoading(false);
      return;
    }
    if (inFlightSentenceSyncRef.current) {
      return inFlightSentenceSyncRef.current;
    }

    const task = (async () => {
      try {
        const result = await fetchSentenceModuleFromSupabase();
        setSentenceTablesMissing(result.tablesMissing);
        if (!result.tablesMissing) {
          setSupabaseSentenceCategories(result.categories);
          setSupabaseSentenceStructures(result.structures);
          if (result.categories.length > 0 || result.structures.length > 0) {
            saveCachedSentenceModule(result.categories, result.structures);
          }
        }
      } catch {
        // Keep cached or starter fallback gracefully for learners
      } finally {
        setSentenceLoading(false);
        inFlightSentenceSyncRef.current = null;
      }
    })();

    inFlightSentenceSyncRef.current = task;
    return task;
  }, []);

  // Sync URL hash with current page (preserves direct URLs, cleans auth callback tokens safely)
  const syncLocationHash = useCallback((page: AppPage, lessonTarget?: string | null) => {
    if (typeof window === 'undefined') return;
    if (page === 'auth-callback') return;

    const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
    if (isSupabaseAuthFragment(rawHash) && page === 'reset-password') {
      return;
    }

    const targetHash = buildHashForRoute(page, lessonTarget);
    const hasAuthSearch = Boolean(
      window.location.search &&
        (window.location.search.includes('code=') ||
          window.location.search.includes('token_hash=') ||
          window.location.search.includes('error='))
    );

    if (targetHash === '') {
      if (window.location.hash || window.location.pathname !== '/' || hasAuthSearch) {
        window.history.replaceState(null, '', '/');
      }
      return;
    }
    if (window.location.pathname !== '/' || hasAuthSearch || isSupabaseAuthFragment(rawHash)) {
      window.history.replaceState(null, '', `/${targetHash}`);
      return;
    }
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  }, []);

  const hydrateAndSyncUserProgress = useCallback(async (uid: string): Promise<void> => {
    if (!isSupabaseConfigured || !uid) return;
    if (inFlightCloudHydrationRef.current) {
      return inFlightCloudHydrationRef.current;
    }

    const task = (async () => {
      const syncMeta = loadCloudSyncMeta(uid);
      setCloudProgressState((prev) => ({
        status: hydratedCloudUserIdRef.current === uid ? prev.status : 'loading',
        syncing: true,
        error: null,
        lastSyncedAt: prev.lastSyncedAt ?? syncMeta.lastSyncedAt,
      }));

      const cloudRes = await fetchUserCloudProgress(uid);
      if (currentUserIdRef.current !== uid) return;

      const currentLocalVocab = latestProgressRef.current.personal;
      const currentLocalSentence = latestProgressRef.current.sentence;
      const currentLocalStudio = latestProgressRef.current.studio;

      if (cloudRes.status === 'found') {
        const mergedVocab = mergePersonalProgress(cloudRes.data.vocabProgress, currentLocalVocab);
        const mergedSentence = mergeSentenceProgress(
          cloudRes.data.sentenceProgress,
          currentLocalSentence
        );
        const mergedStudio = mergePracticeStudioProgress(
          cloudRes.data.practiceStudioProgress,
          currentLocalStudio
        );

        savePersonalProgress(mergedVocab, uid);
        saveSentenceProgress(mergedSentence, uid);
        savePracticeStudioProgress(mergedStudio, uid);

        latestProgressRef.current = {
          personal: mergedVocab,
          sentence: mergedSentence,
          studio: mergedStudio,
        };
        setPersonalProgress(mergedVocab);
        setSentenceProgress(mergedSentence);
        setPracticeStudioProgress(mergedStudio);

        hydratedCloudUserIdRef.current = uid;
        lastSyncedServerUpdatedAtRef.current = cloudRes.data.updatedAt;

        const localHadUnsynced =
          syncMeta.dirty ||
          hasMeaningfulPersonalProgress(currentLocalVocab) ||
          hasMeaningfulSentenceProgress(currentLocalSentence) ||
          hasMeaningfulPracticeStudioProgress(currentLocalStudio);

        if (localHadUnsynced) {
          const pushRes = await upsertUserCloudProgress(
            uid,
            {
              vocabProgress: mergedVocab,
              sentenceProgress: mergedSentence,
              practiceStudioProgress: mergedStudio,
            },
            {
              expectedServerUpdatedAt: cloudRes.data.updatedAt,
              mergeWithCloud: (cloudSnapshot, localPayload) => ({
                vocabProgress: mergePersonalProgress(
                  cloudSnapshot.vocabProgress,
                  localPayload.vocabProgress
                ),
                sentenceProgress: mergeSentenceProgress(
                  cloudSnapshot.sentenceProgress,
                  localPayload.sentenceProgress
                ),
                practiceStudioProgress: mergePracticeStudioProgress(
                  cloudSnapshot.practiceStudioProgress,
                  localPayload.practiceStudioProgress
                ),
              }),
            }
          );
          if (currentUserIdRef.current !== uid) return;
          if (pushRes.mergedPayload) {
            savePersonalProgress(pushRes.mergedPayload.vocabProgress, uid);
            saveSentenceProgress(pushRes.mergedPayload.sentenceProgress, uid);
            savePracticeStudioProgress(pushRes.mergedPayload.practiceStudioProgress, uid);
            latestProgressRef.current = {
              personal: pushRes.mergedPayload.vocabProgress,
              sentence: pushRes.mergedPayload.sentenceProgress,
              studio: pushRes.mergedPayload.practiceStudioProgress,
            };
            setPersonalProgress(pushRes.mergedPayload.vocabProgress);
            setSentenceProgress(pushRes.mergedPayload.sentenceProgress);
            setPracticeStudioProgress(pushRes.mergedPayload.practiceStudioProgress);
          }
          if (pushRes.ok) {
            pendingCloudSyncRef.current = false;
            lastSyncedServerUpdatedAtRef.current =
              pushRes.updatedAt ?? cloudRes.data.updatedAt ?? new Date().toISOString();
            markCloudProgressSynced(uid, lastSyncedServerUpdatedAtRef.current);
            setCloudProgressState({
              status: 'hydrated',
              syncing: false,
              error: null,
              lastSyncedAt: new Date().toISOString(),
            });
          } else if (pushRes.missingTable) {
            pendingCloudSyncRef.current = false;
            setCloudProgressState({
              status: 'missing_table',
              syncing: false,
              error: pushRes.error || null,
              lastSyncedAt: syncMeta.lastSyncedAt,
            });
          } else {
            pendingCloudSyncRef.current = true;
            setCloudProgressState({
              status: 'hydrated',
              syncing: false,
              error: pushRes.error || 'Could not save latest progress to cloud.',
              lastSyncedAt: syncMeta.lastSyncedAt,
            });
          }
        } else {
          pendingCloudSyncRef.current = false;
          markCloudProgressSynced(uid, cloudRes.data.updatedAt);
          setCloudProgressState({
            status: 'hydrated',
            syncing: false,
            error: null,
            lastSyncedAt: new Date().toISOString(),
          });
        }
      } else if (cloudRes.status === 'empty') {
        hydratedCloudUserIdRef.current = uid;
        lastSyncedServerUpdatedAtRef.current = null;
        const localHadData =
          syncMeta.dirty ||
          hasMeaningfulPersonalProgress(currentLocalVocab) ||
          hasMeaningfulSentenceProgress(currentLocalSentence) ||
          hasMeaningfulPracticeStudioProgress(currentLocalStudio);

        if (localHadData) {
          const pushRes = await upsertUserCloudProgress(
            uid,
            {
              vocabProgress: currentLocalVocab,
              sentenceProgress: currentLocalSentence,
              practiceStudioProgress: currentLocalStudio,
            },
            {
              expectedServerUpdatedAt: null,
              mergeWithCloud: (cloudSnapshot, localPayload) => ({
                vocabProgress: mergePersonalProgress(
                  cloudSnapshot.vocabProgress,
                  localPayload.vocabProgress
                ),
                sentenceProgress: mergeSentenceProgress(
                  cloudSnapshot.sentenceProgress,
                  localPayload.sentenceProgress
                ),
                practiceStudioProgress: mergePracticeStudioProgress(
                  cloudSnapshot.practiceStudioProgress,
                  localPayload.practiceStudioProgress
                ),
              }),
            }
          );
          if (currentUserIdRef.current !== uid) return;
          if (pushRes.mergedPayload) {
            savePersonalProgress(pushRes.mergedPayload.vocabProgress, uid);
            saveSentenceProgress(pushRes.mergedPayload.sentenceProgress, uid);
            savePracticeStudioProgress(pushRes.mergedPayload.practiceStudioProgress, uid);
            latestProgressRef.current = {
              personal: pushRes.mergedPayload.vocabProgress,
              sentence: pushRes.mergedPayload.sentenceProgress,
              studio: pushRes.mergedPayload.practiceStudioProgress,
            };
            setPersonalProgress(pushRes.mergedPayload.vocabProgress);
            setSentenceProgress(pushRes.mergedPayload.sentenceProgress);
            setPracticeStudioProgress(pushRes.mergedPayload.practiceStudioProgress);
          }
          if (pushRes.ok) {
            pendingCloudSyncRef.current = false;
            lastSyncedServerUpdatedAtRef.current = pushRes.updatedAt ?? new Date().toISOString();
            markCloudProgressSynced(uid, lastSyncedServerUpdatedAtRef.current);
            setCloudProgressState({
              status: 'hydrated',
              syncing: false,
              error: null,
              lastSyncedAt: new Date().toISOString(),
            });
          } else if (pushRes.missingTable) {
            pendingCloudSyncRef.current = false;
            setCloudProgressState({
              status: 'missing_table',
              syncing: false,
              error: pushRes.error || null,
              lastSyncedAt: syncMeta.lastSyncedAt,
            });
          } else {
            pendingCloudSyncRef.current = true;
            setCloudProgressState({
              status: 'hydrated',
              syncing: false,
              error: pushRes.error || 'Could not save initial progress to cloud.',
              lastSyncedAt: syncMeta.lastSyncedAt,
            });
          }
        } else {
          pendingCloudSyncRef.current = false;
          markCloudProgressSynced(uid, null);
          setCloudProgressState({
            status: 'hydrated',
            syncing: false,
            error: null,
            lastSyncedAt: new Date().toISOString(),
          });
        }
      } else if (cloudRes.status === 'missing_table') {
        hydratedCloudUserIdRef.current = uid;
        pendingCloudSyncRef.current = false;
        setCloudProgressState({
          status: 'missing_table',
          syncing: false,
          error: cloudRes.error,
          lastSyncedAt: syncMeta.lastSyncedAt,
        });
      } else {
        // CRITICAL: Never mark hydrated on error; prevents overwriting real Supabase progress with incomplete local state!
        hydratedCloudUserIdRef.current = null;
        pendingCloudSyncRef.current = syncMeta.dirty;
        setCloudProgressState((prev) => ({
          status: 'error',
          syncing: false,
          error: cloudRes.error || 'Could not restore progress from Supabase.',
          lastSyncedAt: prev.lastSyncedAt ?? syncMeta.lastSyncedAt,
        }));
      }
    })();

    inFlightCloudHydrationRef.current = task;
    try {
      await task;
    } finally {
      if (inFlightCloudHydrationRef.current === task) {
        inFlightCloudHydrationRef.current = null;
      }
    }
  }, []);

  const flushCloudProgressNow = useCallback(
    async (targetUserId: string | null, options?: { keepalive?: boolean }): Promise<boolean> => {
      if (!isSupabaseConfigured || !targetUserId) return false;
      if (cloudSyncDebounceRef.current !== null) {
        window.clearTimeout(cloudSyncDebounceRef.current);
        cloudSyncDebounceRef.current = null;
      }

      // If cloud has not hydrated yet, NEVER overwrite server data directly; re-hydrate & merge instead
      if (hydratedCloudUserIdRef.current !== targetUserId) {
        if (options?.keepalive) {
          // Local copy is already persisted synchronously; wait until next session/online to safely merge-and-sync
          return false;
        }
        await hydrateAndSyncUserProgress(targetUserId);
        return hydratedCloudUserIdRef.current === targetUserId && !pendingCloudSyncRef.current;
      }

      if (options?.keepalive) {
        flushUserCloudProgressKeepalive(
          targetUserId,
          {
            vocabProgress: latestProgressRef.current.personal,
            sentenceProgress: latestProgressRef.current.sentence,
            practiceStudioProgress: latestProgressRef.current.studio,
          },
          latestAccessTokenRef.current
        );
      }

      if (inFlightCloudFlushRef.current) {
        queuedCloudFlushRef.current = true;
        return inFlightCloudFlushRef.current;
      }

      const runFlush = async (): Promise<boolean> => {
        setCloudProgressState((prev) => ({ ...prev, syncing: true }));
        let succeeded = false;

        do {
          queuedCloudFlushRef.current = false;
          if (currentUserIdRef.current !== targetUserId) break;

          const snapshot = latestProgressRef.current;
          const res = await upsertUserCloudProgress(
            targetUserId,
            {
              vocabProgress: snapshot.personal,
              sentenceProgress: snapshot.sentence,
              practiceStudioProgress: snapshot.studio,
            },
            {
              expectedServerUpdatedAt: lastSyncedServerUpdatedAtRef.current,
              mergeWithCloud: (cloudSnapshot, localPayload) => ({
                vocabProgress: mergePersonalProgress(
                  cloudSnapshot.vocabProgress,
                  localPayload.vocabProgress
                ),
                sentenceProgress: mergeSentenceProgress(
                  cloudSnapshot.sentenceProgress,
                  localPayload.sentenceProgress
                ),
                practiceStudioProgress: mergePracticeStudioProgress(
                  cloudSnapshot.practiceStudioProgress,
                  localPayload.practiceStudioProgress
                ),
              }),
            }
          );

          if (currentUserIdRef.current !== targetUserId) break;

          if (res.mergedPayload) {
            savePersonalProgress(res.mergedPayload.vocabProgress, targetUserId);
            saveSentenceProgress(res.mergedPayload.sentenceProgress, targetUserId);
            savePracticeStudioProgress(res.mergedPayload.practiceStudioProgress, targetUserId);
            latestProgressRef.current = {
              personal: res.mergedPayload.vocabProgress,
              sentence: res.mergedPayload.sentenceProgress,
              studio: res.mergedPayload.practiceStudioProgress,
            };
            setPersonalProgress(res.mergedPayload.vocabProgress);
            setSentenceProgress(res.mergedPayload.sentenceProgress);
            setPracticeStudioProgress(res.mergedPayload.practiceStudioProgress);
          }

          if (res.ok) {
            pendingCloudSyncRef.current = queuedCloudFlushRef.current;
            lastSyncedServerUpdatedAtRef.current = res.updatedAt ?? new Date().toISOString();
            if (!queuedCloudFlushRef.current) {
              markCloudProgressSynced(targetUserId, lastSyncedServerUpdatedAtRef.current);
            }
            setCloudProgressState({
              status: 'hydrated',
              syncing: queuedCloudFlushRef.current,
              error: null,
              lastSyncedAt: new Date().toISOString(),
            });
            succeeded = true;
          } else if (res.missingTable) {
            pendingCloudSyncRef.current = false;
            queuedCloudFlushRef.current = false;
            setCloudProgressState((prev) => ({
              ...prev,
              status: 'missing_table',
              syncing: false,
              error: res.error || null,
            }));
            succeeded = false;
          } else {
            pendingCloudSyncRef.current = true;
            queuedCloudFlushRef.current = false;
            setCloudProgressState((prev) => ({
              ...prev,
              syncing: false,
              error: res.error || 'Could not sync progress to cloud.',
            }));
            succeeded = false;
          }
        } while (queuedCloudFlushRef.current);

        return succeeded;
      };

      const task = runFlush();
      inFlightCloudFlushRef.current = task;
      try {
        return await task;
      } finally {
        if (inFlightCloudFlushRef.current === task) {
          inFlightCloudFlushRef.current = null;
        }
      }
    },
    [hydrateAndSyncUserProgress]
  );

  const commitPersonalProgress = useCallback(
    (
      updater: (prev: PersonalProgressStore) => PersonalProgressStore,
      options?: { immediateFlush?: boolean; skipDirtyMark?: boolean }
    ) => {
      const uid = currentUserIdRef.current;
      const nowIso = new Date().toISOString();
      const base = latestProgressRef.current.personal;
      const computed = updater(base);
      const next: PersonalProgressStore = { ...computed, updatedAt: nowIso };
      latestProgressRef.current = { ...latestProgressRef.current, personal: next };
      savePersonalProgress(next, isSupabaseConfigured ? uid : undefined);

      if (isSupabaseConfigured && uid && !options?.skipDirtyMark) {
        pendingCloudSyncRef.current = true;
        markCloudProgressDirty(uid, nowIso);
      }

      setPersonalProgress(next);

      if (isSupabaseConfigured && uid && options?.immediateFlush) {
        void flushCloudProgressNow(uid);
      }
    },
    [flushCloudProgressNow]
  );

  const commitSentenceProgress = useCallback(
    (
      updater: (prev: SentenceStructureProgressStore) => SentenceStructureProgressStore,
      options?: { immediateFlush?: boolean }
    ) => {
      const uid = currentUserIdRef.current;
      const nowIso = new Date().toISOString();
      const base = latestProgressRef.current.sentence;
      const next = updater(base);
      latestProgressRef.current = { ...latestProgressRef.current, sentence: next };
      saveSentenceProgress(next, isSupabaseConfigured ? uid : undefined);

      if (isSupabaseConfigured && uid) {
        pendingCloudSyncRef.current = true;
        markCloudProgressDirty(uid, nowIso);
      }

      setSentenceProgress(next);

      if (isSupabaseConfigured && uid && options?.immediateFlush) {
        void flushCloudProgressNow(uid);
      }
    },
    [flushCloudProgressNow]
  );

  const commitPracticeStudioProgress = useCallback(
    (
      updater: (prev: PracticeStudioProgressStore) => PracticeStudioProgressStore,
      options?: { immediateFlush?: boolean }
    ) => {
      const uid = currentUserIdRef.current;
      const nowIso = new Date().toISOString();
      const base = latestProgressRef.current.studio;
      const next = updater(base);
      latestProgressRef.current = { ...latestProgressRef.current, studio: next };
      savePracticeStudioProgress(next, isSupabaseConfigured ? uid : undefined);

      if (isSupabaseConfigured && uid) {
        pendingCloudSyncRef.current = true;
        markCloudProgressDirty(uid, nowIso);
      }

      setPracticeStudioProgress(next);

      if (isSupabaseConfigured && uid && options?.immediateFlush) {
        void flushCloudProgressNow(uid);
      }
    },
    [flushCloudProgressNow]
  );

  const resetInMemoryProgressState = useCallback(() => {
    hydratedCloudUserIdRef.current = null;
    lastSyncedServerUpdatedAtRef.current = null;
    pendingCloudSyncRef.current = false;
    queuedCloudFlushRef.current = false;
    if (cloudSyncDebounceRef.current !== null) {
      window.clearTimeout(cloudSyncDebounceRef.current);
      cloudSyncDebounceRef.current = null;
    }
    const defaultPersonal = createDefaultPersonalProgress();
    const defaultSentence = createEmptySentenceProgressStore();
    const defaultStudio = createEmptyPracticeStudioProgress();
    latestProgressRef.current = {
      personal: defaultPersonal,
      sentence: defaultSentence,
      studio: defaultStudio,
    };
    setPersonalProgress(defaultPersonal);
    setSentenceProgress(defaultSentence);
    setPracticeStudioProgress(defaultStudio);
    setCloudProgressState({
      status: 'idle',
      syncing: false,
      error: null,
      lastSyncedAt: null,
    });
  }, []);

  const forceExpireRegularSession = useCallback(async () => {
    if (expiringSessionRef.current) return;
    expiringSessionRef.current = true;
    try {
      const uid = currentUserIdRef.current;
      if (uid) {
        await flushCloudProgressNow(uid).catch(() => undefined);
      }
      await logoutCurrentUser().catch(() => {
        clearSessionStartMetadata();
      });
      currentUserIdRef.current = null;
      latestAccessTokenRef.current = null;
      sessionExpiresAtRef.current = null;
      resetInMemoryProgressState();
      setAdminAuth({
        configured: isSupabaseConfigured,
        loading: false,
        userId: null,
        email: null,
        isAdmin: false,
        emailVerified: false,
        createdAt: null,
        lastSignInAt: null,
        error: null,
      });
      setPasswordRecoverySession(false);
      setIntendedDestination(null);
      clearIntendedDestination();
      setAuthBanner({ type: 'info', message: SESSION_EXPIRED_MESSAGE });
      setCurrentPage('login');
      setPendingLessonTarget(null);
      syncLocationHash('login');
      showToast('warning', SESSION_EXPIRED_MESSAGE);
    } finally {
      expiringSessionRef.current = false;
    }
  }, [flushCloudProgressNow, resetInMemoryProgressState, showToast, syncLocationHash]);

  const checkRegularSessionLifetimeSync = useCallback(async (): Promise<boolean> => {
    if (!isSupabaseConfigured || !adminAuth.userId || adminAuth.isAdmin) {
      return true;
    }

    if (sessionExpiresAtRef.current !== null && Date.now() >= sessionExpiresAtRef.current) {
      await forceExpireRegularSession();
      return false;
    }

    if (supabase) {
      try {
        const { data } = await supabase.auth.getSession();
        const session = data.session;
        if (session?.user?.id === adminAuth.userId) {
          const check = await validateActiveSessionLifetime({
            userId: adminAuth.userId,
            accessToken: session.access_token,
            lastSignInAt: session.user.last_sign_in_at ?? adminAuth.lastSignInAt,
          });
          if (!check.valid && check.expired) {
            await forceExpireRegularSession();
            return false;
          }
          if (check.expiresAtMs) {
            sessionExpiresAtRef.current = check.expiresAtMs;
          }
        }
      } catch {
        // Keep local check if network is temporarily unreachable
      }
    }

    return true;
  }, [
    adminAuth.isAdmin,
    adminAuth.lastSignInAt,
    adminAuth.userId,
    forceExpireRegularSession,
  ]);

  // Initial Supabase load, Gmail Callback Resolution, & Race-Safe Auth Listener
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;

    let mounted = true;
    void refreshFromSupabase(true);
    void refreshSentenceModule();

    const callbackInfo =
      typeof window !== 'undefined'
        ? inspectAuthCallbackFromLocation(
            window.location.pathname,
            window.location.search,
            window.location.hash
          )
        : null;

    const completeVerifiedCallbackRedirect = (
      nextAuth: AdminAuthState,
      providerName?: string | null
    ) => {
      if (!mounted || callbackHandledRef.current || !nextAuth.userId) return;
      callbackHandledRef.current = true;
      setCallbackError(null);
      setPasswordRecoverySession(false);

      const dest = resolvePostLoginDestination(loadIntendedDestination(), nextAuth.isAdmin);
      setIntendedDestination(null);
      clearIntendedDestination();

      setPendingLessonTarget(dest.lessonTarget ?? null);
      setCurrentPage(dest.page);
      syncLocationHash(dest.page, dest.lessonTarget);
      const isGoogle =
        providerName === 'google' || Boolean(callbackInfo?.isOAuthCallback && !callbackInfo?.tokenHash);
      showToast(
        'success',
        isGoogle
          ? 'Signed in with Google! Welcome to Saiful’s Vocab.'
          : 'Email verified successfully! Welcome to Saiful’s Vocab.'
      );
    };

    const resolveAuthAndEnforce = async (event?: string, freshSignIn = false) => {
      const seq = ++authSeqRef.current;
      const auth = await verifyAdminSession();
      if (!mounted || seq !== authSeqRef.current) return;

      let activeProvider: string | null = null;

      if (auth.userId) {
        currentUserIdRef.current = auth.userId;

        const { data: sessData } = await supabase!.auth.getSession().catch(() => ({
          data: { session: null },
        }));
        if (!mounted || seq !== authSeqRef.current) return;

        const activeSession = sessData.session;
        latestAccessTokenRef.current = activeSession?.access_token ?? null;
        activeProvider =
          typeof activeSession?.user?.app_metadata?.provider === 'string'
            ? activeSession.user.app_metadata.provider
            : null;

        // If inside the Google OAuth popup window, hand session back to opener and close cleanly
        if (
          isOAuthPopupWindow() &&
          (callbackInfo?.isCallbackRoute || callbackInfo?.hasAuthParams) &&
          activeSession?.access_token &&
          activeSession?.refresh_token
        ) {
          callbackHandledRef.current = true;
          setAdminAuth(auth);
          notifyOpenerOfOAuthResult({
            type: 'VOCABO_OAUTH_CALLBACK_RESULT',
            ok: true,
            accessToken: activeSession.access_token,
            refreshToken: activeSession.refresh_token,
            userId: auth.userId,
            email: auth.email ?? activeSession.user?.email,
          });
          window.setTimeout(() => {
            if (mounted) {
              setOAuthPopupCompleted(true);
            }
          }, 450);
          return;
        }

        if (!auth.isAdmin) {
          if (freshSignIn && activeSession?.user?.id === auth.userId) {
            recordOAuthSessionStart({
              userId: auth.userId,
              sessionId: extractSessionIdFromJwt(activeSession.access_token),
            });
          }

          const check = await validateActiveSessionLifetime({
            userId: auth.userId,
            accessToken: activeSession?.access_token,
            lastSignInAt: activeSession?.user?.last_sign_in_at ?? auth.lastSignInAt,
          });
          if (!mounted || seq !== authSeqRef.current) return;

          if (!check.valid && check.expired) {
            await forceExpireRegularSession();
            return;
          }
          sessionExpiresAtRef.current = check.expiresAtMs ?? null;
        } else {
          sessionExpiresAtRef.current = null;
        }
      } else {
        currentUserIdRef.current = null;
        latestAccessTokenRef.current = null;
        sessionExpiresAtRef.current = null;
      }

      setAdminAuth(auth);

      if (
        auth.userId &&
        event !== 'PASSWORD_RECOVERY' &&
        (callbackModeRef.current || callbackInfo?.isSignupConfirmation || callbackInfo?.isCallbackRoute)
      ) {
        callbackModeRef.current = false;
        completeVerifiedCallbackRedirect(auth, activeProvider);
      }
    };

    // Handle explicit URL callback errors or token_hash OTP verification immediately
    if (callbackInfo && (callbackInfo.errorCode || callbackInfo.errorDescription)) {
      callbackHandledRef.current = true;
      callbackModeRef.current = false;
      const msg = formatAuthCallbackErrorMessage(
        callbackInfo.errorCode,
        callbackInfo.errorDescription
      );
      if (isOAuthPopupWindow()) {
        const lowerErr = `${callbackInfo.errorCode ?? ''} ${callbackInfo.errorDescription ?? ''}`.toLowerCase();
        notifyOpenerOfOAuthResult({
          type: 'VOCABO_OAUTH_CALLBACK_RESULT',
          ok: false,
          cancelled:
            lowerErr.includes('access_denied') ||
            lowerErr.includes('cancelled') ||
            lowerErr.includes('canceled'),
          error: msg,
        });
      }
      setCallbackError(msg);
      setAuthBanner({ type: 'error', message: msg });
      setCurrentPage('login');
      syncLocationHash('login');
      void resolveAuthAndEnforce('INITIAL_SESSION', false);
    } else if (callbackInfo?.tokenHash) {
      void verifyOtpCallbackIfPresent(callbackInfo.tokenHash, callbackInfo.tokenType).then(
        (res) => {
          if (!mounted) return;
          if (!res.ok) {
            callbackHandledRef.current = true;
            callbackModeRef.current = false;
            const errMsg = res.error || 'Email verification failed.';
            setCallbackError(errMsg);
            setAuthBanner({ type: 'error', message: errMsg });
            setCurrentPage('login');
            syncLocationHash('login');
            void resolveAuthAndEnforce('INITIAL_SESSION', false);
          } else {
            void resolveAuthAndEnforce('SIGNED_IN', true);
          }
        }
      );
    } else {
      void resolveAuthAndEnforce(
        'INITIAL_SESSION',
        Boolean(callbackInfo && !callbackInfo.isRecovery && (callbackInfo.isCallbackRoute || callbackInfo.hasAuthParams))
      );
    }

    // Safety fallback if user opens /auth/callback without valid tokens or verification stalls
    let callbackFallbackTimer: number | null = null;
    if (callbackInfo && (callbackInfo.isCallbackRoute || callbackInfo.hasAuthParams) && !callbackInfo.isRecovery && !callbackInfo.errorCode && !callbackInfo.errorDescription) {
      callbackFallbackTimer = window.setTimeout(() => {
        if (!mounted || callbackHandledRef.current || currentUserIdRef.current) return;
        callbackModeRef.current = false;
        const msg =
          'We could not complete automatic authentication from this link. Please sign in again.';
        if (isOAuthPopupWindow()) {
          notifyOpenerOfOAuthResult({
            type: 'VOCABO_OAUTH_CALLBACK_RESULT',
            ok: false,
            error: msg,
          });
        }
        setCallbackError(msg);
        setAuthBanner({ type: 'error', message: msg });
        setCurrentPage('login');
        syncLocationHash('login');
      }, 6500);
    }

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user?.id && session.access_token) {
        latestAccessTokenRef.current = session.access_token;
      } else if (event === 'SIGNED_OUT') {
        latestAccessTokenRef.current = null;
      }
      if (mounted) {
        if (event === 'PASSWORD_RECOVERY') {
          setPasswordRecoverySession(true);
          setCurrentPage('reset-password');
        } else if (event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
          setPasswordRecoverySession(false);
        }
      }
      void resolveAuthAndEnforce(event, event === 'SIGNED_IN' && Boolean(callbackModeRef.current));
    });

    return () => {
      mounted = false;
      if (callbackFallbackTimer !== null) {
        window.clearTimeout(callbackFallbackTimer);
      }
      subscription.subscription.unsubscribe();
    };
  }, [
    forceExpireRegularSession,
    refreshFromSupabase,
    refreshSentenceModule,
    showToast,
    syncLocationHash,
  ]);

  // Continuous 30-day session enforcement for active regular users (timer + focus/visibility)
  useEffect(() => {
    if (!isSupabaseConfigured || !adminAuth.userId || adminAuth.isAdmin) return;

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void checkRegularSessionLifetimeSync();
    };

    const intervalId = window.setInterval(() => {
      void checkRegularSessionLifetimeSync();
    }, 60_000);

    const handleApiSessionExpired = () => {
      void forceExpireRegularSession();
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener(SESSION_EXPIRED_EVENT, handleApiSessionExpired);

    let exactTimerId: number | null = null;
    if (sessionExpiresAtRef.current !== null) {
      const remaining = sessionExpiresAtRef.current - Date.now();
      if (remaining <= 0) {
        void forceExpireRegularSession();
      } else if (remaining < 24 * 60 * 60 * 1000) {
        exactTimerId = window.setTimeout(() => {
          void forceExpireRegularSession();
        }, remaining + 50);
      }
    }

    return () => {
      window.clearInterval(intervalId);
      if (exactTimerId !== null) window.clearTimeout(exactTimerId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleApiSessionExpired);
    };
  }, [
    adminAuth.isAdmin,
    adminAuth.userId,
    checkRegularSessionLifetimeSync,
    forceExpireRegularSession,
  ]);

  // Hydrate user-scoped local + cloud learning progress safely without ever overwriting cloud data
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const uid = adminAuth.userId;
    if (!uid) {
      resetInMemoryProgressState();
      return;
    }

    currentUserIdRef.current = uid;
    hydratedCloudUserIdRef.current = null;

    const scopedVocab = loadPersonalProgress(uid);
    const scopedSentence = loadSentenceProgress(uid);
    const scopedStudio = loadPracticeStudioProgress(uid);
    const syncMeta = loadCloudSyncMeta(uid);

    latestProgressRef.current = {
      personal: scopedVocab,
      sentence: scopedSentence,
      studio: scopedStudio,
    };
    lastSyncedServerUpdatedAtRef.current = syncMeta.lastSyncedServerUpdatedAt;
    pendingCloudSyncRef.current = syncMeta.dirty;

    setPersonalProgress(scopedVocab);
    setSentenceProgress(scopedSentence);
    setPracticeStudioProgress(scopedStudio);

    if (supabase) {
      void supabase.auth
        .getSession()
        .then(({ data }) => {
          if (currentUserIdRef.current === uid) {
            latestAccessTokenRef.current = data.session?.access_token ?? null;
          }
        })
        .catch(() => undefined);
    }

    void hydrateAndSyncUserProgress(uid);
  }, [adminAuth.userId, hydrateAndSyncUserProgress, resetInMemoryProgressState]);

  // Fast debounced cloud sync whenever hydrated user progress changes + keepalive flush on pagehide/online recovery
  useEffect(() => {
    if (!isSupabaseConfigured || !adminAuth.userId) return;
    const uid = adminAuth.userId;
    if (hydratedCloudUserIdRef.current !== uid) return;
    if (!pendingCloudSyncRef.current) return;

    if (cloudSyncDebounceRef.current !== null) {
      window.clearTimeout(cloudSyncDebounceRef.current);
    }
    cloudSyncDebounceRef.current = window.setTimeout(() => {
      cloudSyncDebounceRef.current = null;
      void flushCloudProgressNow(uid);
    }, 250);

    return () => {
      if (cloudSyncDebounceRef.current !== null) {
        window.clearTimeout(cloudSyncDebounceRef.current);
        cloudSyncDebounceRef.current = null;
      }
    };
  }, [
    adminAuth.userId,
    flushCloudProgressNow,
    personalProgress,
    practiceStudioProgress,
    sentenceProgress,
  ]);

  useEffect(() => {
    if (!isSupabaseConfigured || !adminAuth.userId) return;
    const uid = adminAuth.userId;

    const handleVisibilityHide = () => {
      if (document.visibilityState === 'hidden' && pendingCloudSyncRef.current) {
        void flushCloudProgressNow(uid, { keepalive: true });
      }
    };
    const handlePageHide = () => {
      if (pendingCloudSyncRef.current) {
        void flushCloudProgressNow(uid, { keepalive: true });
      }
    };
    const handleOnline = () => {
      if (hydratedCloudUserIdRef.current !== uid) {
        void hydrateAndSyncUserProgress(uid);
      } else if (pendingCloudSyncRef.current) {
        void flushCloudProgressNow(uid);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityHide);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityHide);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
    };
  }, [adminAuth.userId, flushCloudProgressNow, hydrateAndSyncUserProgress]);

  // Resolve pending lesson route on initial load / browser refresh
  useEffect(() => {
    if (currentPage !== 'lesson-detail') return;
    if (activeLessonId && effectiveLessons.some((l) => l.id === activeLessonId)) {
      return;
    }
    if (pendingLessonTarget && effectiveLessons.length > 0) {
      const matched =
        effectiveLessons.find((l) => l.lessonCode === pendingLessonTarget) ??
        effectiveLessons.find((l) => l.id === pendingLessonTarget);
      if (matched) {
        setActiveLessonId(matched.id);
        setPendingLessonTarget(null);
        return;
      }
    }
    if (!supabaseLoading && effectiveLessons.length > 0 && !activeLessonId) {
      setPendingLessonTarget(null);
      setCurrentPage('parts-lessons');
      syncLocationHash('parts-lessons');
    }
  }, [activeLessonId, currentPage, effectiveLessons, pendingLessonTarget, supabaseLoading, syncLocationHash]);

  // Listen for browser back/forward navigation
  useEffect(() => {
    const handleHashChange = () => {
      const parsed = parseRouteFromLocation();
      setCurrentPage(parsed.page);
      if (parsed.page === 'lesson-detail' && parsed.lessonTarget) {
        setPendingLessonTarget(parsed.lessonTarget);
      } else {
        setPendingLessonTarget(null);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Centralized Route Access Decision (prevents protected UI from ever flashing before auth completes)
  const routeAccess = useMemo(
    () =>
      resolveRouteAccess({
        page: currentPage,
        lessonTarget: pendingLessonTarget,
        authLoading: adminAuth.loading,
        isAuthenticated: Boolean(adminAuth.userId),
        isAdmin: adminAuth.isAdmin,
        passwordRecoverySession,
        intendedDestination: intendedDestination ?? loadIntendedDestination(),
      }),
    [
      currentPage,
      pendingLessonTarget,
      adminAuth.loading,
      adminAuth.userId,
      adminAuth.isAdmin,
      passwordRecoverySession,
      intendedDestination,
    ]
  );

  // Centralized Global Route Guard Effect
  useEffect(() => {
    if (routeAccess.decision !== 'redirect') return;

    if (routeAccess.rememberIntendedTarget) {
      const nextIntended: IntendedDestination = {
        page: currentPage,
        ...(currentPage === 'lesson-detail' && pendingLessonTarget
          ? { lessonTarget: pendingLessonTarget }
          : {}),
      };
      setIntendedDestination(nextIntended);
      saveIntendedDestination(nextIntended);
    }

    if (routeAccess.reason === 'already_authenticated') {
      setIntendedDestination(null);
      clearIntendedDestination();
    }

    if (routeAccess.reason === 'admin_required') {
      showToast('error', 'Access denied: Administrator privileges are required.');
    }

    if (routeAccess.targetPage === 'lesson-detail' && routeAccess.targetLesson) {
      const matched =
        effectiveLessons.find((l) => l.lessonCode === routeAccess.targetLesson) ??
        effectiveLessons.find((l) => l.id === routeAccess.targetLesson);
      if (matched) {
        setActiveLessonId(matched.id);
        setPendingLessonTarget(null);
      } else {
        setPendingLessonTarget(routeAccess.targetLesson);
      }
    } else {
      setPendingLessonTarget(null);
    }

    setCurrentPage(routeAccess.targetPage);
    syncLocationHash(routeAccess.targetPage, routeAccess.targetLesson);
  }, [
    routeAccess,
    currentPage,
    effectiveLessons,
    pendingLessonTarget,
    showToast,
    syncLocationHash,
  ]);

  const handleCopy = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast('success', `${label} copied to clipboard.`);
      } catch {
        showToast('error', 'Unable to copy to clipboard.');
      }
    },
    [showToast]
  );

  const navigate = useCallback(
    (page: AppPage) => {
      if (
        (page === 'login' || page === 'register') &&
        currentPage !== 'login' &&
        currentPage !== 'register' &&
        currentPage !== 'auth-callback'
      ) {
        setIntendedDestination(null);
        clearIntendedDestination();
      }

      if (!isPublicRoute(page)) {
        if (
          adminAuth.userId &&
          !adminAuth.isAdmin &&
          sessionExpiresAtRef.current !== null &&
          Date.now() >= sessionExpiresAtRef.current
        ) {
          void forceExpireRegularSession();
          return;
        }
        if (!adminAuth.userId) {
          const nextIntended: IntendedDestination = { page };
          setIntendedDestination(nextIntended);
          saveIntendedDestination(nextIntended);
          setCurrentPage('login');
          setPendingLessonTarget(null);
          syncLocationHash('login');
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        if (isAdminOnlyRoute(page) && !adminAuth.isAdmin) {
          showToast('error', 'Access denied: Administrator privileges are required.');
          return;
        }
        if (adminAuth.userId && !adminAuth.isAdmin) {
          void checkRegularSessionLifetimeSync();
        }
      }

      setCurrentPage(page);
      setPendingLessonTarget(null);
      syncLocationHash(page);
      if (page !== 'reading') {
        setReadingFocusMode(false);
      }
      if (page !== 'revision') {
        setRevisionFilterFavorites(false);
      }
      if (page !== 'add-lesson') {
        setPreferredPartNumber(undefined);
      }
      if (page !== 'admin') {
        setAdminInitialTab(undefined);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [
      adminAuth.isAdmin,
      adminAuth.userId,
      checkRegularSessionLifetimeSync,
      currentPage,
      forceExpireRegularSession,
      showToast,
      syncLocationHash,
    ]
  );

  const openAdminSentenceStructures = useCallback(() => {
    if (!adminAuth.userId) {
      const nextIntended: IntendedDestination = { page: 'admin' };
      setIntendedDestination(nextIntended);
      saveIntendedDestination(nextIntended);
      setCurrentPage('login');
      setPendingLessonTarget(null);
      syncLocationHash('login');
      return;
    }
    if (!adminAuth.isAdmin) {
      showToast('error', 'Access denied: Administrator privileges are required.');
      return;
    }
    setAdminInitialTab('sentence-structures');
    setCurrentPage('admin');
    setPendingLessonTarget(null);
    syncLocationHash('admin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [adminAuth.isAdmin, adminAuth.userId, showToast, syncLocationHash]);

  const openLesson = useCallback(
    (lessonId: string) => {
      const targetLessonObj = isSupabaseConfigured
        ? sharedLessons.find((l) => l.id === lessonId)
        : localStore.lessons.find((l) => l.id === lessonId);
      const lessonSlug = targetLessonObj ? targetLessonObj.lessonCode || targetLessonObj.id : lessonId;

      if (
        adminAuth.userId &&
        !adminAuth.isAdmin &&
        sessionExpiresAtRef.current !== null &&
        Date.now() >= sessionExpiresAtRef.current
      ) {
        void forceExpireRegularSession();
        return;
      }

      if (!adminAuth.userId) {
        const nextIntended: IntendedDestination = {
          page: 'lesson-detail',
          lessonTarget: lessonSlug,
        };
        setIntendedDestination(nextIntended);
        saveIntendedDestination(nextIntended);
        setCurrentPage('login');
        setPendingLessonTarget(null);
        syncLocationHash('login');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (!adminAuth.isAdmin) {
        void checkRegularSessionLifetimeSync();
      }

      const now = new Date().toISOString();
      if (isSupabaseConfigured) {
        if (targetLessonObj) {
          commitPersonalProgress((prev) => {
            const nextMap = { ...prev.lessonProgressByKey };
            for (const key of getLessonProgressKeys(targetLessonObj)) {
              const existing = nextMap[key] ?? { completed: false };
              nextMap[key] = { ...existing, lastStudiedAt: now };
            }
            return { ...prev, lessonProgressByKey: nextMap };
          });
        }
      } else {
        setLocalStore((prev) => ({
          ...prev,
          lessons: prev.lessons.map((l) =>
            l.id === lessonId ? { ...l, lastStudiedAt: now } : l
          ),
        }));
      }
      setPendingLessonTarget(null);
      setActiveLessonId(lessonId);
      setReadingFocusMode(false);
      setCurrentPage('lesson-detail');
      syncLocationHash('lesson-detail', lessonSlug);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [
      adminAuth.isAdmin,
      adminAuth.userId,
      checkRegularSessionLifetimeSync,
      commitPersonalProgress,
      forceExpireRegularSession,
      localStore.lessons,
      sharedLessons,
      syncLocationHash,
    ]
  );

  const handleToggleTheme = useCallback(() => {
    if (isSupabaseConfigured) {
      commitPersonalProgress((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          theme: prev.settings.theme === 'dark' ? 'light' : 'dark',
        },
      }));
    } else {
      setLocalStore((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          theme: prev.settings.theme === 'dark' ? 'light' : 'dark',
        },
      }));
    }
  }, [commitPersonalProgress]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      if (isSupabaseConfigured) {
        commitPersonalProgress(
          (prev) => ({
            ...prev,
            settings: { ...prev.settings, ...patch },
          }),
          { immediateFlush: true }
        );
      } else {
        setLocalStore((prev) => ({
          ...prev,
          settings: { ...prev.settings, ...patch },
        }));
      }
      showToast('success', 'Settings updated.');
    },
    [commitPersonalProgress, showToast]
  );

  const handleAdminLogin = useCallback(
    async (email: string, password: string) => {
      if (currentUserIdRef.current) {
        await flushCloudProgressNow(currentUserIdRef.current).catch(() => undefined);
      }
      const nextAuth = await signInAdmin(email, password);
      currentUserIdRef.current = nextAuth.userId;
      sessionExpiresAtRef.current = null;
      setAuthBanner(null);
      setAdminAuth(nextAuth);
      setIntendedDestination(null);
      clearIntendedDestination();
      await refreshFromSupabase(true);
      setCurrentPage('admin');
      syncLocationHash('admin');
      showToast('success', `Signed in as Admin (${nextAuth.email}).`);
    },
    [flushCloudProgressNow, refreshFromSupabase, showToast, syncLocationHash]
  );

  const handleAdminSignOut = useCallback(async () => {
    try {
      await flushCloudProgressNow(currentUserIdRef.current).catch(() => undefined);
      await signOutAdmin().catch(() => undefined);
      showToast('info', 'Signed out from Admin session.');
    } finally {
      currentUserIdRef.current = null;
      latestAccessTokenRef.current = null;
      sessionExpiresAtRef.current = null;
      resetInMemoryProgressState();
      setAdminAuth({
        configured: isSupabaseConfigured,
        loading: false,
        userId: null,
        email: null,
        isAdmin: false,
        emailVerified: false,
        createdAt: null,
        lastSignInAt: null,
        error: null,
      });
      setPasswordRecoverySession(false);
      setIntendedDestination(null);
      clearIntendedDestination();
      if (!isPublicRoute(currentPage)) {
        setCurrentPage('landing');
        syncLocationHash('landing');
      }
    }
  }, [currentPage, flushCloudProgressNow, resetInMemoryProgressState, showToast, syncLocationHash]);

  const navigateToResolvedPostLogin = useCallback(
    (nextAuth: AdminAuthState) => {
      const dest = resolvePostLoginDestination(
        intendedDestination ?? loadIntendedDestination(),
        nextAuth.isAdmin
      );
      setIntendedDestination(null);
      clearIntendedDestination();

      if (dest.page === 'lesson-detail' && dest.lessonTarget) {
        const matched =
          effectiveLessons.find((l) => l.lessonCode === dest.lessonTarget) ??
          effectiveLessons.find((l) => l.id === dest.lessonTarget);
        if (matched) {
          setActiveLessonId(matched.id);
          setPendingLessonTarget(null);
        } else {
          setPendingLessonTarget(dest.lessonTarget);
        }
        setCurrentPage('lesson-detail');
        syncLocationHash('lesson-detail', dest.lessonTarget);
        return;
      }

      setPendingLessonTarget(null);
      setCurrentPage(dest.page);
      syncLocationHash(dest.page);
    },
    [effectiveLessons, intendedDestination, syncLocationHash]
  );

  const handleUserLoginSuccess = useCallback(async () => {
    const nextAuth = await verifyAdminSession();
    currentUserIdRef.current = nextAuth.userId;
    if (nextAuth.userId && !nextAuth.isAdmin) {
      const meta = readSessionStartMetadata();
      const startedAt =
        meta && meta.userId === nextAuth.userId ? meta.startedAtMs : Date.now();
      const check = evaluateSessionLifetime({ startedAtMs: startedAt });
      sessionExpiresAtRef.current = check.expiresAtMs;
    } else {
      sessionExpiresAtRef.current = null;
    }
    setAuthBanner(null);
    setAdminAuth(nextAuth);
    setPasswordRecoverySession(false);
    navigateToResolvedPostLogin(nextAuth);
    showToast(
      'success',
      nextAuth.email ? `Signed in as ${nextAuth.email}.` : 'Signed in successfully.'
    );
  }, [navigateToResolvedPostLogin, showToast]);

  const handleRegisterSignedIn = useCallback(async () => {
    const nextAuth = await verifyAdminSession();
    currentUserIdRef.current = nextAuth.userId;
    if (nextAuth.userId && !nextAuth.isAdmin) {
      const meta = readSessionStartMetadata();
      const startedAt =
        meta && meta.userId === nextAuth.userId ? meta.startedAtMs : Date.now();
      sessionExpiresAtRef.current = evaluateSessionLifetime({ startedAtMs: startedAt }).expiresAtMs;
    } else {
      sessionExpiresAtRef.current = null;
    }
    setAuthBanner(null);
    setAdminAuth(nextAuth);
    setPasswordRecoverySession(false);
    navigateToResolvedPostLogin(nextAuth);
    showToast('success', 'Account ready and signed in!');
  }, [navigateToResolvedPostLogin, showToast]);

  const handlePasswordUpdated = useCallback(async () => {
    await logoutCurrentUser().catch(() => undefined);
    currentUserIdRef.current = null;
    latestAccessTokenRef.current = null;
    sessionExpiresAtRef.current = null;
    resetInMemoryProgressState();
    setPasswordRecoverySession(false);
    setAdminAuth({
      configured: isSupabaseConfigured,
      loading: false,
      userId: null,
      email: null,
      isAdmin: false,
      emailVerified: false,
      createdAt: null,
      lastSignInAt: null,
      error: null,
    });
    setAuthBanner({
      type: 'success',
      message: 'Password updated successfully. Please sign in with your new password.',
    });
    showToast('success', 'Password updated successfully.');
  }, [resetInMemoryProgressState, showToast]);

  const handleUserSignOut = useCallback(async () => {
    try {
      await flushCloudProgressNow(currentUserIdRef.current).catch(() => undefined);
      await logoutCurrentUser().catch(() => undefined);
      showToast('info', 'Logged out successfully.');
    } finally {
      currentUserIdRef.current = null;
      latestAccessTokenRef.current = null;
      sessionExpiresAtRef.current = null;
      resetInMemoryProgressState();
      setAdminAuth({
        configured: isSupabaseConfigured,
        loading: false,
        userId: null,
        email: null,
        isAdmin: false,
        emailVerified: false,
        createdAt: null,
        lastSignInAt: null,
        error: null,
      });
      setPasswordRecoverySession(false);
      setAuthBanner(null);
      setIntendedDestination(null);
      clearIntendedDestination();
      setCurrentPage('landing');
      syncLocationHash('landing');
    }
  }, [flushCloudProgressNow, resetInMemoryProgressState, showToast, syncLocationHash]);

  const handleSaveLesson = useCallback(
    async (lesson: Lesson, isEdit: boolean) => {
      if (savingLesson) return;

      if (isSupabaseConfigured) {
        if (!adminAuth.isAdmin) {
          showToast('error', 'Admin login required to save lessons.');
          setAdminLoginOpen(true);
          return;
        }
        setSavingLesson(true);
        try {
          const saved = await saveLessonToSupabase(lesson, isEdit);
          await refreshFromSupabase(true);
          setActiveLessonId(saved.id);
          setPreferredPartNumber(undefined);
          setCurrentPage('lesson-detail');
          syncLocationHash('lesson-detail', saved.lessonCode || saved.id);
          showToast(
            'success',
            isEdit
              ? `Lesson ${saved.lessonCode} updated in Supabase.`
              : `Lesson ${saved.lessonCode} published to Part ${saved.partNumber}!`
          );
        } catch (err) {
          showToast('error', `Failed to save lesson: ${formatSupabaseError(err)}`);
        } finally {
          setSavingLesson(false);
        }
        return;
      }

      // Local-only mode fallback
      setLocalStore((prev) => {
        const nextLessons = isEdit
          ? prev.lessons.map((l) => (l.id === lesson.id ? lesson : l))
          : [...prev.lessons, lesson];
        return {
          ...prev,
          lessons: sortLessons(nextLessons),
        };
      });
      setActiveLessonId(lesson.id);
      setPreferredPartNumber(undefined);
      setCurrentPage('lesson-detail');
      syncLocationHash('lesson-detail', lesson.lessonCode || lesson.id);
      showToast(
        'success',
        isEdit
          ? `Lesson ${lesson.lessonCode} updated successfully.`
          : `Lesson ${lesson.lessonCode} saved to Part ${lesson.partNumber}!`
      );
    },
    [adminAuth.isAdmin, refreshFromSupabase, savingLesson, showToast, syncLocationHash]
  );

  const handleConfirmDeleteLesson = useCallback(async () => {
    if (!lessonToDelete) return;
    const deletedCode = lessonToDelete.lessonCode;
    const deletedId = lessonToDelete.id;

    if (isSupabaseConfigured) {
      if (!adminAuth.isAdmin) {
        showToast('error', 'Admin login required.');
        return;
      }
      try {
        await deleteLessonInSupabase(deletedId);
        await refreshFromSupabase(true);
        setLessonToDelete(null);
        if (activeLessonId === deletedId) {
          setActiveLessonId(null);
          setCurrentPage('parts-lessons');
          syncLocationHash('parts-lessons');
        }
        showToast('info', `Lesson ${deletedCode} deleted from Supabase.`);
      } catch (err) {
        showToast('error', `Delete failed: ${formatSupabaseError(err)}`);
      }
      return;
    }

    setLocalStore((prev) => ({
      ...prev,
      lessons: prev.lessons.filter((l) => l.id !== deletedId),
    }));
    setLessonToDelete(null);

    if (activeLessonId === deletedId) {
      setActiveLessonId(null);
      setCurrentPage('parts-lessons');
      syncLocationHash('parts-lessons');
    }
    showToast('info', `Lesson ${deletedCode} deleted.`);
  }, [activeLessonId, adminAuth.isAdmin, lessonToDelete, refreshFromSupabase, showToast, syncLocationHash]);

  // Personal learning handlers (always persisted synchronously + synced to Supabase immediately)
  const handleSetLessonCompleted = useCallback(
    (lessonId: string, completed: boolean) => {
      const target = effectiveLessons.find((l) => l.id === lessonId);
      if (!target) return;
      const now = new Date().toISOString();

      if (isSupabaseConfigured) {
        commitPersonalProgress(
          (prev) => {
            const nextMap = { ...prev.lessonProgressByKey };
            for (const key of getLessonProgressKeys(target)) {
              const existing = nextMap[key] ?? { completed: false };
              nextMap[key] = {
                ...existing,
                completed,
                completedAt: completed ? existing.completedAt || now : undefined,
                completedUpdatedAt: now,
                lastStudiedAt: now,
              };
            }
            return {
              ...prev,
              lessonProgressByKey: nextMap,
              activity:
                completed && !target.completed
                  ? recordActivityDay(prev.activity, 1)
                  : prev.activity,
            };
          },
          { immediateFlush: true }
        );
        return;
      }

      setLocalStore((prev) => ({
        ...prev,
        lessons: prev.lessons.map((l) =>
          l.id === lessonId
            ? {
                ...l,
                completed,
                completedAt: completed ? l.completedAt || now : undefined,
                updatedAt: now,
              }
            : l
        ),
        activity:
          completed && !target.completed ? recordActivityDay(prev.activity, 1) : prev.activity,
      }));
    },
    [commitPersonalProgress, effectiveLessons]
  );

  const handleToggleLessonComplete = useCallback(
    (lessonId: string) => {
      const target = effectiveLessons.find((l) => l.id === lessonId);
      if (!target) return;
      handleSetLessonCompleted(lessonId, !target.completed);
    },
    [effectiveLessons, handleSetLessonCompleted]
  );

  const handleLessonWordProgressChange = useCallback(
    (lessonId: string, wordIndex: number, viewedWordId?: string) => {
      const target = effectiveLessons.find((l) => l.id === lessonId);
      if (!target) return;
      const now = new Date().toISOString();
      const safeIdx = Math.max(0, Math.floor(wordIndex));

      if (isSupabaseConfigured) {
        commitPersonalProgress((prev) => {
          const nextMap = { ...prev.lessonProgressByKey };
          for (const key of getLessonProgressKeys(target)) {
            const existing = nextMap[key] ?? { completed: false };
            const prevViewed = Array.isArray(existing.viewedWordIds) ? existing.viewedWordIds : [];
            const nextViewed =
              viewedWordId && !prevViewed.includes(viewedWordId)
                ? [...prevViewed, viewedWordId]
                : prevViewed;
            nextMap[key] = {
              ...existing,
              currentWordIndex: safeIdx,
              currentWordUpdatedAt: now,
              lastStudiedAt: now,
              ...(nextViewed.length > 0 ? { viewedWordIds: nextViewed } : {}),
            };
          }
          return {
            ...prev,
            lessonProgressByKey: nextMap,
          };
        });
        return;
      }

      setLocalStore((prev) => ({
        ...prev,
        lessons: prev.lessons.map((l) => {
          if (l.id !== lessonId) return l;
          const prevViewed = Array.isArray(l.viewedWordIds) ? l.viewedWordIds : [];
          const nextViewed =
            viewedWordId && !prevViewed.includes(viewedWordId)
              ? [...prevViewed, viewedWordId]
              : prevViewed;
          return {
            ...l,
            currentWordIndex: safeIdx,
            viewedWordIds: nextViewed,
            lastStudiedAt: now,
          };
        }),
      }));
    },
    [commitPersonalProgress, effectiveLessons]
  );

  const handleToggleFavoriteWord = useCallback(
    (lessonId: string, wordId: string) => {
      const targetLesson = effectiveLessons.find((l) => l.id === lessonId);
      const targetWord = targetLesson?.words.find((w) => w.id === wordId);

      if (isSupabaseConfigured) {
        if (targetLesson && targetWord) {
          const nextFav = !targetWord.isFavorite;
          commitPersonalProgress(
            (prev) => {
              const nextMap = { ...prev.wordProgressByKey };
              for (const key of getWordProgressKeys(targetLesson, targetWord)) {
                const existing = nextMap[key] ?? {
                  isFavorite: false,
                  revisionStatus: targetWord.revisionStatus,
                  reviewCount: targetWord.reviewCount,
                  correctCount: targetWord.correctCount,
                  incorrectCount: targetWord.incorrectCount,
                  difficultCount: targetWord.difficultCount,
                };
                nextMap[key] = { ...existing, isFavorite: nextFav };
              }
              return { ...prev, wordProgressByKey: nextMap };
            },
            { immediateFlush: true }
          );
        }
      } else {
        setLocalStore((prev) => ({
          ...prev,
          lessons: prev.lessons.map((l) =>
            l.id === lessonId
              ? {
                  ...l,
                  words: l.words.map((w) =>
                    w.id === wordId ? { ...w, isFavorite: !w.isFavorite } : w
                  ),
                }
              : l
          ),
        }));
      }

      setModalWordOccurrences((prev) =>
        prev
          ? prev.map((occ) =>
              occ.lesson.id === lessonId && occ.word.id === wordId
                ? { ...occ, word: { ...occ.word, isFavorite: !occ.word.isFavorite } }
                : occ
            )
          : null
      );
    },
    [commitPersonalProgress, effectiveLessons]
  );

  const handleMarkWordOutcome = useCallback(
    (lessonId: string, wordId: string, outcome: 'known' | 'difficult') => {
      if (isSupabaseConfigured) {
        const targetLesson = effectiveLessons.find((l) => l.id === lessonId);
        const targetWord = targetLesson?.words.find((w) => w.id === wordId);
        if (!targetLesson || !targetWord) return;
        const updatedWord = computeNextWordReviewState(targetWord, outcome);

        commitPersonalProgress((prev) => {
          const nextMap = { ...prev.wordProgressByKey };
          for (const key of getWordProgressKeys(targetLesson, updatedWord)) {
            nextMap[key] = {
              isFavorite: updatedWord.isFavorite,
              revisionStatus: updatedWord.revisionStatus,
              reviewCount: updatedWord.reviewCount,
              correctCount: updatedWord.correctCount,
              incorrectCount: updatedWord.incorrectCount,
              difficultCount: updatedWord.difficultCount,
              easeIntervalDays: updatedWord.easeIntervalDays,
              lastReviewedAt: updatedWord.lastReviewedAt,
              nextReviewAt: updatedWord.nextReviewAt,
            };
          }
          return {
            ...prev,
            wordProgressByKey: nextMap,
            activity: recordActivityDay(prev.activity, 1),
          };
        });
        return;
      }

      setLocalStore((prev) => ({
        ...prev,
        lessons: prev.lessons.map((l) =>
          l.id === lessonId
            ? {
                ...l,
                words: l.words.map((w) =>
                  w.id === wordId ? computeNextWordReviewState(w, outcome) : w
                ),
              }
            : l
        ),
        activity: recordActivityDay(prev.activity, 1),
      }));
    },
    [commitPersonalProgress, effectiveLessons]
  );

  const handleRecordQuizResult = useCallback(
    (
      attempt: QuizAttemptRecord,
      wordOutcomes: Array<{ lessonId: string; wordId: string; correct: boolean }>
    ) => {
      const outcomeMap = new Map(
        wordOutcomes.map((o) => [`${o.lessonId}_${o.wordId}`, o.correct])
      );

      if (isSupabaseConfigured) {
        commitPersonalProgress(
          (prev) => {
            const nextMap = { ...prev.wordProgressByKey };
            for (const l of effectiveLessons) {
              for (const w of l.words) {
                const correct = outcomeMap.get(`${l.id}_${w.id}`);
                if (correct === undefined) continue;
                const updatedWord = computeNextWordReviewState(
                  w,
                  correct ? 'known' : 'difficult'
                );
                for (const key of getWordProgressKeys(l, updatedWord)) {
                  nextMap[key] = {
                    isFavorite: updatedWord.isFavorite,
                    revisionStatus: updatedWord.revisionStatus,
                    reviewCount: updatedWord.reviewCount,
                    correctCount: updatedWord.correctCount,
                    incorrectCount: updatedWord.incorrectCount,
                    difficultCount: updatedWord.difficultCount,
                    easeIntervalDays: updatedWord.easeIntervalDays,
                    lastReviewedAt: updatedWord.lastReviewedAt,
                    nextReviewAt: updatedWord.nextReviewAt,
                  };
                }
              }
            }
            return {
              ...prev,
              wordProgressByKey: nextMap,
              activity: {
                ...recordActivityDay(prev.activity, 1),
                quizHistory: [attempt, ...prev.activity.quizHistory].slice(0, 50),
              },
            };
          },
          { immediateFlush: true }
        );
        return;
      }

      setLocalStore((prev) => ({
        ...prev,
        lessons: prev.lessons.map((l) => ({
          ...l,
          words: l.words.map((w) => {
            const correct = outcomeMap.get(`${l.id}_${w.id}`);
            if (correct === undefined) return w;
            return computeNextWordReviewState(w, correct ? 'known' : 'difficult');
          }),
        })),
        activity: {
          ...recordActivityDay(prev.activity, 1),
          quizHistory: [attempt, ...prev.activity.quizHistory].slice(0, 50),
        },
      }));
    },
    [commitPersonalProgress, effectiveLessons]
  );

  const handleCompleteRevisionSession = useCallback(
    (record: RevisionSessionRecord) => {
      if (isSupabaseConfigured) {
        commitPersonalProgress(
          (prev) => ({
            ...prev,
            activity: {
              ...recordActivityDay(prev.activity, 1),
              revisionHistory: [record, ...prev.activity.revisionHistory].slice(0, 50),
            },
          }),
          { immediateFlush: true }
        );
      } else {
        setLocalStore((prev) => ({
          ...prev,
          activity: {
            ...recordActivityDay(prev.activity, 1),
            revisionHistory: [record, ...prev.activity.revisionHistory].slice(0, 50),
          },
        }));
      }
      showToast('success', 'Daily revision session saved.');
    },
    [commitPersonalProgress, showToast]
  );

  const handleMarkStoryCompleted = useCallback(
    (lessonId: string) => {
      const target = effectiveLessons.find((l) => l.id === lessonId);
      if (!target) return;
      const nextCompleted = !target.storyCompleted;
      const now = new Date().toISOString();

      if (isSupabaseConfigured) {
        commitPersonalProgress(
          (prev) => {
            const nextMap = { ...prev.lessonProgressByKey };
            for (const key of getLessonProgressKeys(target)) {
              const existing = nextMap[key] ?? { completed: false };
              nextMap[key] = {
                ...existing,
                storyCompleted: nextCompleted,
                storyCompletedAt: nextCompleted ? existing.storyCompletedAt || now : undefined,
                storyCompletedUpdatedAt: now,
                lastStudiedAt: now,
              };
            }
            return {
              ...prev,
              lessonProgressByKey: nextMap,
              activity: nextCompleted
                ? {
                    ...recordActivityDay(prev.activity, 1),
                    readingHistory: [
                      {
                        id: `read_${Date.now()}`,
                        date: now,
                        lessonId: target.id,
                        lessonCode: target.lessonCode,
                        completed: true,
                      },
                      ...prev.activity.readingHistory,
                    ].slice(0, 50),
                  }
                : prev.activity,
            };
          },
          { immediateFlush: true }
        );
        showToast('success', 'Reading progress updated.');
        return;
      }

      setLocalStore((prev) => ({
        ...prev,
        lessons: prev.lessons.map((l) =>
          l.id === lessonId
            ? {
                ...l,
                storyCompleted: nextCompleted,
                storyCompletedAt: nextCompleted ? now : undefined,
              }
            : l
        ),
        activity: nextCompleted
          ? {
              ...recordActivityDay(prev.activity, 1),
              readingHistory: [
                {
                  id: `read_${Date.now()}`,
                  date: now,
                  lessonId: target.id,
                  lessonCode: target.lessonCode,
                  completed: true,
                },
                ...prev.activity.readingHistory,
              ].slice(0, 50),
            }
          : prev.activity,
      }));
      showToast('success', 'Reading progress updated.');
    },
    [commitPersonalProgress, effectiveLessons, showToast]
  );

  const handleImportBackup = useCallback(
    (imported: VocabStoreData, mode: 'replace' | 'merge') => {
      setLocalStore((prev) => {
        if (mode === 'replace') {
          return imported;
        }
        const existingIds = new Set(prev.lessons.map((l) => l.id));
        const mergedLessons = [...prev.lessons];
        for (const l of imported.lessons) {
          if (!existingIds.has(l.id)) {
            mergedLessons.push(l);
          }
        }
        const mergedActiveDates = Array.from(
          new Set([...prev.activity.activeDates, ...imported.activity.activeDates])
        );
        return {
          ...prev,
          lessons: sortLessons(mergedLessons),
          activity: {
            ...prev.activity,
            activeDates: mergedActiveDates,
            quizHistory: [...prev.activity.quizHistory, ...imported.activity.quizHistory].slice(
              0,
              50
            ),
            revisionHistory: [
              ...prev.activity.revisionHistory,
              ...imported.activity.revisionHistory,
            ].slice(0, 50),
            readingHistory: [
              ...prev.activity.readingHistory,
              ...imported.activity.readingHistory,
            ].slice(0, 50),
          },
        };
      });
      showToast(
        'success',
        mode === 'replace'
          ? 'Backup restored successfully.'
          : 'Backup lessons merged with your existing library.'
      );
    },
    [showToast]
  );

  const handleRestoreSample = useCallback(() => {
    setLocalStore((prev) => {
      if (prev.lessons.some((l) => l.id === SAMPLE_LESSON_1_1.id)) {
        return prev;
      }
      return {
        ...prev,
        lessons: sortLessons([SAMPLE_LESSON_1_1, ...prev.lessons]),
      };
    });
    showToast('success', 'Sample Lesson 1.1 is ready in Part 1.');
  }, [showToast]);

  const handleConfirmDeleteAll = useCallback(() => {
    if (isSupabaseConfigured) {
      const uid = adminAuth.userId;
      const clearedVocab = clearPersonalProgress(uid);
      const clearedSentence = createEmptySentenceProgressStore();
      const clearedStudio = createEmptyPracticeStudioProgress();
      saveSentenceProgress(clearedSentence, uid);
      savePracticeStudioProgress(clearedStudio, uid);
      latestProgressRef.current = {
        personal: clearedVocab,
        sentence: clearedSentence,
        studio: clearedStudio,
      };
      setPersonalProgress(clearedVocab);
      setSentenceProgress(clearedSentence);
      setPracticeStudioProgress(clearedStudio);
      if (uid) {
        pendingCloudSyncRef.current = true;
        markCloudProgressDirty(uid);
        void upsertUserCloudProgress(uid, {
          vocabProgress: clearedVocab,
          sentenceProgress: clearedSentence,
          practiceStudioProgress: clearedStudio,
        }).then((res) => {
          if (currentUserIdRef.current !== uid) return;
          if (res.ok) {
            pendingCloudSyncRef.current = false;
            lastSyncedServerUpdatedAtRef.current = res.updatedAt ?? new Date().toISOString();
            markCloudProgressSynced(uid, lastSyncedServerUpdatedAtRef.current);
            setCloudProgressState({
              status: 'hydrated',
              syncing: false,
              error: null,
              lastSyncedAt: new Date().toISOString(),
            });
          }
        });
      }
      setConfirmDeleteAllOpen(false);
      showToast('info', 'Personal progress has been reset.');
      return;
    }

    setLocalStore((prev) => ({
      ...prev,
      lessons: [],
      activity: { ...DEFAULT_ACTIVITY },
    }));
    setConfirmDeleteAllOpen(false);
    setActiveLessonId(null);
    setCurrentPage('dashboard');
    syncLocationHash('dashboard');
    showToast('info', 'All lessons and learning progress have been cleared.');
  }, [adminAuth.userId, showToast, syncLocationHash]);

  // Admin Dashboard CRUD callbacks
  const handleAdminSavePart = useCallback(
    async (input: { id?: string; partNumber: number; title: string; description: string }) => {
      try {
        await upsertPartInSupabase(input);
        await refreshFromSupabase(true);
        showToast('success', `Part ${input.partNumber} saved to Supabase.`);
      } catch (err) {
        showToast('error', `Failed saving Part: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshFromSupabase, showToast]
  );

  const handleAdminDeletePart = useCallback(
    async (partId: string) => {
      try {
        await deletePartInSupabase(partId);
        await refreshFromSupabase(true);
        showToast('info', 'Part deleted from Supabase.');
      } catch (err) {
        showToast('error', `Failed deleting Part: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshFromSupabase, showToast]
  );

  const handleAdminSaveWord = useCallback(
    async (lessonId: string, word: VocabWord, wordOrder: number, isNew: boolean) => {
      try {
        await upsertWordInSupabase(lessonId, word, wordOrder, isNew);
        await refreshFromSupabase(true);
        showToast('success', `Word "${word.word}" saved to Supabase.`);
      } catch (err) {
        showToast('error', `Failed saving word: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshFromSupabase, showToast]
  );

  const handleAdminDeleteWord = useCallback(
    async (lessonId: string, wordId: string) => {
      try {
        await deleteWordInSupabase(lessonId, wordId);
        await refreshFromSupabase(true);
        showToast('info', 'Word removed from Supabase.');
      } catch (err) {
        showToast('error', `Failed deleting word: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshFromSupabase, showToast]
  );

  const handleAdminSaveStoryAndReview = useCallback(
    async (
      lessonId: string,
      payload: { story: string; banglaSummary: string; storyWordReviewRaw: string }
    ) => {
      try {
        await saveStoryAndReviewInSupabase(lessonId, {
          ...payload,
          storyWordReview: [],
        });
        await refreshFromSupabase(true);
        showToast('success', 'Story & Word Review updated in Supabase.');
      } catch (err) {
        showToast('error', `Failed updating story: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshFromSupabase, showToast]
  );

  const handleAdminRunMigration = useCallback(
    async (
      sourceLessons: Lesson[],
      conflictMode: MigrationConflictMode,
      onProgress: (p: { current: number; total: number; lessonCode: string }) => void
    ): Promise<MigrationReport> => {
      try {
        const report = await migrateLocalLessonsToSupabase(
          sourceLessons,
          conflictMode,
          onProgress
        );
        await refreshFromSupabase(true);
        if (report.failedLessons === 0) {
          showToast(
            'success',
            `Migration complete: ${report.migratedLessons} inserted, ${report.skippedLessons} skipped.`
          );
        } else {
          showToast(
            'warning',
            `Migration finished with ${report.failedLessons} failed lesson(s). Review report.`
          );
        }
        return report;
      } catch (err) {
        showToast('error', `Migration error: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshFromSupabase, showToast]
  );

  const handleAdminSaveApprovedAiWords = useCallback(
    async (destination: AiSaveDestination, words: VocabWord[], supplement?: AiLessonSupplement) => {
      try {
        const result = await saveApprovedAiWordsToSupabase(destination, words, supplement);
        await refreshFromSupabase(true);
        showToast(
          'success',
          `Saved ${result.savedCount} approved words to Part ${result.partNumber} · Lesson ${result.lessonCode}.`
        );
        return result;
      } catch (err) {
        showToast('error', `Failed saving generated words: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshFromSupabase, showToast]
  );

  const handleSelectStructureForTracking = useCallback(
    (structureId: string) => {
      commitSentenceProgress((prev) => ({
        ...prev,
        lastViewedStructureId: structureId,
      }));
    },
    [commitSentenceProgress]
  );

  const handleUpdateStructureStatus = useCallback(
    (structureId: string, status: StructureLearningStatus) => {
      commitSentenceProgress(
        (prev) => updateStructureStatus(prev, structureId, status),
        { immediateFlush: true }
      );
      if (status === 'completed') {
        showToast('success', 'Marked structure as completed.');
      }
    },
    [commitSentenceProgress, showToast]
  );

  const handleToggleStructureFavorite = useCallback(
    (structureId: string) => {
      commitSentenceProgress((prev) => toggleStructureFavorite(prev, structureId));
    },
    [commitSentenceProgress]
  );

  const handleRecordStructurePracticeAttempt = useCallback(
    (structureId: string, isCorrect: boolean) => {
      commitSentenceProgress((prev) =>
        recordStructurePracticeAttempt(prev, structureId, isCorrect)
      );
    },
    [commitSentenceProgress]
  );

  const handleCompletePracticeSession = useCallback(
    (session: PracticeSessionRecord, attempts: PracticeQuestionAttempt[]) => {
      commitPracticeStudioProgress(
        (prev) => recordPracticeSessionResult(prev, session, attempts),
        { immediateFlush: true }
      );

      // Update sentence structure attempt accuracy for any structure exercises in the session
      const structAttempts = attempts.filter((a) => a.question.domain === 'sentence-structures');
      if (structAttempts.length > 0) {
        commitSentenceProgress((prev) => {
          let next = prev;
          for (const att of structAttempts) {
            next = recordStructurePracticeAttempt(
              next,
              att.question.sourceId,
              att.firstAttemptCorrect
            );
          }
          return next;
        });
      }

      // Update vocabulary spaced-repetition stats & unified activity streak
      const vocabOutcomeByWordId = new Map<string, boolean>();
      for (const att of attempts) {
        if (att.question.domain !== 'vocabulary') continue;
        const prev = vocabOutcomeByWordId.get(att.question.sourceId);
        vocabOutcomeByWordId.set(
          att.question.sourceId,
          prev === undefined ? att.firstAttemptCorrect : prev && att.firstAttemptCorrect
        );
      }

      const activityDelta = Math.max(1, session.questionCount);
      if (isSupabaseConfigured) {
        commitPersonalProgress(
          (prev) => {
            const nextMap = { ...prev.wordProgressByKey };
            for (const l of effectiveLessons) {
              for (const w of l.words) {
                const correct = vocabOutcomeByWordId.get(w.id);
                if (correct === undefined) continue;
                const updatedWord = computeNextWordReviewState(w, correct ? 'known' : 'difficult');
                for (const key of getWordProgressKeys(l, updatedWord)) {
                  nextMap[key] = {
                    isFavorite: updatedWord.isFavorite,
                    revisionStatus: updatedWord.revisionStatus,
                    reviewCount: updatedWord.reviewCount,
                    correctCount: updatedWord.correctCount,
                    incorrectCount: updatedWord.incorrectCount,
                    difficultCount: updatedWord.difficultCount,
                    easeIntervalDays: updatedWord.easeIntervalDays,
                    lastReviewedAt: updatedWord.lastReviewedAt,
                    nextReviewAt: updatedWord.nextReviewAt,
                  };
                }
              }
            }
            return {
              ...prev,
              wordProgressByKey: nextMap,
              activity: recordActivityDay(prev.activity, activityDelta),
            };
          },
          { immediateFlush: true }
        );
      } else {
        setLocalStore((prev) => ({
          ...prev,
          lessons: prev.lessons.map((l) => ({
            ...l,
            words: l.words.map((w) => {
              const correct = vocabOutcomeByWordId.get(w.id);
              if (correct === undefined) return w;
              return computeNextWordReviewState(w, correct ? 'known' : 'difficult');
            }),
          })),
          activity: recordActivityDay(prev.activity, activityDelta),
        }));
      }

      showToast('success', `Practice session saved (${session.accuracy}% accuracy).`);
    },
    [
      commitPersonalProgress,
      commitPracticeStudioProgress,
      commitSentenceProgress,
      effectiveLessons,
      showToast,
    ]
  );

  const handleVerifySentenceSetup = useCallback(async () => {
    if (!isSupabaseConfigured) return null;
    try {
      const status = await verifySentenceTablesSetup();
      setSentenceSetupStatus(status);
      setSentenceTablesMissing(!status.ready);
      showToast(status.ready ? 'success' : 'warning', status.summary);
      return status;
    } catch (err) {
      showToast('error', `Verification failed: ${formatSupabaseError(err)}`);
      return null;
    }
  }, [showToast]);

  const handleSeedStarterStructures = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLocalSentenceCategories(STARTER_SENTENCE_CATEGORIES);
      setLocalSentenceStructures(STARTER_SENTENCE_STRUCTURES);
      showToast('success', 'Starter categories and sentence patterns loaded.');
      return;
    }
    try {
      const res = await seedStarterSentenceStructures();
      await refreshSentenceModule();
      showToast(
        'success',
        `Seeded ${res.categoriesSeeded} categories and ${res.structuresSeeded} sentence structures.`
      );
    } catch (err) {
      showToast('error', `Failed seeding structures: ${formatSupabaseError(err)}`);
      throw err;
    }
  }, [refreshSentenceModule, showToast]);

  const handleSaveSentenceCategory = useCallback(
    async (input: {
      id?: string;
      slug?: string;
      name: string;
      banglaName: string;
      description: string;
      displayOrder: number;
      isPublished?: boolean;
    }) => {
      if (!isSupabaseConfigured) {
        const slug =
          input.slug?.trim() ||
          input.name
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') ||
          `cat-${Date.now()}`;
        const saved: SentenceStructureCategory = {
          id: input.id || `cat_${Date.now()}`,
          slug,
          name: input.name.trim(),
          banglaName: input.banglaName.trim(),
          description: input.description.trim(),
          displayOrder: input.displayOrder,
          isPublished: input.isPublished ?? true,
        };
        setLocalSentenceCategories((prev) => {
          const exists = prev.some((c) => c.id === saved.id);
          return (exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [...prev, saved]).sort(
            (a, b) => a.displayOrder - b.displayOrder
          );
        });
        showToast('success', `Category "${saved.name}" saved.`);
        return;
      }

      try {
        const saved = await upsertSentenceCategory(input);
        await refreshSentenceModule();
        showToast('success', `Category "${saved.name}" saved to Supabase.`);
      } catch (err) {
        showToast('error', `Failed saving category: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshSentenceModule, showToast]
  );

  const handleDeleteSentenceCategory = useCallback(
    async (categoryId: string) => {
      if (!isSupabaseConfigured) {
        setLocalSentenceCategories((prev) => prev.filter((c) => c.id !== categoryId));
        setLocalSentenceStructures((prev) => prev.filter((s) => s.categoryId !== categoryId));
        showToast('info', 'Category deleted.');
        return;
      }

      try {
        await deleteSentenceCategory(categoryId);
        await refreshSentenceModule();
        showToast('info', 'Category deleted from Supabase.');
      } catch (err) {
        showToast('error', `Failed deleting category: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshSentenceModule, showToast]
  );

  const handleSaveSentenceStructure = useCallback(
    async (structure: SentenceStructure) => {
      if (!isSupabaseConfigured) {
        setLocalSentenceStructures((prev) => {
          const exists = prev.some((s) => s.id === structure.id);
          return (
            exists
              ? prev.map((s) => (s.id === structure.id ? structure : s))
              : [...prev, structure]
          ).sort((a, b) => a.structureNumber - b.structureNumber);
        });
        showToast('success', `Structure "${structure.title}" saved.`);
        return;
      }

      try {
        const saved = await saveSentenceStructure(structure);
        await refreshSentenceModule();
        showToast('success', `Structure "${saved.title}" saved to Supabase.`);
      } catch (err) {
        showToast('error', `Failed saving structure: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshSentenceModule, showToast]
  );

  const handleDeleteSentenceStructure = useCallback(
    async (structureId: string) => {
      if (!isSupabaseConfigured) {
        setLocalSentenceStructures((prev) => prev.filter((s) => s.id !== structureId));
        showToast('info', 'Structure deleted.');
        return;
      }

      try {
        await deleteSentenceStructure(structureId);
        await refreshSentenceModule();
        showToast('info', 'Structure deleted from Supabase.');
      } catch (err) {
        showToast('error', `Failed deleting structure: ${formatSupabaseError(err)}`);
        throw err;
      }
    },
    [refreshSentenceModule, showToast]
  );

  // Effective Sentence Structures data for learners (falls back cleanly to starter patterns until DB tables are seeded)
  const effectiveSentenceCategories = useMemo(() => {
    if (!isSupabaseConfigured) return localSentenceCategories;
    if (sentenceTablesMissing || supabaseSentenceCategories.length === 0) {
      return STARTER_SENTENCE_CATEGORIES;
    }
    return supabaseSentenceCategories.filter((c) => c.isPublished || adminAuth.isAdmin);
  }, [
    adminAuth.isAdmin,
    localSentenceCategories,
    sentenceTablesMissing,
    supabaseSentenceCategories,
  ]);

  const effectiveSentenceStructures = useMemo(() => {
    if (!isSupabaseConfigured) return localSentenceStructures;
    if (sentenceTablesMissing || supabaseSentenceStructures.length === 0) {
      return STARTER_SENTENCE_STRUCTURES;
    }
    return supabaseSentenceStructures.filter((s) => s.isPublished || adminAuth.isAdmin);
  }, [
    adminAuth.isAdmin,
    localSentenceStructures,
    sentenceTablesMissing,
    supabaseSentenceStructures,
  ]);

  // Derived counts for sidebar badges
  const sidebarCounts = useMemo(() => {
    const parts = groupLessonsIntoParts(
      effectiveLessons,
      effectiveSettings.lessonsPerPart,
      isSupabaseConfigured ? sharedParts : []
    );
    let words = 0;
    let favorites = 0;
    let dueRevision = 0;
    for (const l of effectiveLessons) {
      for (const w of l.words) {
        words++;
        if (w.isFavorite) favorites++;
        if (isWordDueForReview(w)) dueRevision++;
      }
    }
    return {
      parts: parts.length,
      lessons: effectiveLessons.length,
      words,
      structures: effectiveSentenceStructures.length,
      favorites,
      dueRevision,
    };
  }, [
    effectiveLessons,
    effectiveSentenceStructures.length,
    effectiveSettings.lessonsPerPart,
    sharedParts,
  ]);

  const activeLesson = useMemo(
    () => effectiveLessons.find((l) => l.id === activeLessonId) ?? null,
    [effectiveLessons, activeLessonId]
  );

  // Lazy-fetch rawInput only when opening the Admin editor for a lesson
  useEffect(() => {
    if (
      currentPage !== 'edit-lesson' ||
      !activeLessonId ||
      !isSupabaseConfigured ||
      !canManageContent
    ) {
      setEditingLessonRawInput(undefined);
      return;
    }
    if (activeLesson?.rawInput !== undefined) {
      setEditingLessonRawInput(activeLesson.rawInput);
      return;
    }
    let cancelled = false;
    void fetchLessonRawInputFromSupabase(activeLessonId)
      .then((raw) => {
        if (!cancelled) {
          setEditingLessonRawInput(raw ?? '');
        }
      })
      .catch(() => {
        if (!cancelled) setEditingLessonRawInput('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeLesson?.rawInput, activeLessonId, canManageContent, currentPage]);

  const adjacentLessons = useMemo(
    () =>
      activeLesson
        ? getAdjacentLessons(effectiveLessons, activeLesson.id)
        : { prevLesson: null, nextLesson: null },
    [effectiveLessons, activeLesson]
  );

  const emptyActionFallback = () =>
    navigate(canManageContent ? 'add-lesson' : 'parts-lessons');

  if (currentPage === 'landing') {
    return (
      <>
        <LandingView
          lessons={effectiveLessons}
          partRecords={isSupabaseConfigured ? sharedParts : []}
          lessonsPerPart={effectiveSettings.lessonsPerPart}
          theme={effectiveSettings.theme}
          isAdmin={adminAuth.isAdmin}
          adminEmail={adminAuth.email}
          isAuthenticated={Boolean(adminAuth.userId)}
          userEmail={adminAuth.email}
          isLoadingData={isSupabaseConfigured && supabaseLoading && effectiveLessons.length === 0}
          onToggleTheme={handleToggleTheme}
          onNavigate={navigate}
          onOpenLesson={openLesson}
          onOpenAdminLogin={() => setAdminLoginOpen(true)}
          onSignOutAdmin={() => void handleAdminSignOut()}
          onSignOutUser={() => void handleUserSignOut()}
        />

        <AdminLoginModal
          open={adminLoginOpen}
          configured={isSupabaseConfigured}
          configError={supabaseConfigError}
          onClose={() => setAdminLoginOpen(false)}
          onLogin={handleAdminLogin}
        />

        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (
    currentPage === 'login' ||
    currentPage === 'register' ||
    currentPage === 'forgot-password' ||
    currentPage === 'reset-password' ||
    currentPage === 'auth-callback'
  ) {
    const loginRedirectNotice = intendedDestination
      ? `Sign in to access ${describeProtectedPageLabel(intendedDestination.page)}.`
      : null;

    return (
      <>
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-[#F7F7F4] dark:bg-[#0B1120] p-6">
              <div className="w-full max-w-md">
                <PageSkeleton />
              </div>
            </div>
          }
        >
          {currentPage === 'login' && (
            <LoginView
              configured={isSupabaseConfigured}
              configError={supabaseConfigError}
              redirectNotice={loginRedirectNotice}
              authBanner={authBanner}
              onClearAuthBanner={() => setAuthBanner(null)}
              onNavigate={navigate}
              onLoginSuccess={handleUserLoginSuccess}
              onOpenAdminLogin={() => setAdminLoginOpen(true)}
            />
          )}

          {currentPage === 'register' && (
            <RegisterView
              configured={isSupabaseConfigured}
              configError={supabaseConfigError}
              onNavigate={navigate}
              onRegisterSignedIn={handleRegisterSignedIn}
            />
          )}

          {currentPage === 'forgot-password' && (
            <ForgotPasswordView
              configured={isSupabaseConfigured}
              configError={supabaseConfigError}
              onNavigate={navigate}
            />
          )}

          {currentPage === 'reset-password' && (
            <ResetPasswordView
              configured={isSupabaseConfigured}
              configError={supabaseConfigError}
              hasRecoverySession={passwordRecoverySession || Boolean(adminAuth.userId)}
              onNavigate={navigate}
              onPasswordUpdated={handlePasswordUpdated}
            />
          )}

          {currentPage === 'auth-callback' && (
            <AuthCallbackView
              errorMessage={callbackError}
              popupCompleted={oauthPopupCompleted}
              onContinueFromPopup={() => navigate(adminAuth.isAdmin ? 'admin' : 'dashboard')}
              onNavigate={navigate}
            />
          )}
        </Suspense>

        <AdminLoginModal
          open={adminLoginOpen}
          configured={isSupabaseConfigured}
          configError={supabaseConfigError}
          onClose={() => setAdminLoginOpen(false)}
          onLogin={handleAdminLogin}
        />

        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // Global Auth Gate: never render protected learner or admin pages until session is verified
  if (routeAccess.decision !== 'allow') {
    return (
      <div
        className="min-h-screen flex flex-col items-center justify-center bg-[#F7F7F4] dark:bg-[#0B1120] px-4 text-center"
        aria-live="polite"
      >
        <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-8 space-y-3 shadow-sm">
          <RefreshCw className="w-7 h-7 text-blue-700 dark:text-blue-400 animate-spin mx-auto" />
          <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
            {routeAccess.decision === 'loading'
              ? 'Verifying Your Session...'
              : 'Redirecting to Sign In...'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Checking your authentication status before opening this page.
          </p>
        </div>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F7F7F4] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      <Sidebar
        currentPage={currentPage}
        onNavigate={navigate}
        theme={effectiveSettings.theme}
        onToggleTheme={handleToggleTheme}
        mobileOpen={mobileMenuOpen}
        onSetMobileOpen={setMobileMenuOpen}
        hidden={currentPage === 'reading' && readingFocusMode}
        hideBottomNav={
          Boolean(modalWordOccurrences) ||
          adminLoginOpen ||
          Boolean(lessonToDelete) ||
          confirmDeleteAllOpen
        }
        canManageContent={canManageContent}
        isAdmin={adminAuth.isAdmin}
        adminEmail={adminAuth.email}
        isAuthenticated={Boolean(adminAuth.userId)}
        userEmail={adminAuth.email}
        onOpenAdminLogin={() => setAdminLoginOpen(true)}
        onSignOutAdmin={() => void handleAdminSignOut()}
        onSignOutUser={() => void handleUserSignOut()}
        counts={sidebarCounts}
      />

      <main className="flex-1 min-w-0 px-3.5 sm:px-6 lg:px-10 pt-5 pb-24 lg:py-8 overflow-x-clip">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Supabase Connection / Retry Banner (only if error occurs) */}
          {isSupabaseConfigured && supabaseError && (
            <div className="rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  Could not sync latest vocabulary from Supabase ({supabaseError}).
                  {effectiveLessons.length > 0 ? ' Showing cached vocabulary.' : ''}
                </span>
              </div>
              <button
                type="button"
                disabled={supabaseSyncing}
                onClick={() => void refreshFromSupabase(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${supabaseSyncing ? 'animate-spin' : ''}`} />
                <span>Retry Sync</span>
              </button>
            </div>
          )}

          {/* Personal Progress Restoration / Sync Status Banner */}
          {isSupabaseConfigured && adminAuth.userId && cloudProgressState.status === 'loading' && !hasMeaningfulPersonalProgress(personalProgress) && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl bg-blue-50/90 dark:bg-blue-950/35 border border-blue-200/90 dark:border-blue-900/60 px-4 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-blue-800 dark:text-blue-200"
            >
              <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
              <span>Restoring your saved learning progress from cloud...</span>
            </div>
          )}

          {isSupabaseConfigured &&
            adminAuth.userId &&
            (cloudProgressState.status === 'error' || Boolean(cloudProgressState.error)) && (
              <div
                role="alert"
                className="rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span className="leading-snug">
                    {cloudProgressState.status === 'error'
                      ? `Could not restore your saved cloud progress (${cloudProgressState.error}). Local data on this device is safe.`
                      : `Progress saved on this device, pending cloud sync (${cloudProgressState.error}).`}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={cloudProgressState.syncing}
                  onClick={() => {
                    if (adminAuth.userId) {
                      if (cloudProgressState.status === 'error') {
                        void hydrateAndSyncUserProgress(adminAuth.userId);
                      } else {
                        void flushCloudProgressNow(adminAuth.userId);
                      }
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[40px] rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${cloudProgressState.syncing ? 'animate-spin' : ''}`}
                  />
                  <span>{cloudProgressState.syncing ? 'Syncing...' : 'Retry Cloud Sync'}</span>
                </button>
              </div>
            )}

          {isSupabaseConfigured && supabaseLoading && effectiveLessons.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-[#111827] border border-stone-200/90 dark:border-slate-800 p-12 text-center space-y-3">
              <RefreshCw className="w-7 h-7 text-blue-700 dark:text-blue-400 animate-spin mx-auto" />
              <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                Loading Vocabulary Library...
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Fetching shared Parts, Lessons, Words, and Stories from Supabase.
              </p>
            </div>
          ) : (
            <Suspense fallback={<PageSkeleton />}>
              {currentPage === 'dashboard' && (
                <DashboardView
                  lessons={effectiveLessons}
                  partRecords={isSupabaseConfigured ? sharedParts : []}
                  lessonsPerPart={effectiveSettings.lessonsPerPart}
                  canManageContent={canManageContent}
                  onNavigate={navigate}
                  onNavigateAddLesson={() => navigate('add-lesson')}
                  onOpenLesson={openLesson}
                  onSelectWord={(occurrences) => setModalWordOccurrences(occurrences)}
                />
              )}

              {currentPage === 'parts-lessons' && (
                <PartsAndLessonsView
                  lessons={effectiveLessons}
                  partRecords={isSupabaseConfigured ? sharedParts : []}
                  lessonsPerPart={effectiveSettings.lessonsPerPart}
                  canManageContent={canManageContent}
                  onOpenLesson={openLesson}
                  onEditLesson={(lessonId) => {
                    setActiveLessonId(lessonId);
                    setCurrentPage('edit-lesson');
                  }}
                  onDeleteLesson={(lesson) => setLessonToDelete(lesson)}
                  onToggleComplete={handleToggleLessonComplete}
                  onAddLesson={(partNum) => {
                    setPreferredPartNumber(partNum);
                    navigate('add-lesson');
                  }}
                />
              )}

              {currentPage === 'lesson-detail' && activeLesson && (
                <LessonDetailView
                  lesson={activeLesson}
                  prevLesson={adjacentLessons.prevLesson}
                  nextLesson={adjacentLessons.nextLesson}
                  canManageContent={canManageContent}
                  onBack={() => navigate('parts-lessons')}
                  onOpenLesson={openLesson}
                  onOpenReadingMode={(lessonId) => {
                    setActiveLessonId(lessonId);
                    navigate('reading');
                  }}
                  onEditLesson={(lessonId) => {
                    setActiveLessonId(lessonId);
                    setCurrentPage('edit-lesson');
                  }}
                  onDeleteLesson={(lesson) => setLessonToDelete(lesson)}
                  onToggleComplete={handleToggleLessonComplete}
                  onEnsureCompleted={(lessonId) => handleSetLessonCompleted(lessonId, true)}
                  onWordProgressChange={handleLessonWordProgressChange}
                  onToggleFavoriteWord={handleToggleFavoriteWord}
                  onStartLessonRevision={() => navigate('revision')}
                  onCopy={handleCopy}
                />
              )}

              {currentPage === 'add-lesson' && canManageContent && (
                <div className="space-y-6">
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate('parts-lessons')}
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 mb-2"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Back to Parts &amp; Lessons</span>
                    </button>
                    <h1 className="font-display font-bold text-2xl sm:text-3xl text-slate-900 dark:text-slate-100">
                      Add New Lesson
                    </h1>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      Enter 10 English words to generate complete vocabulary notes, an English story,
                      বাংলা সারাংশ, and Story Word Review, edit the preview, and approve to save directly
                      to Supabase.
                    </p>
                  </div>

                  <AdminAiVocabGenerator
                    key={`add_lesson_${preferredPartNumber ?? 'auto'}`}
                    parts={sharedParts}
                    lessons={effectiveLessons}
                    lessonsPerPart={effectiveSettings.lessonsPerPart}
                    wordsPerLesson={effectiveSettings.wordsPerLesson}
                    preferredPartNumber={preferredPartNumber}
                    onSaveApprovedWords={handleAdminSaveApprovedAiWords}
                    onOpenLesson={openLesson}
                    onBrowsePartsLessons={() => navigate('parts-lessons')}
                    onShowToast={showToast}
                  />
                </div>
              )}

              {currentPage === 'edit-lesson' && activeLesson && canManageContent && (
                <AddEditLessonView
                  mode="edit"
                  existingLessons={effectiveLessons}
                  editingLesson={
                    editingLessonRawInput !== undefined && activeLesson.rawInput === undefined
                      ? { ...activeLesson, rawInput: editingLessonRawInput }
                      : activeLesson
                  }
                  lessonsPerPart={effectiveSettings.lessonsPerPart}
                  wordsPerLesson={effectiveSettings.wordsPerLesson}
                  isSaving={savingLesson}
                  onSaveLesson={handleSaveLesson}
                  onCancel={() => openLesson(activeLesson.id)}
                />
              )}

              {currentPage === 'admin' && adminAuth.isAdmin && (
                <AdminDashboardView
                  adminEmail={adminAuth.email}
                  parts={sharedParts}
                  lessons={effectiveLessons}
                  lessonsPerPart={effectiveSettings.lessonsPerPart}
                  storeDataForBackup={effectiveStoreForBackup}
                  syncing={supabaseSyncing}
                  setupStatus={supabaseSetupStatus}
                  onVerifyDatabaseSetup={() => verifyDatabaseSetup(false)}
                  onRefreshFromSupabase={() => refreshFromSupabase(false)}
                  onOpenLesson={openLesson}
                  onNavigateAddLesson={(partNum) => {
                    setPreferredPartNumber(partNum);
                    navigate('add-lesson');
                  }}
                  onEditLesson={(lessonId) => {
                    setActiveLessonId(lessonId);
                    setCurrentPage('edit-lesson');
                  }}
                  onDeleteLesson={(lesson) => setLessonToDelete(lesson)}
                  onSavePart={handleAdminSavePart}
                  onDeletePart={handleAdminDeletePart}
                  onSaveWord={handleAdminSaveWord}
                  onDeleteWord={handleAdminDeleteWord}
                  onSaveStoryAndReview={handleAdminSaveStoryAndReview}
                  onRunMigration={handleAdminRunMigration}
                  onSaveApprovedAiWords={handleAdminSaveApprovedAiWords}
                  sentenceCategories={
                    isSupabaseConfigured ? supabaseSentenceCategories : localSentenceCategories
                  }
                  sentenceStructures={
                    isSupabaseConfigured ? supabaseSentenceStructures : localSentenceStructures
                  }
                  sentenceTablesMissing={isSupabaseConfigured ? sentenceTablesMissing : false}
                  sentenceSetupStatus={sentenceSetupStatus}
                  onVerifySentenceSetup={handleVerifySentenceSetup}
                  onSeedStarterStructures={handleSeedStarterStructures}
                  onSaveSentenceCategory={handleSaveSentenceCategory}
                  onDeleteSentenceCategory={handleDeleteSentenceCategory}
                  onSaveSentenceStructure={handleSaveSentenceStructure}
                  onDeleteSentenceStructure={handleDeleteSentenceStructure}
                  initialTab={adminInitialTab}
                  onShowToast={showToast}
                />
              )}

              {currentPage === 'library' && (
                <VocabularyLibraryView
                  lessons={effectiveLessons}
                  onSelectWordOccurrences={(occurrences) => setModalWordOccurrences(occurrences)}
                  onToggleFavoriteWord={handleToggleFavoriteWord}
                  onCopy={handleCopy}
                  onOpenLesson={openLesson}
                />
              )}

              {currentPage === 'sentence-structures' && (
                <SentenceStructuresView
                  categories={effectiveSentenceCategories}
                  structures={effectiveSentenceStructures}
                  progressStore={sentenceProgress}
                  loading={isSupabaseConfigured && sentenceLoading && effectiveSentenceStructures.length === 0}
                  canManageContent={canManageContent}
                  onSelectStructureForTracking={handleSelectStructureForTracking}
                  onUpdateStatus={handleUpdateStructureStatus}
                  onToggleFavorite={handleToggleStructureFavorite}
                  onRecordPracticeAttempt={handleRecordStructurePracticeAttempt}
                  onNavigateAdminStructures={
                    canManageContent ? openAdminSentenceStructures : undefined
                  }
                  onCopy={handleCopy}
                />
              )}

              {currentPage === 'practice-studio' && (
                <PracticeStudioView
                  lessons={effectiveLessons}
                  partRecords={isSupabaseConfigured ? sharedParts : []}
                  lessonsPerPart={effectiveSettings.lessonsPerPart}
                  sentenceCategories={effectiveSentenceCategories}
                  sentenceStructures={effectiveSentenceStructures}
                  activity={effectiveActivity}
                  studioProgress={practiceStudioProgress}
                  onCompleteSession={handleCompletePracticeSession}
                  onCopy={handleCopy}
                  onNavigate={(page) => navigate(page)}
                />
              )}

              {currentPage === 'flashcards' && (
                <FlashcardsView
                  lessons={effectiveLessons}
                  onMarkWord={handleMarkWordOutcome}
                  onToggleFavorite={handleToggleFavoriteWord}
                  onNavigateAddLesson={emptyActionFallback}
                />
              )}

              {currentPage === 'quiz' && (
                <QuizView
                  lessons={effectiveLessons}
                  quizHistory={effectiveActivity.quizHistory}
                  onRecordQuizResult={handleRecordQuizResult}
                  onNavigateAddLesson={emptyActionFallback}
                />
              )}

              {currentPage === 'revision' && (
                <DailyRevisionView
                  lessons={effectiveLessons}
                  dailyTarget={effectiveActivity.dailyRevisionTarget}
                  revisionHistory={effectiveActivity.revisionHistory}
                  initialFilterFavorites={revisionFilterFavorites}
                  onChangeDailyTarget={(target) => {
                    if (isSupabaseConfigured) {
                      commitPersonalProgress(
                        (prev) => ({
                          ...prev,
                          activity: { ...prev.activity, dailyRevisionTarget: target },
                        }),
                        { immediateFlush: true }
                      );
                    } else {
                      setLocalStore((prev) => ({
                        ...prev,
                        activity: { ...prev.activity, dailyRevisionTarget: target },
                      }));
                    }
                  }}
                  onMarkWord={handleMarkWordOutcome}
                  onCompleteRevisionSession={handleCompleteRevisionSession}
                  onNavigateAddLesson={emptyActionFallback}
                />
              )}

              {currentPage === 'reading' && (
                <ReadingModeView
                  lessons={effectiveLessons}
                  initialLessonId={activeLessonId ?? undefined}
                  focusMode={readingFocusMode}
                  onToggleFocusMode={setReadingFocusMode}
                  onMarkStoryCompleted={handleMarkStoryCompleted}
                  onNavigateAddLesson={emptyActionFallback}
                  onOpenVocabulary={(lessonId) => openLesson(lessonId)}
                />
              )}

              {currentPage === 'progress' && (
                <ProgressTrackerView
                  lessons={effectiveLessons}
                  lessonsPerPart={effectiveSettings.lessonsPerPart}
                  activity={effectiveActivity}
                />
              )}

              {currentPage === 'favorites' && (
                <FavoritesView
                  lessons={effectiveLessons}
                  onToggleFavoriteWord={handleToggleFavoriteWord}
                  onOpenLesson={openLesson}
                  onReviseFavorites={() => {
                    setRevisionFilterFavorites(true);
                    setCurrentPage('revision');
                    syncLocationHash('revision');
                  }}
                  onCopy={handleCopy}
                />
              )}

              {currentPage === 'settings' && (
                <SettingsView
                  storeData={effectiveStoreForBackup}
                  supabaseConfigured={isSupabaseConfigured}
                  supabaseConfigError={supabaseConfigError}
                  setupStatus={supabaseSetupStatus}
                  isAdmin={adminAuth.isAdmin}
                  adminEmail={adminAuth.email}
                  isAuthenticated={Boolean(adminAuth.userId)}
                  userEmail={adminAuth.email}
                  emailVerified={Boolean(adminAuth.emailVerified)}
                  syncing={supabaseSyncing}
                  cloudProgressStatus={cloudProgressState.status}
                  cloudProgressSyncing={cloudProgressState.syncing}
                  cloudProgressError={cloudProgressState.error}
                  cloudLastSyncedAt={cloudProgressState.lastSyncedAt}
                  onRetryCloudProgressSync={
                    adminAuth.userId
                      ? () =>
                          cloudProgressState.status === 'error'
                            ? hydrateAndSyncUserProgress(adminAuth.userId!)
                            : flushCloudProgressNow(adminAuth.userId!)
                      : undefined
                  }
                  onVerifyDatabaseSetup={() => verifyDatabaseSetup(false)}
                  onRefreshSupabase={() => refreshFromSupabase(false)}
                  onOpenAdminLogin={() => setAdminLoginOpen(true)}
                  onOpenAdminDashboard={() => navigate('admin')}
                  onNavigateLogin={() => navigate('login')}
                  onNavigateRegister={() => navigate('register')}
                  onSignOutUser={() => void handleUserSignOut()}
                  onUpdateSettings={handleUpdateSettings}
                  onImportBackup={handleImportBackup}
                  onRestoreSample={handleRestoreSample}
                  onRequestDeleteAll={() => setConfirmDeleteAllOpen(true)}
                  onShowToast={showToast}
                />
              )}
            </Suspense>
          )}
        </div>
      </main>

      {/* Modals & Toasts */}
      <AdminLoginModal
        open={adminLoginOpen}
        configured={isSupabaseConfigured}
        configError={supabaseConfigError}
        onClose={() => setAdminLoginOpen(false)}
        onLogin={handleAdminLogin}
      />

      {modalWordOccurrences && (
        <WordDetailModal
          occurrences={modalWordOccurrences}
          onClose={() => setModalWordOccurrences(null)}
          onToggleFavorite={handleToggleFavoriteWord}
          onOpenLesson={openLesson}
          onCopy={handleCopy}
        />
      )}

      <ConfirmModal
        open={Boolean(lessonToDelete)}
        title={`Delete Lesson ${lessonToDelete?.lessonCode ?? ''}?`}
        description={`This will permanently remove Lesson ${lessonToDelete?.lessonCode ?? ''} and its ${
          lessonToDelete?.words.length ?? 0
        } vocabulary words from Part ${lessonToDelete?.partNumber ?? ''}${
          isSupabaseConfigured ? ' in Supabase' : ''
        }. Other lessons in this Part will remain untouched.`}
        confirmLabel="Delete Lesson"
        destructive
        onConfirm={() => void handleConfirmDeleteLesson()}
        onCancel={() => setLessonToDelete(null)}
      />

      <ConfirmModal
        open={confirmDeleteAllOpen}
        title={
          isSupabaseConfigured
            ? 'Reset Personal Browser Progress?'
            : "Delete All Saiful's Vocab Data?"
        }
        description={
          isSupabaseConfigured
            ? 'This clears your personal favorites, quiz history, and revision progress from this browser. Shared vocabulary in Supabase will remain completely intact.'
            : 'This will permanently erase all saved lessons, vocabulary words, favorites, quiz history, and revision progress from this browser. Export a JSON backup first if you want to keep a copy.'
        }
        confirmLabel={isSupabaseConfigured ? 'Reset Browser Progress' : 'Delete Everything'}
        destructive
        onConfirm={handleConfirmDeleteAll}
        onCancel={() => setConfirmDeleteAllOpen(false)}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
