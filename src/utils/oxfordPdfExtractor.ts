import {
  buildVocabSenseKey,
  canonicalizeSinglePos,
  extractCefrTokens,
  getPrimaryCefr,
  normalizeCefr,
  normalizeHeadwordKey,
  normalizePosString,
  normalizePosTokens,
  VALID_CEFR_LEVELS,
  type VocabSenseFacet,
} from './vocabIdentity';

export interface ExtractedPdfVocabItem {
  word: string;
  partOfSpeech: string;
  cefrLevel: string;
  senseHint: string;
  senseKey: string;
  senses?: VocabSenseFacet[];
  sourcePage?: number;
  rawLine: string;
}

export interface PdfExtractionResult {
  fileName: string;
  pageCount: number;
  entries: ExtractedPdfVocabItem[];
  totalRawCandidates: number;
  withinPdfDuplicatesRemoved: number;
  multiSenseOrPosWordsCount: number;
  cefrBreakdown: Record<string, number>;
  skippedNoiseLines: number;
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

const POS_SINGLE_TOKEN =
  '(?:(?:indefinite\\s+article|definite\\s+article|infinitive\\s+marker|auxiliary\\s+verb|modal\\s+verb|phrasal\\s+verb|exclamation|interjection|preposition|conjunction|determiner|adjective|pronoun|adverb|article|number|prefix|suffix|phrase|idiom|exclam\\.?|excl\\.?|interj\\.?|prep\\.?|conj\\.?|pron\\.?|det\\.?|aux\\.?|modal\\.?|adj\\.?|adv\\.?|num\\.?|phr\\.?|art\\.?|noun|verb|n\\.?|v\\.?)(?![A-Za-z]))';

const POS_GROUP_PATTERN = `${POS_SINGLE_TOKEN}(?:\\s*[,/&]\\s*${POS_SINGLE_TOKEN})*`;

const NOISE_LINE_PATTERNS: RegExp[] = [
  /^©\s*oxford university press/i,
  /^the oxford 3000/i,
  /^oxford 3000/i,
  /^the oxford 5000/i,
  /^oxford 5000/i,
  /^american oxford/i,
  /^word list$/i,
  /^wordlist$/i,
  /^page\s+\d+(?:\s*(?:of|\/)\s*\d+)?$/i,
  /^\d+\s*\/\s*\d+$/,
  /^\d+\s+of\s+\d+$/i,
  /^[A-Z]$/,
  /^[A-Z]\s*[-–—]\s*[A-Z]$/,
  /^key to symbols/i,
  /^cefr\s+level/i,
  /^word\s*\/\s*phrase\b/i,
  /^(?:indefinite|definite)\s+article\b/i,
  /^infinitive\s+marker\b/i,
  /^(?:this\s+)?file\s+does\b/i,
  /^(?:key|abbreviations|legend)\s*:?/i,
];

const NON_HEADWORD_POS_TAGS = new Set([
  'n.',
  'v.',
  'adj.',
  'adv.',
  'prep.',
  'conj.',
  'pron.',
  'det.',
  'exclam.',
  'excl.',
  'interj.',
  'aux.',
  'phr.',
  'num.',
  'art.',
  'indefinite',
  'definite',
  'file does',
]);

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 260) return true;
  if (/^\d{1,4}$/.test(trimmed)) return true;
  return NOISE_LINE_PATTERNS.some((re) => re.test(trimmed));
}

function cleanWordToken(raw: string): {
  word: string;
  senseHint: string;
} {
  let text = raw
    .replace(/^\s*(?:\d+\s*[.):\-–—]\s*|[-*•]+\s*)/, '')
    .replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]+$/g, (sup) => {
      const map: Record<string, string> = {
        '¹': '1',
        '²': '2',
        '³': '3',
        '⁴': '4',
        '⁵': '5',
        '⁶': '6',
        '⁷': '7',
        '⁸': '8',
        '⁹': '9',
        '⁰': '0',
      };
      const digits = sup
        .split('')
        .map((c) => map[c] ?? '')
        .join('');
      return digits ? ` ${digits}` : '';
    })
    .replace(/[*†‡]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip IPA phonetic transcriptions such as /əˈbændən/
  text = text.replace(/\/[^/\n]{1,45}\//g, ' ').replace(/\s+/g, ' ').trim();

  let senseHint = '';

  // Check trailing sense/homograph number e.g. "close1", "close 2", "lie (2)", "bank (river)"
  const parenSenseMatch = text.match(/^(.+?)\s*\(([^()]{1,40})\)\s*$/);
  if (parenSenseMatch && parenSenseMatch[1].trim()) {
    const inner = parenSenseMatch[2].trim();
    // Preserve US/UK notation in headword or treat descriptive disambiguation as senseHint
    if (/^(?:US|UK|also|AmE|BrE)\b/i.test(inner)) {
      text = `${parenSenseMatch[1].trim()} (${inner})`;
    } else if (/^\d+$/.test(inner)) {
      text = parenSenseMatch[1].trim();
      senseHint = `sense ${inner}`;
    } else {
      text = parenSenseMatch[1].trim();
      senseHint = inner;
    }
  }

  const trailingDigitMatch = text.match(/^([A-Za-z][A-Za-z\s'\-/]{1,50}?)\s*(\d{1,2})$/);
  if (trailingDigitMatch && trailingDigitMatch[1].trim()) {
    text = trailingDigitMatch[1].trim();
    if (!senseHint) {
      senseHint = `sense ${trailingDigitMatch[2]}`;
    }
  }

  // Strip trailing punctuation except apostrophes or valid abbreviations like a.m.
  text = text.replace(/[,:;]+$/, '').trim();
  return { word: text, senseHint };
}

function isPlausibleHeadword(word: string): boolean {
  if (!word || word.length > 60) return false;
  if (/[\/]$/.test(word)) return false;
  if (!/^[A-Za-z][A-Za-z\s'\-/.,()]*$/.test(word)) return false;
  const lowerTrimmed = word.trim().toLowerCase();
  if (NON_HEADWORD_POS_TAGS.has(lowerTrimmed)) return false;
  const tagTokens = lowerTrimmed.split(/[\s,/&;]+/).filter(Boolean);
  if (tagTokens.length > 0 && tagTokens.every((t) => NON_HEADWORD_POS_TAGS.has(t))) {
    return false;
  }
  // Reject multi-word prose sentences (> 4 words) unless valid phrase pattern
  const wordCount = word.split(/\s+/).filter(Boolean).length;
  if (wordCount > 4) return false;
  return true;
}

/**
 * Splits a multi-POS/CEFR tail into ordered individual `(partOfSpeech, cefrLevel)` facets so
 * `"n., adv. A1, adj. A2, v. B2"` preserves every POS paired with its exact CEFR level in order.
 */
function parsePosCefrTail(
  tail: string,
  fallbackCefr: string
): Array<{ partOfSpeech: string; cefrLevel: string }> {
  const cleaned = tail.trim();
  if (!cleaned) return [];

  const expandGroupTokens = (rawGroup: string): string[] => {
    const tokens = rawGroup
      .split(/\s*[,/&]+\s*/)
      .map((t) => canonicalizeSinglePos(t))
      .filter(Boolean);
    const orderedUnique: string[] = [];
    for (const tok of tokens) {
      if (!orderedUnique.includes(tok)) orderedUnique.push(tok);
    }
    return orderedUnique;
  };

  const multiClauseRe = new RegExp(
    `(${POS_GROUP_PATTERN})\\s+(A1|A2|B1|B2|C1|C2)`,
    'gi'
  );
  const clauses: Array<{ partOfSpeech: string; cefrLevel: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = multiClauseRe.exec(cleaned)) !== null) {
    const posList = expandGroupTokens(match[1]);
    const cefr = normalizeCefr(match[2]);
    if (posList.length > 0) {
      for (const pos of posList) {
        clauses.push({ partOfSpeech: pos, cefrLevel: cefr });
      }
    } else if (cefr) {
      clauses.push({ partOfSpeech: '', cefrLevel: cefr });
    }
  }

  if (clauses.length > 0) {
    return clauses;
  }

  // Single clause with POS only (CEFR inherited from section heading if any)
  const posOnlyRe = new RegExp(`^(${POS_GROUP_PATTERN})\\s*$`, 'i');
  const posOnlyMatch = cleaned.match(posOnlyRe);
  if (posOnlyMatch) {
    const posList = expandGroupTokens(posOnlyMatch[1]);
    const cefr = normalizeCefr(fallbackCefr);
    if (posList.length > 0) {
      return posList.map((pos) => ({ partOfSpeech: pos, cefrLevel: cefr }));
    }
    return [{ partOfSpeech: normalizePosString(posOnlyMatch[1]), cefrLevel: cefr }];
  }

  // Standalone CEFR token at end
  const cefrOnlyMatch = cleaned.match(/^(A1|A2|B1|B2|C1|C2)$/i);
  if (cefrOnlyMatch) {
    return [{ partOfSpeech: '', cefrLevel: normalizeCefr(cefrOnlyMatch[1]) }];
  }

  return [];
}

/**
 * Parses consolidated dash format such as:
 *   `back — n. (A1), adv. (A1), adj. (A2), v. (B2)`
 *   `close — v. (A1, sense 1), adj. (B1, sense 2)`
 */
function parseConsolidatedDashSegment(
  segment: string,
  options?: { fallbackCefr?: string; sourcePage?: number }
): ExtractedPdfVocabItem[] | null {
  const dashMatch = segment.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if (!dashMatch) return null;

  const { word, senseHint: headSenseHint } = cleanWordToken(dashMatch[1]);
  if (!isPlausibleHeadword(word)) return null;

  const clauses = dashMatch[2]
    .split(/\s*,\s*(?![^()]*\))/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length === 0) return null;

  const parsedFacets: Array<{ partOfSpeech: string; cefrLevel: string; senseHint: string }> = [];
  const fallbackCefr = getPrimaryCefr(options?.fallbackCefr);

  for (const clause of clauses) {
    const m = clause.match(/^(.+?)\s*\(([^()]+)\)\s*$/) || clause.match(/^\(([^()]+)\)$/);
    if (!m) {
      // Also support bare POS or CEFR clause in dash format
      const fallbackTails = parsePosCefrTail(clause, fallbackCefr);
      if (fallbackTails.length === 0) return null;
      for (const ft of fallbackTails) {
        parsedFacets.push({
          partOfSpeech: ft.partOfSpeech,
          cefrLevel: ft.cefrLevel,
          senseHint: headSenseHint,
        });
      }
      continue;
    }

    if (m.length === 2) {
      // Only parenthetical `(A1)` or `(A1, sense)`
      const inside = m[1].trim();
      const cefr = getPrimaryCefr(inside) || fallbackCefr;
      const hint = inside
        .replace(/\b(A1|A2|B1|B2|C1|C2)\b/gi, '')
        .replace(/^[\s·,;\-]+|[\s·,;\-]+$/g, '')
        .trim();
      if (!cefr && !hint) return null;
      parsedFacets.push({
        partOfSpeech: '',
        cefrLevel: cefr,
        senseHint: hint || headSenseHint,
      });
    } else {
      const pos = canonicalizeSinglePos(m[1]);
      if (!pos) return null;
      const inside = m[2].trim();
      const cefr = getPrimaryCefr(inside) || fallbackCefr;
      const hint = inside
        .replace(/\b(A1|A2|B1|B2|C1|C2)\b/gi, '')
        .replace(/^[\s·,;\-]+|[\s·,;\-]+$/g, '')
        .trim();
      parsedFacets.push({
        partOfSpeech: pos,
        cefrLevel: cefr,
        senseHint: hint || headSenseHint,
      });
    }
  }

  if (parsedFacets.length === 0) return null;

  return parsedFacets.map((f) => ({
    word,
    partOfSpeech: f.partOfSpeech,
    cefrLevel: f.cefrLevel,
    senseHint: f.senseHint,
    senseKey: buildVocabSenseKey({
      word,
      partOfSpeech: f.partOfSpeech,
      cefrLevel: f.cefrLevel,
      senseHint: f.senseHint,
    }),
    senses: [{ partOfSpeech: f.partOfSpeech, cefrLevel: f.cefrLevel, senseHint: f.senseHint }],
    sourcePage: options?.sourcePage,
    rawLine: segment,
  }));
}

/**
 * Parses a single logical text line (which may contain 1 entry or multiple side-by-side column entries)
 * into raw candidate facets prior to word-level consolidation.
 */
export function parseOxfordLineToEntries(
  rawLine: string,
  options?: { fallbackCefr?: string; sourcePage?: number }
): ExtractedPdfVocabItem[] {
  const normalizedLine = rawLine
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();

  if (!normalizedLine || isNoiseLine(normalizedLine)) {
    return [];
  }

  const fallbackCefr = getPrimaryCefr(options?.fallbackCefr);

  // Split side-by-side entries when wide horizontal whitespace separates columns
  const wideColumnSegments = normalizedLine
    .split(/\s{3,}|\t+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: ExtractedPdfVocabItem[] = [];

  for (const segment of wideColumnSegments) {
    if (isNoiseLine(segment)) continue;

    // Pattern 0: Consolidated dash format (`back — n. (A1), adv. (A1), adj. (A2), v. (B2)`)
    const consolidatedMatches = parseConsolidatedDashSegment(segment, options);
    if (consolidatedMatches && consolidatedMatches.length > 0) {
      results.push(...consolidatedMatches);
      continue;
    }

    // Pattern 1: Detect one or more complete "<word> <pos+cefr>" entries inline
    const inlineEntryRe = new RegExp(
      `([A-Za-z][A-Za-z0-9¹²³⁴⁵⁶⁷⁸⁹⁰\\s'\\-/,()]*?)\\s+(${POS_GROUP_PATTERN}(?:\\s+(?:A1|A2|B1|B2|C1|C2))?(?:\\s*[,/;]\\s*${POS_GROUP_PATTERN}\\s+(?:A1|A2|B1|B2|C1|C2))*)`,
      'gi'
    );

    const segmentResults: ExtractedPdfVocabItem[] = [];
    let matchedAny = false;

    // First try matching multi-clause / single-clause on the whole segment cleanly
    const wholeMatchRe = new RegExp(
      `^(.+?)\\s+(${POS_GROUP_PATTERN}(?:\\s+(?:A1|A2|B1|B2|C1|C2))?(?:\\s*[,/;]\\s*${POS_GROUP_PATTERN}(?:\\s+(?:A1|A2|B1|B2|C1|C2))?)*)\\s*$`,
      'i'
    );
    const wholeMatch = segment.match(wholeMatchRe);
    if (wholeMatch) {
      const { word, senseHint } = cleanWordToken(wholeMatch[1]);
      const tails = parsePosCefrTail(wholeMatch[2], fallbackCefr);
      if (isPlausibleHeadword(word) && tails.length > 0) {
        matchedAny = true;
        for (const t of tails) {
          const item: ExtractedPdfVocabItem = {
            word,
            partOfSpeech: t.partOfSpeech,
            cefrLevel: t.cefrLevel,
            senseHint,
            senseKey: buildVocabSenseKey({
              word,
              partOfSpeech: t.partOfSpeech,
              cefrLevel: t.cefrLevel,
              senseHint,
            }),
            senses: [{ partOfSpeech: t.partOfSpeech, cefrLevel: t.cefrLevel, senseHint }],
            sourcePage: options?.sourcePage,
            rawLine: segment,
          };
          segmentResults.push(item);
        }
      }
    }

    if (!matchedAny) {
      // Try matching multiple adjacent entries on the same line (e.g. from 2-column PDF extraction)
      let m: RegExpExecArray | null;
      while ((m = inlineEntryRe.exec(segment)) !== null) {
        const { word, senseHint } = cleanWordToken(m[1]);
        const tails = parsePosCefrTail(m[2], fallbackCefr);
        if (!isPlausibleHeadword(word) || tails.length === 0) continue;
        matchedAny = true;
        for (const t of tails) {
          segmentResults.push({
            word,
            partOfSpeech: t.partOfSpeech,
            cefrLevel: t.cefrLevel,
            senseHint,
            senseKey: buildVocabSenseKey({
              word,
              partOfSpeech: t.partOfSpeech,
              cefrLevel: t.cefrLevel,
              senseHint,
            }),
            senses: [{ partOfSpeech: t.partOfSpeech, cefrLevel: t.cefrLevel, senseHint }],
            sourcePage: options?.sourcePage,
            rawLine: segment,
          });
        }
      }
    }

    // Fallback: "<word> <CEFR>" without explicit POS (e.g. "resilient B2")
    if (!matchedAny) {
      const wordCefrOnly = segment.match(/^(.+?)\s+(A1|A2|B1|B2|C1|C2)\s*$/i);
      if (wordCefrOnly) {
        const { word, senseHint } = cleanWordToken(wordCefrOnly[1]);
        const cefrLevel = normalizeCefr(wordCefrOnly[2]);
        if (isPlausibleHeadword(word) && cefrLevel) {
          matchedAny = true;
          segmentResults.push({
            word,
            partOfSpeech: '',
            cefrLevel,
            senseHint,
            senseKey: buildVocabSenseKey({
              word,
              partOfSpeech: '',
              cefrLevel,
              senseHint,
            }),
            sourcePage: options?.sourcePage,
            rawLine: segment,
          });
        }
      }
    }

    // Fallback: Parenthetical POS without CEFR, e.g. "resilient (adjective)"
    if (!matchedAny) {
      const parenPosRe = new RegExp(
        `^(.+?)\\s*[(\\[]\\s*(${POS_GROUP_PATTERN})\\s*[)\\]]\\s*(A1|A2|B1|B2|C1|C2)?\\s*$`,
        'i'
      );
      const parenMatch = segment.match(parenPosRe);
      if (parenMatch) {
        const { word, senseHint } = cleanWordToken(parenMatch[1]);
        const partOfSpeech = normalizePosString(parenMatch[2]);
        const cefrLevel = normalizeCefr(parenMatch[3] || fallbackCefr);
        if (isPlausibleHeadword(word)) {
          matchedAny = true;
          segmentResults.push({
            word,
            partOfSpeech,
            cefrLevel,
            senseHint,
            senseKey: buildVocabSenseKey({
              word,
              partOfSpeech,
              cefrLevel,
              senseHint,
            }),
            sourcePage: options?.sourcePage,
            rawLine: segment,
          });
        }
      }
    }

    // Fallback: Clean numbered wordlist entry (e.g. "1. abandon" when PDF only lists words)
    if (!matchedAny) {
      const numberedPlain = segment.match(/^\d+\s*[.):\-–—]\s*([A-Za-z][A-Za-z\s'\-/]{0,45})$/);
      if (numberedPlain) {
        const { word, senseHint } = cleanWordToken(numberedPlain[1]);
        if (isPlausibleHeadword(word)) {
          segmentResults.push({
            word,
            partOfSpeech: '',
            cefrLevel: fallbackCefr,
            senseHint,
            senseKey: buildVocabSenseKey({
              word,
              partOfSpeech: '',
              cefrLevel: fallbackCefr,
              senseHint,
            }),
            sourcePage: options?.sourcePage,
            rawLine: segment,
          });
        }
      }
    }

    results.push(...segmentResults);
  }

  return results;
}

/**
 * Groups positioned PDF text items into column-ordered reading lines so multi-column Oxford 3000 PDFs
 * do not scramble adjacent columns into one row.
 */
export function reconstructPdfPageLines(items: PositionedTextItem[], pageWidth: number): string[] {
  const valid = items
    .map((it) => ({
      ...it,
      str: it.str.replace(/[\u200B-\u200D\uFEFF]/g, ''),
    }))
    .filter((it) => it.str.trim().length > 0);

  if (valid.length === 0) return [];

  // Detect column bands by finding large empty vertical gutters across the page
  const sortedByX = [...valid].sort((a, b) => a.x - b.x);
  const effectiveWidth = Math.max(pageWidth || 600, sortedByX[sortedByX.length - 1].x + 20);
  const bucketsCount = 60;
  const bucketWidth = effectiveWidth / bucketsCount;
  const occupied = new Array<boolean>(bucketsCount).fill(false);

  for (const item of valid) {
    const startB = Math.max(0, Math.min(bucketsCount - 1, Math.floor(item.x / bucketWidth)));
    const endB = Math.max(
      startB,
      Math.min(bucketsCount - 1, Math.floor((item.x + Math.max(item.width, 4)) / bucketWidth))
    );
    for (let b = startB; b <= endB; b++) {
      occupied[b] = true;
    }
  }

  // Find interior empty runs of >= 2 buckets (~3.3% page width) inside core content span
  const firstOcc = occupied.indexOf(true);
  const lastOcc = occupied.lastIndexOf(true);
  const splitXs: number[] = [];

  if (firstOcc >= 0 && lastOcc > firstOcc + 10) {
    let runStart = -1;
    for (let b = firstOcc + 1; b < lastOcc; b++) {
      if (!occupied[b]) {
        if (runStart === -1) runStart = b;
      } else {
        if (runStart !== -1 && b - runStart >= 2) {
          const midBucket = (runStart + b) / 2;
          splitXs.push(midBucket * bucketWidth);
        }
        runStart = -1;
      }
    }
  }

  // Cap at max 4 columns to avoid false splits on sparse title lines
  const colBoundaries = splitXs.length <= 3 ? splitXs : [];
  const columnBuckets: PositionedTextItem[][] = Array.from(
    { length: colBoundaries.length + 1 },
    () => []
  );

  for (const item of valid) {
    let colIdx = 0;
    while (colIdx < colBoundaries.length && item.x > colBoundaries[colIdx]) {
      colIdx++;
    }
    columnBuckets[colIdx].push(item);
  }

  const lines: string[] = [];
  const yTolerance = 3.5;

  for (const colItems of columnBuckets) {
    if (colItems.length === 0) continue;
    // Sort top-to-bottom (higher Y is higher up on PDF page), then left-to-right
    const ordered = [...colItems].sort((a, b) => {
      if (Math.abs(a.y - b.y) > yTolerance) return b.y - a.y;
      return a.x - b.x;
    });

    const rows: PositionedTextItem[][] = [];
    for (const item of ordered) {
      const currentRow = rows[rows.length - 1];
      if (!currentRow || Math.abs(currentRow[0].y - item.y) > yTolerance) {
        rows.push([item]);
      } else {
        currentRow.push(item);
      }
    }

    for (const row of rows) {
      row.sort((a, b) => a.x - b.x);
      let lineStr = '';
      let prevRight = -1;
      for (const item of row) {
        const txt = item.str.trim();
        if (!txt) continue;
        if (prevRight >= 0) {
          const gap = item.x - prevRight;
          lineStr += gap > 18 ? '   ' : ' ';
        }
        lineStr += txt;
        prevRight = item.x + Math.max(item.width, txt.length * 4.5);
      }
      if (lineStr.trim()) {
        lines.push(lineStr.trim());
      }
    }
  }

  return lines;
}

/**
 * Builds a single consolidated `ExtractedPdfVocabItem` from all distinct facets
 * belonging to the same normalized word, preserving every POS, CEFR, and meaning/sense.
 */
export function buildConsolidatedVocabItem(
  word: string,
  facets: VocabSenseFacet[],
  meta?: { sourcePage?: number; rawLines?: string[] }
): ExtractedPdfVocabItem {
  const dedupedFacets: VocabSenseFacet[] = [];
  const seenFacetKeys = new Set<string>();

  for (const rawFacet of facets) {
    const pos = canonicalizeSinglePos(rawFacet.partOfSpeech) || rawFacet.partOfSpeech.trim();
    const cefr = getPrimaryCefr(rawFacet.cefrLevel) || normalizeCefr(rawFacet.cefrLevel);
    const hint = (rawFacet.senseHint || '').trim();
    const facetKey = `${pos}|${cefr}|${hint.toLowerCase()}`;
    if (!seenFacetKeys.has(facetKey)) {
      seenFacetKeys.add(facetKey);
      dedupedFacets.push({
        partOfSpeech: pos,
        cefrLevel: cefr,
        senseHint: hint,
      });
    }
  }

  let partOfSpeech = '';
  if (dedupedFacets.length === 1) {
    partOfSpeech = dedupedFacets[0].partOfSpeech;
  } else if (dedupedFacets.length > 1) {
    const formattedFacets = dedupedFacets
      .map((f) => {
        const metaParts = [f.cefrLevel, f.senseHint].filter(Boolean);
        if (f.partOfSpeech && metaParts.length > 0) {
          return `${f.partOfSpeech} (${metaParts.join(' · ')})`;
        }
        if (f.partOfSpeech) return f.partOfSpeech;
        if (metaParts.length > 0) return `(${metaParts.join(' · ')})`;
        return '';
      })
      .filter(Boolean);
    partOfSpeech = formattedFacets.join(', ');
  }

  const allCefrs = Array.from(
    new Set(dedupedFacets.flatMap((f) => extractCefrTokens(f.cefrLevel)))
  );
  const cefrLevel = normalizeCefr(allCefrs.join(', '));

  const uniqueHints: string[] = [];
  const seenHints = new Set<string>();
  for (const f of dedupedFacets) {
    const h = (f.senseHint || '').trim();
    if (h && !seenHints.has(h.toLowerCase())) {
      seenHints.add(h.toLowerCase());
      uniqueHints.push(h);
    }
  }
  const senseHint = uniqueHints.join('; ');

  return {
    word,
    partOfSpeech,
    cefrLevel,
    senseHint,
    senseKey: buildVocabSenseKey({
      word,
      partOfSpeech,
      cefrLevel,
      senseHint,
    }),
    senses: dedupedFacets,
    sourcePage: meta?.sourcePage,
    rawLine: (meta?.rawLines || []).join(' | '),
  };
}

function choosePreferredDisplayWord(existing: string, incoming: string): string {
  const existingIsAllUpper = existing === existing.toUpperCase() && /[A-Z]/.test(existing);
  const incomingIsAllUpper = incoming === incoming.toUpperCase() && /[A-Z]/.test(incoming);
  if (existingIsAllUpper && !incomingIsAllUpper) {
    return incoming;
  }
  return existing;
}

/**
 * Groups candidate entries by normalized word (case-insensitive) so each unique word appears
 * once with all its POS tags, CEFR levels, and distinct senses merged cleanly without discarding info.
 */
export function consolidateEntriesByNormalizedWord(
  candidates: ExtractedPdfVocabItem[]
): {
  consolidated: ExtractedPdfVocabItem[];
  duplicateFacetsRemoved: number;
} {
  const groups = new Map<
    string,
    {
      word: string;
      facets: VocabSenseFacet[];
      facetKeys: Set<string>;
      sourcePage?: number;
      rawLines: string[];
    }
  >();

  let duplicateFacetsRemoved = 0;

  for (const item of candidates) {
    const headKey = normalizeHeadwordKey(item.word);
    if (!headKey) continue;

    const itemFacets =
      Array.isArray(item.senses) && item.senses.length > 0
        ? item.senses
        : [
            {
              partOfSpeech: item.partOfSpeech,
              cefrLevel: item.cefrLevel,
              senseHint: item.senseHint,
            },
          ];

    let group = groups.get(headKey);
    if (!group) {
      group = {
        word: item.word,
        facets: [],
        facetKeys: new Set<string>(),
        sourcePage: item.sourcePage,
        rawLines: [],
      };
      groups.set(headKey, group);
    } else {
      group.word = choosePreferredDisplayWord(group.word, item.word);
    }

    if (item.rawLine && !group.rawLines.includes(item.rawLine)) {
      group.rawLines.push(item.rawLine);
    }

    for (const f of itemFacets) {
      const posTokens = normalizePosTokens(f.partOfSpeech);
      const posList = posTokens.length > 0 ? posTokens : [''];
      const cefr = getPrimaryCefr(f.cefrLevel) || normalizeCefr(f.cefrLevel);
      const hint = (f.senseHint || '').trim();

      for (const posToken of posList) {
        const canonicalFacetKey = `${posToken}|${cefr}|${hint.toLowerCase()}`;
        if (group.facetKeys.has(canonicalFacetKey)) {
          duplicateFacetsRemoved++;
          continue;
        }
        group.facetKeys.add(canonicalFacetKey);
        group.facets.push({
          partOfSpeech: posToken,
          cefrLevel: cefr,
          senseHint: hint,
        });
      }
    }
  }

  const consolidated: ExtractedPdfVocabItem[] = [];
  for (const group of groups.values()) {
    if (group.facets.length === 0) continue;
    consolidated.push(
      buildConsolidatedVocabItem(group.word, group.facets, {
        sourcePage: group.sourcePage,
        rawLines: group.rawLines,
      })
    );
  }

  return { consolidated, duplicateFacetsRemoved };
}

/**
 * Extracts and normalizes all Oxford-style vocabulary entries from ordered page lines,
 * grouping by normalized word (case-insensitive) so every unique word appears once with all
 * POS tags, CEFR levels, and distinct senses merged cleanly.
 */
export function extractOxfordEntriesFromPageLines(
  pages: Array<{ pageNumber: number; lines: string[] }>,
  fileName: string
): PdfExtractionResult {
  const rawCandidates: ExtractedPdfVocabItem[] = [];
  let totalRawCandidates = 0;
  let skippedNoiseLines = 0;
  let currentSectionCefr = '';

  for (const page of pages) {
    for (const line of page.lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // Track section-level CEFR headings (e.g. standalone "A1", "B2 Level", "CEFR B1")
      const sectionHeadingMatch = trimmed.match(/^(?:cefr\s+)?(A1|A2|B1|B2|C1|C2)(?:\s+level)?$/i);
      if (sectionHeadingMatch) {
        currentSectionCefr = sectionHeadingMatch[1].toUpperCase();
        continue;
      }

      if (isNoiseLine(trimmed)) {
        skippedNoiseLines++;
        continue;
      }

      const parsed = parseOxfordLineToEntries(trimmed, {
        fallbackCefr: currentSectionCefr,
        sourcePage: page.pageNumber,
      });

      if (parsed.length === 0) {
        skippedNoiseLines++;
        continue;
      }

      for (const candidate of parsed) {
        totalRawCandidates++;
        rawCandidates.push(candidate);
      }
    }
  }

  const { consolidated, duplicateFacetsRemoved } = consolidateEntriesByNormalizedWord(rawCandidates);

  const cefrBreakdown: Record<string, number> = {
    A1: 0,
    A2: 0,
    B1: 0,
    B2: 0,
    C1: 0,
    C2: 0,
    Unspecified: 0,
  };

  let multiSenseOrPosWordsCount = 0;
  for (const entry of consolidated) {
    const primaryCefr = getPrimaryCefr(entry.cefrLevel);
    const bucket = VALID_CEFR_LEVELS.has(primaryCefr) ? primaryCefr : 'Unspecified';
    cefrBreakdown[bucket] = (cefrBreakdown[bucket] ?? 0) + 1;

    if ((entry.senses?.length ?? 1) > 1) {
      multiSenseOrPosWordsCount++;
    }
  }

  return {
    fileName,
    pageCount: pages.length,
    entries: consolidated,
    totalRawCandidates,
    withinPdfDuplicatesRemoved: duplicateFacetsRemoved,
    multiSenseOrPosWordsCount,
    cefrBreakdown,
    skippedNoiseLines,
  };
}

let workerConfigured = false;

/**
 * Extracts vocabulary entries from a binary PDF ArrayBuffer using `pdfjs-dist` cleanly in both
 * browser runtimes (with bundled Vite worker) and Node test environments (workerless legacy build).
 */
export async function extractOxfordEntriesFromPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName = 'oxford-3000.pdf'
): Promise<PdfExtractionResult> {
  const bytes =
    buffer instanceof Uint8Array
      ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      : new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    throw new Error('The selected PDF file is empty.');
  }

  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

  // Use legacy build in Node SSR/tests so DOMMatrix/worker APIs are never required
  const pdfjsLib = isBrowser
    ? await import('pdfjs-dist')
    : await import('pdfjs-dist/legacy/build/pdf.mjs');

  if (isBrowser && !workerConfigured) {
    try {
      const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      if (workerModule?.default) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      }
      workerConfigured = true;
    } catch {
      // Continue cleanly if bundler/test resolves fake worker
    }
  }

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    useWorkerFetch: false,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const pages: Array<{ pageNumber: number; lines: string[] }> = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const positioned: PositionedTextItem[] = [];

      for (const rawItem of textContent.items) {
        if (!rawItem || typeof rawItem !== 'object' || !('str' in rawItem)) continue;
        const item = rawItem as {
          str: string;
          transform?: number[];
          width?: number;
        };
        const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
        positioned.push({
          str: item.str || '',
          x: Number(tr[4] ?? 0),
          y: Number(tr[5] ?? 0),
          width: Number(item.width ?? 0),
        });
      }

      pages.push({
        pageNumber: p,
        lines: reconstructPdfPageLines(positioned, viewport.width),
      });
    }

    return extractOxfordEntriesFromPageLines(pages, fileName);
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

export async function extractOxfordEntriesFromPdfFile(file: File): Promise<PdfExtractionResult> {
  if (!file) {
    throw new Error('Please choose a PDF file to inspect.');
  }
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.pdf') && file.type !== 'application/pdf') {
    throw new Error('Only PDF files (.pdf) are supported for bulk Oxford 3000 extraction.');
  }
  const buffer = await file.arrayBuffer();
  return extractOxfordEntriesFromPdfBuffer(buffer, file.name);
}
