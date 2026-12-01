import { Lesson, ParseResult, StoryReviewItem, TermMeaning, VocabWord } from '../types/vocab';

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function stripMarkdownWrapper(text: string): string {
  return text
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .trim();
}

function cleanFieldValue(text: string): string {
  return text
    .replace(/^\s*[:ঃ\-–—]\s*/, '')
    .replace(/^\*\*\s*/, '')
    .replace(/\s*\*\*$/, '')
    .trim();
}

/**
 * Splits a comma-separated or semicolon-separated list of synonyms/antonyms
 * while respecting parentheses such as: Leave (ছেড়ে যাওয়া), Give up (হাল ছেড়ে দেওয়া)
 */
export function parseTermMeaningList(raw: string): TermMeaning[] {
  const cleaned = raw.replace(/\*\*/g, '').trim();
  if (!cleaned) return [];

  const parts: string[] = [];
  let current = '';
  let parenDepth = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '(' || ch === '（') {
      parenDepth++;
      current += ch;
    } else if ((ch === ')' || ch === '）') && parenDepth > 0) {
      parenDepth--;
      current += ch;
    } else if ((ch === ',' || ch === ';' || ch === '।') && parenDepth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  return parts
    .map((item): TermMeaning | null => {
      const normalized = item.replace(/^[-•*]\s*/, '').trim();
      if (!normalized) return null;

      // Match: Term (meaning) or Term - meaning
      const parenMatch = normalized.match(/^(.+?)\s*[（(]([^()（）]+)[）)]\s*$/);
      if (parenMatch) {
        return {
          term: parenMatch[1].trim(),
          meaning: parenMatch[2].trim(),
        };
      }

      const dashMatch = normalized.match(/^(.+?)\s+[—–-]\s+(.+)$/);
      if (dashMatch) {
        return {
          term: dashMatch[1].trim(),
          meaning: dashMatch[2].trim(),
        };
      }

      return { term: normalized };
    })
    .filter((x): x is TermMeaning => x !== null && x.term.length > 0);
}

function normalizeLineText(line: string): string {
  return line
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/(\d)\uFE0F?\u20E3/g, '$1. ');
}

type MajorSectionType = 'story' | 'banglaSummary' | 'storyWordReview';

interface MajorSectionMatch {
  section: MajorSectionType;
  inlineContent?: string;
}

function stripLeadingDecorations(text: string): string {
  return text
    .replace(/^\s*(?:>\s*)*/, '')
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    // Strip leading emojis / decorative symbols while preserving letters, digits, and Bengali chars
    .replace(/^[^\p{L}\p{N}\u0980-\u09FF]+/u, '')
    .trim();
}

function matchMajorSectionLabel(labelText: string): MajorSectionType | null {
  const clean = labelText
    .replace(/^(?:part|section|step)\s*\d+\s*[:.\-–—]\s*/i, '')
    .replace(/^\d+\s*[.):\-–—]\s*/, '')
    .replace(/^[^\p{L}\p{N}\u0980-\u09FF]+/u, '')
    .replace(/[:ঃ\-–—|/\s]+$/, '')
    .trim()
    .toLowerCase();

  if (!clean) return null;

  // 1. Check Story Word Review first (since it contains "story" and "word")
  if (
    /^(?:story\s*word\s*review|story\s*words\s*review|word\s*review|words\s*review|vocabulary\s*review|story\s*vocabulary\s*(?:review|usage)|review\s*of\s*(?:story|target|the)?\s*words(?:\s+used\s+in\s+(?:the\s+)?story)?|words\s*used\s*in\s*(?:the\s*)?story|story\s*word\s*usage|story\s*words?\s*usage|story\s*word\s*list|গল্পে\s*শব্দের\s*ব্যবহার|গল্পের\s*শব্দ\s*পর্যালোচনা|শব্দ\s*পর্যালোচনা)(?:\s*\([^)]*\))?$/.test(
      clean
    )
  ) {
    return 'storyWordReview';
  }

  // 2. Check Bangla Story Summary / Story Summary
  if (
    /^(?:বাংলা\s*সারাংশ|বাংলা\s*গল্পের\s*সারাংশ|গল্পের\s*বাংলা\s*সারাংশ|গল্পের\s*সারাংশ|গল্পের\s*বাংলা\s*অনুবাদ(?:\s*ও\s*সারাংশ)?|বাংলায়\s*(?:গল্পের\s*)?সারাংশ|সারাংশ|bangla\s*summary|bangla\s*story\s*summary|story\s*bangla\s*summary|story\s*summary(?:\s+in\s+(?:bangla|bengali))?|bengali\s*summary|bengali\s*story\s*summary|summary\s*in\s*(?:bangla|bengali)|(?:bangla|bengali)\s*translation\s*(?:of\s*(?:the\s*)?story)?|story\s*summary\s*\(bangla\)|summary\s*\(bangla\))(?:\s*\([^)]*\))?$/.test(
      clean
    )
  ) {
    return 'banglaSummary';
  }

  // 3. Check Story
  if (
    /^(?:story|the\s*story|short\s*story|english\s*(?:short\s*)?story|mini\s*story|story\s*time|practice\s*story|contextual\s*story|reading\s*story|lesson\s*story|vocabulary\s*story|story\s*paragraph|story\s*section|গল্প|ইংরেজি\s*গল্প|ছোট\s*গল্প)(?:\s*\([^)]*\)|\s+using\b.*)?$/.test(
      clean
    )
  ) {
    return 'story';
  }

  return null;
}

function detectMajorSectionHeader(
  line: string,
  nextNonEmptyLine?: string
): MajorSectionMatch | null {
  const normalized = normalizeLineText(line).trim();
  if (!normalized) return null;

  const hasMarkdownHeading = /^\s*(?:>\s*)?#{1,6}\s*/.test(normalized);
  const isBoldBlock = /^\*\*[^*]+\*\*\s*[:ঃ]?\s*$/.test(normalized);
  const stripped = stripLeadingDecorations(normalized);
  if (!stripped) return null;

  // Guard: If a numbered word entry (e.g. "## 1. Story") or "## Story" is immediately followed
  // by a vocabulary definition field ("Meaning:", "Part of Speech:", "CEFR:", "Word:"), treat it as a vocabulary word.
  if (nextNonEmptyLine) {
    const nextField = detectFieldLine(nextNonEmptyLine);
    const nextStandalone = detectStandaloneFieldLabel(nextNonEmptyLine);
    const isNumberedEntry = /^\d{1,4}\s*[.):\-–—]\s*/.test(stripped);
    if (
      (isNumberedEntry && (nextField || nextStandalone)) ||
      (nextField && (nextField.key === 'meaning' || nextField.key === 'pos' || nextField.key === 'cefr' || nextField.key === 'word')) ||
      (nextStandalone && (nextStandalone === 'meaning' || nextStandalone === 'pos' || nextStandalone === 'cefr' || nextStandalone === 'word'))
    ) {
      return null;
    }
  }

  // Case A: Exact heading match (e.g. "# Story", "## Story", "### Story", "Story", "**Story**", "## Story Summary", "## বাংলা সারাংশ", "## Story Word Review")
  const directMatch = matchMajorSectionLabel(stripped);
  if (directMatch) {
    return { section: directMatch };
  }

  // Case B: Bold inline prefix like "**Story:** Once upon a time..." or "**Story** Title"
  const boldPrefixMatch = normalized.match(
    /^(?:\s*(?:>\s*)?(?:#{1,6}\s*)?(?:[-*•]\s+)?)?(?:\*\*|__)([^*_]+?)(?:\*\*|__)\s*([:ঃ]?)\s+(.+)$/
  );
  if (boldPrefixMatch) {
    const left = boldPrefixMatch[1].trim();
    const hasColon = boldPrefixMatch[2].length > 0 || /[:ঃ]$/.test(left);
    const right = boldPrefixMatch[3].trim();
    const isBulletList = /^\s*[-*•]\s+/.test(normalized);
    if (!/^(?:→|->|=>|➜|➝)/.test(right) && (hasColon || !isBulletList)) {
      const matchedLeft = matchMajorSectionLabel(left);
      if (matchedLeft) {
        return { section: matchedLeft, inlineContent: right };
      }
    }
  }

  // Case C: Header with colon or dash separator (e.g. "Story: Once upon a time...", "## Story — The Turning Point", "Bangla Summary: ...")
  const lineWithoutHeaderPrefix = normalized
    .replace(/^\s*(?:>\s*)*/, '')
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/^[^\p{L}\p{N}\u0980-\u09FF*_]+/u, '')
    .trim();

  const sepMatch = lineWithoutHeaderPrefix.match(
    /^([^:ঃ\-–—|]+?)\s*([:ঃ]|(?:\s+[—–\-|]\s+))\s*(.*)$/
  );
  if (sepMatch) {
    const rawLeft = sepMatch[1].trim();
    const left = rawLeft.replace(/\*\*/g, '').replace(/__/g, '').trim();
    const sep = sepMatch[2];
    let right = sepMatch[3].trim();
    if (/^(?:\*\*|__)/.test(rawLeft) && !/(?:\*\*|__)$/.test(rawLeft)) {
      right = right.replace(/^(?:\*\*|__)\s*/, '');
    }

    const matchedLeft = matchMajorSectionLabel(left);
    if (matchedLeft) {
      if (right && (sep.includes(':') || sep.includes('ঃ') || !hasMarkdownHeading)) {
        return { section: matchedLeft, inlineContent: right };
      }
      if (right && hasMarkdownHeading) {
        return { section: matchedLeft, inlineContent: right };
      }
      return { section: matchedLeft };
    }
  }

  // Case D: Markdown heading starting with "Story ..." e.g. "## Story of Rafi" or "## Story 1" when short
  if ((hasMarkdownHeading || isBoldBlock) && stripped.length <= 65) {
    if (/^(?:story\s+word\s+review|word\s+review|review\s+of\s+(?:story|target)\s+words)\b/i.test(stripped)) {
      return { section: 'storyWordReview' };
    }
    if (/^(?:bangla\s+(?:story\s+)?summary|story\s+summary|বাংলা\s*(?:গল্পের\s*)?সারাংশ)\b/i.test(stripped)) {
      return { section: 'banglaSummary' };
    }
    if (
      /^(?:the\s+|short\s+|english\s+|practice\s+|contextual\s+)?story\b/i.test(stripped) &&
      !/^story[\s\-]+(?:based\s+)?(?:vocabulary|words?\s+list)\b/i.test(stripped)
    ) {
      return { section: 'story' };
    }
  }

  return null;
}

interface ParsedWordHeader {
  sourceNumber?: number;
  word: string;
  partOfSpeech?: string;
  cefrLevel?: string;
  isPlaceholder?: boolean;
}

function cleanResidualParens(text: string): string {
  return text
    .replace(/\(\s*[,;|/·\-–—]*\s*\)/g, ' ')
    .replace(/\[\s*[,;|/·\-–—]*\s*\]/g, ' ')
    .replace(/([(\[])\s*[,;|/·\-–—]+\s*/g, '$1')
    .replace(/\s*[,;|/·\-–—]+\s*([)\]])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractPosAndCefr(rest: string): {
  cleanWord: string;
  partOfSpeech?: string;
  cefrLevel?: string;
} {
  let working = rest.trim();
  let cefrLevel: string | undefined;
  let partOfSpeech: string | undefined;

  // Extract CEFR level cleanly without stealing outer closing parens from "(adv., B1)"
  const cefrMatch = working.match(
    /(?:\(\s*(A1|A2|B1|B2|C1|C2)\s*\)|\[\s*(A1|A2|B1|B2|C1|C2)\s*\]|\b(A1|A2|B1|B2|C1|C2)\b)/i
  );
  if (cefrMatch) {
    cefrLevel = (cefrMatch[1] || cefrMatch[2] || cefrMatch[3]).toUpperCase();
    working = cleanResidualParens(working.replace(cefrMatch[0], ' '));
    working = working.replace(/^[\s\-–—:,|·]+|[\s\-–—:,|·]+$/g, '').trim();
  }

  // Extract POS in parens/brackets e.g. (v.), (noun), [adj.]
  const posParenMatch = working.match(
    /(\(|\[)\s*(n\.?|v\.?|adj\.?|adv\.?|prep\.?|conj\.?|pron\.?|det\.?|excl\.?|noun|verb|adjective|adverb|preposition|conjunction|pronoun|determiner|phrasal verb|idiom)\s*(\)|\])/i
  );
  if (posParenMatch) {
    partOfSpeech = posParenMatch[2].trim();
    working = cleanResidualParens(working.replace(posParenMatch[0], ' '));
  } else {
    // Trailing separator + POS e.g. "Abandon — verb", "Abandon | noun", "Abandon, adj."
    const posTrailMatch = working.match(
      /(?:\s*[-–—,|/·:]\s+)(noun|verb|adjective|adverb|preposition|conjunction|pronoun|determiner|phrasal verb|idiom|n\.|v\.|adj\.|adv\.)$/i
    );
    if (posTrailMatch && posTrailMatch.index !== undefined) {
      partOfSpeech = posTrailMatch[1].trim();
      working = working.slice(0, posTrailMatch.index).trim();
    }
  }

  // Clean leading/trailing punctuation
  working = working.replace(/^[\s\-–—:,|·]+|[\s\-–—:,|·]+$/g, '').trim();

  return { cleanWord: working, partOfSpeech, cefrLevel };
}

function isNonWordTitleHeading(text: string): boolean {
  const clean = text
    .replace(/[:ঃ\-–—|/\s]+$/, '')
    .trim()
    .toLowerCase();
  if (!clean) return true;
  return /^(?:part\s*\d+.*|lesson\s*(?:\d+(?:\.\d+)?)?.*|unit\s*\d+.*|module\s*\d+.*|section\s*\d+.*|vocabulary(?:\s+(?:words?|list|notes?|batch|builder|generator))?|word\s*list|new\s+words?|target\s+words?|generated\s+(?:words?|vocabulary|entries)|ai\s+vocabulary(?:\s+generator)?|\d+\s+(?:english\s+)?words?)$/.test(
    clean
  );
}

function isAcceptableWordCandidate(cleanWord: string): boolean {
  if (!cleanWord || cleanWord.length > 70) return false;
  if (!/^[A-Za-z]/.test(cleanWord)) return false;
  if (cleanWord.split(/\s+/).length > 6) return false;
  if (cleanWord.includes(':')) return false;
  // Reject prose sentences ending in punctuation (while allowing POS abbreviations)
  const withoutAbbrev = cleanWord.replace(
    /\b(?:n|v|adj|adv|prep|conj|pron|det|excl|etc)\./gi,
    ''
  );
  if (/[.!?]$/.test(withoutAbbrev.trim())) return false;
  return true;
}

function stripDecorationsForWordHeader(text: string): string {
  return stripMarkdownWrapper(text)
    .replace(/^[^\p{L}\p{N}\u0980-\u09FF]+/u, '')
    .trim();
}

function detectWordHeader(line: string, nextNonEmptyLine?: string): ParsedWordHeader | null {
  const trimmed = normalizeLineText(line).trim();
  if (!trimmed) return null;

  // Never treat known field labels or major section headers as word headers
  if (detectFieldLine(trimmed) || detectMajorSectionHeader(trimmed, nextNonEmptyLine)) {
    return null;
  }

  const nextIsField = Boolean(
    nextNonEmptyLine &&
      (detectFieldLine(nextNonEmptyLine) || detectStandaloneFieldLabel(nextNonEmptyLine))
  );
  const nextIsHeading = Boolean(
    nextNonEmptyLine && /^\s*(?:>\s*)?(?:[-*•]\s+)?#{1,6}\s*\S/.test(nextNonEmptyLine)
  );

  // Case 1: Any Markdown heading (# .. ######), with optional blockquote/bullet prefix
  // Examples: "## 1. Abandon", "> ## **1. Abandon**", "## Abandon", "### Abandon", "### **Abandon** (v.) [B2]", "## Word #1: Abandon"
  const headingMatch = trimmed.match(/^(?:>\s*|[-*•]\s+)?#{1,6}\s*(.+)$/);
  if (headingMatch) {
    const innerCleaned = stripDecorationsForWordHeader(headingMatch[1]);
    if (!innerCleaned) return null;

    // 1a. Numbered Markdown heading: "1. Abandon", "Word 1: Abandon", "Word #1: Abandon"
    const numMatch = innerCleaned.match(/^(?:word\s*#?\s*)?(\d{1,4})\s*[.):\-–—]\s*(.+)$/i);
    if (numMatch) {
      const num = parseInt(numMatch[1], 10);
      const afterNum = numMatch[2]
        .replace(/^(?:target\s+|vocabulary\s+|english\s+)?word\s*[:\-–—]\s*/i, '')
        .trim();
      if (afterNum && afterNum.length <= 85) {
        const { cleanWord, partOfSpeech, cefrLevel } = extractPosAndCefr(afterNum);
        if (cleanWord && (!isNonWordTitleHeading(cleanWord) || nextIsField)) {
          return { sourceNumber: num, word: cleanWord, partOfSpeech, cefrLevel };
        }
      }
    }

    // 1b. Placeholder numbered heading like "## Word 1" or "### Word #1" followed by "Word: Resilient" / fields
    const placeholderNumMatch = innerCleaned.match(/^word\s*#?\s*(\d{1,4})$/i);
    if (placeholderNumMatch && nextIsField) {
      const num = parseInt(placeholderNumMatch[1], 10);
      return { sourceNumber: num, word: `Word ${num}`, isPlaceholder: true };
    }

    // 1c. Unnumbered Markdown heading: "## Abandon", "### Abandon", "## Word: Abandon", "## Abandon — verb [B2]"
    const withoutWordPrefix = innerCleaned
      .replace(/^(?:target\s+|vocabulary\s+|english\s+)?word\s*[:\-–—]\s*/i, '')
      .trim();

    if (withoutWordPrefix && withoutWordPrefix.length <= 85) {
      const { cleanWord, partOfSpeech, cefrLevel } = extractPosAndCefr(withoutWordPrefix);
      if (isAcceptableWordCandidate(cleanWord)) {
        // Guard: skip parent/document title headings like "# Lesson 1" or "## Vocabulary List"
        // when followed immediately by another heading or when matching known title patterns without fields.
        if ((isNonWordTitleHeading(cleanWord) || nextIsHeading) && !nextIsField) {
          return null;
        }
        return { word: cleanWord, partOfSpeech, cefrLevel };
      }
    }
    return null;
  }

  // Case 2: Bold or plain numbered line (without #)
  // Examples: "1. Abandon", "**1. Abandon**", "1. **Abandon** (v.)", "**Word 1:** Abandon", "Word #1: Abandon"
  const cleanedLineForNum = stripDecorationsForWordHeader(trimmed);
  const boldOrNumMatch = cleanedLineForNum.match(
    /^(?:word\s*#?\s*)?(\d{1,4})\s*[.):\-–—]\s*(.+)$/i
  );
  if (boldOrNumMatch) {
    const num = parseInt(boldOrNumMatch[1], 10);
    const rawWord = boldOrNumMatch[2]
      .replace(/^(?:target\s+|vocabulary\s+|english\s+)?word\s*[:\-–—]\s*/i, '')
      .trim();
    if (rawWord && rawWord.length <= 85) {
      const { cleanWord, partOfSpeech, cefrLevel } = extractPosAndCefr(rawWord);
      if (isAcceptableWordCandidate(cleanWord) && (!isNonWordTitleHeading(cleanWord) || nextIsField)) {
        return { sourceNumber: num, word: cleanWord, partOfSpeech, cefrLevel };
      }
    }
  }

  // Case 2b: Standalone placeholder "Word #1" or "Word 1" followed by field lines (e.g. copied from AI Generator UI)
  const standalonePlaceholderMatch = cleanedLineForNum.match(/^word\s*#?\s*(\d{1,4})$/i);
  if (standalonePlaceholderMatch && nextIsField) {
    const num = parseInt(standalonePlaceholderMatch[1], 10);
    return { sourceNumber: num, word: `Word ${num}`, isPlaceholder: true };
  }

  // Case 3: Unnumbered bold or plain word line (without #) ONLY when immediately followed by a vocabulary field line
  // Examples: "**Abandon**", "**Abandon** (verb) [B2]", "Abandon (verb) [B2]", "Abandon"
  if (nextIsField && !detectStandaloneFieldLabel(trimmed)) {
    const isExplicitlyBold = /^\s*(?:\*\*|__)[^*_]+(?:\*\*|__)/.test(trimmed);
    const candidateRaw = stripDecorationsForWordHeader(trimmed)
      .replace(/^(?:target\s+|vocabulary\s+|english\s+)?word\s*[:\-–—]\s*/i, '')
      .trim();
    if (candidateRaw && candidateRaw.length <= 75) {
      const { cleanWord, partOfSpeech, cefrLevel } = extractPosAndCefr(candidateRaw);
      if (
        isAcceptableWordCandidate(cleanWord) &&
        (!isNonWordTitleHeading(cleanWord) || isExplicitlyBold)
      ) {
        return { word: cleanWord, partOfSpeech, cefrLevel };
      }
    }
  }

  return null;
}

type WordFieldKey =
  | 'word'
  | 'meaning'
  | 'example'
  | 'bangla'
  | 'synonyms'
  | 'antonyms'
  | 'pos'
  | 'cefr';

function matchFieldLabelKey(rawLabel: string): WordFieldKey | null {
  const label = rawLabel
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/\s*\(\s*\d+\s*[–\-—to]+\s*\d+\s*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!label) return null;

  if (/^(word|english\s*word|headword|target\s*word|vocabulary\s*word)$/.test(label)) {
    return 'word';
  }

  if (
    /^(meaning|bangla\s*meaning|bengali\s*meaning|word\s*meaning|meaning\s*in\s*(?:simple\s*)?(?:bangla|bengali)|simple\s*bangla\s*meaning|definition|bangla\s*definition|বাংলা\s*অর্থ|অর্থ|meaning\s*\((?:simple\s*)?(?:bangla|bengali)\))$/.test(
      label
    )
  ) {
    return 'meaning';
  }

  if (
    /^(example|example\s*sentence|examples|sentence|english\s*example|natural\s*english\s*example|usage\s*example|example\s*\(english\)|example\s*in\s*english|উদাহরণ|বাক্য)$/.test(
      label
    )
  ) {
    return 'example';
  }

  if (
    /^(বাংলা|bangla|bengali|translation|bangla\s*translation|bengali\s*translation|natural\s*bangla\s*translation|example\s*translation|bangla\s*example\s*translation|example\s*bangla\s*translation|translation\s*\(bangla\)|বাংলা\s*অনুবাদ|বাংলায়\s*অনুবাদ|উদাহরণের\s*বাংলা\s*অনুবাদ|অনুবাদ|অর্থ\s*ও\s*অনুবাদ)$/.test(
      label
    )
  ) {
    return 'bangla';
  }

  if (
    /^(synonyms?|similar\s*words?|synonyms?\s*(?:with\s*bangla\s*meanings?|in\s*bangla|\((?:with\s*)?bangla\))|সমার্থক\s*শব্দ|সমার্থক)$/.test(
      label
    )
  ) {
    return 'synonyms';
  }

  if (
    /^(antonyms?|opposite\s*words?|antonyms?\s*(?:with\s*bangla\s*meanings?|in\s*bangla|\((?:with\s*)?bangla\))|বিপরীত\s*শব্দ|বিপরীত)$/.test(
      label
    )
  ) {
    return 'antonyms';
  }

  if (/^(part\s*of\s*speech|pos|word\s*class|grammar|পদ)$/.test(label)) {
    return 'pos';
  }

  if (/^(cefr|cefr\s*level|level|difficulty(?:\s*level)?)$/.test(label)) {
    return 'cefr';
  }

  return null;
}

function detectStandaloneFieldLabel(line: string): WordFieldKey | null {
  const trimmed = normalizeLineText(line).trim();
  if (!trimmed || /[:ঃ]/.test(trimmed)) return null;
  const cleaned = trimmed
    .replace(/^[-*•]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .trim();
  return matchFieldLabelKey(cleaned);
}

function detectFieldLine(line: string): { key: WordFieldKey; value: string } | null {
  const trimmed = normalizeLineText(line).trim();
  if (!trimmed) return null;

  // Strip leading bullet and bold/italic wrappers around label (e.g. "**Meaning:**", "**Meaning**:", "*Meaning:*")
  const normalized = trimmed
    .replace(/^[-*•]\s+/, '')
    .replace(/^\*\*([^*]+)\*\*/, '$1')
    .replace(/^__([^_]+)__/, '$1')
    .replace(/^\*([^*]+)\*/, '$1')
    .trim();

  // Support ":" or "ঃ", or explicit bolded label followed by dash ("**Meaning** — ...")
  let match = normalized.match(/^([^:ঃ]+?)\s*[:ঃ]\s*(.*)$/);
  if (!match && /^\s*[-*•]?\s*(?:\*\*|__)[^*_]+(?:\*\*|__)\s*[—–\-]\s+/.test(trimmed)) {
    match = normalized.match(/^([^—–\-]+?)\s*[—–\-]\s+(.*)$/);
  }
  if (!match) return null;

  const key = matchFieldLabelKey(match[1]);
  if (!key) return null;

  return { key, value: cleanFieldValue(match[2]) };
}

export function parseStoryWordReview(raw: string): StoryReviewItem[] {
  const normalized = normalizeLineText(raw).replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // If multiple "Word → ..." or "**Word**: ..." entries were accidentally merged on the same line,
  // split them onto separate lines before parsing.
  const preSplit = normalized
    .replace(
      /([।.!?\u0980-\u09FF])\s+(?=(?:[-*•]\s*|\d+[.)]\s*)?(?:\*\*|__)?[A-Za-z][A-Za-z\s'\-/]{0,35}?(?:\*\*|__)?\s*(?:→|->|=>|➜|➝))/g,
      '$1\n'
    )
    .replace(
      /([।.!?])\s+(?=(?:[-*•]\s*|\d+[.)]\s*)?\*\*[A-Za-z][A-Za-z\s'\-/()]{0,35}\*\*\s*[:ঃ\-–—])/g,
      '$1\n'
    );

  const lines = preSplit
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^[-*_═─=]{3,}$/.test(l));

  const items: StoryReviewItem[] = [];

  for (const line of lines) {
    const hasBulletOrNumber = /^(?:\d+[.)]\s+|[-*•]\s+)/.test(line);
    const stripped = line.replace(/^(?:\d+[.)]\s*|[-*•]\s*)/, '').trim();
    if (!stripped) continue;

    // Remove Markdown bold/italic/code wrappers while keeping punctuation and Bengali text intact
    const clean = stripped
      .replace(/\*\*/g, '')
      .replace(/__/g, '')
      .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|:)/g, '$1$2')
      .replace(/\*/g, '')
      .replace(/`/g, '')
      .trim();

    if (!clean) continue;

    // Pattern 1: Word (optional meaning) → phrase: explanation  OR  Word → explanation
    const arrowMatch = clean.match(
      /^([A-Za-z][A-Za-z\s'\-/()[\]]{0,55}?)\s*(?:→|->|=>|➜|➝)\s*(.+)$/
    );
    if (arrowMatch) {
      let leftWord = arrowMatch[1].trim();
      let meaning: string | undefined;

      const leftMeaningMatch = leftWord.match(/^(.+?)\s*[（(]([^()（）]+)[）)]\s*$/);
      if (leftMeaningMatch) {
        leftWord = leftMeaningMatch[1].trim();
        meaning = leftMeaningMatch[2].trim();
      }

      const rightPart = arrowMatch[2].trim();
      const colonIdx = rightPart.search(/[:ঃ]/);
      if (colonIdx > 0) {
        const phrase = rightPart.slice(0, colonIdx).trim();
        const usage = rightPart.slice(colonIdx + 1).trim();
        items.push({
          id: generateId('rev'),
          word: leftWord,
          meaning,
          phrase: phrase || undefined,
          usage,
        });
      } else {
        items.push({
          id: generateId('rev'),
          word: leftWord,
          meaning,
          usage: rightPart,
        });
      }
      continue;
    }

    // Pattern 2: Word (meaning): usage or Word (meaning) - usage
    const patternA = clean.match(
      /^([A-Za-z][A-Za-z\s'\-/]{0,45}?)\s*[（(]([^()（）]+)[）)]\s*[:ঃ\-–—]\s*(.+)$/
    );
    if (patternA) {
      items.push({
        id: generateId('rev'),
        word: patternA[1].trim(),
        meaning: patternA[2].trim(),
        usage: patternA[3].trim(),
      });
      continue;
    }

    // Pattern 3: Word: usage or Word — usage
    const patternB = clean.match(/^([A-Za-z][A-Za-z\s'\-/]{0,45}?)\s*[:ঃ\-–—]\s*(.+)$/);
    if (patternB) {
      items.push({
        id: generateId('rev'),
        word: patternB[1].trim(),
        usage: patternB[2].trim(),
      });
      continue;
    }

    // Pattern 4: Word (meaning) without extra usage
    const patternC = clean.match(/^([A-Za-z][A-Za-z\s'\-/]{0,45}?)\s*[（(]([^()（）]+)[）)]\s*$/);
    if (patternC) {
      items.push({
        id: generateId('rev'),
        word: patternC[1].trim(),
        meaning: patternC[2].trim(),
        usage: '',
      });
      continue;
    }

    // Only append as continuation if explicitly NOT a bullet/numbered/bold-start line
    // and there's no English word header pattern. Otherwise create its own bullet item.
    if (
      items.length > 0 &&
      !hasBulletOrNumber &&
      !/^\*\*/.test(stripped) &&
      !/^[A-Za-z][A-Za-z\s'\-/]{0,30}(?:→|->|=>|[:ঃ\-–—])/.test(clean) &&
      !/^[A-Za-z]/.test(clean)
    ) {
      const prev = items[items.length - 1];
      prev.usage = prev.usage ? `${prev.usage} ${clean}` : clean;
    } else {
      items.push({
        id: generateId('rev'),
        word: clean,
        usage: '',
      });
    }
  }

  return items;
}

interface RawWordBlock {
  sourceNumber?: number;
  word: string;
  partOfSpeech?: string;
  cefrLevel?: string;
  isPlaceholder?: boolean;
  meaningLines: string[];
  exampleLines: string[];
  banglaLines: string[];
  synonymsLines: string[];
  antonymsLines: string[];
  unclassifiedLines: string[];
}

function unwrapOuterCodeFence(text: string): string {
  const match = text.match(/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```\s*$/);
  return match ? match[1].trim() : text;
}

function tryParseJsonVocabPayload(text: string): ParseResult | null {
  if (!text.startsWith('{') && !text.startsWith('[')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  let rawEntries: unknown[] | null = null;
  let objRecord: Record<string, unknown> | null = null;

  if (Array.isArray(parsed)) {
    rawEntries = parsed;
  } else if (parsed && typeof parsed === 'object') {
    objRecord = parsed as Record<string, unknown>;
    if (Array.isArray(objRecord.entries)) {
      rawEntries = objRecord.entries;
    } else if (Array.isArray(objRecord.words)) {
      rawEntries = objRecord.words;
    }
  }

  if (!rawEntries || rawEntries.length === 0) return null;

  const mapTermList = (val: unknown): TermMeaning[] => {
    if (typeof val === 'string') return parseTermMeaningList(val);
    if (!Array.isArray(val)) return [];
    return val
      .map((item): TermMeaning | null => {
        if (typeof item === 'string') {
          const parsedItem = parseTermMeaningList(item);
          return parsedItem[0] ?? null;
        }
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const term = typeof r.term === 'string' ? r.term.trim() : '';
        const meaning = typeof r.meaning === 'string' ? r.meaning.trim() : '';
        if (!term) return null;
        return meaning ? { term, meaning } : { term };
      })
      .filter((x): x is TermMeaning => x !== null);
  };

  const warnings: string[] = [];
  const words: VocabWord[] = [];

  for (let i = 0; i < rawEntries.length; i++) {
    const item = rawEntries[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawWord = typeof rec.word === 'string' ? rec.word.trim() : '';
    if (!rawWord) continue;

    const banglaMeaning = String(
      rec.banglaMeaning ?? rec.bangla_meaning ?? rec.meaning ?? ''
    ).trim();
    const exampleSentence = String(
      rec.exampleSentence ?? rec.english_example ?? rec.example ?? ''
    ).trim();
    const banglaTranslation = String(
      rec.banglaTranslation ?? rec.bangla_translation ?? rec.bangla ?? ''
    ).trim();
    const partOfSpeechRaw = String(rec.partOfSpeech ?? rec.part_of_speech ?? rec.pos ?? '').trim();
    const cefrRaw = String(rec.cefrLevel ?? rec.cefr_level ?? rec.cefr ?? '')
      .trim()
      .toUpperCase();
    const sourceNumRaw = rec.sourceNumber ?? rec.source_number;
    const sourceNumber =
      typeof sourceNumRaw === 'number' && Number.isFinite(sourceNumRaw) ? sourceNumRaw : undefined;

    if (!banglaMeaning) warnings.push(`"${rawWord}": Meaning / বাংলা অর্থ was not detected.`);
    if (!exampleSentence) warnings.push(`"${rawWord}": Example sentence was not detected.`);
    if (!banglaTranslation) warnings.push(`"${rawWord}": Bangla translation was not detected.`);

    words.push({
      id: generateId('word'),
      sourceNumber,
      word: rawWord,
      partOfSpeech: partOfSpeechRaw || undefined,
      cefrLevel: cefrRaw || undefined,
      banglaMeaning,
      exampleSentence,
      banglaTranslation,
      synonyms: mapTermList(rec.synonyms),
      antonyms: mapTermList(rec.antonyms),
      isFavorite: false,
      revisionStatus: 'new',
      reviewCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      difficultCount: 0,
    });
  }

  if (words.length === 0) return null;

  const story =
    objRecord && typeof objRecord.story === 'string' ? objRecord.story.trim() : '';
  const banglaSummary =
    objRecord && typeof (objRecord.banglaSummary ?? objRecord.bangla_summary) === 'string'
      ? String(objRecord.banglaSummary ?? objRecord.bangla_summary).trim()
      : '';
  let storyWordReviewRaw =
    objRecord && typeof (objRecord.storyWordReviewRaw ?? objRecord.story_word_review_raw) === 'string'
      ? String(objRecord.storyWordReviewRaw ?? objRecord.story_word_review_raw).trim()
      : '';
  let storyWordReview = storyWordReviewRaw ? parseStoryWordReview(storyWordReviewRaw) : [];

  const rawReviewArray = objRecord?.storyWordReview ?? objRecord?.story_word_review;
  if (storyWordReview.length === 0 && Array.isArray(rawReviewArray)) {
    storyWordReview = rawReviewArray
      .map((item): StoryReviewItem | null => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const word = typeof r.word === 'string' ? r.word.trim() : '';
        const meaning = typeof r.meaning === 'string' ? r.meaning.trim() : '';
        const usage = typeof r.usage === 'string' ? r.usage.trim() : '';
        if (!word) return null;
        return {
          id: generateId('rev'),
          word,
          meaning: meaning || undefined,
          usage,
        };
      })
      .filter((x): x is StoryReviewItem => x !== null);

    if (!storyWordReviewRaw && storyWordReview.length > 0) {
      storyWordReviewRaw = storyWordReview
        .map((item, idx) => {
          const meaningPart = item.meaning ? ` (${item.meaning})` : '';
          const usagePart = item.usage ? `: ${item.usage}` : '';
          return `${idx + 1}. **${item.word}**${meaningPart}${usagePart}`;
        })
        .join('\n');
    }
  }

  if (words.length !== 10) {
    warnings.unshift(
      `Detected ${words.length} vocabulary word${words.length === 1 ? '' : 's'} (standard lessons have 10 words). You can review and edit below before saving.`
    );
  }
  if (!story) warnings.push('Story section (## Story) was not found. You can add it manually below.');
  if (!banglaSummary) {
    warnings.push('Bangla Story Summary (## বাংলা সারাংশ) was not found. You can add it manually below.');
  }
  if (!storyWordReviewRaw && storyWordReview.length === 0) {
    warnings.push('Story Word Review (## Story Word Review) was not found. You can add it manually below.');
  }

  return {
    draft: {
      words,
      story,
      banglaSummary,
      storyWordReview,
      storyWordReviewRaw,
    },
    warnings,
    detectedWordCount: words.length,
    hasStory: story.length > 0,
    hasBanglaSummary: banglaSummary.length > 0,
    hasStoryWordReview: storyWordReview.length > 0 || storyWordReviewRaw.length > 0,
  };
}

export function parseLessonContent(rawInput: string): ParseResult {
  const warnings: string[] = [];
  const preNormalized = normalizeLineText(rawInput).replace(/\r\n/g, '\n').trim();
  const normalizedInput = unwrapOuterCodeFence(preNormalized);

  if (!normalizedInput) {
    return {
      draft: {
        words: [],
        story: '',
        banglaSummary: '',
        storyWordReview: [],
        storyWordReviewRaw: '',
      },
      warnings: ['Paste your formatted lesson text to organize it.'],
      detectedWordCount: 0,
      hasStory: false,
      hasBanglaSummary: false,
      hasStoryWordReview: false,
    };
  }

  const jsonResult = tryParseJsonVocabPayload(normalizedInput);
  if (jsonResult) {
    return jsonResult;
  }

  const lines = normalizedInput.split('\n');
  const wordBlocks: RawWordBlock[] = [];
  let currentWord: RawWordBlock | null = null;
  let currentField: WordFieldKey | null = null;
  let awaitingStandaloneValue = false;
  let currentMajorSection: MajorSectionType | null = null;

  const sectionBuffers: Record<MajorSectionType, string[]> = {
    story: [],
    banglaSummary: [],
    storyWordReview: [],
  };

  const findNextNonEmptyLine = (startIndex: number): string | undefined => {
    for (let j = startIndex + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (t && !/^[-*_═─=]{3,}$/.test(t)) return t;
    }
    return undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip pure horizontal dividers
    if (/^[-*_═─=]{3,}$/.test(trimmed)) {
      continue;
    }

    // Preserve blank lines inside major sections (e.g., multi-paragraph stories);
    // inside word blocks, reset currentField so post-blank prose never leaks into Word 10's last field.
    if (!trimmed) {
      if (currentMajorSection) {
        sectionBuffers[currentMajorSection].push('');
      } else {
        currentField = null;
        awaitingStandaloneValue = false;
      }
      continue;
    }

    const nextNonEmpty = findNextNonEmptyLine(i);

    // Check if this line starts a major section (Story, Bangla Summary, Story Word Review)
    const majorMatch = detectMajorSectionHeader(trimmed, nextNonEmpty);
    if (majorMatch) {
      currentMajorSection = majorMatch.section;
      currentWord = null;
      currentField = null;
      awaitingStandaloneValue = false;

      if (majorMatch.inlineContent) {
        sectionBuffers[majorMatch.section].push(majorMatch.inlineContent);
      }
      continue;
    }

    // Inside a major section, collect lines verbatim unless another major section starts
    if (currentMajorSection) {
      sectionBuffers[currentMajorSection].push(line);
      continue;
    }

    const isExplicitHeadingOrNumberedHeader =
      /^(?:>\s*|[-*•]\s+)?#{1,6}\s*\S/.test(trimmed) ||
      /^(?:[-*•]\s*)?(?:word\s*#?\s*)?\d{1,4}\s*[.):\-–—]\s*\S/i.test(
        stripDecorationsForWordHeader(trimmed)
      ) ||
      /^word\s*#?\s*\d{1,4}$/i.test(stripDecorationsForWordHeader(trimmed));

    const isFieldOrStandaloneLabel = Boolean(
      detectFieldLine(trimmed) || detectStandaloneFieldLabel(trimmed)
    );

    // If a standalone label (e.g. "Word", "Part of Speech", "CEFR Level") just asked for its
    // value on the next line, do not let detectWordHeader Case 3 mistake that value line for a new word.
    const shouldCheckWordHeader =
      !awaitingStandaloneValue || isExplicitHeadingOrNumberedHeader;

    const wordHeader = shouldCheckWordHeader
      ? detectWordHeader(trimmed, nextNonEmpty)
      : null;
    if (wordHeader) {
      currentWord = {
        sourceNumber: wordHeader.sourceNumber,
        word: wordHeader.word,
        partOfSpeech: wordHeader.partOfSpeech,
        cefrLevel: wordHeader.cefrLevel,
        isPlaceholder: wordHeader.isPlaceholder,
        meaningLines: [],
        exampleLines: [],
        banglaLines: [],
        synonymsLines: [],
        antonymsLines: [],
        unclassifiedLines: [],
      };
      wordBlocks.push(currentWord);
      currentField = null;
      awaitingStandaloneValue = false;
      continue;
    }

    // Check if this line is a vocabulary field (with ":" or standalone label on its own line)
    const standaloneLabelKey = detectStandaloneFieldLabel(trimmed);
    const field =
      detectFieldLine(trimmed) ??
      (standaloneLabelKey &&
      !(
        standaloneLabelKey === 'word' &&
        nextNonEmpty &&
        (detectFieldLine(nextNonEmpty) || detectStandaloneFieldLabel(nextNonEmpty))
      )
        ? { key: standaloneLabelKey, value: '' }
        : null);

    if (field && !(awaitingStandaloneValue && currentField === 'word' && !isFieldOrStandaloneLabel)) {
      if (field.key === 'word') {
        if (!field.value) {
          // Label "Word" on its own line; next non-empty line carries the word value
          if (!currentWord) {
            currentWord = {
              word: `Word ${wordBlocks.length + 1}`,
              isPlaceholder: true,
              meaningLines: [],
              exampleLines: [],
              banglaLines: [],
              synonymsLines: [],
              antonymsLines: [],
              unclassifiedLines: [],
            };
            wordBlocks.push(currentWord);
          }
          currentField = 'word';
          awaitingStandaloneValue = true;
          continue;
        }

        const extracted = extractPosAndCefr(field.value || '');
        const resolvedWord = extracted.cleanWord || field.value.trim();
        if (currentWord && currentWord.isPlaceholder && resolvedWord) {
          currentWord.word = resolvedWord;
          if (!currentWord.partOfSpeech && extracted.partOfSpeech) {
            currentWord.partOfSpeech = extracted.partOfSpeech;
          }
          if (!currentWord.cefrLevel && extracted.cefrLevel) {
            currentWord.cefrLevel = extracted.cefrLevel;
          }
          currentWord.isPlaceholder = false;
        } else if (resolvedWord) {
          currentWord = {
            word: resolvedWord,
            partOfSpeech: extracted.partOfSpeech,
            cefrLevel: extracted.cefrLevel,
            meaningLines: [],
            exampleLines: [],
            banglaLines: [],
            synonymsLines: [],
            antonymsLines: [],
            unclassifiedLines: [],
          };
          wordBlocks.push(currentWord);
        }
        currentField = null;
        awaitingStandaloneValue = false;
        continue;
      }

      if (!currentWord) {
        // Field appeared before any word header — create placeholder word block so content is never lost
        currentWord = {
          word: `Word ${wordBlocks.length + 1}`,
          isPlaceholder: true,
          meaningLines: [],
          exampleLines: [],
          banglaLines: [],
          synonymsLines: [],
          antonymsLines: [],
          unclassifiedLines: [],
        };
        wordBlocks.push(currentWord);
        warnings.push(
          `Found "${field.key}" field before a clear word heading; grouped under "${currentWord.word}".`
        );
      }

      currentField = field.key;
      if (field.value) {
        awaitingStandaloneValue = false;
        switch (field.key) {
          case 'meaning':
            currentWord.meaningLines.push(field.value);
            break;
          case 'example':
            currentWord.exampleLines.push(field.value);
            break;
          case 'bangla':
            currentWord.banglaLines.push(field.value);
            break;
          case 'synonyms':
            currentWord.synonymsLines.push(field.value);
            break;
          case 'antonyms':
            currentWord.antonymsLines.push(field.value);
            break;
          case 'pos':
            currentWord.partOfSpeech = field.value;
            currentField = null;
            break;
          case 'cefr':
            currentWord.cefrLevel = field.value.toUpperCase();
            currentField = null;
            break;
        }
      } else {
        awaitingStandaloneValue = true;
      }
      continue;
    }

    // Non-empty continuation line inside a word block
    if (currentWord) {
      awaitingStandaloneValue = false;
      if (currentField === 'word') {
        const extracted = extractPosAndCefr(trimmed);
        const resolvedWord = extracted.cleanWord || trimmed;
        if (currentWord.isPlaceholder && resolvedWord) {
          currentWord.word = resolvedWord;
          if (!currentWord.partOfSpeech && extracted.partOfSpeech) {
            currentWord.partOfSpeech = extracted.partOfSpeech;
          }
          if (!currentWord.cefrLevel && extracted.cefrLevel) {
            currentWord.cefrLevel = extracted.cefrLevel;
          }
          currentWord.isPlaceholder = false;
        }
        currentField = null;
      } else if (currentField === 'pos') {
        currentWord.partOfSpeech = currentWord.partOfSpeech
          ? `${currentWord.partOfSpeech} ${trimmed}`
          : trimmed;
        currentField = null;
      } else if (currentField === 'cefr') {
        currentWord.cefrLevel = trimmed.toUpperCase();
        currentField = null;
      } else if (currentField === 'meaning') {
        currentWord.meaningLines.push(trimmed);
      } else if (currentField === 'example') {
        currentWord.exampleLines.push(trimmed);
      } else if (currentField === 'bangla') {
        currentWord.banglaLines.push(trimmed);
      } else if (currentField === 'synonyms') {
        currentWord.synonymsLines.push(trimmed);
      } else if (currentField === 'antonyms') {
        currentWord.antonymsLines.push(trimmed);
      } else {
        currentWord.unclassifiedLines.push(trimmed);
      }
    }
  }

  const words: VocabWord[] = wordBlocks.map((block, index) => {
    const banglaMeaning = block.meaningLines.join(' ').trim();
    const exampleSentence = block.exampleLines.join(' ').trim();
    const banglaTranslation = block.banglaLines.join(' ').trim();
    const synonyms = parseTermMeaningList(block.synonymsLines.join(', '));
    const antonyms = parseTermMeaningList(block.antonymsLines.join(', '));

    const label = block.word || `Word ${index + 1}`;
    if (!banglaMeaning) {
      warnings.push(`"${label}": Meaning / বাংলা অর্থ was not detected.`);
    }
    if (!exampleSentence) {
      warnings.push(`"${label}": Example sentence was not detected.`);
    }
    if (!banglaTranslation) {
      warnings.push(`"${label}": Bangla translation was not detected.`);
    }
    if (block.unclassifiedLines.length > 0) {
      warnings.push(
        `"${label}": Some extra text could not be matched to a field (${block.unclassifiedLines[0].slice(0, 50)}...).`
      );
    }

    return {
      id: generateId('word'),
      sourceNumber: block.sourceNumber,
      word: label,
      partOfSpeech: block.partOfSpeech,
      cefrLevel: block.cefrLevel,
      banglaMeaning,
      exampleSentence,
      banglaTranslation,
      synonyms,
      antonyms,
      isFavorite: false,
      revisionStatus: 'new',
      reviewCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      difficultCount: 0,
    };
  });

  const cleanSectionBuffer = (buf: string[]) =>
    buf
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  const story = cleanSectionBuffer(sectionBuffers.story);
  const banglaSummary = cleanSectionBuffer(sectionBuffers.banglaSummary);
  const storyWordReviewRaw = cleanSectionBuffer(sectionBuffers.storyWordReview);
  const storyWordReview = parseStoryWordReview(storyWordReviewRaw);

  if (words.length === 0) {
    warnings.unshift(
      'No vocabulary word headings were detected. Make sure each word has a heading like "## 1. Word".'
    );
  } else if (words.length !== 10) {
    warnings.unshift(
      `Detected ${words.length} vocabulary word${words.length === 1 ? '' : 's'} (standard lessons have 10 words). You can review and edit below before saving.`
    );
  }

  if (!story) {
    warnings.push('Story section (## Story) was not found. You can add it manually below.');
  }
  if (!banglaSummary) {
    warnings.push('Bangla Story Summary (## বাংলা সারাংশ) was not found. You can add it manually below.');
  }
  if (!storyWordReviewRaw) {
    warnings.push('Story Word Review (## Story Word Review) was not found. You can add it manually below.');
  }

  return {
    draft: {
      words,
      story,
      banglaSummary,
      storyWordReview,
      storyWordReviewRaw,
    },
    warnings,
    detectedWordCount: words.length,
    hasStory: story.length > 0,
    hasBanglaSummary: banglaSummary.length > 0,
    hasStoryWordReview: storyWordReview.length > 0 || storyWordReviewRaw.length > 0,
  };
}

export function formatVocabWordsToMarkdown(
  words: VocabWord[],
  startNumber = 1
): string {
  return words
    .map((w, idx) => {
      const num = w.sourceNumber ?? startNumber + idx;
      const metaParts: string[] = [];
      if (w.partOfSpeech) metaParts.push(`(${w.partOfSpeech})`);
      if (w.cefrLevel) metaParts.push(`[${w.cefrLevel}]`);
      const heading = `## ${num}. ${w.word}${metaParts.length ? ' ' + metaParts.join(' ') : ''}`;

      const synText = w.synonyms
        .map((s) => (s.meaning ? `${s.term} (${s.meaning})` : s.term))
        .join(', ');
      const antText = w.antonyms
        .map((a) => (a.meaning ? `${a.term} (${a.meaning})` : a.term))
        .join(', ');

      return [
        heading,
        '',
        `**Meaning:** ${w.banglaMeaning}`,
        '',
        `**Example:** ${w.exampleSentence}`,
        '',
        `**বাংলা:** ${w.banglaTranslation}`,
        '',
        `**Synonyms:** ${synText}`,
        '',
        `**Antonyms:** ${antText}`,
      ].join('\n');
    })
    .join('\n\n---\n\n');
}

export function formatLessonToMarkdown(lesson: Lesson): string {
  const wordsMarkdown = formatVocabWordsToMarkdown(lesson.words, lesson.wordRangeStart);
  const wordBlocks = wordsMarkdown ? [wordsMarkdown] : [];

  const reviewText =
    lesson.storyWordReview.length > 0
      ? lesson.storyWordReview
          .map((item) => {
            const meaningPart = item.meaning ? ` (${item.meaning})` : '';
            if (item.phrase) {
              const usagePart = item.usage ? ` ${item.usage}` : '';
              return `- **${item.word}**${meaningPart} → *${item.phrase}${item.usage ? ':' : ''}*${usagePart}`;
            }
            const usagePart = item.usage ? `: ${item.usage}` : '';
            return `- **${item.word}**${meaningPart}${usagePart}`;
          })
          .join('\n')
      : lesson.storyWordReviewRaw || '';

  return [
    ...wordBlocks,
    '',
    '---',
    '',
    '## Story',
    '',
    lesson.story,
    '',
    '## বাংলা সারাংশ',
    '',
    lesson.banglaSummary,
    '',
    '## Story Word Review',
    '',
    reviewText,
  ].join('\n');
}
