import type { ExtractedPdfVocabItem } from './oxfordPdfExtractor';
import {
  canonicalizeSinglePos,
  extractCefrTokens,
  parsePosCefrDescriptorFacets,
  type VocabSenseFacet,
} from './vocabIdentity';

const POS_DISPLAY_ABBREV: Record<string, string> = {
  noun: 'n.',
  verb: 'v.',
  adjective: 'adj.',
  adverb: 'adv.',
  preposition: 'prep.',
  conjunction: 'conj.',
  pronoun: 'pron.',
  determiner: 'det.',
  exclamation: 'exclam.',
  interjection: 'interj.',
  'auxiliary verb': 'aux. v.',
  'modal verb': 'modal v.',
  number: 'num.',
  article: 'art.',
  phrase: 'phr.',
  'phrasal verb': 'phrasal v.',
  idiom: 'idiom',
  'indefinite article': 'indefinite article',
  'definite article': 'definite article',
  'infinitive marker': 'infinitive marker',
  prefix: 'prefix',
  suffix: 'suffix',
};

function formatShortPosToken(pos: string): string {
  const canonical = canonicalizeSinglePos(pos) || pos.trim().toLowerCase();
  if (!canonical) return '';
  return POS_DISPLAY_ABBREV[canonical] || canonical;
}

/**
 * Encodes Unicode text into byte-safe WinAnsi (Windows-1252) PDF string literal content
 * so real em-dashes (`—` -> 0x97) display cleanly and extract back via `pdfjs-dist`.
 */
function encodeWinAnsiPdfText(input: string): string {
  let out = '';
  for (const ch of input) {
    if (ch === '\u2014') {
      out += String.fromCharCode(0x97);
    } else if (ch === '\u2013') {
      out += String.fromCharCode(0x96);
    } else if (ch === '\u2018' || ch === '\u2019') {
      out += "'";
    } else if (ch === '\u201C' || ch === '\u201D') {
      out += '"';
    } else if (ch === '\\') {
      out += '\\\\';
    } else if (ch === '(') {
      out += '\\(';
    } else if (ch === ')') {
      out += '\\)';
    } else {
      const code = ch.charCodeAt(0);
      if (code >= 0x20 && code <= 0x7e) {
        out += ch;
      }
    }
  }
  return out;
}

/**
 * Formats a consolidated unique vocabulary entry cleanly into canonical Oxford summary form:
 * - Multi-POS/CEFR: `back — n. (A1), adv. (A1), adj. (A2), v. (B2)`
 * - Multi-sense:    `close — v. (A1, sense 1), adj. (B1, sense 2)`
 * - Single-facet:   `banana — n. (A1)`
 */
export function formatEntryToOxfordPdfLine(entry: {
  word: string;
  partOfSpeech?: string;
  cefrLevel?: string;
  senseHint?: string;
  senses?: VocabSenseFacet[];
}): string {
  const word = entry.word.trim();
  const facets: VocabSenseFacet[] =
    Array.isArray(entry.senses) && entry.senses.length > 0
      ? entry.senses
      : parsePosCefrDescriptorFacets(entry.partOfSpeech, entry.cefrLevel, entry.senseHint);

  const formattedClauses = facets
    .map((f) => {
      const shortPos = formatShortPosToken(f.partOfSpeech);
      const cefr = extractCefrTokens(f.cefrLevel)[0] || f.cefrLevel.trim().toUpperCase();
      const hint = (f.senseHint || '').trim();
      const cleanHint =
        hint && !word.toLowerCase().includes(`(${hint.toLowerCase()})`) ? hint : '';
      const meta = [cefr, cleanHint].filter(Boolean).join(', ');

      if (shortPos && meta) return `${shortPos} (${meta})`;
      if (shortPos) return shortPos;
      if (meta) return `(${meta})`;
      return '';
    })
    .filter(Boolean);

  if (formattedClauses.length === 0) {
    return word;
  }

  return `${word} \u2014 ${formattedClauses.join(', ')}`;
}

/**
 * Generates a valid binary PDF 1.4 file (Uint8Array) listing each unique consolidated word once
 * in clean single-column layout so longer multi-POS lines never wrap or clip and round-trip cleanly.
 */
export function generateTestVocabPdfBytes(
  entries: Array<
    Pick<ExtractedPdfVocabItem, 'word' | 'partOfSpeech' | 'cefrLevel' | 'senseHint' | 'senses'>
  >,
  options?: {
    title?: string;
    subtitle?: string;
  }
): Uint8Array {
  const title = options?.title || 'Saifuls Vocab - Oxford 3000 Missing Test Batch';
  const subtitle =
    options?.subtitle ||
    `Test selection: ${entries.length} unique missing words (balanced A1-B2 mix)`;

  const maxEntriesPerPage = 32;
  const pageChunks: Array<typeof entries> = [];

  for (let i = 0; i < Math.max(1, entries.length); i += maxEntriesPerPage) {
    pageChunks.push(entries.slice(i, i + maxEntriesPerPage));
  }

  // Object numbering:
  // 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold, 5.. : (Page, Content) pairs
  const objects: string[] = [];
  const totalPages = pageChunks.length;
  const pageObjectIds: number[] = [];

  for (let p = 0; p < totalPages; p++) {
    pageObjectIds.push(5 + p * 2);
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${totalPages} >>\nendobj\n`;
  objects[3] =
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n';
  objects[4] =
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n';

  for (let p = 0; p < totalPages; p++) {
    const pageObjId = 5 + p * 2;
    const contentObjId = pageObjId + 1;
    const chunk = pageChunks[p];

    const ops: string[] = [];
    // Header
    ops.push('BT');
    ops.push('/F2 13 Tf');
    ops.push(`50 755 Td (${encodeWinAnsiPdfText(title)}) Tj`);
    ops.push('0 -16 Td');
    ops.push('/F1 9 Tf');
    ops.push(`(${encodeWinAnsiPdfText(subtitle)}) Tj`);
    ops.push('ET');

    // Horizontal divider line
    ops.push('0.6 w 50 729 m 562 729 l S');

    // Clean single-column list so consolidated multi-POS lines always render in full
    const startY = 706;
    const lineStep = 19.5;

    for (let idx = 0; idx < chunk.length; idx++) {
      const y = (startY - idx * lineStep).toFixed(1);
      const lineText = formatEntryToOxfordPdfLine(chunk[idx]);
      ops.push(`BT /F1 10.2 Tf 54 ${y} Td (${encodeWinAnsiPdfText(lineText)}) Tj ET`);
    }

    // Standard Page footer ignored safely by extractor
    ops.push(
      `BT /F1 8.5 Tf 50 38 Td (${encodeWinAnsiPdfText(`Page ${p + 1} of ${totalPages}`)}) Tj ET`
    );

    const streamStr = ops.join('\n') + '\n';
    objects[pageObjId] =
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;
    objects[contentObjId] =
      `${contentObjId} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}endstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += objects[i];
  }

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }
  return bytes;
}
