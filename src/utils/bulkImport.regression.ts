import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  extractOxfordEntriesFromPageLines,
  extractOxfordEntriesFromPdfBuffer,
} from './oxfordPdfExtractor';
import { createExistingVocabularyMatcher, normalizeHeadwordKey } from './vocabIdentity';
import { auditExtractedAgainstExistingAndSelectTestSample } from './missingTestSelector';
import { formatEntryToOxfordPdfLine, generateTestVocabPdfBytes } from './testPdfGenerator';
import {
  handleBulkImportJobByIdRequest,
  handleBulkImportJobsRequest,
  handleBulkImportProcessBatchRequest,
} from '../../api/_lib/bulkImportManager';
import type { MinimalResponse } from '../../api/_lib/serverAuth';
import {
  parseWordInputSpec,
  type GeneratedLessonBatch,
  type WordInputSpec,
} from '../../api/_lib/vocabGenerator';
import {
  classifyGeminiError,
  computeBackoffDelaySeconds,
  parseRetryAfterSeconds,
} from '../../api/_lib/geminiErrorClassifier';
import { AdminBulkVocabImport } from '../components/AdminBulkVocabImport';
import { AdminDashboardView } from '../pages/AdminDashboardView';
import { createInitialStore } from './storage';

function buildMinimalPdfBuffer(textLines: Array<{ text: string; x: number; y: number }>): Uint8Array {
  const escapePdfText = (txt: string) =>
    txt.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const streamOps = [
    'BT',
    '/F1 10 Tf',
    ...textLines.map((l) => `1 0 0 1 ${l.x} ${l.y} Tm (${escapePdfText(l.text)}) Tj`),
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamOps, 'utf8')} >>\nstream\n${streamOps}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'utf8'));
}

function createMockRes() {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const headers: Record<string, string> = {};
  const res: MinimalResponse = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

interface MockDbState {
  parts: Array<Record<string, unknown>>;
  lessons: Array<Record<string, unknown>>;
  vocabulary_words: Array<Record<string, unknown>>;
  stories: Array<Record<string, unknown>>;
  story_word_reviews: Array<Record<string, unknown>>;
  bulk_import_jobs: Array<Record<string, unknown>>;
  bulk_import_items: Array<Record<string, unknown>>;
  user_learning_progress: Array<Record<string, unknown>>;
}

function createPostgrestFetchMock(db: MockDbState): typeof fetch {
  let seq = 100;
  const nextUuid = () => {
    seq += 1;
    return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
  };

  const matchRow = (row: Record<string, unknown>, params: URLSearchParams): boolean => {
    for (const [k, v] of params.entries()) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
      if (k === 'or') {
        // Supports (active_lock_token.is.null,lock_expires_at.lt.<iso>,active_lock_token.eq.<tok>)
        const inner = v.replace(/^\(/, '').replace(/\)$/, '');
        const clauses = inner.split(',');
        const anyMatched = clauses.some((c) => {
          if (c.endsWith('.is.null')) {
            const col = c.replace(/\.is\.null$/, '');
            return row[col] == null;
          }
          if (c.includes('.lt.')) {
            const [col, cmp] = c.split('.lt.');
            const val = row[col];
            return typeof val === 'string' && Date.parse(val) < Date.parse(decodeURIComponent(cmp));
          }
          if (c.includes('.eq.')) {
            const [col, cmp] = c.split('.eq.');
            return String(row[col] ?? '') === decodeURIComponent(cmp);
          }
          return false;
        });
        if (!anyMatched) return false;
        continue;
      }

      if (v.startsWith('eq.')) {
        const expected = decodeURIComponent(v.slice(3));
        if (String(row[k] ?? '') !== expected) return false;
      } else if (v.startsWith('in.(') && v.endsWith(')')) {
        const list = v
          .slice(4, -1)
          .split(',')
          .map((x) => decodeURIComponent(x.trim()));
        if (!list.includes(String(row[k] ?? ''))) return false;
      }
    }
    return true;
  };

  const applyOrder = (rows: Array<Record<string, unknown>>, orderParam: string | null) => {
    if (!orderParam) return rows;
    const specs = orderParam.split(',').map((s) => {
      const [col, dir] = s.split('.');
      return { col, desc: dir === 'desc' };
    });
    return [...rows].sort((a, b) => {
      for (const s of specs) {
        const av = a[s.col];
        const bv = b[s.col];
        if (av === bv) continue;
        if (typeof av === 'number' && typeof bv === 'number') {
          return s.desc ? bv - av : av - bv;
        }
        const cmp = String(av ?? '').localeCompare(String(bv ?? ''));
        if (cmp !== 0) return s.desc ? -cmp : cmp;
      }
      return 0;
    });
  };

  return (async (input: string | URL | Request, init?: RequestInit) => {
    const parsed = new URL(String(input), 'https://demo.supabase.co');
    const match = parsed.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
    if (!match) {
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    }

    const table = match[1] as keyof MockDbState;
    const rows = db[table];
    if (!rows) {
      return new Response(JSON.stringify({ code: 'PGRST205', message: `Table ${table} missing` }), {
        status: 404,
      });
    }

    const method = (init?.method || 'GET').toUpperCase();
    const prefer = (init?.headers as Record<string, string> | undefined)?.Prefer || '';
    const params = parsed.searchParams;

    if (method === 'GET') {
      let matched = rows.filter((r) => matchRow(r, params));
      const totalMatched = matched.length;
      matched = applyOrder(matched, params.get('order'));
      const offset = Number(params.get('offset') || 0);
      const limit = params.has('limit') ? Number(params.get('limit')) : matched.length;
      const sliced = matched.slice(offset, offset + limit);

      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (prefer.includes('count=exact')) {
        headers['content-range'] = `0-0/${totalMatched}`;
      }
      return new Response(JSON.stringify(sliced), { status: 200, headers });
    }

    const rawBody = init?.body ? JSON.parse(String(init.body)) : {};

    if (method === 'POST') {
      const incoming = Array.isArray(rawBody) ? rawBody : [rawBody];
      const onConflict = params.get('on_conflict');
      const nowIso = new Date().toISOString();
      const inserted: Array<Record<string, unknown>> = [];

      for (const item of incoming) {
        const rec = { ...item } as Record<string, unknown>;
        if (!rec.id) rec.id = nextUuid();
        if (!rec.created_at) rec.created_at = nowIso;
        rec.updated_at = nowIso;

        if (onConflict) {
          const conflictCols = onConflict.split(',').map((s) => s.trim());
          const idx = rows.findIndex((existing) =>
            conflictCols.every((c) => String(existing[c] ?? '') === String(rec[c] ?? ''))
          );
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...rec, id: rows[idx].id };
            inserted.push(rows[idx]);
            continue;
          }
        }
        rows.push(rec);
        inserted.push(rec);
      }

      if (prefer.includes('return=minimal')) {
        return new Response('', { status: 201 });
      }
      return new Response(JSON.stringify(inserted), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (method === 'PATCH') {
      const updated: Array<Record<string, unknown>> = [];
      const nowIso = new Date().toISOString();
      for (let i = 0; i < rows.length; i++) {
        if (matchRow(rows[i], params)) {
          rows[i] = { ...rows[i], ...rawBody, updated_at: nowIso };
          updated.push(rows[i]);
        }
      }
      if (prefer.includes('return=minimal')) {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify(updated), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (method === 'DELETE') {
      const remaining = rows.filter((r) => !matchRow(r, params));
      db[table] = remaining as MockDbState[typeof table];
      return new Response(null, { status: 204 });
    }

    return new Response(JSON.stringify({ message: 'Method unsupported' }), { status: 405 });
  }) as typeof fetch;
}

const adminVerifyOk = async () => ({
  ok: true as const,
  userId: '00000000-0000-4000-8000-000000000001',
  email: 'admin@saifulsvocab.test',
  token: 'admin-jwt-token',
  supabaseOrigin: 'https://demo.supabase.co',
  supabaseAnonKey: 'demo-anon-key',
});

async function runTests() {
  // -------------------------------------------------------------------------
  // 1. Real Binary PDF Extraction via pdfjs-dist (Multi-Column + Senses)
  // -------------------------------------------------------------------------
  {
    const pdfBytes = buildMinimalPdfBuffer([
      { text: 'The Oxford 3000', x: 50, y: 760 },
      { text: 'abandon v. B2', x: 50, y: 720 },
      { text: 'address n. A1, v. B2', x: 50, y: 700 },
      { text: 'bank (river) n. A2', x: 50, y: 680 },
      { text: 'close1 v. A1', x: 330, y: 720 },
      { text: 'close2 adj. B1', x: 330, y: 700 },
      { text: 'resilient B2', x: 330, y: 680 },
      { text: '© Oxford University Press', x: 50, y: 40 },
    ]);

    const extracted = await extractOxfordEntriesFromPdfBuffer(pdfBytes, 'oxford-sample.pdf');
    assert.equal(extracted.pageCount, 1);
    assert.equal(extracted.entries.length, 5);
    assert.deepEqual(
      extracted.entries.map((e) => `${e.word}|${e.partOfSpeech}|${e.cefrLevel}|${e.senseHint}`),
      [
        'abandon|verb|B2|',
        'address|noun (A1), verb (B2)|A1, B2|',
        'bank|noun|A2|river',
        'close|verb (A1 · sense 1), adjective (B1 · sense 2)|A1, B1|sense 1; sense 2',
        'resilient||B2|',
      ]
    );
  }

  // -------------------------------------------------------------------------
  // 2. Large-Scale 3,000+ Entry Extraction Performance & Deduplication Stats
  // -------------------------------------------------------------------------
  {
    const pages: Array<{ pageNumber: number; lines: string[] }> = [];
    const cefrs = ['A1', 'A2', 'B1', 'B2', 'C1'];
    const makeAlphaWord = (n: number) => {
      let rem = n;
      let suffix = '';
      for (let k = 0; k < 4; k++) {
        suffix = String.fromCharCode(97 + (rem % 26)) + suffix;
        rem = Math.floor(rem / 26);
      }
      return `word${suffix}`;
    };
    let idx = 0;
    for (let p = 1; p <= 32; p++) {
      const lines: string[] = ['The Oxford 3000'];
      for (let r = 0; r < 95; r++) {
        idx += 1;
        const cefr = cefrs[idx % cefrs.length];
        lines.push(`${makeAlphaWord(idx)} n. ${cefr}`);
      }
      if (p === 1) {
        // Inject 1 exact PDF duplicate and 1 multi-POS pair
        lines.push(`${makeAlphaWord(1)} n. A2`);
        lines.push(`${makeAlphaWord(1)} v. B1`);
      }
      lines.push(`Page ${p} of 32`);
      pages.push({ pageNumber: p, lines });
    }

    const t0 = Date.now();
    const res3k = extractOxfordEntriesFromPageLines(pages, 'oxford-3000-full.pdf');
    const elapsedMs = Date.now() - t0;

    assert.ok(elapsedMs < 2000, `Expected <2s for 3,042 lines, took ${elapsedMs}ms`);
    assert.equal(res3k.totalRawCandidates, 32 * 95 + 2);
    assert.equal(res3k.withinPdfDuplicatesRemoved, 1);
    assert.equal(res3k.entries.length, 32 * 95);
    assert.equal(res3k.multiSenseOrPosWordsCount, 1);
    const mergedFirst = res3k.entries.find((e) => e.word === makeAlphaWord(1));
    assert.ok(mergedFirst);
    assert.equal(mergedFirst.partOfSpeech, 'noun (A2), verb (B1)');
    assert.equal(mergedFirst.cefrLevel, 'A2, B1');
  }

  // -------------------------------------------------------------------------
  // 3. Existing Supabase Duplicate Matcher (Preserves Distinct POS/CEFR/Senses)
  // -------------------------------------------------------------------------
  {
    const matcher = createExistingVocabularyMatcher([
      { word: 'abandon', partOfSpeech: 'verb', cefrLevel: 'B2' },
      { word: 'address', partOfSpeech: 'noun', cefrLevel: 'A1' },
      { word: 'bank', partOfSpeech: 'noun', cefrLevel: 'A2' },
    ]);

    assert.equal(
      matcher.isDuplicate({ word: 'abandon', partOfSpeech: 'verb', cefrLevel: 'B2' }, 1),
      true
    );
    assert.equal(
      matcher.isDuplicate({ word: 'address', partOfSpeech: 'noun', cefrLevel: 'A1' }, 1),
      true
    );
    assert.equal(
      matcher.isDuplicate({ word: 'address', partOfSpeech: 'verb', cefrLevel: 'B2' }, 1),
      false
    );
    assert.equal(
      matcher.isDuplicate({ word: 'bank', partOfSpeech: 'noun', cefrLevel: 'B1' }, 1),
      false
    );
    assert.equal(
      matcher.isDuplicate(
        { word: 'bank', partOfSpeech: 'noun', cefrLevel: 'A2', senseHint: 'financial' },
        2
      ),
      false
    );
  }

  // -------------------------------------------------------------------------
  // 4. Missing Schema Graceful Response & Admin Auth Guard
  // -------------------------------------------------------------------------
  {
    const unauthMock = createMockRes();
    await handleBulkImportJobsRequest(
      { method: 'GET', headers: {} },
      unauthMock.res,
      {
        verifyAdmin: async () => ({
          ok: false,
          status: 401,
          error: 'Authentication required.',
        }),
      }
    );
    assert.equal(unauthMock.getStatus(), 401);

    const missingTableRes = createMockRes();
    await handleBulkImportJobsRequest(
      { method: 'GET', url: '/api/admin/bulk-import/jobs', headers: { authorization: 'Bearer a' } },
      missingTableRes.res,
      {
        verifyAdmin: adminVerifyOk,
        fetchImpl: createPostgrestFetchMock({
          parts: [],
          lessons: [],
          vocabulary_words: [],
          stories: [],
          story_word_reviews: [],
          bulk_import_jobs: undefined as unknown as [],
          bulk_import_items: [],
          user_learning_progress: [],
        }),
      }
    );
    assert.equal(missingTableRes.getStatus(), 200);
    assert.equal(missingTableRes.getBody().schemaReady, false);
  }

  // -------------------------------------------------------------------------
  // 5. Full Resumable Import Flow (Upload, Dedup Skip, Pause, Resume, 429, Remainder)
  // -------------------------------------------------------------------------
  {
    const existingPartId = '11111111-1111-4000-8000-000000000001';
    const existingLessonId = '22222222-2222-4000-8000-000000000001';
    const existingWord1Id = '33333333-3333-4000-8000-000000000001';
    const existingWord2Id = '33333333-3333-4000-8000-000000000002';

    const db: MockDbState = {
      parts: [
        { id: existingPartId, part_number: 1, title: 'Part 1', description: '' },
      ],
      lessons: [
        {
          id: existingLessonId,
          client_key: 'existing_1_1',
          part_id: existingPartId,
          part_number: 1,
          lesson_number: 1,
          lesson_code: '1.1',
          word_range_start: 1,
          word_range_end: 2,
          title: 'Lesson 1.1',
          is_published: true,
        },
      ],
      vocabulary_words: [
        {
          id: existingWord1Id,
          lesson_id: existingLessonId,
          word: 'abandon',
          part_of_speech: 'verb',
          cefr_level: 'B2',
          bangla_meaning: 'ত্যাগ করা',
          word_order: 1,
          source_number: 1,
        },
        {
          id: existingWord2Id,
          lesson_id: existingLessonId,
          word: 'address',
          part_of_speech: 'noun',
          cefr_level: 'A1',
          bangla_meaning: 'ঠিকানা',
          word_order: 2,
          source_number: 2,
        },
      ],
      stories: [
        {
          id: '44444444-4444-4000-8000-000000000001',
          lesson_id: existingLessonId,
          story_content: 'Existing story stays untouched.',
          bangla_summary: 'বিদ্যমান সারাংশ',
        },
      ],
      story_word_reviews: [
        {
          id: '55555555-5555-4000-8000-000000000001',
          lesson_id: existingLessonId,
          review_content: 'Existing review',
          review_entries: [],
        },
      ],
      bulk_import_jobs: [],
      bulk_import_items: [],
      user_learning_progress: [
        { user_id: 'learner-1', vocab_progress: { mastered: ['abandon'] } },
      ],
    };

    const fetchMock = createPostgrestFetchMock(db);
    let nowClock = 1_700_000_000_000;
    const nowFn = () => nowClock;

    const extractedEntries = [
      { word: 'abandon', partOfSpeech: 'verb', cefrLevel: 'B2', senseHint: '' }, // existing dup
      { word: 'address', partOfSpeech: 'noun', cefrLevel: 'A1', senseHint: '' }, // existing dup
      { word: 'address', partOfSpeech: 'verb', cefrLevel: 'B2', senseHint: '' }, // new POS!
      { word: 'adequate', partOfSpeech: 'adjective', cefrLevel: 'B1', senseHint: '' },
      { word: 'adjust', partOfSpeech: 'verb', cefrLevel: 'B2', senseHint: '' },
      { word: 'admire', partOfSpeech: 'verb', cefrLevel: 'B1', senseHint: '' },
      { word: 'adopt', partOfSpeech: 'verb', cefrLevel: 'B2', senseHint: '' },
      { word: 'advance', partOfSpeech: 'noun', cefrLevel: 'B2', senseHint: '' },
      { word: 'affair', partOfSpeech: 'noun', cefrLevel: 'B2', senseHint: '' },
      { word: 'affect', partOfSpeech: 'verb', cefrLevel: 'A2', senseHint: '' },
      { word: 'afford', partOfSpeech: 'verb', cefrLevel: 'B1', senseHint: '' },
      { word: 'agency', partOfSpeech: 'noun', cefrLevel: 'B2', senseHint: '' },
      { word: 'agenda', partOfSpeech: 'noun', cefrLevel: 'B2', senseHint: '' },
      { word: 'agent', partOfSpeech: 'noun', cefrLevel: 'B1', senseHint: '' },
    ];

    // Create job
    const createRes = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: {
          action: 'create',
          fileName: 'oxford.pdf',
          totalExtracted: extractedEntries.length,
          lessonsPerPart: 5,
          wordsPerLesson: 10,
        },
      },
      createRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(createRes.getStatus(), 201);
    const jobId = String((createRes.getBody().job as { id: string }).id);

    // Append chunk
    const appendRes = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: {
          action: 'append-items',
          jobId,
          startIndex: 0,
          items: extractedEntries,
        },
      },
      appendRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(appendRes.getStatus(), 200);
    assert.equal(appendRes.getBody().insertedCount, 14);

    // Finalize upload -> scans existing DB & calculates duplicate vs pending counts
    const finRes = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: { action: 'finalize-upload', jobId, autoStart: true },
      },
      finRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(finRes.getStatus(), 200);
    const finJob = finRes.getBody().job as Record<string, unknown>;
    assert.equal(finJob.totalExtracted, 14);
    assert.equal(finJob.existingDuplicates, 2);
    assert.equal(finJob.newToImport, 12);
    assert.equal(finJob.totalBatches, 2);
    assert.equal(finJob.status, 'running');

    // Pause -> verify batch processor respects pause cleanly
    const pauseRes = createMockRes();
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'pause' } },
      pauseRes.res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal((pauseRes.getBody().job as Record<string, unknown>).status, 'paused');

    const pausedProcRes = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId } },
      pausedProcRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(pausedProcRes.getBody().stopped, true);

    // Resume -> process Batch #1 (10 words)
    const resumeRes = createMockRes();
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
      resumeRes.res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal((resumeRes.getBody().job as Record<string, unknown>).status, 'running');

    const stubGenerateBatch = async (
      specs: WordInputSpec[],
      _includeStory: boolean
    ): Promise<GeneratedLessonBatch> => ({
      entries: specs.map((s) => ({
        word: s.word,
        partOfSpeech: s.partOfSpeech || 'noun',
        cefrLevel: s.cefrLevel || 'B2',
        banglaMeaning: `${s.word} বাংলা অর্থ`,
        exampleSentence: `She used ${s.word} clearly in context.`,
        banglaTranslation: `${s.word} বাক্যের অনুবাদ।`,
        synonyms: [{ term: `${s.word}-syn`, meaning: 'সমার্থক' }],
        antonyms: [{ term: `${s.word}-ant`, meaning: 'বিপরীত' }],
      })),
      story: `Short story featuring ${specs.map((s) => `**${s.word}**`).join(', ')}.`,
      banglaSummary: 'গল্পের বাংলা সারাংশ।',
      storyWordReview: specs.map((s) => ({
        word: s.word,
        meaning: 'অর্থ',
        usage: `Used **${s.word}** cleanly.`,
      })),
    });

    const batch1Res = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      batch1Res.res,
      {
        verifyAdmin: adminVerifyOk,
        fetchImpl: fetchMock,
        generateBatchFn: stubGenerateBatch,
        nowFn,
      }
    );
    const b1Body = batch1Res.getBody();
    assert.equal(b1Body.done, false);
    assert.equal((b1Body.batchSummary as { lessonCode: string }).lessonCode, '1.2');
    assert.equal((b1Body.batchSummary as { savedWordsCount: number }).savedWordsCount, 10);
    assert.equal((b1Body.job as { savedCount: number }).savedCount, 10);
    assert.equal((b1Body.job as { pendingCount: number }).pendingCount, 2);

    // Simulate transient 429 on Batch #2 -> items safely revert to 'pending'
    const rateLimitRes = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      rateLimitRes.res,
      {
        verifyAdmin: adminVerifyOk,
        fetchImpl: fetchMock,
        generateBatchFn: async () => {
          throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { statusCode: 429 });
        },
        nowFn,
      }
    );
    assert.equal(rateLimitRes.getBody().rateLimited, true);
    assert.equal((rateLimitRes.getBody().job as { pendingCount: number }).pendingCount, 2);

    // Advance past rate-limit cooldown window before processing remainder Batch #2 (2 words)
    nowClock += (Number(rateLimitRes.getBody().retryAfterSeconds) || 15) * 1000 + 1000;
    const batch2Res = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      batch2Res.res,
      {
        verifyAdmin: adminVerifyOk,
        fetchImpl: fetchMock,
        generateBatchFn: stubGenerateBatch,
        nowFn,
      }
    );
    const b2Body = batch2Res.getBody();
    assert.equal(b2Body.done, true);
    assert.equal((b2Body.batchSummary as { lessonCode: string }).lessonCode, '1.3');
    assert.equal((b2Body.batchSummary as { savedWordsCount: number }).savedWordsCount, 2);
    assert.equal((b2Body.job as { status: string }).status, 'completed');
    assert.equal((b2Body.job as { savedCount: number }).savedCount, 12);
    assert.equal((b2Body.job as { progressPercent: number }).progressPercent, 100);

    // Verify existing lesson/words/story/user_learning_progress untouched
    assert.equal(db.lessons.length, 3);
    assert.equal(db.vocabulary_words.length, 14);
    assert.equal(db.stories[0].story_content, 'Existing story stays untouched.');
    assert.equal(db.user_learning_progress.length, 1);

    // -----------------------------------------------------------------------
    // 6. Batch Failure -> Retry Failed & Cancel Safety
    // -----------------------------------------------------------------------
    const c2Res = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: { action: 'create', fileName: 'retry-test.pdf', totalExtracted: 2 },
      },
      c2Res.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    const job2Id = String((c2Res.getBody().job as { id: string }).id);

    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: {
          action: 'append-items',
          jobId: job2Id,
          startIndex: 0,
          items: [
            { word: 'resilient', partOfSpeech: 'adjective', cefrLevel: 'B2' },
            { word: 'ubiquitous', partOfSpeech: 'adjective', cefrLevel: 'C1' },
          ],
        },
      },
      createMockRes().res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );

    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: { action: 'finalize-upload', jobId: job2Id, autoStart: true },
      },
      createMockRes().res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );

    const failBatchRes = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId: job2Id } },
      failBatchRes.res,
      {
        verifyAdmin: adminVerifyOk,
        fetchImpl: fetchMock,
        generateBatchFn: async () => {
          throw Object.assign(new Error('Malformed model JSON'), { statusCode: 502 });
        },
        nowFn,
      }
    );
    assert.equal(failBatchRes.getBody().batchFailed, true);
    assert.equal((failBatchRes.getBody().job as { failedCount: number }).failedCount, 2);

    // Pause before Retry Failed -> Retry resets failed items -> Cancel marks them cancelled
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'pause' } },
      createMockRes().res,
      { jobId: job2Id },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );

    const retryRes = createMockRes();
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'retry_failed' } },
      retryRes.res,
      { jobId: job2Id },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal((retryRes.getBody().job as { failedCount: number }).failedCount, 0);
    assert.equal((retryRes.getBody().job as { pendingCount: number }).pendingCount, 2);
    assert.equal((retryRes.getBody().job as { status: string }).status, 'running');

    // Simulate expired foreign lease lock recovery
    const job2Rec = db.bulk_import_jobs.find((j) => j.id === job2Id)!;
    job2Rec.active_lock_token = 'crashed-tab';
    job2Rec.lock_expires_at = new Date(nowClock - 10_000).toISOString();

    const recoveredRes = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId: job2Id, workerToken: 'new-tab' } },
      recoveredRes.res,
      {
        verifyAdmin: adminVerifyOk,
        fetchImpl: fetchMock,
        generateBatchFn: stubGenerateBatch,
        nowFn,
      }
    );
    assert.equal(recoveredRes.getBody().done, true);
    assert.equal((recoveredRes.getBody().job as { savedCount: number }).savedCount, 2);
  }

  // -------------------------------------------------------------------------
  // 7. Static NodeNext ESM Hygiene on New API Files & SSR UI Rendering
  // -------------------------------------------------------------------------
  {
    const newApiFiles = [
      'api/_lib/bulkImportManager.ts',
      'api/_lib/vocabIdentity.ts',
      'api/admin/bulk-import/jobs.ts',
      'api/admin/bulk-import/jobs/[id].ts',
      'api/admin/bulk-import/process-batch.ts',
    ];
    const relImportRe = /(?:from|import)\s+['"](\.\.?\/[^'"]+)['"]/g;
    for (const relPath of newApiFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      assert.ok(!/['"][^'"]*\/src\//.test(content), `Forbidden src/ import in ${relPath}`);
      let m: RegExpExecArray | null;
      while ((m = relImportRe.exec(content)) !== null) {
        assert.ok(m[1].endsWith('.js'), `Relative import ${m[1]} in ${relPath} must end with .js`);
      }
    }

    const noop = () => undefined;
    const bulkHtml = renderToStaticMarkup(
      React.createElement(AdminBulkVocabImport, {
        lessonsPerPart: 5,
        onRefreshFromSupabase: async () => undefined,
        onShowToast: noop,
      })
    );
    assert.ok(bulkHtml.includes('Bulk PDF Vocabulary Import'));
    assert.ok(bulkHtml.includes('Choose PDF File'));

    const dashHtml = renderToStaticMarkup(
      React.createElement(AdminDashboardView, {
        adminEmail: 'admin@saifulsvocab.test',
        parts: [],
        lessons: [],
        lessonsPerPart: 5,
        storeDataForBackup: createInitialStore(),
        syncing: false,
        onVerifyDatabaseSetup: async () => null,
        onRefreshFromSupabase: async () => undefined,
        onOpenLesson: noop,
        onNavigateAddLesson: noop,
        onEditLesson: noop,
        onDeleteLesson: noop,
        onSavePart: async () => undefined,
        onDeletePart: async () => undefined,
        onSaveWord: async () => undefined,
        onDeleteWord: async () => undefined,
        onSaveStoryAndReview: async () => undefined,
        onRunMigration: async () => {
          throw new Error('unused');
        },
        onSaveApprovedAiWords: async () => ({
          lessonId: 'l1',
          lessonCode: '1.1',
          partNumber: 1,
          savedCount: 0,
        }),
        sentenceCategories: [],
        sentenceStructures: [],
        sentenceTablesMissing: false,
        sentenceSetupStatus: null,
        onVerifySentenceSetup: async () => null,
        onSeedStarterStructures: async () => undefined,
        onSaveSentenceCategory: async () => undefined,
        onDeleteSentenceCategory: async () => undefined,
        onSaveSentenceStructure: async () => undefined,
        onDeleteSentenceStructure: async () => undefined,
        initialTab: 'bulk-import',
        onShowToast: noop,
      })
    );
    assert.ok(dashHtml.includes('Bulk PDF Import'));
    assert.ok(dashHtml.includes('Bulk PDF Vocabulary Import'));
    assert.ok(dashHtml.includes('30-Word Sample PDF'));
  }

  // -------------------------------------------------------------------------
  // 8. Legacy DB Normalization, Noise Rejection, Balanced 30-Word Selector & Test PDF
  // -------------------------------------------------------------------------
  {
    const legacyRows = [
      { word: 'A / An', partOfSpeech: null, cefrLevel: null },
      { word: 'Address (noun, verb) —  , B2', partOfSpeech: null, cefrLevel: 'A1' },
      { word: 'Adult (noun, adjective) —  , A2', partOfSpeech: null, cefrLevel: 'A1' },
      { word: 'Abandon', partOfSpeech: 'verb', cefrLevel: null },
      { word: 'Act (verb, noun)', partOfSpeech: null, cefrLevel: null },
    ];
    const legacyMatcher = createExistingVocabularyMatcher(legacyRows);
    assert.equal(
      legacyMatcher.isDuplicate({ word: 'a, an', partOfSpeech: 'indefinite article', cefrLevel: 'A1' }),
      true
    );
    assert.equal(
      legacyMatcher.isDuplicate({ word: 'address', partOfSpeech: 'noun', cefrLevel: 'A1' }),
      true
    );
    assert.equal(
      legacyMatcher.isDuplicate({ word: 'address', partOfSpeech: 'verb', cefrLevel: 'B2' }),
      true
    );
    assert.equal(
      legacyMatcher.isDuplicate({ word: 'abandon', partOfSpeech: 'noun', cefrLevel: 'B2' }),
      false,
      'Distinct missing POS of existing headword must be preserved'
    );

    // Legend & plain English sentence tokens must never extract as fake vocab entries
    const noisyPage = extractOxfordEntriesFromPageLines(
      [
        {
          pageNumber: 1,
          lines: [
            'Saifuls Vocab - Oxford 3000 Missing Words Test Batch',
            '30 genuinely missing Oxford 3000 entries verified against Supabase vocabulary_words',
            'Word / phrase B1',
            'Indefinite article A2',
            'prep. adv. B1',
            'n. v. B2',
            'File does noun B2',
            'address n. A1, v. B2',
            'banana n. A1',
            'balance n. B2',
          ],
        },
      ],
      'noisy-legend.pdf'
    );
    assert.equal(noisyPage.entries.length, 3);
    const mergedAddr = noisyPage.entries.find((e) => e.word === 'address');
    assert.equal(mergedAddr?.partOfSpeech, 'noun (A1), verb (B2)');

    // Build pool with existing words + 40 missing across A1..B2 -> audit selects 30 balanced
    const sampleLines: string[] = [
      'a, an indefinite article A1',
      'address n. A1, v. B2',
      'abandon v. B2',
    ];
    const levels = ['A1', 'A2', 'B1', 'B2'];
    const letters = 'bcdefghjkmnpqrstuvwxyz';
    for (let i = 0; i < 40; i++) {
      const a = letters[Math.floor(i / letters.length)];
      const b = letters[i % letters.length];
      sampleLines.push(`testword${a}${b} n. ${levels[i % 4]}`);
    }
    const pool = extractOxfordEntriesFromPageLines(
      [{ pageNumber: 1, lines: sampleLines }],
      'pool.pdf'
    );
    const audit = auditExtractedAgainstExistingAndSelectTestSample(pool.entries, legacyRows, 30);
    assert.equal(audit.totalExtractedCount, 43);
    assert.equal(audit.existingInDbEntries.length, 3);
    assert.equal(audit.missingEntries.length, 40);
    assert.equal(audit.selectedTestEntries.length, 30);
    assert.ok((audit.selectedCefrBreakdown.A1 ?? 0) >= 7);
    assert.ok((audit.selectedCefrBreakdown.A2 ?? 0) >= 7);
    assert.ok((audit.selectedCefrBreakdown.B1 ?? 0) >= 7);
    assert.ok((audit.selectedCefrBreakdown.B2 ?? 0) >= 7);

    // Verify binary PDF generation round-trip and static public/oxford-3000-test-30-missing.pdf
    const generatedBytes = generateTestVocabPdfBytes(audit.selectedTestEntries);
    const roundTrip = await extractOxfordEntriesFromPdfBuffer(generatedBytes, 'generated-30.pdf');
    assert.equal(roundTrip.entries.length, 30);

    const staticPdfPath = path.resolve(process.cwd(), 'public/oxford-3000-test-30-missing.pdf');
    assert.ok(fs.existsSync(staticPdfPath), 'public/oxford-3000-test-30-missing.pdf must exist');
    const staticBytes = new Uint8Array(fs.readFileSync(staticPdfPath));
    const staticExtracted = await extractOxfordEntriesFromPdfBuffer(
      staticBytes,
      'oxford-3000-test-30-missing.pdf'
    );
    assert.equal(staticExtracted.entries.length, 30);
    assert.equal(staticExtracted.withinPdfDuplicatesRemoved, 0);
    const uniqueWordKeys = new Set(staticExtracted.entries.map((e) => normalizeHeadwordKey(e.word)));
    assert.equal(uniqueWordKeys.size, 30, 'All 30 words in static test PDF must be unique');
    assert.equal(staticExtracted.cefrBreakdown.A1, 8);
    assert.equal(staticExtracted.cefrBreakdown.A2, 8);
    assert.equal(staticExtracted.cefrBreakdown.B1, 7);
    assert.equal(staticExtracted.cefrBreakdown.B2, 7);
    assert.equal(staticExtracted.cefrBreakdown.Unspecified, 0);
  }

  // -------------------------------------------------------------------------
  // 9. Multi-POS/CEFR Word Consolidation & Duplicate Detection Regression
  // -------------------------------------------------------------------------
  {
    // A. Single line with multiple POS and CEFR levels: back n., adv. A1, adj. A2, v. B2
    const singleBack = extractOxfordEntriesFromPageLines(
      [{ pageNumber: 1, lines: ['back n., adv. A1, adj. A2, v. B2'] }],
      'back-single.pdf'
    );
    assert.equal(singleBack.entries.length, 1);
    assert.equal(singleBack.entries[0].word, 'back');
    assert.equal(
      singleBack.entries[0].partOfSpeech,
      'noun (A1), adverb (A1), adjective (A2), verb (B2)'
    );
    assert.equal(singleBack.entries[0].cefrLevel, 'A1, A2, B2');
    assert.equal(
      formatEntryToOxfordPdfLine(singleBack.entries[0]),
      'back — n. (A1), adv. (A1), adj. (A2), v. (B2)'
    );

    // B. Repeated / split / mixed-case rows must merge into 1 entry without losing any facet
    const splitBack = extractOxfordEntriesFromPageLines(
      [
        {
          pageNumber: 1,
          lines: [
            'Back n. A1',
            'back adv. A1',
            'BACK adj. A2',
            'back v. B2',
            'back n. A1',
          ],
        },
      ],
      'back-split.pdf'
    );
    assert.equal(splitBack.entries.length, 1);
    assert.equal(splitBack.withinPdfDuplicatesRemoved, 1);
    assert.equal(
      splitBack.entries[0].partOfSpeech,
      'noun (A1), adverb (A1), adjective (A2), verb (B2)'
    );
    assert.equal(splitBack.entries[0].cefrLevel, 'A1, A2, B2');

    // C. Consolidate before computing Existing / Missing / Selected counts + partial overlap check
    const rawUnconsolidatedPool = [
      {
        word: 'back',
        partOfSpeech: 'noun',
        cefrLevel: 'A1',
        senseHint: '',
        senseKey: 'back|noun|A1|',
        senses: [{ partOfSpeech: 'noun', cefrLevel: 'A1', senseHint: '' }],
        rawLine: 'back n. A1',
      },
      {
        word: 'BACK',
        partOfSpeech: 'adverb',
        cefrLevel: 'A1',
        senseHint: '',
        senseKey: 'back|adverb|A1|',
        senses: [{ partOfSpeech: 'adverb', cefrLevel: 'A1', senseHint: '' }],
        rawLine: 'BACK adv. A1',
      },
      {
        word: 'back',
        partOfSpeech: 'adjective',
        cefrLevel: 'A2',
        senseHint: '',
        senseKey: 'back|adjective|A2|',
        senses: [{ partOfSpeech: 'adjective', cefrLevel: 'A2', senseHint: '' }],
        rawLine: 'back adj. A2',
      },
      {
        word: 'back',
        partOfSpeech: 'verb',
        cefrLevel: 'B2',
        senseHint: '',
        senseKey: 'back|verb|B2|',
        senses: [{ partOfSpeech: 'verb', cefrLevel: 'B2', senseHint: '' }],
        rawLine: 'back v. B2',
      },
      {
        word: 'book',
        partOfSpeech: 'noun',
        cefrLevel: 'A1',
        senseHint: '',
        senseKey: 'book|noun|A1|',
        senses: [{ partOfSpeech: 'noun', cefrLevel: 'A1', senseHint: '' }],
        rawLine: 'book n. A1',
      },
      {
        word: 'book',
        partOfSpeech: 'verb',
        cefrLevel: 'B1',
        senseHint: '',
        senseKey: 'book|verb|B1|',
        senses: [{ partOfSpeech: 'verb', cefrLevel: 'B1', senseHint: '' }],
        rawLine: 'book v. B1',
      },
      {
        word: 'abandon',
        partOfSpeech: 'verb',
        cefrLevel: 'B2',
        senseHint: '',
        senseKey: 'abandon|verb|B2|',
        senses: [{ partOfSpeech: 'verb', cefrLevel: 'B2', senseHint: '' }],
        rawLine: 'abandon v. B2',
      },
    ];

    const partialDb = [
      { word: 'abandon', partOfSpeech: 'verb', cefrLevel: 'B2' },
      { word: 'book', partOfSpeech: 'noun', cefrLevel: 'A1' },
    ];

    const mergedAudit = auditExtractedAgainstExistingAndSelectTestSample(
      rawUnconsolidatedPool,
      partialDb,
      30
    );
    assert.equal(
      mergedAudit.totalExtractedCount,
      3,
      'Must consolidate 7 raw facet items into 3 unique normalized words before auditing'
    );
    assert.equal(mergedAudit.existingInDbEntries.length, 1);
    assert.equal(mergedAudit.existingInDbEntries[0].word, 'abandon');
    assert.equal(mergedAudit.missingEntries.length, 2);

    const missingBack = mergedAudit.missingEntries.find((e) => e.word.toLowerCase() === 'back');
    assert.ok(missingBack);
    assert.equal(missingBack.partOfSpeech, 'noun (A1), adverb (A1), adjective (A2), verb (B2)');
    assert.equal(missingBack.cefrLevel, 'A1, A2, B2');

    const missingBook = mergedAudit.missingEntries.find((e) => e.word.toLowerCase() === 'book');
    assert.ok(missingBook);
    assert.equal(
      missingBook.partOfSpeech,
      'verb',
      'Already-existing noun A1 facet of book must be excluded while missing verb B1 is preserved'
    );
    assert.equal(missingBook.cefrLevel, 'B1');

    // D. Round-trip PDF generation of consolidated multi-POS word + vocabGenerator spec parsing
    const pdfBytes = generateTestVocabPdfBytes(mergedAudit.selectedTestEntries);
    const roundTripMerged = await extractOxfordEntriesFromPdfBuffer(pdfBytes, 'merged-back.pdf');
    assert.equal(roundTripMerged.entries.length, 2);
    const rtBack = roundTripMerged.entries.find((e) => e.word.toLowerCase() === 'back');
    assert.ok(rtBack);
    assert.equal(rtBack.partOfSpeech, 'noun (A1), adverb (A1), adjective (A2), verb (B2)');
    assert.equal(rtBack.cefrLevel, 'A1, A2, B2');

    const parsedSpec = parseWordInputSpec({
      word: rtBack.word,
      partOfSpeech: rtBack.partOfSpeech,
      cefrLevel: rtBack.cefrLevel,
    });
    assert.ok(parsedSpec);
    assert.equal(parsedSpec.partOfSpeech, 'noun (A1), adverb (A1), adjective (A2), verb (B2)');
    assert.equal(parsedSpec.cefrLevel, 'A1, A2, B2');
  }

  // -------------------------------------------------------------------------
  // 10. Cross-Session Pause/Resume, Lock Protection, Concurrency & Batch Counts
  // -------------------------------------------------------------------------
  {
    const prePartId = '91111111-1111-4000-8000-000000000001';
    const preLessonId = '92222222-2222-4000-8000-000000000001';
    const preWordId = '93333333-3333-4000-8000-000000000001';
    const preStoryId = '94444444-4444-4000-8000-000000000001';

    const db: MockDbState = {
      parts: [{ id: prePartId, part_number: 1, title: 'Part 1', description: '' }],
      lessons: [
        {
          id: preLessonId,
          client_key: 'existing_1_1',
          part_id: prePartId,
          part_number: 1,
          lesson_number: 1,
          lesson_code: '1.1',
          word_range_start: 1,
          word_range_end: 1,
          title: 'Lesson 1.1',
          is_published: true,
        },
      ],
      vocabulary_words: [
        {
          id: preWordId,
          lesson_id: preLessonId,
          word: 'existingword',
          part_of_speech: 'noun',
          cefr_level: 'A1',
          bangla_meaning: 'পূর্বের শব্দ',
          word_order: 1,
          source_number: 1,
        },
      ],
      stories: [
        {
          id: preStoryId,
          lesson_id: preLessonId,
          story_content: 'Preserved original story.',
          bangla_summary: 'সংরক্ষিত গল্প',
        },
      ],
      story_word_reviews: [],
      bulk_import_jobs: [],
      bulk_import_items: [],
      user_learning_progress: [
        { user_id: 'learner-42', vocab_progress: { mastered: ['existingword'], favorites: ['existingword'] } },
      ],
    };

    const fetchMock = createPostgrestFetchMock(db);
    let nowClock = 1_750_000_000_000;
    const nowFn = () => nowClock;

    const alphaSuffix = (i: number) =>
      String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26));
    const batchItems = Array.from({ length: 25 }, (_, i) => ({
      word: `resumeword${alphaSuffix(i)}`,
      partOfSpeech: 'noun',
      cefrLevel: i % 2 === 0 ? 'B1' : 'B2',
      senseHint: '',
    }));

    const generatedWordsLog: string[] = [];
    const trackingGenerateBatch = async (
      specs: WordInputSpec[]
    ): Promise<GeneratedLessonBatch> => {
      for (const s of specs) generatedWordsLog.push(s.word);
      return {
        entries: specs.map((s) => ({
          word: s.word,
          partOfSpeech: s.partOfSpeech || 'noun',
          cefrLevel: s.cefrLevel || 'B1',
          banglaMeaning: `${s.word} বাংলা`,
          exampleSentence: `Sentence with ${s.word}.`,
          banglaTranslation: `${s.word} অনুবাদ।`,
          synonyms: [{ term: `${s.word}-syn`, meaning: 'সমার্থক' }],
          antonyms: [{ term: `${s.word}-ant`, meaning: 'বিপরীত' }],
        })),
        story: `Story for ${specs.map((s) => `**${s.word}**`).join(', ')}.`,
        banglaSummary: 'গল্প',
        storyWordReview: specs.map((s) => ({
          word: s.word,
          meaning: 'অর্থ',
          usage: `Used **${s.word}**.`,
        })),
      };
    };

    // Create + upload 25 words (3 batches of 10, 10, 5)
    const createRes = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: {
          action: 'create',
          fileName: 'multi-day.pdf',
          totalExtracted: 25,
          lessonsPerPart: 5,
          wordsPerLesson: 10,
        },
      },
      createRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(createRes.getStatus(), 201);
    const jobId = String((createRes.getBody().job as { id: string }).id);

    const appendRes = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: { action: 'append-items', jobId, startIndex: 0, items: batchItems },
      },
      appendRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(appendRes.getStatus(), 200);

    const finRes = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: { action: 'finalize-upload', jobId, autoStart: true },
      },
      finRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(finRes.getStatus(), 200);
    const finSnap = finRes.getBody().job as Record<string, unknown>;
    assert.equal(finSnap.completedBatches, 0);
    assert.equal(finSnap.pendingBatches, 3);
    assert.equal(finSnap.failedBatches, 0);

    // Run Batch #1 cleanly
    const b1Res = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'day1' } },
      b1Res.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: trackingGenerateBatch, nowFn }
    );
    const b1Snap = b1Res.getBody().job as Record<string, unknown>;
    assert.equal(b1Snap.completedBatches, 1);
    assert.equal(b1Snap.pendingBatches, 2);
    assert.equal(b1Snap.failedBatches, 0);

    // Pause job and advance clock by 5 days (simulating browser close / logout + returning days later)
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'pause' } },
      createMockRes().res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    nowClock += 5 * 24 * 60 * 60 * 1000;

    // Also add 30 newer completed jobs to ensure older paused job is STILL found via fallback!
    for (let k = 0; k < 30; k++) {
      db.bulk_import_jobs.push({
        id: `99999999-0000-4000-8000-${String(k + 1).padStart(12, '0')}`,
        created_by: '00000000-0000-4000-8000-000000000001',
        file_name: `older-completed-${k}.pdf`,
        status: 'completed',
        total_extracted: 1,
        existing_duplicates: 0,
        new_to_import: 1,
        generated_count: 1,
        saved_count: 1,
        failed_count: 0,
        total_batches: 1,
        current_batch: 1,
        lessons_per_part: 5,
        words_per_lesson: 10,
        recent_logs: [],
        created_at: new Date(nowClock + k * 1000).toISOString(),
        updated_at: new Date(nowClock + k * 1000).toISOString(),
      });
    }

    const restoreRes = createMockRes();
    await handleBulkImportJobsRequest(
      { method: 'GET', url: '/api/admin/bulk-import/jobs?activeOnly=true', headers: { authorization: 'Bearer a' } },
      restoreRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    const restoredJob = restoreRes.getBody().activeJob as Record<string, unknown>;
    assert.ok(restoredJob);
    assert.equal(restoredJob.id, jobId);
    assert.equal(restoredJob.status, 'paused');
    assert.equal(restoredJob.completedBatches, 1);
    assert.equal(restoredJob.pendingBatches, 2);
    assert.equal(restoredJob.failedBatches, 0);
    assert.equal(restoredJob.savedCount, 10);
    assert.equal(restoredJob.pendingCount, 15);

    // Concurrent double-click Resume test: only ONE transitions paused -> running; both succeed without corrupting items
    const rClick1 = createMockRes();
    const rClick2 = createMockRes();
    await Promise.all([
      handleBulkImportJobByIdRequest(
        { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
        rClick1.res,
        { jobId },
        { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
      ),
      handleBulkImportJobByIdRequest(
        { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
        rClick2.res,
        { jobId },
        { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
      ),
    ]);
    assert.equal(rClick1.getStatus(), 200);
    assert.equal(rClick2.getStatus(), 200);

    // Simulate active in-flight batch lock & 'processing' items, then click Resume again (second tab):
    // Resume MUST NOT clear unexpired active_lock_token or reset 'processing' items back to 'pending'!
    const jobRow = db.bulk_import_jobs.find((j) => j.id === jobId)!;
    jobRow.status = 'running';
    jobRow.active_lock_token = 'active-worker-tab1';
    jobRow.lock_expires_at = new Date(nowClock + 60_000).toISOString();
    const inFlightItem = db.bulk_import_items.find(
      (it) => it.job_id === jobId && it.status === 'pending'
    )!;
    inFlightItem.status = 'processing';

    const redundantResumeRes = createMockRes();
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
      redundantResumeRes.res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(redundantResumeRes.getStatus(), 200);
    assert.equal(redundantResumeRes.getBody().alreadyRunning, true);
    assert.equal(
      db.bulk_import_jobs.find((j) => j.id === jobId)!.active_lock_token,
      'active-worker-tab1',
      'Active unexpired lock must NEVER be cleared'
    );
    assert.equal(inFlightItem.status, 'processing', 'In-flight processing item must NEVER be reset');

    // Also test Pause -> immediate Resume while lock is STILL active & unexpired
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'pause' } },
      createMockRes().res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(
      db.bulk_import_jobs.find((j) => j.id === jobId)!.active_lock_token,
      'active-worker-tab1',
      'Pause must preserve unexpired batch lease lock'
    );

    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
      createMockRes().res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(
      db.bulk_import_jobs.find((j) => j.id === jobId)!.active_lock_token,
      'active-worker-tab1',
      'Resume while lease active must preserve lock'
    );

    const blockedTab2Res = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'tab2' } },
      blockedTab2Res.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: trackingGenerateBatch, nowFn }
    );
    assert.equal(blockedTab2Res.getBody().busy, true, 'Second tab must yield cleanly while lock is active');

    // Clear simulated active lock cleanly (restore item to pending) & test Batch #2 fail + Batch #3 save batch counts
    const currentJobRow = db.bulk_import_jobs.find((j) => j.id === jobId)!;
    currentJobRow.active_lock_token = null;
    currentJobRow.lock_expires_at = null;
    inFlightItem.status = 'pending';

    const b2FailRes = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'day5' } },
      b2FailRes.res,
      {
        verifyAdmin: adminVerifyOk,
        fetchImpl: fetchMock,
        generateBatchFn: async () => {
          throw Object.assign(new Error('Invalid model response'), { statusCode: 502 });
        },
        nowFn,
      }
    );
    assert.equal(
      b2FailRes.getBody().batchFailed,
      true,
      `Expected batchFailed=true, got: ${JSON.stringify(b2FailRes.getBody())}`
    );
    const b2FailSnap = b2FailRes.getBody().job as Record<string, unknown>;
    assert.equal(b2FailSnap.completedBatches, 1);
    assert.equal(b2FailSnap.pendingBatches, 1);
    assert.equal(b2FailSnap.failedBatches, 1);

    // Batch #3 (last 5 words) succeeds -> job completes with 2 completed batches, 0 pending, 1 failed batch
    const b3Res = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'day5' } },
      b3Res.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: trackingGenerateBatch, nowFn }
    );
    const b3Snap = b3Res.getBody().job as Record<string, unknown>;
    assert.equal(b3Snap.status, 'completed');
    assert.equal(b3Snap.completedBatches, 2);
    assert.equal(b3Snap.pendingBatches, 0);
    assert.equal(b3Snap.failedBatches, 1);
    assert.equal(b3Snap.totalBatches, 3);

    // Ensure first 10 saved words from Day 1 were NEVER regenerated or re-imported
    const first10Words = new Set(batchItems.slice(0, 10).map((it) => it.word));
    const genCountPerBatch1Word = generatedWordsLog.filter((w) => first10Words.has(w)).length;
    assert.equal(genCountPerBatch1Word, 10, 'Completed Batch #1 words must never be regenerated');

    // Reject Resume on completed & cancelled jobs cleanly (409 INVALID_JOB_STATE)
    const resumeCompletedRes = createMockRes();
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
      resumeCompletedRes.res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(resumeCompletedRes.getStatus(), 409);

    const cancelledJobId = '95555555-5555-4000-8000-000000000001';
    db.bulk_import_jobs.push({
      id: cancelledJobId,
      created_by: '00000000-0000-4000-8000-000000000001',
      file_name: 'cancelled.pdf',
      status: 'cancelled',
      total_extracted: 1,
      existing_duplicates: 0,
      new_to_import: 1,
      generated_count: 0,
      saved_count: 0,
      failed_count: 0,
      total_batches: 1,
      current_batch: 0,
      lessons_per_part: 5,
      words_per_lesson: 10,
      recent_logs: [],
      created_at: new Date(nowClock).toISOString(),
      updated_at: new Date(nowClock).toISOString(),
    });
    const resumeCancelledRes = createMockRes();
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
      resumeCancelledRes.res,
      { jobId: cancelledJobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal(resumeCancelledRes.getStatus(), 409);

    // Pre-existing curriculum and learner progress preserved intact
    assert.equal(db.vocabulary_words[0].word, 'existingword');
    assert.equal(db.stories[0].story_content, 'Preserved original story.');
    assert.deepEqual(db.user_learning_progress[0], {
      user_id: 'learner-42',
      vocab_progress: { mastered: ['existingword'], favorites: ['existingword'] },
    });

    // Verify AdminBulkVocabImport.tsx renders batch counter cards and contains synchronous double-click mutex
    const compSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdminBulkVocabImport.tsx'), 'utf8');
    assert.ok(compSrc.includes('Completed Batches'));
    assert.ok(compSrc.includes('Pending Batches'));
    assert.ok(compSrc.includes('Failed Batches'));
    assert.ok(compSrc.includes('controlInFlightRef'));
  }

  // -------------------------------------------------------------------------
  // 11. Gemini Error Resilience: Overload vs Quota, Backoff, Retry-After & Safe Auto-Pause
  // -------------------------------------------------------------------------
  {
    const baseNow = 1_760_000_000_000;

    // A. Classifier & Retry-After parsing checks
    const overloadErr = Object.assign(
      new Error('This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.'),
      {
        status: 503,
        headers: new Headers({ 'Retry-After': '25' }),
      }
    );
    const overloadClass = classifyGeminiError(overloadErr, baseNow);
    assert.equal(overloadClass.category, 'model_overloaded');
    assert.equal(overloadClass.isRetryable, true);
    assert.equal(overloadClass.retryAfterSeconds, 25);

    const httpDateRetryAfter = new Date(baseNow + 42_000).toUTCString();
    const rateLimitDateErr = Object.assign(
      new Error('429 Too Many Requests: Rate limit exceeded for RPM'),
      {
        status: 429,
        response: { headers: { 'Retry-After': httpDateRetryAfter } },
      }
    );
    const rateDateClass = classifyGeminiError(rateLimitDateErr, baseNow);
    assert.equal(rateDateClass.category, 'rate_limited');
    assert.equal(rateDateClass.isRetryable, true);
    assert.equal(rateDateClass.retryAfterSeconds, 42);

    const retryInfoJsonErr = new Error(
      JSON.stringify({
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'Rate limit exceeded. Please retry in 18.2s',
          details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '1m15s' }],
        },
      })
    );
    assert.equal(parseRetryAfterSeconds(retryInfoJsonErr, baseNow), 75);
    assert.equal(classifyGeminiError(retryInfoJsonErr, baseNow).category, 'rate_limited');

    const quotaErr = Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'You exceeded your current quota, please check your plan and billing details. Quota limit: 0 free_tier.',
            details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure' }],
          },
        })
      ),
      { status: 429 }
    );
    const quotaClass = classifyGeminiError(quotaErr, baseNow);
    assert.equal(quotaClass.category, 'quota_exhausted');
    assert.equal(quotaClass.isRetryable, false);

    const configErr = Object.assign(
      new Error('GEMINI_API_KEY is not configured on the server.'),
      { statusCode: 503 }
    );
    assert.equal(classifyGeminiError(configErr, baseNow).category, 'config_error');
    assert.equal(classifyGeminiError(configErr, baseNow).isRetryable, false);

    // Exponential backoff schedule + Retry-After max respect
    assert.equal(
      computeBackoffDelaySeconds({ category: 'rate_limited', attempt: 1, retryAfterSeconds: null }),
      15
    );
    assert.equal(
      computeBackoffDelaySeconds({ category: 'rate_limited', attempt: 2, retryAfterSeconds: null }),
      30
    );
    assert.equal(
      computeBackoffDelaySeconds({ category: 'rate_limited', attempt: 3, retryAfterSeconds: null }),
      60
    );
    assert.equal(
      computeBackoffDelaySeconds({ category: 'model_overloaded', attempt: 1, retryAfterSeconds: 45 }),
      45
    );
    assert.equal(
      computeBackoffDelaySeconds({ category: 'model_overloaded', attempt: 3, retryAfterSeconds: null }),
      80
    );

    // B. End-to-end Bulk Import pipeline resilience with mock DB & Gemini failure sequence
    const prePartId = 'a1111111-1111-4000-8000-000000000001';
    const preLessonId = 'a2222222-2222-4000-8000-000000000001';
    const db: MockDbState = {
      parts: [{ id: prePartId, part_number: 1, title: 'Part 1', description: '' }],
      lessons: [
        {
          id: preLessonId,
          client_key: 'existing_1_1',
          part_id: prePartId,
          part_number: 1,
          lesson_number: 1,
          lesson_code: '1.1',
          word_range_start: 1,
          word_range_end: 1,
          title: 'Lesson 1.1',
          is_published: true,
        },
      ],
      vocabulary_words: [
        {
          id: 'a3333333-3333-4000-8000-000000000001',
          lesson_id: preLessonId,
          word: 'preserved',
          part_of_speech: 'adjective',
          cefr_level: 'B1',
          bangla_meaning: 'সংরক্ষিত',
          word_order: 1,
          source_number: 1,
        },
      ],
      stories: [
        {
          id: 'a4444444-4444-4000-8000-000000000001',
          lesson_id: preLessonId,
          story_content: 'Preserved story untouched.',
          bangla_summary: 'সারাংশ',
        },
      ],
      story_word_reviews: [],
      bulk_import_jobs: [],
      bulk_import_items: [],
      user_learning_progress: [{ user_id: 'learner-99', vocab_progress: { mastered: ['preserved'] } }],
    };

    const fetchMock = createPostgrestFetchMock(db);
    let clock = baseNow;
    const nowFn = () => clock;

    const alphaSuffix = (i: number) =>
      String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26));
    const words25 = Array.from({ length: 25 }, (_, i) => ({
      word: `resilientword${alphaSuffix(i)}`,
      partOfSpeech: 'noun',
      cefrLevel: i % 2 === 0 ? 'B1' : 'B2',
      senseHint: '',
    }));

    const cRes = createMockRes();
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: {
          action: 'create',
          fileName: 'overload-test.pdf',
          totalExtracted: 25,
          lessonsPerPart: 5,
          wordsPerLesson: 10,
        },
      },
      cRes.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    const jobId = String((cRes.getBody().job as { id: string }).id);

    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: { action: 'append-items', jobId, startIndex: 0, items: words25 },
      },
      createMockRes().res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    await handleBulkImportJobsRequest(
      {
        method: 'POST',
        headers: { authorization: 'Bearer a' },
        body: { action: 'finalize-upload', jobId, autoStart: true },
      },
      createMockRes().res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );

    const generatedLog: string[] = [];
    let geminiCalls = 0;
    let scenarioMode:
      | 'succeed'
      | 'overload_503_retry25'
      | 'rate_429_no_header'
      | 'overload_503_no_header'
      | 'quota_429_retry120' = 'succeed';

    const controlledGenerateBatch = async (
      specs: WordInputSpec[]
    ): Promise<GeneratedLessonBatch> => {
      geminiCalls += 1;
      if (scenarioMode === 'overload_503_retry25') {
        throw Object.assign(
          new Error('This model is currently experiencing high demand. Please try again later.'),
          { status: 503, headers: { 'Retry-After': '25' } }
        );
      }
      if (scenarioMode === 'rate_429_no_header') {
        throw Object.assign(
          new Error('429 RESOURCE_EXHAUSTED: Rate limit exceeded for requests per minute'),
          { status: 429 }
        );
      }
      if (scenarioMode === 'overload_503_no_header') {
        throw Object.assign(
          new Error('503 Service Unavailable: Model is overloaded'),
          { status: 503 }
        );
      }
      if (scenarioMode === 'quota_429_retry120') {
        throw Object.assign(
          new Error('You exceeded your current quota, please check your plan and billing details.'),
          { status: 429, headers: { 'Retry-After': '120' } }
        );
      }

      for (const s of specs) generatedLog.push(s.word);
      return {
        entries: specs.map((s) => ({
          word: s.word,
          partOfSpeech: s.partOfSpeech || 'noun',
          cefrLevel: s.cefrLevel || 'B1',
          banglaMeaning: `${s.word} বাংলা`,
          exampleSentence: `Sentence using ${s.word}.`,
          banglaTranslation: `${s.word} অনুবাদ।`,
          synonyms: [{ term: `${s.word}-syn`, meaning: 'সমার্থক' }],
          antonyms: [{ term: `${s.word}-ant`, meaning: 'বিপরীত' }],
        })),
        story: `Story with ${specs.map((s) => `**${s.word}**`).join(', ')}.`,
        banglaSummary: 'সারাংশ',
        storyWordReview: specs.map((s) => ({
          word: s.word,
          meaning: 'অর্থ',
          usage: `Used **${s.word}**.`,
        })),
      };
    };

    // Batch #1 succeeds (10 words saved cleanly)
    const b1 = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      b1.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    assert.equal((b1.getBody().job as { savedCount: number }).savedCount, 10);
    assert.equal(geminiCalls, 1);

    // Batch #2 Attempt 1: 503 high demand with Retry-After: 25 -> backoff >= 25s, items kept pending
    scenarioMode = 'overload_503_retry25';
    const b2Try1 = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      b2Try1.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    assert.equal(geminiCalls, 2);
    assert.equal(b2Try1.getBody().cooldownActive, true);
    assert.equal(b2Try1.getBody().modelOverloaded, true);
    assert.equal(b2Try1.getBody().errorCategory, 'model_overloaded');
    assert.equal(b2Try1.getBody().retryAfterSeconds, 25);
    assert.equal(b2Try1.getBody().backoffAttempt, 1);
    assert.equal((b2Try1.getBody().job as { status: string }).status, 'running');
    assert.equal((b2Try1.getBody().job as { failedCount: number }).failedCount, 0);

    // Early request +5s later MUST NOT call Gemini while cooldown is active!
    clock += 5_000;
    const earlyCall = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w2' } },
      earlyCall.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    assert.equal(geminiCalls, 2, 'Server circuit breaker must refuse calling Gemini during cooldown');
    assert.equal(earlyCall.getBody().cooldownActive, true);
    assert.equal(earlyCall.getBody().retryAfterSeconds, 20);

    // Advance past 25s cooldown -> Attempt 2 hits 429 rate-limit (no header -> 30s exponential backoff)
    clock += 21_000;
    scenarioMode = 'rate_429_no_header';
    const b2Try2 = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      b2Try2.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    assert.equal(geminiCalls, 3);
    assert.equal(b2Try2.getBody().cooldownActive, true);
    assert.equal(b2Try2.getBody().rateLimited, true);
    assert.equal(b2Try2.getBody().errorCategory, 'rate_limited');
    assert.equal(b2Try2.getBody().retryAfterSeconds, 30);
    assert.equal(b2Try2.getBody().backoffAttempt, 2);

    // Advance past 30s -> Attempt 3 hits 503 overload -> safely auto-pauses with 80s guidance
    clock += 31_000;
    scenarioMode = 'overload_503_no_header';
    const b2Try3 = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      b2Try3.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    assert.equal(geminiCalls, 4);
    assert.equal(b2Try3.getBody().pausedDueToError, true);
    assert.equal(b2Try3.getBody().modelOverloaded, true);
    assert.equal(b2Try3.getBody().errorCategory, 'model_overloaded');
    assert.equal(b2Try3.getBody().retryAfterSeconds, 80);
    const pausedOverloadJob = b2Try3.getBody().job as {
      status: string;
      savedCount: number;
      failedCount: number;
      pauseReasonCategory: string;
      retryGuidance: string;
      cooldownUntil: string | null;
    };
    assert.equal(pausedOverloadJob.status, 'paused');
    assert.equal(pausedOverloadJob.savedCount, 10);
    assert.equal(pausedOverloadJob.failedCount, 0);
    assert.equal(pausedOverloadJob.pauseReasonCategory, 'model_overloaded');
    assert.ok(pausedOverloadJob.cooldownUntil);
    assert.ok(pausedOverloadJob.retryGuidance.includes('overloaded'));

    // Wait 85s & Resume -> Batch #2 succeeds, Batch #1 never regenerated
    clock += 85_000;
    scenarioMode = 'succeed';
    const resumeAfterOverload = createMockRes();
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
      resumeAfterOverload.res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    assert.equal((resumeAfterOverload.getBody().job as { status: string }).status, 'running');

    const b2Success = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      b2Success.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    assert.equal((b2Success.getBody().job as { savedCount: number }).savedCount, 20);
    assert.equal((b2Success.getBody().job as { completedBatches: number }).completedBatches, 2);

    // Batch #3 hits hard quota exhaustion -> auto-pauses IMMEDIATELY on attempt 1 (zero extra retries)
    scenarioMode = 'quota_429_retry120';
    const b3Quota = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      b3Quota.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    assert.equal(b3Quota.getBody().pausedDueToError, true);
    assert.equal(b3Quota.getBody().quotaExhausted, true);
    assert.equal(b3Quota.getBody().errorCategory, 'quota_exhausted');
    assert.equal(b3Quota.getBody().retryAfterSeconds, 120);
    const pausedQuotaJob = b3Quota.getBody().job as {
      status: string;
      pauseReasonCategory: string;
      retryGuidance: string;
      savedCount: number;
      pendingCount: number;
    };
    assert.equal(pausedQuotaJob.status, 'paused');
    assert.equal(pausedQuotaJob.pauseReasonCategory, 'quota_exhausted');
    assert.ok(pausedQuotaJob.retryGuidance.toLowerCase().includes('quota exhausted'));
    assert.equal(pausedQuotaJob.savedCount, 20);
    assert.equal(pausedQuotaJob.pendingCount, 5);

    // Recover quota & resume -> Batch #3 finishes cleanly, total 25 saved, Batch #1 & #2 never regenerated
    clock += 125_000;
    scenarioMode = 'succeed';
    await handleBulkImportJobByIdRequest(
      { method: 'PATCH', headers: { authorization: 'Bearer a' }, body: { action: 'resume' } },
      createMockRes().res,
      { jobId },
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, nowFn }
    );
    const b3Done = createMockRes();
    await handleBulkImportProcessBatchRequest(
      { method: 'POST', headers: { authorization: 'Bearer a' }, body: { jobId, workerToken: 'w1' } },
      b3Done.res,
      { verifyAdmin: adminVerifyOk, fetchImpl: fetchMock, generateBatchFn: controlledGenerateBatch, nowFn }
    );
    const doneJob = b3Done.getBody().job as {
      status: string;
      savedCount: number;
      completedBatches: number;
      pauseReasonCategory: string | null;
    };
    assert.equal(doneJob.status, 'completed');
    assert.equal(doneJob.savedCount, 25);
    assert.equal(doneJob.completedBatches, 3);
    assert.equal(doneJob.pauseReasonCategory, null);

    // Every word in words25 was generated & saved exactly ONCE (never regenerated after overload/quota)
    assert.equal(generatedLog.length, 25);
    assert.equal(new Set(generatedLog).size, 25);

    // Pre-existing curriculum and learner progress preserved intact
    assert.equal(db.vocabulary_words[0].word, 'preserved');
    assert.equal(db.stories[0].story_content, 'Preserved story untouched.');
    assert.deepEqual(db.user_learning_progress[0], {
      user_id: 'learner-99',
      vocab_progress: { mastered: ['preserved'] },
    });

    // UI includes distinct Quota Exhausted & Overload banners + cooldown countdown
    const uiSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AdminBulkVocabImport.tsx'),
      'utf8'
    );
    assert.ok(uiSrc.includes('API Quota Exhausted'));
    assert.ok(uiSrc.includes('Temporary High Demand / Model Overload'));
    assert.ok(uiSrc.includes('waitWithCountdown'));
  }

  console.log('All Bulk Vocabulary Import regression checks passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
