import { ActivityStats, Lesson } from '../types/vocab';
import { SentenceStructure } from '../types/sentenceStructures';
import {
  PracticeCategory,
  PracticeDifficulty,
  PracticeQuestionAttempt,
  PracticeSessionRecord,
  PracticeStudioProgressStore,
  WeakPracticeItem,
} from '../types/practiceStudio';
import { calculateStreakMetrics, isWordDueForReview } from './spacedRepetition';

const PRACTICE_STUDIO_STORAGE_KEY = 'vocabo_practice_studio_v1';
const LEGACY_STUDIO_OWNER_KEY = 'vocabo_legacy_studio_owner_v1';

export function getPracticeStudioStorageKey(userId?: string | null): string {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return clean ? `${PRACTICE_STUDIO_STORAGE_KEY}::${clean}` : PRACTICE_STUDIO_STORAGE_KEY;
}

export function createEmptyPracticeStudioProgress(): PracticeStudioProgressStore {
  return {
    version: 1,
    totalAttempted: 0,
    totalCorrect: 0,
    sessions: [],
    weakWordsById: {},
    weakStructuresById: {},
  };
}

function normalizePracticeStudioProgress(
  parsed: Partial<PracticeStudioProgressStore> | null | undefined
): PracticeStudioProgressStore {
  if (!parsed || typeof parsed !== 'object') {
    return createEmptyPracticeStudioProgress();
  }
  return {
    version: typeof parsed.version === 'number' ? parsed.version : 1,
    totalAttempted: typeof parsed.totalAttempted === 'number' ? parsed.totalAttempted : 0,
    totalCorrect: typeof parsed.totalCorrect === 'number' ? parsed.totalCorrect : 0,
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
    weakWordsById:
      parsed.weakWordsById && typeof parsed.weakWordsById === 'object' ? parsed.weakWordsById : {},
    weakStructuresById:
      parsed.weakStructuresById && typeof parsed.weakStructuresById === 'object'
        ? parsed.weakStructuresById
        : {},
  };
}

export function hasMeaningfulPracticeStudioProgress(store: PracticeStudioProgressStore): boolean {
  return (
    store.totalAttempted > 0 ||
    store.sessions.length > 0 ||
    Object.keys(store.weakWordsById).length > 0 ||
    Object.keys(store.weakStructuresById).length > 0
  );
}

export function loadPracticeStudioProgress(userId?: string | null): PracticeStudioProgressStore {
  try {
    if (typeof localStorage === 'undefined') {
      return createEmptyPracticeStudioProgress();
    }
    const scopedKey = getPracticeStudioStorageKey(userId);
    const raw = localStorage.getItem(scopedKey);
    if (raw) {
      return normalizePracticeStudioProgress(
        JSON.parse(raw) as Partial<PracticeStudioProgressStore>
      );
    }

    if (userId) {
      const legacyOwner = localStorage.getItem(LEGACY_STUDIO_OWNER_KEY);
      if (!legacyOwner || legacyOwner === userId) {
        const legacyRaw = localStorage.getItem(PRACTICE_STUDIO_STORAGE_KEY);
        if (legacyRaw) {
          const parsedLegacy = normalizePracticeStudioProgress(
            JSON.parse(legacyRaw) as Partial<PracticeStudioProgressStore>
          );
          if (hasMeaningfulPracticeStudioProgress(parsedLegacy)) {
            localStorage.setItem(LEGACY_STUDIO_OWNER_KEY, userId);
            savePracticeStudioProgress(parsedLegacy, userId);
            return parsedLegacy;
          }
        }
      }
      return createEmptyPracticeStudioProgress();
    }

    return createEmptyPracticeStudioProgress();
  } catch {
    return createEmptyPracticeStudioProgress();
  }
}

export function savePracticeStudioProgress(
  store: PracticeStudioProgressStore,
  userId?: string | null
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getPracticeStudioStorageKey(userId), JSON.stringify(store));
  } catch {
    // Ignore localStorage quota failures gracefully
  }
}

function mergeWeakMap(
  cloudMap: Record<string, WeakPracticeItem>,
  localMap: Record<string, WeakPracticeItem>
): Record<string, WeakPracticeItem> {
  const merged: Record<string, WeakPracticeItem> = { ...localMap };
  for (const [id, cw] of Object.entries(cloudMap)) {
    const lw = merged[id];
    if (!lw) {
      merged[id] = cw;
    } else {
      const cloudNewer =
        (Date.parse(cw.lastPracticedAt || '') || 0) >= (Date.parse(lw.lastPracticedAt || '') || 0);
      merged[id] = cloudNewer
        ? { ...cw, missCount: Math.max(cw.missCount, lw.missCount) }
        : { ...lw, missCount: Math.max(cw.missCount, lw.missCount) };
    }
  }
  return merged;
}

export function mergePracticeStudioProgress(
  cloudRaw: Partial<PracticeStudioProgressStore> | null | undefined,
  localRaw: PracticeStudioProgressStore
): PracticeStudioProgressStore {
  const cloud = normalizePracticeStudioProgress(cloudRaw);
  const local = normalizePracticeStudioProgress(localRaw);

  if (!hasMeaningfulPracticeStudioProgress(cloud)) return local;
  if (!hasMeaningfulPracticeStudioProgress(local)) return cloud;

  const byId = new Map<string, PracticeSessionRecord>();
  for (const s of cloud.sessions) {
    if (s?.id) byId.set(s.id, s);
  }
  let addedAttempted = 0;
  let addedCorrect = 0;
  for (const s of local.sessions) {
    if (s?.id && !byId.has(s.id)) {
      byId.set(s.id, s);
      addedAttempted += s.questionCount ?? 0;
      addedCorrect += s.correctCount ?? 0;
    }
  }

  const sessions = Array.from(byId.values())
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 60);

  return {
    version: Math.max(cloud.version, local.version),
    totalAttempted: Math.max(cloud.totalAttempted + addedAttempted, local.totalAttempted),
    totalCorrect: Math.max(cloud.totalCorrect + addedCorrect, local.totalCorrect),
    sessions,
    weakWordsById: mergeWeakMap(cloud.weakWordsById, local.weakWordsById),
    weakStructuresById: mergeWeakMap(cloud.weakStructuresById, local.weakStructuresById),
  };
}

export function recordPracticeSessionResult(
  store: PracticeStudioProgressStore,
  session: PracticeSessionRecord,
  attempts: PracticeQuestionAttempt[]
): PracticeStudioProgressStore {
  const now = new Date().toISOString();
  const nextWeakWords = { ...store.weakWordsById };
  const nextWeakStructures = { ...store.weakStructuresById };

  for (const att of attempts) {
    const q = att.question;
    const targetMap = q.domain === 'vocabulary' ? nextWeakWords : nextWeakStructures;
    const existing = targetMap[q.sourceId];

    if (!att.firstAttemptCorrect) {
      targetMap[q.sourceId] = {
        id: q.sourceId,
        domain: q.domain,
        label: q.sourceLabel,
        subLabel: q.promptBangla || q.expectedAnswer,
        sourceMeta: q.sourceMeta,
        missCount: (existing?.missCount ?? 0) + 1,
        correctStreak: 0,
        lastMissedAt: now,
        lastPracticedAt: now,
      };
    } else if (existing) {
      const nextStreak = existing.correctStreak + 1;
      if (nextStreak >= 2) {
        delete targetMap[q.sourceId];
      } else {
        targetMap[q.sourceId] = {
          ...existing,
          correctStreak: nextStreak,
          lastPracticedAt: now,
        };
      }
    }
  }

  return {
    version: 1,
    totalAttempted: store.totalAttempted + session.questionCount,
    totalCorrect: store.totalCorrect + session.correctCount,
    sessions: [session, ...store.sessions].slice(0, 60),
    weakWordsById: nextWeakWords,
    weakStructuresById: nextWeakStructures,
  };
}

export interface PracticeStudioRecommendation {
  title: string;
  description: string;
  category: PracticeCategory;
  questionCount: 5 | 10 | 15 | 20;
  difficulty: PracticeDifficulty;
  useWeakFocus: boolean;
}

export interface PracticeStudioDashboardStats {
  totalAttempted: number;
  totalCorrect: number;
  accuracyPercent: number;
  currentStreak: number;
  hasReliableStreak: boolean;
  recentSessions: PracticeSessionRecord[];
  weakWords: WeakPracticeItem[];
  weakStructures: WeakPracticeItem[];
}

export function computePracticeStudioDashboardStats(
  store: PracticeStudioProgressStore,
  activity?: ActivityStats
): PracticeStudioDashboardStats {
  const accuracyPercent =
    store.totalAttempted > 0
      ? Math.round((store.totalCorrect / store.totalAttempted) * 100)
      : 0;

  const activeDates = activity?.activeDates ?? [];
  const streak = calculateStreakMetrics(activeDates);

  const weakWords = Object.values(store.weakWordsById).sort(
    (a, b) => b.missCount - a.missCount || b.lastMissedAt.localeCompare(a.lastMissedAt)
  );
  const weakStructures = Object.values(store.weakStructuresById).sort(
    (a, b) => b.missCount - a.missCount || b.lastMissedAt.localeCompare(a.lastMissedAt)
  );

  return {
    totalAttempted: store.totalAttempted,
    totalCorrect: store.totalCorrect,
    accuracyPercent,
    currentStreak: streak.currentStreak,
    hasReliableStreak: activeDates.length > 0,
    recentSessions: store.sessions.slice(0, 6),
    weakWords,
    weakStructures,
  };
}

export function buildRecommendedPracticeSession(
  store: PracticeStudioProgressStore,
  lessons: Lesson[],
  structures: SentenceStructure[]
): PracticeStudioRecommendation {
  const weakWordCount = Object.keys(store.weakWordsById).length;
  const weakStructCount = Object.keys(store.weakStructuresById).length;
  const dueWordCount = lessons.reduce(
    (sum, l) => sum + l.words.filter((w) => isWordDueForReview(w)).length,
    0
  );
  const totalWords = lessons.reduce((sum, l) => sum + l.words.length, 0);

  if (weakWordCount > 0 && weakStructCount > 0) {
    return {
      title: 'Revision Focus: Weak Words & Structures',
      description: `Review ${weakWordCount} challenging word${weakWordCount === 1 ? '' : 's'} and ${weakStructCount} tricky pattern${weakStructCount === 1 ? '' : 's'} from past sessions.`,
      category: 'mixed',
      questionCount: 10,
      difficulty: 'medium',
      useWeakFocus: true,
    };
  }

  if (weakWordCount > 0) {
    return {
      title: 'Strengthen Weak Vocabulary',
      description: `Focus on ${weakWordCount} vocabulary word${weakWordCount === 1 ? '' : 's'} that need extra reinforcement.`,
      category: 'vocabulary',
      questionCount: weakWordCount >= 8 ? 10 : 5,
      difficulty: 'medium',
      useWeakFocus: true,
    };
  }

  if (weakStructCount > 0) {
    return {
      title: 'Strengthen Sentence Patterns',
      description: `Target ${weakStructCount} sentence structure${weakStructCount === 1 ? '' : 's'} where mistakes occurred previously.`,
      category: 'sentence-structures',
      questionCount: weakStructCount >= 6 ? 10 : 5,
      difficulty: 'medium',
      useWeakFocus: true,
    };
  }

  if (dueWordCount > 0 && structures.length > 0) {
    return {
      title: 'Daily Mixed Mastery Session',
      description: `Combine ${Math.min(dueWordCount, 10)} due vocabulary words with everyday sentence structures.`,
      category: 'mixed',
      questionCount: 10,
      difficulty: 'medium',
      useWeakFocus: false,
    };
  }

  if (totalWords > 0 && structures.length > 0) {
    return {
      title: 'Balanced Mixed Starter Session',
      description: 'Practice published Oxford 3000 vocabulary alongside natural sentence patterns.',
      category: 'mixed',
      questionCount: 10,
      difficulty: 'easy',
      useWeakFocus: false,
    };
  }

  if (structures.length > 0) {
    return {
      title: 'Sentence Structure Builder',
      description: 'Practice translating, completing, and correcting practical English patterns.',
      category: 'sentence-structures',
      questionCount: 5,
      difficulty: 'easy',
      useWeakFocus: false,
    };
  }

  return {
    title: 'Vocabulary Active Recall',
    description: 'Build speed and accuracy across meanings, context blanks, and synonyms.',
    category: 'vocabulary',
    questionCount: 5,
    difficulty: 'easy',
    useWeakFocus: false,
  };
}
