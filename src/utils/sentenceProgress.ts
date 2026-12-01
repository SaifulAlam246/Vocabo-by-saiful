import {
  PersonalStructureProgress,
  SentenceStructure,
  SentenceStructureCategory,
  SentenceStructureProgressStore,
  StructureLearningStatus,
} from '../types/sentenceStructures';

const SENTENCE_PROGRESS_STORAGE_KEY = 'vocabo_sentence_structure_progress_v1';
const LEGACY_SENTENCE_OWNER_KEY = 'vocabo_legacy_sentence_owner_v1';
const SENTENCE_CACHE_STORAGE_KEY = 'vocabo_sentence_structures_cache_v1';
const SENTENCE_CACHE_VERSION = 2;
export const DEFAULT_SENTENCE_CACHE_TTL_MS = 5 * 60 * 1000;

export function getSentenceProgressStorageKey(userId?: string | null): string {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return clean ? `${SENTENCE_PROGRESS_STORAGE_KEY}::${clean}` : SENTENCE_PROGRESS_STORAGE_KEY;
}

export function createEmptyStructureProgress(): PersonalStructureProgress {
  return {
    status: 'not-started',
    isFavorite: false,
    attempts: 0,
    correctCount: 0,
  };
}

export function createEmptySentenceProgressStore(): SentenceStructureProgressStore {
  return { progressById: {}, lastViewedStructureId: null };
}

function normalizeSentenceProgressStore(
  parsed: Partial<SentenceStructureProgressStore> | null | undefined
): SentenceStructureProgressStore {
  if (!parsed || typeof parsed !== 'object') {
    return createEmptySentenceProgressStore();
  }
  return {
    progressById:
      parsed.progressById && typeof parsed.progressById === 'object' ? parsed.progressById : {},
    lastViewedStructureId:
      typeof parsed.lastViewedStructureId === 'string' ? parsed.lastViewedStructureId : null,
  };
}

export function hasMeaningfulSentenceProgress(store: SentenceStructureProgressStore): boolean {
  return Boolean(store.lastViewedStructureId) || Object.keys(store.progressById).length > 0;
}

export function loadSentenceProgress(userId?: string | null): SentenceStructureProgressStore {
  try {
    if (typeof localStorage === 'undefined') {
      return createEmptySentenceProgressStore();
    }
    const scopedKey = getSentenceProgressStorageKey(userId);
    const raw = localStorage.getItem(scopedKey);
    if (raw) {
      return normalizeSentenceProgressStore(
        JSON.parse(raw) as Partial<SentenceStructureProgressStore>
      );
    }

    if (userId) {
      const legacyOwner = localStorage.getItem(LEGACY_SENTENCE_OWNER_KEY);
      if (!legacyOwner || legacyOwner === userId) {
        const legacyRaw = localStorage.getItem(SENTENCE_PROGRESS_STORAGE_KEY);
        if (legacyRaw) {
          const parsedLegacy = normalizeSentenceProgressStore(
            JSON.parse(legacyRaw) as Partial<SentenceStructureProgressStore>
          );
          if (hasMeaningfulSentenceProgress(parsedLegacy)) {
            localStorage.setItem(LEGACY_SENTENCE_OWNER_KEY, userId);
            saveSentenceProgress(parsedLegacy, userId);
            return parsedLegacy;
          }
        }
      }
      return createEmptySentenceProgressStore();
    }

    return createEmptySentenceProgressStore();
  } catch {
    return createEmptySentenceProgressStore();
  }
}

export function saveSentenceProgress(
  store: SentenceStructureProgressStore,
  userId?: string | null
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getSentenceProgressStorageKey(userId), JSON.stringify(store));
  } catch {
    // Ignore localStorage quota issues
  }
}

function rankStatus(status: StructureLearningStatus): number {
  if (status === 'completed') return 2;
  if (status === 'learning') return 1;
  return 0;
}

function pickNewerIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

export function mergeSentenceProgress(
  cloudRaw: Partial<SentenceStructureProgressStore> | null | undefined,
  localRaw: SentenceStructureProgressStore
): SentenceStructureProgressStore {
  const cloud = normalizeSentenceProgressStore(cloudRaw);
  const local = normalizeSentenceProgressStore(localRaw);

  if (!hasMeaningfulSentenceProgress(cloud)) return local;
  if (!hasMeaningfulSentenceProgress(local)) return cloud;

  const progressById: Record<string, PersonalStructureProgress> = { ...local.progressById };
  for (const [id, cp] of Object.entries(cloud.progressById)) {
    const lp = progressById[id];
    if (!lp) {
      progressById[id] = cp;
    } else {
      const status = rankStatus(cp.status) >= rankStatus(lp.status) ? cp.status : lp.status;
      progressById[id] = {
        status,
        isFavorite: Boolean(cp.isFavorite || lp.isFavorite),
        attempts: Math.max(cp.attempts ?? 0, lp.attempts ?? 0),
        correctCount: Math.max(cp.correctCount ?? 0, lp.correctCount ?? 0),
        lastPracticedAt: pickNewerIso(cp.lastPracticedAt, lp.lastPracticedAt),
        completedAt:
          status === 'completed' ? cp.completedAt || lp.completedAt : undefined,
      };
    }
  }

  return {
    progressById,
    lastViewedStructureId: cloud.lastViewedStructureId ?? local.lastViewedStructureId,
  };
}

export function getStructureProgress(
  store: SentenceStructureProgressStore,
  structureId: string
): PersonalStructureProgress {
  return store.progressById[structureId] ?? createEmptyStructureProgress();
}

export function updateStructureStatus(
  store: SentenceStructureProgressStore,
  structureId: string,
  status: StructureLearningStatus
): SentenceStructureProgressStore {
  const prev = getStructureProgress(store, structureId);
  const now = new Date().toISOString();
  const next: PersonalStructureProgress = {
    ...prev,
    status,
    completedAt: status === 'completed' ? prev.completedAt || now : undefined,
    lastPracticedAt: status !== 'not-started' ? prev.lastPracticedAt || now : prev.lastPracticedAt,
  };
  return {
    ...store,
    progressById: {
      ...store.progressById,
      [structureId]: next,
    },
  };
}

export function toggleStructureFavorite(
  store: SentenceStructureProgressStore,
  structureId: string
): SentenceStructureProgressStore {
  const prev = getStructureProgress(store, structureId);
  return {
    ...store,
    progressById: {
      ...store.progressById,
      [structureId]: {
        ...prev,
        isFavorite: !prev.isFavorite,
      },
    },
  };
}

export function recordStructurePracticeAttempt(
  store: SentenceStructureProgressStore,
  structureId: string,
  isCorrect: boolean
): SentenceStructureProgressStore {
  const prev = getStructureProgress(store, structureId);
  const now = new Date().toISOString();
  const nextStatus: StructureLearningStatus =
    prev.status === 'completed' ? 'completed' : 'learning';

  return {
    ...store,
    lastViewedStructureId: structureId,
    progressById: {
      ...store.progressById,
      [structureId]: {
        ...prev,
        status: nextStatus,
        attempts: prev.attempts + 1,
        correctCount: prev.correctCount + (isCorrect ? 1 : 0),
        lastPracticedAt: now,
      },
    },
  };
}

export interface CategoryProgressSummary {
  category: SentenceStructureCategory;
  total: number;
  completed: number;
  learning: number;
  progressPercent: number;
}

export interface SentenceProgressOverview {
  totalStructures: number;
  completedCount: number;
  learningCount: number;
  favoritesCount: number;
  totalAttempts: number;
  totalCorrect: number;
  accuracyPercent: number;
  continueStructure: SentenceStructure | null;
  categoryBreakdown: CategoryProgressSummary[];
}

export function computeSentenceProgressOverview(
  structures: SentenceStructure[],
  categories: SentenceStructureCategory[],
  store: SentenceStructureProgressStore
): SentenceProgressOverview {
  let completedCount = 0;
  let learningCount = 0;
  let favoritesCount = 0;
  let totalAttempts = 0;
  let totalCorrect = 0;

  for (const s of structures) {
    const p = getStructureProgress(store, s.id);
    if (p.status === 'completed') completedCount++;
    else if (p.status === 'learning') learningCount++;
    if (p.isFavorite) favoritesCount++;
    totalAttempts += p.attempts;
    totalCorrect += p.correctCount;
  }

  const accuracyPercent =
    totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0;

  let continueStructure: SentenceStructure | null = null;
  if (structures.length > 0) {
    const sorted = [...structures].sort((a, b) => a.structureNumber - b.structureNumber);
    const lastViewed = store.lastViewedStructureId
      ? sorted.find((s) => s.id === store.lastViewedStructureId)
      : undefined;

    if (lastViewed && getStructureProgress(store, lastViewed.id).status !== 'completed') {
      continueStructure = lastViewed;
    } else {
      continueStructure =
        sorted.find((s) => getStructureProgress(store, s.id).status === 'learning') ??
        sorted.find((s) => getStructureProgress(store, s.id).status !== 'completed') ??
        lastViewed ??
        sorted[0];
    }
  }

  const structuresByCategory = new Map<string, SentenceStructure[]>();
  for (const s of structures) {
    const bucket = structuresByCategory.get(s.categoryId);
    if (bucket) bucket.push(s);
    else structuresByCategory.set(s.categoryId, [s]);
  }

  const categoryBreakdown: CategoryProgressSummary[] = [...categories]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((category) => {
      const items = structuresByCategory.get(category.id) ?? [];
      let completed = 0;
      let learning = 0;
      for (const item of items) {
        const status = getStructureProgress(store, item.id).status;
        if (status === 'completed') completed++;
        else if (status === 'learning') learning++;
      }
      const total = items.length;
      return {
        category,
        total,
        completed,
        learning,
        progressPercent: total > 0 ? Math.round((completed / total) * 100) : 0,
      };
    });

  return {
    totalStructures: structures.length,
    completedCount,
    learningCount,
    favoritesCount,
    totalAttempts,
    totalCorrect,
    accuracyPercent,
    continueStructure,
    categoryBreakdown,
  };
}

export interface CachedSentenceModule {
  version?: number;
  cachedAt: string;
  categories: SentenceStructureCategory[];
  structures: SentenceStructure[];
}

export function isSentenceCacheFresh(
  cached: CachedSentenceModule | null,
  maxAgeMs: number = DEFAULT_SENTENCE_CACHE_TTL_MS
): boolean {
  if (!cached || !cached.cachedAt) return false;
  const ts = Date.parse(cached.cachedAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < maxAgeMs;
}

export function loadCachedSentenceModule(): CachedSentenceModule | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SENTENCE_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSentenceModule;
    if (!parsed || !Array.isArray(parsed.categories) || !Array.isArray(parsed.structures)) {
      return null;
    }
    if (parsed.version !== undefined && parsed.version !== SENTENCE_CACHE_VERSION && parsed.version !== 1) {
      return null;
    }
    return {
      ...parsed,
      version: parsed.version ?? 1,
    };
  } catch {
    return null;
  }
}

export function saveCachedSentenceModule(
  categories: SentenceStructureCategory[],
  structures: SentenceStructure[]
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: CachedSentenceModule = {
      version: SENTENCE_CACHE_VERSION,
      cachedAt: new Date().toISOString(),
      categories,
      structures,
    };
    localStorage.setItem(SENTENCE_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function invalidateCachedSentenceModule(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(SENTENCE_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
