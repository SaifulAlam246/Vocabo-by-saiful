import {
  ActivityStats,
  AppSettings,
  Lesson,
  PartRecord,
  RevisionStatus,
  VocabWord,
} from '../types/vocab';
import { DEFAULT_ACTIVITY, DEFAULT_SETTINGS, loadStore } from './storage';

const PERSONAL_PROGRESS_KEY = 'vocabo_personal_progress_v1';
const CLOUD_SYNC_META_KEY = 'vocabo_cloud_sync_meta_v1';
const LEGACY_PROGRESS_OWNER_KEY = 'vocabo_legacy_progress_owner_v1';
const SUPABASE_CACHE_KEY = 'vocabo_supabase_curriculum_cache_v1';
const CURRICULUM_CACHE_VERSION = 2;
export const DEFAULT_CURRICULUM_CACHE_TTL_MS = 5 * 60 * 1000;

export interface PersonalLessonProgress {
  completed: boolean;
  completedAt?: string;
  completedUpdatedAt?: string;
  storyCompleted?: boolean;
  storyCompletedAt?: string;
  storyCompletedUpdatedAt?: string;
  lastStudiedAt?: string;
  currentWordIndex?: number;
  currentWordUpdatedAt?: string;
  viewedWordIds?: string[];
}

export interface PersonalWordProgress {
  isFavorite: boolean;
  revisionStatus: RevisionStatus;
  reviewCount: number;
  correctCount: number;
  incorrectCount: number;
  difficultCount: number;
  easeIntervalDays?: number;
  lastReviewedAt?: string;
  nextReviewAt?: string;
}

export interface PersonalProgressStore {
  seededFromLegacy: boolean;
  lessonProgressByKey: Record<string, PersonalLessonProgress>;
  wordProgressByKey: Record<string, PersonalWordProgress>;
  settings: AppSettings;
  activity: ActivityStats;
  updatedAt?: string;
}

export interface CloudSyncMeta {
  dirty: boolean;
  lastLocalMutationAt: string | null;
  lastSyncedServerUpdatedAt: string | null;
  lastSyncedAt: string | null;
}

export function getPersonalProgressStorageKey(userId?: string | null): string {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return clean ? `${PERSONAL_PROGRESS_KEY}::${clean}` : PERSONAL_PROGRESS_KEY;
}

function getCloudSyncMetaStorageKey(userId: string): string {
  return `${CLOUD_SYNC_META_KEY}::${userId.trim()}`;
}

export function loadCloudSyncMeta(userId?: string | null): CloudSyncMeta {
  const fallback: CloudSyncMeta = {
    dirty: false,
    lastLocalMutationAt: null,
    lastSyncedServerUpdatedAt: null,
    lastSyncedAt: null,
  };
  if (!userId || typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(getCloudSyncMetaStorageKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CloudSyncMeta>;
    return {
      dirty: Boolean(parsed.dirty),
      lastLocalMutationAt:
        typeof parsed.lastLocalMutationAt === 'string' ? parsed.lastLocalMutationAt : null,
      lastSyncedServerUpdatedAt:
        typeof parsed.lastSyncedServerUpdatedAt === 'string'
          ? parsed.lastSyncedServerUpdatedAt
          : null,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return fallback;
  }
}

export function saveCloudSyncMeta(userId: string, meta: CloudSyncMeta): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getCloudSyncMetaStorageKey(userId), JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function markCloudProgressDirty(
  userId?: string | null,
  mutationAt: string = new Date().toISOString()
): void {
  if (!userId) return;
  const prev = loadCloudSyncMeta(userId);
  saveCloudSyncMeta(userId, {
    ...prev,
    dirty: true,
    lastLocalMutationAt: mutationAt,
  });
}

export function markCloudProgressSynced(
  userId?: string | null,
  serverUpdatedAt?: string | null
): void {
  if (!userId) return;
  const prev = loadCloudSyncMeta(userId);
  const nowIso = new Date().toISOString();
  saveCloudSyncMeta(userId, {
    dirty: false,
    lastLocalMutationAt: prev.lastLocalMutationAt,
    lastSyncedServerUpdatedAt: serverUpdatedAt ?? prev.lastSyncedServerUpdatedAt ?? nowIso,
    lastSyncedAt: nowIso,
  });
}

export function clearCloudSyncMeta(userId?: string | null): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(getCloudSyncMetaStorageKey(userId));
  } catch {
    // Ignore storage access errors
  }
}

export function getLessonProgressKeys(lesson: Pick<Lesson, 'id' | 'lessonCode'>): string[] {
  const keys = [lesson.id];
  if (lesson.lessonCode) keys.push(`code:${lesson.lessonCode}`);
  return keys;
}

export function getWordProgressKeys(
  lesson: Pick<Lesson, 'id' | 'lessonCode'>,
  word: Pick<VocabWord, 'id' | 'word'>
): string[] {
  const keys = [word.id];
  if (lesson.lessonCode && word.word) {
    keys.push(`code:${lesson.lessonCode}::${word.word.trim().toLowerCase()}`);
  }
  return keys;
}

export function createDefaultPersonalProgress(): PersonalProgressStore {
  return {
    seededFromLegacy: true,
    lessonProgressByKey: {},
    wordProgressByKey: {},
    settings: { ...DEFAULT_SETTINGS },
    activity: {
      ...DEFAULT_ACTIVITY,
      activeDates: [],
      dailyActivityCounts: {},
      quizHistory: [],
      revisionHistory: [],
      readingHistory: [],
    },
  };
}

function normalizeLessonProgressEntry(
  raw: Partial<PersonalLessonProgress> | undefined
): PersonalLessonProgress {
  const safeWordIndex =
    typeof raw?.currentWordIndex === 'number' &&
    Number.isFinite(raw.currentWordIndex) &&
    raw.currentWordIndex >= 0
      ? Math.floor(raw.currentWordIndex)
      : undefined;

  const viewedWordIds = Array.isArray(raw?.viewedWordIds)
    ? Array.from(
        new Set(
          raw.viewedWordIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        )
      )
    : undefined;

  return {
    completed: Boolean(raw?.completed),
    ...(typeof raw?.completedAt === 'string' ? { completedAt: raw.completedAt } : {}),
    ...(typeof raw?.completedUpdatedAt === 'string'
      ? { completedUpdatedAt: raw.completedUpdatedAt }
      : {}),
    ...(raw?.storyCompleted !== undefined ? { storyCompleted: Boolean(raw.storyCompleted) } : {}),
    ...(typeof raw?.storyCompletedAt === 'string'
      ? { storyCompletedAt: raw.storyCompletedAt }
      : {}),
    ...(typeof raw?.storyCompletedUpdatedAt === 'string'
      ? { storyCompletedUpdatedAt: raw.storyCompletedUpdatedAt }
      : {}),
    ...(typeof raw?.lastStudiedAt === 'string' ? { lastStudiedAt: raw.lastStudiedAt } : {}),
    ...(safeWordIndex !== undefined ? { currentWordIndex: safeWordIndex } : {}),
    ...(typeof raw?.currentWordUpdatedAt === 'string'
      ? { currentWordUpdatedAt: raw.currentWordUpdatedAt }
      : {}),
    ...(viewedWordIds && viewedWordIds.length > 0 ? { viewedWordIds } : {}),
  };
}

function normalizePersonalProgress(parsed: Partial<PersonalProgressStore>): PersonalProgressStore {
  const rawLessons =
    parsed.lessonProgressByKey && typeof parsed.lessonProgressByKey === 'object'
      ? parsed.lessonProgressByKey
      : {};
  const lessonProgressByKey: Record<string, PersonalLessonProgress> = {};
  for (const [key, val] of Object.entries(rawLessons)) {
    if (key && val && typeof val === 'object') {
      lessonProgressByKey[key] = normalizeLessonProgressEntry(val);
    }
  }

  return {
    seededFromLegacy: Boolean(parsed.seededFromLegacy ?? true),
    lessonProgressByKey,
    wordProgressByKey:
      parsed.wordProgressByKey && typeof parsed.wordProgressByKey === 'object'
        ? parsed.wordProgressByKey
        : {},
    settings: {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings ?? {}),
    },
    activity: {
      ...DEFAULT_ACTIVITY,
      ...(parsed.activity ?? {}),
      activeDates: Array.isArray(parsed.activity?.activeDates)
        ? parsed.activity.activeDates
        : [],
      dailyActivityCounts:
        parsed.activity?.dailyActivityCounts &&
        typeof parsed.activity.dailyActivityCounts === 'object'
          ? parsed.activity.dailyActivityCounts
          : {},
      quizHistory: Array.isArray(parsed.activity?.quizHistory)
        ? parsed.activity.quizHistory
        : [],
      revisionHistory: Array.isArray(parsed.activity?.revisionHistory)
        ? parsed.activity.revisionHistory
        : [],
      readingHistory: Array.isArray(parsed.activity?.readingHistory)
        ? parsed.activity.readingHistory
        : [],
      dailyRevisionTarget:
        parsed.activity?.dailyRevisionTarget === 20 ||
        parsed.activity?.dailyRevisionTarget === 30
          ? parsed.activity.dailyRevisionTarget
          : 10,
    },
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
  };
}

function hasLessonEntryProgress(lp: PersonalLessonProgress): boolean {
  return Boolean(
    lp.completed ||
      lp.storyCompleted ||
      lp.completedAt ||
      lp.storyCompletedAt ||
      lp.completedUpdatedAt ||
      lp.storyCompletedUpdatedAt ||
      (typeof lp.currentWordIndex === 'number' && lp.currentWordIndex > 0) ||
      (Array.isArray(lp.viewedWordIds) && lp.viewedWordIds.length > 0)
  );
}

export function hasMeaningfulPersonalProgress(store: PersonalProgressStore): boolean {
  if (Object.values(store.lessonProgressByKey).some(hasLessonEntryProgress)) return true;
  if (Object.keys(store.wordProgressByKey).length > 0) return true;
  if (store.activity.activeDates.length > 0) return true;
  if (store.activity.quizHistory.length > 0) return true;
  if (store.activity.revisionHistory.length > 0) return true;
  if (store.activity.readingHistory.length > 0) return true;
  if (store.activity.dailyRevisionTarget !== DEFAULT_ACTIVITY.dailyRevisionTarget) return true;
  if (store.settings.theme !== DEFAULT_SETTINGS.theme) return true;
  if (store.settings.lessonsPerPart !== DEFAULT_SETTINGS.lessonsPerPart) return true;
  if (store.settings.wordsPerLesson !== DEFAULT_SETTINGS.wordsPerLesson) return true;
  return false;
}

function hasAnyLessonEntries(store: PersonalProgressStore): boolean {
  return Object.keys(store.lessonProgressByKey).length > 0 || hasMeaningfulPersonalProgress(store);
}

function createEmptyPersonalProgress(): PersonalProgressStore {
  const legacy = loadStore();
  const lessonProgressByKey: Record<string, PersonalLessonProgress> = {};
  const wordProgressByKey: Record<string, PersonalWordProgress> = {};

  for (const lesson of legacy.lessons) {
    if (lesson.completed || lesson.storyCompleted || lesson.lastStudiedAt) {
      const lp: PersonalLessonProgress = {
        completed: Boolean(lesson.completed),
        completedAt: lesson.completedAt,
        storyCompleted: Boolean(lesson.storyCompleted),
        storyCompletedAt: lesson.storyCompletedAt,
        lastStudiedAt: lesson.lastStudiedAt,
      };
      for (const k of getLessonProgressKeys(lesson)) {
        lessonProgressByKey[k] = lp;
      }
    }

    for (const w of lesson.words) {
      if (
        w.isFavorite ||
        w.revisionStatus !== 'new' ||
        w.reviewCount > 0 ||
        w.correctCount > 0 ||
        w.incorrectCount > 0 ||
        w.difficultCount > 0
      ) {
        const wp: PersonalWordProgress = {
          isFavorite: Boolean(w.isFavorite),
          revisionStatus: w.revisionStatus,
          reviewCount: w.reviewCount ?? 0,
          correctCount: w.correctCount ?? 0,
          incorrectCount: w.incorrectCount ?? 0,
          difficultCount: w.difficultCount ?? 0,
          easeIntervalDays: w.easeIntervalDays,
          lastReviewedAt: w.lastReviewedAt,
          nextReviewAt: w.nextReviewAt,
        };
        for (const k of getWordProgressKeys(lesson, w)) {
          wordProgressByKey[k] = wp;
        }
      }
    }
  }

  return normalizePersonalProgress({
    seededFromLegacy: true,
    lessonProgressByKey,
    wordProgressByKey,
    settings: legacy.settings ?? { ...DEFAULT_SETTINGS },
    activity: legacy.activity ?? { ...DEFAULT_ACTIVITY },
  });
}

export function loadPersonalProgress(userId?: string | null): PersonalProgressStore {
  try {
    if (typeof localStorage === 'undefined') {
      return createDefaultPersonalProgress();
    }
    const scopedKey = getPersonalProgressStorageKey(userId);
    const raw = localStorage.getItem(scopedKey);
    if (raw) {
      return normalizePersonalProgress(JSON.parse(raw) as Partial<PersonalProgressStore>);
    }

    if (userId) {
      // One-time safe migration from legacy un-scoped browser progress for the first authenticated user on this browser
      const legacyOwner = localStorage.getItem(LEGACY_PROGRESS_OWNER_KEY);
      if (!legacyOwner || legacyOwner === userId) {
        const legacyRaw = localStorage.getItem(PERSONAL_PROGRESS_KEY);
        const candidate = legacyRaw
          ? normalizePersonalProgress(JSON.parse(legacyRaw) as Partial<PersonalProgressStore>)
          : createEmptyPersonalProgress();
        if (hasMeaningfulPersonalProgress(candidate)) {
          localStorage.setItem(LEGACY_PROGRESS_OWNER_KEY, userId);
          savePersonalProgress(candidate, userId);
          return candidate;
        }
      }
      return createDefaultPersonalProgress();
    }

    const seeded = createEmptyPersonalProgress();
    savePersonalProgress(seeded);
    return seeded;
  } catch {
    return userId ? createDefaultPersonalProgress() : createEmptyPersonalProgress();
  }
}

export function savePersonalProgress(
  progress: PersonalProgressStore,
  userId?: string | null
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getPersonalProgressStorageKey(userId), JSON.stringify(progress));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function parseIsoMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function pickNewerIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return parseIsoMs(a) >= parseIsoMs(b) ? a : b;
}

function resolveTimestampedBoolean(
  cloudVal: boolean | undefined,
  cloudUpdatedAt: string | undefined,
  cloudAt: string | undefined,
  localVal: boolean | undefined,
  localUpdatedAt: string | undefined,
  localAt: string | undefined
): { value: boolean; updatedAt?: string; at?: string } {
  const cBool = Boolean(cloudVal);
  const lBool = Boolean(localVal);

  if (cBool && lBool) {
    return {
      value: true,
      updatedAt: pickNewerIso(cloudUpdatedAt, localUpdatedAt),
      at: pickNewerIso(cloudAt, localAt) || cloudAt || localAt,
    };
  }

  if (!cBool && !lBool) {
    return {
      value: false,
      updatedAt: pickNewerIso(cloudUpdatedAt, localUpdatedAt),
      at: undefined,
    };
  }

  // One side is true and the other is false.
  // Never let an implicit/un-timestamped `false` erase a `true` completion.
  if (cBool && !lBool) {
    if (!localUpdatedAt) {
      return { value: true, updatedAt: cloudUpdatedAt, at: cloudAt };
    }
    const localOffMs = parseIsoMs(localUpdatedAt);
    const cloudTrueMs = Math.max(parseIsoMs(cloudUpdatedAt), parseIsoMs(cloudAt));
    if (cloudTrueMs === 0 || localOffMs > cloudTrueMs) {
      return { value: false, updatedAt: localUpdatedAt, at: undefined };
    }
    return { value: true, updatedAt: cloudUpdatedAt, at: cloudAt };
  }

  // lBool && !cBool
  if (!cloudUpdatedAt) {
    return { value: true, updatedAt: localUpdatedAt, at: localAt };
  }
  const cloudOffMs = parseIsoMs(cloudUpdatedAt);
  const localTrueMs = Math.max(parseIsoMs(localUpdatedAt), parseIsoMs(localAt));
  if (localTrueMs === 0 || cloudOffMs > localTrueMs) {
    return { value: false, updatedAt: cloudUpdatedAt, at: undefined };
  }
  return { value: true, updatedAt: localUpdatedAt, at: localAt };
}

function deduplicateHistoryById<T extends { id: string; date: string }>(
  primary: T[],
  secondary: T[],
  limit = 50
): T[] {
  const byId = new Map<string, T>();
  for (const item of primary) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const item of secondary) {
    if (item?.id && !byId.has(item.id)) byId.set(item.id, item);
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, limit);
}

/**
 * Non-destructively merges cloud progress with local progress.
 * Guarantees an empty or stale local cache can NEVER overwrite newer cloud data.
 */
export function mergePersonalProgress(
  cloudRaw: Partial<PersonalProgressStore> | null | undefined,
  localRaw: PersonalProgressStore
): PersonalProgressStore {
  const cloud = cloudRaw ? normalizePersonalProgress(cloudRaw) : createDefaultPersonalProgress();
  const local = normalizePersonalProgress(localRaw);

  const cloudHasProgress = hasAnyLessonEntries(cloud);
  const localHasProgress = hasAnyLessonEntries(local);

  if (!cloudHasProgress) return local;
  if (!localHasProgress) return cloud;

  const lessonProgressByKey: Record<string, PersonalLessonProgress> = {
    ...local.lessonProgressByKey,
  };
  for (const [k, cp] of Object.entries(cloud.lessonProgressByKey)) {
    const lp = lessonProgressByKey[k];
    if (!lp) {
      lessonProgressByKey[k] = cp;
    } else {
      const resolvedCompleted = resolveTimestampedBoolean(
        cp.completed,
        cp.completedUpdatedAt,
        cp.completedAt,
        lp.completed,
        lp.completedUpdatedAt,
        lp.completedAt
      );
      const resolvedStoryCompleted = resolveTimestampedBoolean(
        cp.storyCompleted,
        cp.storyCompletedUpdatedAt,
        cp.storyCompletedAt,
        lp.storyCompleted,
        lp.storyCompletedUpdatedAt,
        lp.storyCompletedAt
      );

      const cloudPosMs = parseIsoMs(cp.currentWordUpdatedAt);
      const localPosMs = parseIsoMs(lp.currentWordUpdatedAt);
      let currentWordIndex: number | undefined;
      let currentWordUpdatedAt: string | undefined;

      if (cloudPosMs > localPosMs) {
        currentWordIndex = cp.currentWordIndex;
        currentWordUpdatedAt = cp.currentWordUpdatedAt;
      } else if (localPosMs > cloudPosMs) {
        currentWordIndex = lp.currentWordIndex;
        currentWordUpdatedAt = lp.currentWordUpdatedAt;
      } else {
        const cIdx = typeof cp.currentWordIndex === 'number' ? cp.currentWordIndex : undefined;
        const lIdx = typeof lp.currentWordIndex === 'number' ? lp.currentWordIndex : undefined;
        if (cIdx !== undefined && lIdx !== undefined) {
          currentWordIndex = Math.max(cIdx, lIdx);
        } else {
          currentWordIndex = cIdx ?? lIdx;
        }
        currentWordUpdatedAt = pickNewerIso(cp.currentWordUpdatedAt, lp.currentWordUpdatedAt);
      }

      const viewedSet = new Set<string>([
        ...(Array.isArray(lp.viewedWordIds) ? lp.viewedWordIds : []),
        ...(Array.isArray(cp.viewedWordIds) ? cp.viewedWordIds : []),
      ]);
      const viewedWordIds = viewedSet.size > 0 ? Array.from(viewedSet) : undefined;

      lessonProgressByKey[k] = {
        completed: resolvedCompleted.value,
        ...(resolvedCompleted.at ? { completedAt: resolvedCompleted.at } : {}),
        ...(resolvedCompleted.updatedAt ? { completedUpdatedAt: resolvedCompleted.updatedAt } : {}),
        ...(cp.storyCompleted !== undefined || lp.storyCompleted !== undefined
          ? { storyCompleted: resolvedStoryCompleted.value }
          : {}),
        ...(resolvedStoryCompleted.at ? { storyCompletedAt: resolvedStoryCompleted.at } : {}),
        ...(resolvedStoryCompleted.updatedAt
          ? { storyCompletedUpdatedAt: resolvedStoryCompleted.updatedAt }
          : {}),
        lastStudiedAt: pickNewerIso(cp.lastStudiedAt, lp.lastStudiedAt),
        ...(currentWordIndex !== undefined ? { currentWordIndex } : {}),
        ...(currentWordUpdatedAt ? { currentWordUpdatedAt } : {}),
        ...(viewedWordIds ? { viewedWordIds } : {}),
      };
    }
  }

  const wordProgressByKey: Record<string, PersonalWordProgress> = {
    ...local.wordProgressByKey,
  };
  for (const [k, cw] of Object.entries(cloud.wordProgressByKey)) {
    const lw = wordProgressByKey[k];
    if (!lw) {
      wordProgressByKey[k] = cw;
    } else {
      const cloudNewer =
        parseIsoMs(cw.lastReviewedAt) >= parseIsoMs(lw.lastReviewedAt) &&
        cw.reviewCount >= lw.reviewCount;
      const primary = cloudNewer ? cw : lw;
      wordProgressByKey[k] = {
        isFavorite: Boolean(cw.isFavorite || lw.isFavorite),
        revisionStatus: primary.revisionStatus,
        reviewCount: Math.max(cw.reviewCount, lw.reviewCount),
        correctCount: Math.max(cw.correctCount, lw.correctCount),
        incorrectCount: Math.max(cw.incorrectCount, lw.incorrectCount),
        difficultCount: Math.max(cw.difficultCount, lw.difficultCount),
        easeIntervalDays: primary.easeIntervalDays,
        lastReviewedAt: pickNewerIso(cw.lastReviewedAt, lw.lastReviewedAt),
        nextReviewAt: primary.nextReviewAt,
      };
    }
  }

  const activeDates = Array.from(
    new Set([...cloud.activity.activeDates, ...local.activity.activeDates])
  ).sort();

  const dailyActivityCounts: Record<string, number> = {
    ...local.activity.dailyActivityCounts,
  };
  for (const [day, count] of Object.entries(cloud.activity.dailyActivityCounts)) {
    dailyActivityCounts[day] = Math.max(count ?? 0, dailyActivityCounts[day] ?? 0);
  }

  const cloudNonDefaultSettings =
    cloud.settings.theme !== DEFAULT_SETTINGS.theme ||
    cloud.settings.lessonsPerPart !== DEFAULT_SETTINGS.lessonsPerPart ||
    cloud.settings.wordsPerLesson !== DEFAULT_SETTINGS.wordsPerLesson;

  return {
    seededFromLegacy: true,
    lessonProgressByKey,
    wordProgressByKey,
    settings:
      parseIsoMs(local.updatedAt) > parseIsoMs(cloud.updatedAt) && !cloudNonDefaultSettings
        ? local.settings
        : cloudNonDefaultSettings || Object.keys(cloud.wordProgressByKey).length > 0
          ? cloud.settings
          : local.settings,
    activity: {
      activeDates,
      dailyActivityCounts,
      quizHistory: deduplicateHistoryById(
        cloud.activity.quizHistory,
        local.activity.quizHistory,
        50
      ),
      revisionHistory: deduplicateHistoryById(
        cloud.activity.revisionHistory,
        local.activity.revisionHistory,
        50
      ),
      readingHistory: deduplicateHistoryById(
        cloud.activity.readingHistory,
        local.activity.readingHistory,
        50
      ),
      dailyRevisionTarget:
        cloud.activity.dailyRevisionTarget !== 10
          ? cloud.activity.dailyRevisionTarget
          : local.activity.dailyRevisionTarget,
    },
    updatedAt: pickNewerIso(cloud.updatedAt, local.updatedAt),
  };
}

export function applyPersonalProgressToLessons(
  sharedLessons: Lesson[],
  progress: PersonalProgressStore
): Lesson[] {
  return sharedLessons.map((lesson) => {
    const lessonKeys = getLessonProgressKeys(lesson);
    const lp =
      lessonKeys.map((k) => progress.lessonProgressByKey[k]).find(Boolean) ?? null;

    const mergedWords = lesson.words.map((word) => {
      const wordKeys = getWordProgressKeys(lesson, word);
      const wp = wordKeys.map((k) => progress.wordProgressByKey[k]).find(Boolean) ?? null;
      if (!wp) return word;
      return {
        ...word,
        isFavorite: wp.isFavorite,
        revisionStatus: wp.revisionStatus,
        reviewCount: wp.reviewCount,
        correctCount: wp.correctCount,
        incorrectCount: wp.incorrectCount,
        difficultCount: wp.difficultCount,
        easeIntervalDays: wp.easeIntervalDays,
        lastReviewedAt: wp.lastReviewedAt,
        nextReviewAt: wp.nextReviewAt,
      };
    });

    if (!lp) {
      return { ...lesson, words: mergedWords };
    }

    return {
      ...lesson,
      completed: lp.completed,
      completedAt: lp.completedAt,
      storyCompleted: lp.storyCompleted,
      storyCompletedAt: lp.storyCompletedAt,
      lastStudiedAt: lp.lastStudiedAt,
      currentWordIndex: lp.currentWordIndex,
      viewedWordIds: lp.viewedWordIds,
      words: mergedWords,
    };
  });
}

export function clearPersonalProgress(userId?: string | null): PersonalProgressStore {
  const cleared = createDefaultPersonalProgress();
  savePersonalProgress(cleared, userId);
  clearCloudSyncMeta(userId);
  return cleared;
}

export interface CachedSupabaseCurriculum {
  version?: number;
  cachedAt: string;
  parts: PartRecord[];
  lessons: Lesson[];
}

export function isCurriculumCacheFresh(
  cached: CachedSupabaseCurriculum | null,
  maxAgeMs: number = DEFAULT_CURRICULUM_CACHE_TTL_MS
): boolean {
  if (!cached || !cached.cachedAt) return false;
  const ts = Date.parse(cached.cachedAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < maxAgeMs;
}

export function loadCachedSupabaseCurriculum(): CachedSupabaseCurriculum | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SUPABASE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSupabaseCurriculum;
    if (!parsed || !Array.isArray(parsed.lessons)) return null;
    if (parsed.version !== undefined && parsed.version !== CURRICULUM_CACHE_VERSION && parsed.version !== 1) {
      return null;
    }
    return {
      version: parsed.version ?? 1,
      cachedAt: parsed.cachedAt || new Date().toISOString(),
      parts: Array.isArray(parsed.parts) ? parsed.parts : [],
      lessons: parsed.lessons,
    };
  } catch {
    return null;
  }
}

export function saveCachedSupabaseCurriculum(parts: PartRecord[], lessons: Lesson[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: CachedSupabaseCurriculum = {
      version: CURRICULUM_CACHE_VERSION,
      cachedAt: new Date().toISOString(),
      parts,
      lessons,
    };
    localStorage.setItem(SUPABASE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota errors
  }
}

export function invalidateCachedSupabaseCurriculum(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(SUPABASE_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Reads existing localStorage curriculum without modifying or deleting it,
 * so Admins can safely preview and migrate legacy data to Supabase.
 */
export function readLegacyLocalLessons(): Lesson[] {
  try {
    const store = loadStore();
    return Array.isArray(store.lessons) ? store.lessons : [];
  } catch {
    return [];
  }
}
