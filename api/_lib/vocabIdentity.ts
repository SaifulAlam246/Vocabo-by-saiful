export const VALID_CEFR_LEVELS = new Set(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
const CEFR_ORDER: Record<string, number> = {
  A1: 1,
  A2: 2,
  B1: 3,
  B2: 4,
  C1: 5,
  C2: 6,
};

const POS_CANONICAL_MAP: Record<string, string> = {
  n: 'noun',
  noun: 'noun',
  v: 'verb',
  verb: 'verb',
  adj: 'adjective',
  adjective: 'adjective',
  adv: 'adverb',
  adverb: 'adverb',
  prep: 'preposition',
  preposition: 'preposition',
  conj: 'conjunction',
  conjunction: 'conjunction',
  pron: 'pronoun',
  pronoun: 'pronoun',
  det: 'determiner',
  determiner: 'determiner',
  exclam: 'exclamation',
  excl: 'exclamation',
  exclamation: 'exclamation',
  interj: 'interjection',
  interjection: 'interjection',
  aux: 'auxiliary verb',
  auxiliary: 'auxiliary verb',
  'auxiliary verb': 'auxiliary verb',
  modal: 'modal verb',
  'modal verb': 'modal verb',
  num: 'number',
  number: 'number',
  art: 'article',
  article: 'article',
  phr: 'phrase',
  phrase: 'phrase',
  'phrasal verb': 'phrasal verb',
  idiom: 'idiom',
  'indefinite article': 'indefinite article',
  'definite article': 'definite article',
  'infinitive marker': 'infinitive marker',
  prefix: 'prefix',
  suffix: 'suffix',
};

export interface ExistingVocabSignatureRow {
  word: string;
  partOfSpeech?: string | null;
  cefrLevel?: string | null;
}

export interface VocabSenseFacet {
  partOfSpeech: string;
  cefrLevel: string;
  senseHint?: string;
}

export interface VocabSenseCandidate {
  word: string;
  partOfSpeech?: string | null;
  cefrLevel?: string | null;
  senseHint?: string | null;
  senses?: VocabSenseFacet[];
}

export function normalizeHeadwordKey(rawWord: string): string {
  const normalized = rawWord
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]+$/g, '')
    .trim()
    .toLowerCase();

  if (normalized === 'a / an' || normalized === 'a/an') {
    return 'a, an';
  }
  return normalized;
}

export function canonicalizeSinglePos(rawToken: string): string {
  const cleaned = rawToken
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[.]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned || cleaned === 'word') return '';
  return POS_CANONICAL_MAP[cleaned] || cleaned;
}

export function normalizePosTokens(rawPos: string | null | undefined): string[] {
  if (!rawPos) return [];
  const cleaned = rawPos
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[.]+/g, '');
  if (!cleaned || cleaned === 'word') return [];

  const tokens = cleaned
    .split(/\s*[,/&;]+\s*/)
    .map((t) => t.replace(/\.+$/, '').trim())
    .map((t) => POS_CANONICAL_MAP[t] || t)
    .filter((t) => Boolean(t && t !== 'word'));

  return Array.from(new Set(tokens)).sort();
}

export function normalizePosString(rawPos: string | null | undefined): string {
  return normalizePosTokens(rawPos).join(', ');
}

/**
 * Preserves merged POS+CEFR descriptor labels such as `"noun (A1), adverb (A1), adjective (A2), verb (B2)"`
 * while normalizing abbreviations cleanly.
 */
export function normalizePosDescriptorPreservingLevels(rawPos: string | null | undefined): string {
  if (!rawPos) return '';
  const trimmed = rawPos.trim();
  if (!trimmed) return '';

  if (/\([^)]+\)/.test(trimmed)) {
    const clauses = trimmed
      .split(/\s*,\s*(?![^()]*\))/)
      .map((part) => {
        const m = part.trim().match(/^(.+?)\s*\(([^()]+)\)\s*$/);
        if (!m) {
          return canonicalizeSinglePos(part);
        }
        const pos = canonicalizeSinglePos(m[1]);
        const detail = m[2].trim();
        if (!pos) return '';
        return `${pos} (${detail})`;
      })
      .filter(Boolean);
    return Array.from(new Set(clauses)).join(', ');
  }

  return normalizePosString(trimmed);
}

export function extractCefrTokens(rawCefr: string | null | undefined): string[] {
  if (!rawCefr) return [];
  const matches = rawCefr.toUpperCase().match(/\b(A1|A2|B1|B2|C1|C2)\b/g) ?? [];
  const unique = Array.from(new Set(matches.filter((m) => VALID_CEFR_LEVELS.has(m))));
  return unique.sort((a, b) => (CEFR_ORDER[a] ?? 99) - (CEFR_ORDER[b] ?? 99));
}

export function normalizeCefr(rawCefr: string | null | undefined): string {
  return extractCefrTokens(rawCefr).join(', ');
}

export function getPrimaryCefr(rawCefr: string | null | undefined): string {
  const tokens = extractCefrTokens(rawCefr);
  return tokens[0] ?? '';
}

export function normalizeSenseHint(rawHint: string | null | undefined): string {
  if (!rawHint) return '';
  return rawHint.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function parsePosCefrDescriptorFacets(
  rawPos: string | null | undefined,
  fallbackCefr: string | null | undefined,
  fallbackSenseHint: string | null | undefined
): VocabSenseFacet[] {
  const defaultCefrs = extractCefrTokens(fallbackCefr);
  const defaultHint = (fallbackSenseHint || '').trim();
  const trimmed = (rawPos || '').trim();

  if (!trimmed) {
    if (defaultCefrs.length === 0) {
      return [{ partOfSpeech: '', cefrLevel: '', senseHint: defaultHint }];
    }
    return defaultCefrs.map((c) => ({
      partOfSpeech: '',
      cefrLevel: c,
      senseHint: defaultHint,
    }));
  }

  const clauses = trimmed.split(/\s*,\s*(?![^()]*\))/).filter(Boolean);
  const facets: VocabSenseFacet[] = [];
  const seen = new Set<string>();

  for (const clause of clauses) {
    const paren = clause.trim().match(/^(.+?)\s*\(([^()]+)\)\s*$/);
    if (paren) {
      const pos = canonicalizeSinglePos(paren[1]);
      const inside = paren[2].trim();
      const cefrMatch = inside.match(/\b(A1|A2|B1|B2|C1|C2)\b/i);
      const cefrLevel = cefrMatch ? cefrMatch[1].toUpperCase() : defaultCefrs[0] || '';
      const strippedHint = inside
        .replace(/\b(A1|A2|B1|B2|C1|C2)\b/gi, '')
        .replace(/^[\s·,;\-]+|[\s·,;\-]+$/g, '')
        .trim();
      const senseHint = strippedHint || defaultHint;
      const key = `${pos}|${cefrLevel}|${senseHint.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        facets.push({ partOfSpeech: pos, cefrLevel, senseHint });
      }
      continue;
    }

    const pos = canonicalizeSinglePos(clause);
    if (!pos) continue;
    const cefrLevel = defaultCefrs.length === 1 ? defaultCefrs[0] : '';
    const key = `${pos}|${cefrLevel}|${defaultHint.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      facets.push({ partOfSpeech: pos, cefrLevel, senseHint: defaultHint });
    }
  }

  return facets.length > 0
    ? facets
    : [{ partOfSpeech: normalizePosString(rawPos), cefrLevel: normalizeCefr(fallbackCefr), senseHint: defaultHint }];
}

/**
 * Computes a deterministic identity key for an extracted vocabulary entry.
 * Preserves distinct POS, distinct CEFR levels, and numbered/context senses of the same word.
 */
export function buildVocabSenseKey(candidate: VocabSenseCandidate): string {
  const wordKey = normalizeHeadwordKey(candidate.word);
  const posKey = normalizePosTokens(candidate.partOfSpeech).join('+');
  const cefrKey = extractCefrTokens(candidate.cefrLevel).join('+');
  const hintKey = normalizeSenseHint(candidate.senseHint);
  return `${wordKey}|${posKey}|${cefrKey}|${hintKey}`;
}

export interface ExistingVocabularyMatcher {
  /** Returns true when `candidate` already exists in Supabase and should be skipped safely. */
  isDuplicate: (candidate: VocabSenseCandidate, occurrenceOrdinalForSameWordPos?: number) => boolean;
  /** Returns only facets not yet present in Supabase for partial-overlap multi-POS words, or [] if fully covered. */
  getMissingFacets: (candidate: VocabSenseCandidate) => VocabSenseFacet[];
  existingTotalRows: number;
}

interface IndexedDbEntry {
  posTokens: string[];
  cefrs: string[];
}

function isPurePosDescriptorList(inner: string): boolean {
  const parts = inner
    .toLowerCase()
    .replace(/[.]+/g, '')
    .split(/\s*[,/&;]+\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every((p) => Boolean(POS_CANONICAL_MAP[p]));
}

export function parseExistingVocabularyRow(row: ExistingVocabSignatureRow): {
  wordKey: string;
  posTokens: string[];
  cefrs: string[];
} {
  let rawWord = (row.word || '').trim();
  const cefrSet = new Set<string>(extractCefrTokens(row.cefrLevel));
  for (const tok of extractCefrTokens(row.partOfSpeech)) {
    cefrSet.add(tok);
  }

  // Extract trailing CEFR notes such as "Address (noun, verb) —  , B2"
  const trailingCefrNoteMatch = rawWord.match(/\s+[—–-]\s*([A-Ca-c12,\s/]+)$/);
  if (trailingCefrNoteMatch) {
    for (const tok of extractCefrTokens(trailingCefrNoteMatch[1])) {
      cefrSet.add(tok);
    }
    rawWord = rawWord.slice(0, trailingCefrNoteMatch.index).trim();
  }

  let embeddedPosRaw = '';
  const parenMatch = rawWord.match(/^(.+?)\s*\(([^()]{1,80})\)\s*$/);
  if (parenMatch && parenMatch[1].trim()) {
    const inner = parenMatch[2].trim();
    if (isPurePosDescriptorList(inner)) {
      rawWord = parenMatch[1].trim();
      embeddedPosRaw = inner;
    }
  }

  const posTokens = Array.from(
    new Set([...normalizePosTokens(row.partOfSpeech), ...normalizePosTokens(embeddedPosRaw)])
  ).sort();

  const sortedCefrs = Array.from(cefrSet).sort(
    (a, b) => (CEFR_ORDER[a] ?? 99) - (CEFR_ORDER[b] ?? 99)
  );

  return {
    wordKey: normalizeHeadwordKey(rawWord),
    posTokens,
    cefrs: sortedCefrs,
  };
}

/**
 * Builds a facet- and ordinal-aware duplicate matcher from existing Supabase `vocabulary_words` rows.
 * - Matches exact `(word, pos, cefr)` records as duplicates so existing words are never overwritten or duplicated.
 * - Parses legacy combined DB words such as `"Address (noun, verb) —  , B2"` and merged `"noun (A1), verb (B2)"` values.
 * - Preserves distinct missing POS / CEFR / senses when an existing word only covers a subset of facets.
 */
export function createExistingVocabularyMatcher(
  existingRows: ExistingVocabSignatureRow[]
): ExistingVocabularyMatcher {
  const byWord = new Map<string, IndexedDbEntry[]>();

  for (const row of existingRows) {
    const parsed = parseExistingVocabularyRow(row);
    if (!parsed.wordKey) continue;
    const arr = byWord.get(parsed.wordKey) ?? [];
    arr.push({
      posTokens: parsed.posTokens,
      cefrs: parsed.cefrs,
    });
    byWord.set(parsed.wordKey, arr);
  }

  const isSingleFacetCovered = (
    wordKey: string,
    facet: VocabSenseFacet,
    occurrenceOrdinal = 1
  ): boolean => {
    const existingForWord = byWord.get(wordKey);
    if (!existingForWord || existingForWord.length === 0) {
      return false;
    }

    const candPosTokens = normalizePosTokens(facet.partOfSpeech);
    const candCefrs = extractCefrTokens(facet.cefrLevel);
    const candHint = normalizeSenseHint(facet.senseHint);

    const posCompatibleMatches = existingForWord.filter((dbEntry) => {
      if (candPosTokens.length === 0 || dbEntry.posTokens.length === 0) {
        return true;
      }
      return candPosTokens.some((t) => dbEntry.posTokens.includes(t));
    });

    if (posCompatibleMatches.length === 0) {
      return false;
    }

    const cefrCompatibleMatches = posCompatibleMatches.filter((dbEntry) => {
      if (candCefrs.length === 0 || dbEntry.cefrs.length === 0) return true;
      return candCefrs.some((c) => dbEntry.cefrs.includes(c));
    });

    if (cefrCompatibleMatches.length === 0) {
      return false;
    }

    if (candHint && occurrenceOrdinal > cefrCompatibleMatches.length) {
      return false;
    }

    return occurrenceOrdinal <= cefrCompatibleMatches.length;
  };

  const getMissingFacets = (candidate: VocabSenseCandidate): VocabSenseFacet[] => {
    const wordKey = normalizeHeadwordKey(candidate.word);
    if (!wordKey) return [];

    const facets =
      Array.isArray(candidate.senses) && candidate.senses.length > 0
        ? candidate.senses
        : parsePosCefrDescriptorFacets(
            candidate.partOfSpeech,
            candidate.cefrLevel,
            candidate.senseHint
          );

    const existingForWord = byWord.get(wordKey);
    if (!existingForWord || existingForWord.length === 0) {
      return facets;
    }

    if (existingForWord.some((e) => e.posTokens.length === 0 && e.cefrs.length === 0)) {
      return [];
    }

    const facetOrdinals = new Map<string, number>();
    const missing: VocabSenseFacet[] = [];

    for (const facet of facets) {
      const posKey = normalizePosTokens(facet.partOfSpeech).join('+') || '_any';
      const ord = (facetOrdinals.get(posKey) ?? 0) + 1;
      facetOrdinals.set(posKey, ord);
      if (!isSingleFacetCovered(wordKey, facet, ord)) {
        missing.push(facet);
      }
    }

    return missing;
  };

  const isDuplicate = (
    candidate: VocabSenseCandidate,
    occurrenceOrdinalForSameWordPos = 1
  ): boolean => {
    const wordKey = normalizeHeadwordKey(candidate.word);
    if (!wordKey) return false;
    const existingForWord = byWord.get(wordKey);
    if (!existingForWord || existingForWord.length === 0) {
      return false;
    }

    const facets =
      Array.isArray(candidate.senses) && candidate.senses.length > 0
        ? candidate.senses
        : parsePosCefrDescriptorFacets(
            candidate.partOfSpeech,
            candidate.cefrLevel,
            candidate.senseHint
          );

    if (facets.length > 1) {
      return getMissingFacets(candidate).length === 0;
    }

    return isSingleFacetCovered(
      wordKey,
      facets[0] || {
        partOfSpeech: candidate.partOfSpeech || '',
        cefrLevel: candidate.cefrLevel || '',
        senseHint: candidate.senseHint || '',
      },
      occurrenceOrdinalForSameWordPos
    );
  };

  return {
    isDuplicate,
    getMissingFacets,
    existingTotalRows: existingRows.length,
  };
}
