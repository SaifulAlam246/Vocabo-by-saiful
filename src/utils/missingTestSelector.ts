import {
  buildConsolidatedVocabItem,
  consolidateEntriesByNormalizedWord,
  type ExtractedPdfVocabItem,
} from './oxfordPdfExtractor';
import {
  createExistingVocabularyMatcher,
  getPrimaryCefr,
  normalizeHeadwordKey,
  parsePosCefrDescriptorFacets,
  type ExistingVocabSignatureRow,
} from './vocabIdentity';

export interface MissingTestSelectionAudit {
  existingDatabaseRowsCount: number;
  totalExtractedCount: number;
  existingInDbEntries: ExtractedPdfVocabItem[];
  missingEntries: ExtractedPdfVocabItem[];
  selectedTestEntries: ExtractedPdfVocabItem[];
  missingCefrBreakdown: Record<string, number>;
  selectedCefrBreakdown: Record<string, number>;
}

const TARGET_MIX_ORDER = ['A1', 'A2', 'B1', 'B2'] as const;

function initCefrCounts(): Record<string, number> {
  return {
    A1: 0,
    A2: 0,
    B1: 0,
    B2: 0,
    C1: 0,
    C2: 0,
    Unspecified: 0,
  };
}

function countByCefr(entries: ExtractedPdfVocabItem[]): Record<string, number> {
  const counts = initCefrCounts();
  for (const item of entries) {
    const level = getPrimaryCefr(item.cefrLevel) || 'Unspecified';
    counts[level] = (counts[level] ?? 0) + 1;
  }
  return counts;
}

/**
 * Selects up to `targetCount` (default 30) genuinely missing unique words using a balanced
 * round-robin distribution across A1, A2, B1, and B2 while preserving all POS, CEFR, and senses.
 */
export function selectBalancedMissingEntries(
  missingEntries: ExtractedPdfVocabItem[],
  targetCount = 30
): ExtractedPdfVocabItem[] {
  const uniqueByWord: ExtractedPdfVocabItem[] = [];
  const seenPre = new Set<string>();
  for (const entry of missingEntries) {
    const key = normalizeHeadwordKey(entry.word);
    if (!key || seenPre.has(key)) continue;
    seenPre.add(key);
    uniqueByWord.push(entry);
  }

  if (uniqueByWord.length <= targetCount) {
    return uniqueByWord;
  }

  const buckets: Record<string, ExtractedPdfVocabItem[]> = {
    A1: [],
    A2: [],
    B1: [],
    B2: [],
    other: [],
  };

  for (const entry of uniqueByWord) {
    const cefr = getPrimaryCefr(entry.cefrLevel);
    if (cefr === 'A1' || cefr === 'A2' || cefr === 'B1' || cefr === 'B2') {
      buckets[cefr].push(entry);
    } else {
      buckets.other.push(entry);
    }
  }

  const cursors: Record<string, number> = {
    A1: 0,
    A2: 0,
    B1: 0,
    B2: 0,
    other: 0,
  };

  const selected: ExtractedPdfVocabItem[] = [];
  const usedWordKeys = new Set<string>();

  const pushNextFromBucket = (bucketName: string, spreadStep: number): boolean => {
    const list = buckets[bucketName];
    if (!list || list.length === 0) return false;
    while (cursors[bucketName] < list.length) {
      const idx = cursors[bucketName];
      cursors[bucketName] += spreadStep;
      const item = list[idx];
      if (!item) continue;
      const wordKey = normalizeHeadwordKey(item.word);
      if (!wordKey || usedWordKeys.has(wordKey)) continue;
      usedWordKeys.add(wordKey);
      selected.push(item);
      return true;
    }
    return false;
  };

  const perLevelTarget = Math.max(1, Math.ceil(targetCount / TARGET_MIX_ORDER.length));
  const strides: Record<string, number> = {
    A1: Math.max(1, Math.floor((buckets.A1.length || 1) / perLevelTarget)),
    A2: Math.max(1, Math.floor((buckets.A2.length || 1) / perLevelTarget)),
    B1: Math.max(1, Math.floor((buckets.B1.length || 1) / perLevelTarget)),
    B2: Math.max(1, Math.floor((buckets.B2.length || 1) / perLevelTarget)),
  };

  let progressed = true;
  while (selected.length < targetCount && progressed) {
    progressed = false;
    for (const lvl of TARGET_MIX_ORDER) {
      if (selected.length >= targetCount) break;
      if (pushNextFromBucket(lvl, strides[lvl])) {
        progressed = true;
      }
    }
  }

  if (selected.length < targetCount) {
    for (const key of ['A1', 'A2', 'B1', 'B2', 'other']) {
      cursors[key] = 0;
    }
    let progressedFallback = true;
    while (selected.length < targetCount && progressedFallback) {
      progressedFallback = false;
      for (const key of [...TARGET_MIX_ORDER, 'other']) {
        if (selected.length >= targetCount) break;
        if (pushNextFromBucket(key, 1)) {
          progressedFallback = true;
        }
      }
    }
  }

  return selected;
}

/**
 * Consolidates entries by normalized word (case-insensitive) BEFORE comparing against existing
 * Supabase `vocabulary_words` rows (read-only). Preserves every distinct missing POS, CEFR level,
 * and sense on each unique word while excluding any facets already present in Supabase.
 */
export function auditExtractedAgainstExistingAndSelectTestSample(
  extractedEntries: ExtractedPdfVocabItem[],
  existingDbRows: ExistingVocabSignatureRow[],
  targetCount = 30
): MissingTestSelectionAudit {
  const { consolidated: uniqueWords } = consolidateEntriesByNormalizedWord(extractedEntries);
  const matcher = createExistingVocabularyMatcher(existingDbRows);

  const existingInDbEntries: ExtractedPdfVocabItem[] = [];
  const missingEntries: ExtractedPdfVocabItem[] = [];

  for (const item of uniqueWords) {
    const allFacets =
      Array.isArray(item.senses) && item.senses.length > 0
        ? item.senses
        : parsePosCefrDescriptorFacets(item.partOfSpeech, item.cefrLevel, item.senseHint);

    const missingFacets = matcher.getMissingFacets({
      word: item.word,
      partOfSpeech: item.partOfSpeech,
      cefrLevel: item.cefrLevel,
      senseHint: item.senseHint,
      senses: allFacets,
    });

    if (missingFacets.length === 0) {
      existingInDbEntries.push(item);
    } else if (missingFacets.length >= allFacets.length) {
      missingEntries.push(item);
    } else {
      // Partial overlap: keep ONLY the genuinely missing POS/CEFR facets under this unique word
      missingEntries.push(
        buildConsolidatedVocabItem(item.word, missingFacets, {
          sourcePage: item.sourcePage,
          rawLines: item.rawLine ? [item.rawLine] : [],
        })
      );
    }
  }

  const selectedTestEntries = selectBalancedMissingEntries(missingEntries, targetCount);

  return {
    existingDatabaseRowsCount: existingDbRows.length,
    totalExtractedCount: uniqueWords.length,
    existingInDbEntries,
    missingEntries,
    selectedTestEntries,
    missingCefrBreakdown: countByCefr(missingEntries),
    selectedCefrBreakdown: countByCefr(selectedTestEntries),
  };
}
