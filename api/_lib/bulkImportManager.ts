import { randomUUID } from 'node:crypto';
import {
  buildApiErrorBody,
  buildSupabaseApiUrl,
  cleanEnvValue,
  extractErrorMessage,
  extractStatusCode,
  extractUpstreamErrorMessage,
  normalizeSupabaseOrigin,
  verifyAdminFromBearerToken,
  type MinimalRequest,
  type MinimalResponse,
} from './serverAuth.js';
import {
  generateVocabWithGemini,
  isValidEnglishWordInput,
  type GeneratedLessonBatch,
  type WordInputSpec,
} from './vocabGenerator.js';
import {
  buildVocabSenseKey,
  createExistingVocabularyMatcher,
  normalizeCefr,
  normalizeHeadwordKey,
  normalizePosDescriptorPreservingLevels,
  normalizePosTokens,
  normalizeSenseHint,
} from './vocabIdentity.js';
import {
  buildRetryGuidanceMessage,
  classifyGeminiError,
  computeBackoffDelaySeconds,
  type GeminiErrorCategory,
} from './geminiErrorClassifier.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_UPLOAD_CHUNK_ITEMS = 500;
const DEFAULT_LESSONS_PER_PART = 5;
const DEFAULT_WORDS_PER_LESSON = 10;
const BATCH_LEASE_TTL_MS = 75_000;
const MAX_JOB_LOGS = 40;

export type BulkImportJobStatus =
  | 'uploading'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type BulkImportItemStatus =
  | 'pending'
  | 'processing'
  | 'duplicate'
  | 'saved'
  | 'failed'
  | 'cancelled';

export interface BulkImportLogMeta {
  category?: GeminiErrorCategory;
  retryAt?: string;
  retryAfterSeconds?: number;
  attempt?: number;
  guidance?: string;
  cooldownCleared?: boolean;
}

export interface BulkImportLogEntry {
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
  meta?: BulkImportLogMeta;
}

export interface BulkImportJobRecord {
  id: string;
  created_by: string;
  file_name: string;
  status: BulkImportJobStatus;
  total_extracted: number;
  existing_duplicates: number;
  new_to_import: number;
  generated_count: number;
  saved_count: number;
  failed_count: number;
  total_batches: number;
  current_batch: number;
  lessons_per_part: number;
  words_per_lesson: number;
  last_error: string | null;
  active_lock_token: string | null;
  lock_expires_at: string | null;
  recent_logs: BulkImportLogEntry[];
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BulkImportItemRow {
  id: string;
  job_id: string;
  item_index: number;
  word: string;
  part_of_speech: string | null;
  cefr_level: string | null;
  sense_hint: string | null;
  sense_key: string;
  batch_number: number | null;
  status: BulkImportItemStatus;
  attempt_count: number;
  saved_lesson_id: string | null;
  saved_word_id: string | null;
  last_error: string | null;
}

export interface BulkImportJobSnapshot {
  id: string;
  fileName: string;
  status: BulkImportJobStatus;
  totalExtracted: number;
  existingDuplicates: number;
  newToImport: number;
  generatedCount: number;
  savedCount: number;
  pendingCount: number;
  processingCount: number;
  failedCount: number;
  cancelledCount: number;
  totalBatches: number;
  currentBatch: number;
  completedBatches: number;
  pendingBatches: number;
  failedBatches: number;
  progressPercent: number;
  lessonsPerPart: number;
  wordsPerLesson: number;
  lastError: string | null;
  pauseReasonCategory: GeminiErrorCategory | null;
  cooldownUntil: string | null;
  retryAfterSeconds: number | null;
  retryGuidance: string | null;
  recentLogs: BulkImportLogEntry[];
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerifiedLibrarySummary {
  totalParts: number;
  totalLessons: number;
  totalWords: number;
}

export interface BulkImportManagerDependencies {
  verifyAdmin?: typeof verifyAdminFromBearerToken;
  fetchImpl?: typeof fetch;
  generateBatchFn?: (
    specs: WordInputSpec[],
    includeStorySections: boolean
  ) => Promise<GeneratedLessonBatch>;
  nowFn?: () => number;
}

interface SupabaseRestContext {
  origin: string;
  headers: Record<string, string>;
  fetchImpl: typeof fetch;
}

interface ItemCounts {
  pending: number;
  processing: number;
  duplicate: number;
  saved: number;
  failed: number;
  cancelled: number;
  total: number;
  completedBatches: number;
}

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function parseJsonBody(rawBody: unknown): unknown {
  if (typeof rawBody !== 'string') return rawBody;
  try {
    return JSON.parse(rawBody);
  } catch {
    throw Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 });
  }
}

function getSupabaseRestContext(
  auth: {
    supabaseOrigin?: string;
    supabaseAnonKey?: string;
    token?: string;
  },
  fetchImpl: typeof fetch
): SupabaseRestContext {
  const origin =
    auth.supabaseOrigin ||
    normalizeSupabaseOrigin(process.env.SUPABASE_URL) ||
    normalizeSupabaseOrigin(process.env.VITE_SUPABASE_URL);

  if (!origin) {
    throw Object.assign(
      new Error('Valid SUPABASE_URL is required on the server for bulk vocabulary imports.'),
      { statusCode: 503 }
    );
  }

  const serviceRoleKey = cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY, [
    'SUPABASE_SERVICE_ROLE_KEY',
  ]);
  const anonKey =
    auth.supabaseAnonKey ||
    cleanEnvValue(process.env.SUPABASE_ANON_KEY, ['SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY']) ||
    cleanEnvValue(process.env.VITE_SUPABASE_ANON_KEY, [
      'VITE_SUPABASE_ANON_KEY',
      'SUPABASE_ANON_KEY',
    ]);
  const apiKey = serviceRoleKey || anonKey;
  const bearer = serviceRoleKey || auth.token || '';

  if (!apiKey || !bearer) {
    throw Object.assign(
      new Error('Server Supabase credentials are missing or incomplete.'),
      { statusCode: 503 }
    );
  }

  return {
    origin,
    fetchImpl,
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  };
}

function isMissingBulkImportTableError(status: number, bodyText: string): boolean {
  if (status !== 404 && status !== 400) return false;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('pgrst205') ||
    lower.includes('42p01') ||
    lower.includes('could not find the table') ||
    (lower.includes('relation') && lower.includes('does not exist'))
  );
}

async function restRequest<T>(
  ctx: SupabaseRestContext,
  path: string,
  init: {
    method?: string;
    body?: unknown;
    prefer?: string;
    extraHeaders?: Record<string, string>;
  } = {}
): Promise<{ data: T; contentRange: string | null }> {
  const url = buildSupabaseApiUrl(ctx.origin, path);
  const headers: Record<string, string> = {
    ...ctx.headers,
    ...(init.prefer ? { Prefer: init.prefer } : {}),
    ...(init.extraHeaders || {}),
  };

  const res = await ctx.fetchImpl(url, {
    method: init.method || 'GET',
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

  const text = await res.text();
  if (!res.ok) {
    if (isMissingBulkImportTableError(res.status, text)) {
      throw Object.assign(
        new Error(
          'Bulk import database tables are not initialized yet. Run supabase/migrations/006_bulk_vocab_import.sql in Supabase SQL Editor.'
        ),
        { statusCode: 400, code: 'BULK_SCHEMA_MISSING' }
      );
    }
    const msg = extractUpstreamErrorMessage(
      text,
      `Supabase REST request failed (${res.status}).`
    );
    throw Object.assign(new Error(msg), { statusCode: res.status >= 500 ? 502 : res.status });
  }

  const trimmed = text.trim();
  const parsed = trimmed ? (JSON.parse(trimmed) as T) : (null as T);
  return {
    data: parsed,
    contentRange: res.headers.get('content-range'),
  };
}

async function fetchPagedRows<T>(
  ctx: SupabaseRestContext,
  basePathWithoutRange: string
): Promise<T[]> {
  const pageSize = 1000;
  const all: T[] = [];
  let offset = 0;

  while (true) {
    const sep = basePathWithoutRange.includes('?') ? '&' : '?';
    const path = `${basePathWithoutRange}${sep}offset=${offset}&limit=${pageSize}`;
    const { data } = await restRequest<T[]>(ctx, path);
    const batch = Array.isArray(data) ? data : [];
    all.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return all;
}

function parseExactCountFromContentRange(header: string | null): number {
  if (!header) return 0;
  const match = header.match(/\/(\d+)$/);
  return match ? Number(match[1]) || 0 : 0;
}

async function fetchTableExactCount(ctx: SupabaseRestContext, table: string): Promise<number> {
  const { contentRange } = await restRequest<unknown[]>(
    ctx,
    `/rest/v1/${table}?select=id&limit=1`,
    {
      prefer: 'count=exact',
      extraHeaders: { Range: '0-0' },
    }
  );
  return parseExactCountFromContentRange(contentRange);
}

async function fetchVerifiedLibrarySummary(
  ctx: SupabaseRestContext
): Promise<VerifiedLibrarySummary> {
  const [totalParts, totalLessons, totalWords] = await Promise.all([
    fetchTableExactCount(ctx, 'parts'),
    fetchTableExactCount(ctx, 'lessons'),
    fetchTableExactCount(ctx, 'vocabulary_words'),
  ]);
  return { totalParts, totalLessons, totalWords };
}

function sanitizeLogMeta(rawMeta: unknown): BulkImportLogMeta | undefined {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return undefined;
  const rec = rawMeta as Record<string, unknown>;
  const meta: BulkImportLogMeta = {};
  const validCategories = new Set<GeminiErrorCategory>([
    'model_overloaded',
    'rate_limited',
    'quota_exhausted',
    'config_error',
    'network_error',
    'generation_error',
  ]);
  if (typeof rec.category === 'string' && validCategories.has(rec.category as GeminiErrorCategory)) {
    meta.category = rec.category as GeminiErrorCategory;
  }
  if (typeof rec.retryAt === 'string' && rec.retryAt.trim()) {
    meta.retryAt = rec.retryAt.trim();
  }
  if (typeof rec.retryAfterSeconds === 'number' && Number.isFinite(rec.retryAfterSeconds)) {
    meta.retryAfterSeconds = Math.max(0, Math.round(rec.retryAfterSeconds));
  }
  if (typeof rec.attempt === 'number' && Number.isFinite(rec.attempt)) {
    meta.attempt = Math.max(0, Math.round(rec.attempt));
  }
  if (typeof rec.guidance === 'string' && rec.guidance.trim()) {
    meta.guidance = rec.guidance.trim().slice(0, 420);
  }
  if (rec.cooldownCleared === true) {
    meta.cooldownCleared = true;
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function sanitizeLogEntries(rawLogs: unknown): BulkImportLogEntry[] {
  if (!Array.isArray(rawLogs)) return [];
  return rawLogs
    .map((item): BulkImportLogEntry | null => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const message = typeof rec.message === 'string' ? rec.message.trim() : '';
      if (!message) return null;
      const level =
        rec.level === 'success' ||
        rec.level === 'warning' ||
        rec.level === 'error' ||
        rec.level === 'info'
          ? rec.level
          : 'info';
      const timestamp =
        typeof rec.timestamp === 'string' && rec.timestamp ? rec.timestamp : new Date().toISOString();
      const meta = sanitizeLogMeta(rec.meta);
      return {
        timestamp,
        level,
        message: message.slice(0, 420),
        ...(meta ? { meta } : {}),
      };
    })
    .filter((x): x is BulkImportLogEntry => x !== null)
    .slice(-MAX_JOB_LOGS);
}

function appendLog(
  existingLogs: unknown,
  level: BulkImportLogEntry['level'],
  message: string,
  nowMs: number,
  meta?: BulkImportLogMeta
): BulkImportLogEntry[] {
  const base = sanitizeLogEntries(existingLogs);
  const cleanedMeta = sanitizeLogMeta(meta);
  base.push({
    timestamp: new Date(nowMs).toISOString(),
    level,
    message: message.trim().slice(0, 420),
    ...(cleanedMeta ? { meta: cleanedMeta } : {}),
  });
  return base.slice(-MAX_JOB_LOGS);
}

interface ExtractedCooldownState {
  category: GeminiErrorCategory;
  retryAtIso: string;
  remainingSeconds: number;
  isActive: boolean;
  retryAfterSeconds: number | null;
  guidance: string | null;
}

function extractCooldownState(rawLogs: unknown, nowMs: number): ExtractedCooldownState | null {
  const entries = sanitizeLogEntries(rawLogs);
  for (let i = entries.length - 1; i >= 0; i--) {
    const meta = entries[i].meta;
    if (!meta) continue;
    if (meta.cooldownCleared) {
      return null;
    }
    if (meta.category && meta.retryAt) {
      const retryAtMs = Date.parse(meta.retryAt);
      const remainingSeconds =
        Number.isFinite(retryAtMs) && retryAtMs > nowMs
          ? Math.max(1, Math.ceil((retryAtMs - nowMs) / 1000))
          : 0;
      return {
        category: meta.category,
        retryAtIso: meta.retryAt,
        remainingSeconds,
        isActive: remainingSeconds > 0,
        retryAfterSeconds: meta.retryAfterSeconds ?? null,
        guidance: meta.guidance ?? entries[i].message ?? null,
      };
    }
  }
  return null;
}

function computeCountsFromItems(
  items: Array<{
    status: BulkImportItemStatus;
    batch_number?: number | null;
    saved_lesson_id?: string | null;
  }>
): ItemCounts {
  const counts: ItemCounts = {
    pending: 0,
    processing: 0,
    duplicate: 0,
    saved: 0,
    failed: 0,
    cancelled: 0,
    total: items.length,
    completedBatches: 0,
  };
  const savedBatchKeys = new Set<string>();
  for (const it of items) {
    if (it.status in counts) {
      counts[it.status as keyof Omit<ItemCounts, 'total' | 'completedBatches'>] += 1;
    }
    if (it.status === 'saved') {
      if (it.saved_lesson_id) {
        savedBatchKeys.add(`lesson:${it.saved_lesson_id}`);
      } else if (typeof it.batch_number === 'number' && it.batch_number > 0) {
        savedBatchKeys.add(`batch:${it.batch_number}`);
      }
    }
  }
  counts.completedBatches = savedBatchKeys.size;
  return counts;
}

function toJobSnapshot(
  job: BulkImportJobRecord,
  liveCounts?: ItemCounts,
  nowMs = Date.now()
): BulkImportJobSnapshot {
  const wordsPerLesson = Math.max(1, Number(job.words_per_lesson) || DEFAULT_WORDS_PER_LESSON);
  const newToImport = liveCounts
    ? liveCounts.pending + liveCounts.processing + liveCounts.saved + liveCounts.failed + liveCounts.cancelled
    : job.new_to_import;
  const savedCount = liveCounts ? liveCounts.saved : job.saved_count;
  const failedCount = liveCounts ? liveCounts.failed : job.failed_count;
  const existingDuplicates = liveCounts ? liveCounts.duplicate : job.existing_duplicates;
  const pendingCount = liveCounts
    ? liveCounts.pending
    : job.status === 'completed' || job.status === 'cancelled'
      ? 0
      : Math.max(0, newToImport - savedCount - failedCount);
  const processingCount = liveCounts ? liveCounts.processing : 0;
  const cancelledCount = liveCounts ? liveCounts.cancelled : 0;

  const completedBatches = liveCounts
    ? liveCounts.completedBatches > 0
      ? liveCounts.completedBatches
      : savedCount > 0
        ? Math.max(job.current_batch, Math.ceil(savedCount / wordsPerLesson))
        : 0
    : job.current_batch;
  const pendingBatches =
    pendingCount + processingCount > 0
      ? Math.ceil((pendingCount + processingCount) / wordsPerLesson)
      : 0;
  const failedBatches = failedCount > 0 ? Math.ceil(failedCount / wordsPerLesson) : 0;
  const computedTotalBatches = Math.max(
    job.total_batches,
    completedBatches + pendingBatches + failedBatches
  );

  let progressPercent = 0;
  if (job.status === 'completed') {
    progressPercent = 100;
  } else if (newToImport > 0) {
    const resolvedCount = savedCount + failedCount + cancelledCount;
    progressPercent = Math.min(100, Math.round((resolvedCount / newToImport) * 100));
  }

  const sanitizedLogs = sanitizeLogEntries(job.recent_logs);
  const cooldown =
    job.status === 'paused' || job.status === 'running' || job.status === 'failed'
      ? extractCooldownState(sanitizedLogs, nowMs)
      : null;

  const pauseReasonCategory =
    cooldown && (job.status === 'paused' || job.status === 'failed' || cooldown.isActive)
      ? cooldown.category
      : null;
  const cooldownUntil = cooldown?.isActive ? cooldown.retryAtIso : null;
  const retryAfterSeconds = cooldown?.isActive
    ? cooldown.remainingSeconds
    : cooldown && (job.status === 'paused' || job.status === 'failed')
      ? cooldown.retryAfterSeconds
      : null;
  const retryGuidance =
    cooldown && (cooldown.isActive || job.status === 'paused' || job.status === 'failed')
      ? cooldown.guidance
      : job.status === 'paused' && job.last_error
        ? job.last_error
        : null;

  return {
    id: job.id,
    fileName: job.file_name,
    status: job.status,
    totalExtracted: liveCounts ? liveCounts.total : job.total_extracted,
    existingDuplicates,
    newToImport,
    generatedCount: Math.max(job.generated_count, savedCount),
    savedCount,
    pendingCount,
    processingCount,
    failedCount,
    cancelledCount,
    totalBatches: computedTotalBatches,
    currentBatch: job.current_batch,
    completedBatches,
    pendingBatches,
    failedBatches,
    progressPercent,
    lessonsPerPart: job.lessons_per_part,
    wordsPerLesson,
    lastError: job.last_error ?? null,
    pauseReasonCategory,
    cooldownUntil,
    retryAfterSeconds,
    retryGuidance,
    recentLogs: sanitizedLogs,
    startedAt: job.started_at ?? null,
    finishedAt: job.finished_at ?? null,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
  };
}

async function fetchJobById(
  ctx: SupabaseRestContext,
  jobId: string
): Promise<BulkImportJobRecord | null> {
  const { data } = await restRequest<BulkImportJobRecord[]>(
    ctx,
    `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}&select=*&limit=1`
  );
  return Array.isArray(data) && data[0] ? data[0] : null;
}

async function fetchJobItemStats(
  ctx: SupabaseRestContext,
  jobId: string
): Promise<{
  counts: ItemCounts;
  recentFailedItems: Array<{
    id: string;
    itemIndex: number;
    word: string;
    partOfSpeech: string;
    cefrLevel: string;
    lastError: string;
  }>;
}> {
  const rows = await fetchPagedRows<{
    id: string;
    item_index: number;
    word: string;
    part_of_speech: string | null;
    cefr_level: string | null;
    batch_number: number | null;
    saved_lesson_id: string | null;
    status: BulkImportItemStatus;
    last_error: string | null;
  }>(
    ctx,
    `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&select=id,item_index,word,part_of_speech,cefr_level,batch_number,saved_lesson_id,status,last_error&order=item_index.asc`
  );

  const counts = computeCountsFromItems(rows);
  const recentFailedItems = rows
    .filter((r) => r.status === 'failed')
    .slice(0, 25)
    .map((r) => ({
      id: r.id,
      itemIndex: r.item_index,
      word: r.word,
      partOfSpeech: r.part_of_speech || '',
      cefrLevel: r.cefr_level || '',
      lastError: r.last_error || 'Generation or save failed.',
    }));

  return { counts, recentFailedItems };
}

async function patchItemsInChunks(
  ctx: SupabaseRestContext,
  itemIds: string[],
  patchBody: Record<string, unknown>
): Promise<void> {
  const chunkSize = 120;
  for (let i = 0; i < itemIds.length; i += chunkSize) {
    const slice = itemIds.slice(i, i + chunkSize);
    const inClause = slice.map((id) => encodeURIComponent(id)).join(',');
    await restRequest(ctx, `/rest/v1/bulk_import_items?id=in.(${inClause})`, {
      method: 'PATCH',
      body: patchBody,
      prefer: 'return=minimal',
    });
  }
}

function formatReviewMarkdown(
  items: Array<{ word: string; meaning?: string; usage: string }>
): string {
  return items
    .map((item, idx) => {
      const meaning = item.meaning ? ` (${item.meaning})` : '';
      const usage = item.usage ? `: ${item.usage}` : '';
      return `${idx + 1}. **${item.word}**${meaning}${usage}`;
    })
    .join('\n');
}

async function ensurePartInSupabase(
  ctx: SupabaseRestContext,
  partNumber: number
): Promise<{ id: string; part_number: number }> {
  const { data: existing } = await restRequest<Array<{ id: string; part_number: number }>>(
    ctx,
    `/rest/v1/parts?part_number=eq.${partNumber}&select=id,part_number&limit=1`
  );
  if (Array.isArray(existing) && existing[0]) {
    return existing[0];
  }

  try {
    const { data: inserted } = await restRequest<Array<{ id: string; part_number: number }>>(
      ctx,
      '/rest/v1/parts',
      {
        method: 'POST',
        prefer: 'return=representation',
        body: {
          part_number: partNumber,
          title: `Part ${partNumber}`,
          description: '',
        },
      }
    );
    if (Array.isArray(inserted) && inserted[0]) {
      return inserted[0];
    }
  } catch (err) {
    // Handle concurrent creation race by re-selecting
    const { data: retry } = await restRequest<Array<{ id: string; part_number: number }>>(
      ctx,
      `/rest/v1/parts?part_number=eq.${partNumber}&select=id,part_number&limit=1`
    );
    if (Array.isArray(retry) && retry[0]) {
      return retry[0];
    }
    throw err;
  }

  throw new Error(`Failed creating Part ${partNumber} in Supabase.`);
}

async function computeNextSlotAndRange(
  ctx: SupabaseRestContext,
  lessonsPerPart: number,
  batchWordCount: number
): Promise<{
  partNumber: number;
  lessonNumber: number;
  lessonCode: string;
  wordRangeStart: number;
  wordRangeEnd: number;
}> {
  const existingLessons = await fetchPagedRows<{
    part_number: number;
    lesson_number: number;
    word_range_end: number;
  }>(
    ctx,
    '/rest/v1/lessons?select=part_number,lesson_number,word_range_end&order=part_number.asc,lesson_number.asc'
  );

  if (existingLessons.length === 0) {
    return {
      partNumber: 1,
      lessonNumber: 1,
      lessonCode: '1.1',
      wordRangeStart: 1,
      wordRangeEnd: Math.max(1, batchWordCount),
    };
  }

  const occupied = new Set(existingLessons.map((l) => `${l.part_number}.${l.lesson_number}`));
  const last = existingLessons[existingLessons.length - 1];
  let nextPart = Math.max(1, Number(last.part_number) || 1);
  let nextLesson = Math.max(1, (Number(last.lesson_number) || 0) + 1);

  if (nextLesson > lessonsPerPart) {
    nextPart += 1;
    nextLesson = 1;
  }

  while (occupied.has(`${nextPart}.${nextLesson}`)) {
    nextLesson += 1;
    if (nextLesson > lessonsPerPart) {
      nextPart += 1;
      nextLesson = 1;
    }
  }

  const maxWordEnd = existingLessons.reduce(
    (max, l) => Math.max(max, Number(l.word_range_end) || 0),
    0
  );
  const wordRangeStart = maxWordEnd + 1;
  const wordRangeEnd = wordRangeStart + Math.max(1, batchWordCount) - 1;

  return {
    partNumber: nextPart,
    lessonNumber: nextLesson,
    lessonCode: `${nextPart}.${nextLesson}`,
    wordRangeStart,
    wordRangeEnd,
  };
}

/**
 * Resolves GET & POST `/api/admin/bulk-import/jobs`.
 */
export async function handleBulkImportJobsRequest(
  req: MinimalRequest,
  res: MinimalResponse,
  deps: BulkImportManagerDependencies = {}
): Promise<void> {
  const verifyAdmin = deps.verifyAdmin ?? verifyAdminFromBearerToken;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowFn = deps.nowFn ?? Date.now;

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader?.('Allow', 'GET, POST');
    res.status(405).json(
      buildApiErrorBody('Method not allowed. Use GET or POST.', { code: 'METHOD_NOT_ALLOWED' })
    );
    return;
  }

  try {
    const auth = await verifyAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json(
        buildApiErrorBody(auth.error, {
          code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
        })
      );
      return;
    }

    const ctx = getSupabaseRestContext(auth, fetchImpl);

    if (req.method === 'GET') {
      let jobs: BulkImportJobRecord[] = [];
      try {
        const { data } = await restRequest<BulkImportJobRecord[]>(
          ctx,
          '/rest/v1/bulk_import_jobs?select=*&order=created_at.desc&limit=25'
        );
        jobs = Array.isArray(data) ? data : [];
      } catch (err) {
        if ((err as { code?: string })?.code === 'BULK_SCHEMA_MISSING') {
          const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx).catch(() => ({
            totalParts: 0,
            totalLessons: 0,
            totalWords: 0,
          }));
          res.status(200).json({
            success: true,
            schemaReady: false,
            sqlMigrationFile: 'supabase/migrations/006_bulk_vocab_import.sql',
            jobs: [],
            activeJob: null,
            recentFailedItems: [],
            verifiedLibrary,
          });
          return;
        }
        throw err;
      }

      let activeCandidate =
        jobs.find((j) => j.status === 'running' || j.status === 'paused' || j.status === 'uploading') ||
        null;

      if (!activeCandidate) {
        const { data: resumableFallback } = await restRequest<BulkImportJobRecord[]>(
          ctx,
          '/rest/v1/bulk_import_jobs?status=in.(running,paused,uploading)&select=*&order=updated_at.desc&limit=1'
        );
        if (Array.isArray(resumableFallback) && resumableFallback[0]) {
          activeCandidate = resumableFallback[0];
          if (!jobs.some((j) => j.id === activeCandidate!.id)) {
            jobs = [activeCandidate, ...jobs];
          }
        }
      }

      if (!activeCandidate) {
        activeCandidate = jobs[0] || null;
      }

      let activeSnapshot: BulkImportJobSnapshot | null = null;
      let recentFailedItems: Array<{
        id: string;
        itemIndex: number;
        word: string;
        partOfSpeech: string;
        cefrLevel: string;
        lastError: string;
      }> = [];

      const nowMs = nowFn();
      if (activeCandidate) {
        const stats = await fetchJobItemStats(ctx, activeCandidate.id);
        activeSnapshot = toJobSnapshot(activeCandidate, stats.counts, nowMs);
        recentFailedItems = stats.recentFailedItems;
      }

      const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx);

      res.status(200).json({
        success: true,
        schemaReady: true,
        jobs: jobs.map((j) =>
          activeSnapshot && j.id === activeSnapshot.id
            ? activeSnapshot
            : toJobSnapshot(j, undefined, nowMs)
        ),
        activeJob: activeSnapshot,
        recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    // POST actions: create | append-items | finalize-upload
    const body = parseJsonBody(req.body);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json(
        buildApiErrorBody('Request body must be a JSON object.', { code: 'VALIDATION_ERROR' })
      );
      return;
    }

    const payload = body as Record<string, unknown>;
    const action = typeof payload.action === 'string' ? payload.action : 'create';
    const nowMs = nowFn();

    if (action === 'create') {
      const { data: existingActive } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        '/rest/v1/bulk_import_jobs?status=in.(running,uploading)&select=id,status,created_at&order=created_at.desc&limit=5'
      );

      const runningJob = (existingActive ?? []).find((j) => j.status === 'running');
      if (runningJob) {
        res.status(409).json(
          buildApiErrorBody(
            'Another bulk vocabulary import job is currently running. Pause or cancel it before starting a new import.',
            { code: 'JOB_ALREADY_RUNNING' }
          )
        );
        return;
      }

      // Mark any abandoned stale 'uploading' jobs as cancelled cleanly
      const staleUploadingIds = (existingActive ?? [])
        .filter((j) => j.status === 'uploading')
        .map((j) => j.id);
      if (staleUploadingIds.length > 0) {
        const inClause = staleUploadingIds.map((id) => encodeURIComponent(id)).join(',');
        await restRequest(ctx, `/rest/v1/bulk_import_jobs?id=in.(${inClause})`, {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            status: 'cancelled',
            finished_at: new Date(nowMs).toISOString(),
          },
        });
      }

      const rawFileName =
        typeof payload.fileName === 'string' ? payload.fileName.trim() : 'oxford-3000.pdf';
      const safeFileName = rawFileName.replace(/[^\w.\-\s()]/g, '').slice(0, 180) || 'oxford-3000.pdf';
      const totalExtracted = Math.max(0, Math.floor(Number(payload.totalExtracted) || 0));
      const lessonsPerPart = Math.min(
        50,
        Math.max(1, Math.floor(Number(payload.lessonsPerPart) || DEFAULT_LESSONS_PER_PART))
      );
      const wordsPerLesson = Math.min(
        25,
        Math.max(1, Math.floor(Number(payload.wordsPerLesson) || DEFAULT_WORDS_PER_LESSON))
      );

      const initialLogs: BulkImportLogEntry[] = [
        {
          timestamp: new Date(nowMs).toISOString(),
          level: 'info',
          message: `Created bulk import job for "${safeFileName}" (${totalExtracted} extracted entries).`,
        },
      ];

      const { data: inserted } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        '/rest/v1/bulk_import_jobs',
        {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            created_by: auth.userId,
            file_name: safeFileName,
            status: 'uploading',
            total_extracted: totalExtracted,
            lessons_per_part: lessonsPerPart,
            words_per_lesson: wordsPerLesson,
            recent_logs: initialLogs,
          },
        }
      );

      const createdJob = Array.isArray(inserted) ? inserted[0] : null;
      if (!createdJob) {
        throw new Error('Supabase did not return the created bulk import job.');
      }

      res.status(201).json({
        success: true,
        job: toJobSnapshot(createdJob),
      });
      return;
    }

    if (action === 'append-items') {
      const jobId = typeof payload.jobId === 'string' ? payload.jobId.trim() : '';
      if (!isValidUuid(jobId)) {
        res.status(400).json(
          buildApiErrorBody('Valid jobId is required.', { code: 'VALIDATION_ERROR' })
        );
        return;
      }

      const job = await fetchJobById(ctx, jobId);
      if (!job) {
        res.status(404).json(buildApiErrorBody('Bulk import job not found.', { code: 'NOT_FOUND' }));
        return;
      }
      if (job.status !== 'uploading') {
        res.status(409).json(
          buildApiErrorBody(`Cannot upload items while job status is "${job.status}".`, {
            code: 'INVALID_JOB_STATE',
          })
        );
        return;
      }

      const startIndex = Math.max(0, Math.floor(Number(payload.startIndex) || 0));
      const rawItems = Array.isArray(payload.items) ? payload.items : [];
      if (rawItems.length === 0 || rawItems.length > MAX_UPLOAD_CHUNK_ITEMS) {
        res.status(400).json(
          buildApiErrorBody(
            `Each upload chunk must include 1 to ${MAX_UPLOAD_CHUNK_ITEMS} items.`,
            { code: 'VALIDATION_ERROR' }
          )
        );
        return;
      }

      const rowsToUpsert: Array<Record<string, unknown>> = [];
      let skippedInvalid = 0;

      for (let i = 0; i < rawItems.length; i++) {
        const raw = rawItems[i];
        if (!raw || typeof raw !== 'object') {
          skippedInvalid++;
          continue;
        }
        const rec = raw as Record<string, unknown>;
        const word = typeof rec.word === 'string' ? rec.word.trim().replace(/\s+/g, ' ') : '';
        if (!word || !isValidEnglishWordInput(word)) {
          skippedInvalid++;
          continue;
        }

        const partOfSpeech =
          typeof rec.partOfSpeech === 'string'
            ? normalizePosDescriptorPreservingLevels(rec.partOfSpeech)
            : '';
        const cefrLevel =
          typeof rec.cefrLevel === 'string' ? normalizeCefr(rec.cefrLevel) : '';
        const senseHint =
          typeof rec.senseHint === 'string' ? rec.senseHint.trim().slice(0, 80) : '';
        const senseKey = buildVocabSenseKey({
          word,
          partOfSpeech,
          cefrLevel,
          senseHint,
        });

        rowsToUpsert.push({
          job_id: jobId,
          item_index: startIndex + i,
          word,
          part_of_speech: partOfSpeech || null,
          cefr_level: cefrLevel || null,
          sense_hint: senseHint || null,
          sense_key: senseKey,
          status: 'pending',
        });
      }

      if (rowsToUpsert.length === 0) {
        res.status(400).json(
          buildApiErrorBody('No valid English vocabulary items were found in this upload chunk.', {
            code: 'VALIDATION_ERROR',
          })
        );
        return;
      }

      await restRequest(ctx, '/rest/v1/bulk_import_items?on_conflict=job_id,item_index', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: rowsToUpsert,
      });

      res.status(200).json({
        success: true,
        insertedCount: rowsToUpsert.length,
        skippedInvalid,
      });
      return;
    }

    if (action === 'finalize-upload') {
      const jobId = typeof payload.jobId === 'string' ? payload.jobId.trim() : '';
      if (!isValidUuid(jobId)) {
        res.status(400).json(
          buildApiErrorBody('Valid jobId is required.', { code: 'VALIDATION_ERROR' })
        );
        return;
      }

      const autoStart = payload.autoStart !== false;
      const job = await fetchJobById(ctx, jobId);
      if (!job) {
        res.status(404).json(buildApiErrorBody('Bulk import job not found.', { code: 'NOT_FOUND' }));
        return;
      }
      if (job.status !== 'uploading' && job.status !== 'paused') {
        res.status(409).json(
          buildApiErrorBody(`Job cannot be finalized from status "${job.status}".`, {
            code: 'INVALID_JOB_STATE',
          })
        );
        return;
      }

      const [uploadedItems, existingDbWords] = await Promise.all([
        fetchPagedRows<{
          id: string;
          item_index: number;
          word: string;
          part_of_speech: string | null;
          cefr_level: string | null;
          sense_hint: string | null;
          status: BulkImportItemStatus;
        }>(
          ctx,
          `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&select=id,item_index,word,part_of_speech,cefr_level,sense_hint,status&order=item_index.asc`
        ),
        fetchPagedRows<{
          word: string;
          part_of_speech: string | null;
          cefr_level: string | null;
        }>(ctx, '/rest/v1/vocabulary_words?select=word,part_of_speech,cefr_level'),
      ]);

      if (uploadedItems.length === 0) {
        res.status(400).json(
          buildApiErrorBody(
            'No extracted vocabulary entries were uploaded for this job.',
            { code: 'VALIDATION_ERROR' }
          )
        );
        return;
      }

      const matcher = createExistingVocabularyMatcher(
        existingDbWords.map((w) => ({
          word: w.word,
          partOfSpeech: w.part_of_speech,
          cefrLevel: w.cefr_level,
        }))
      );

      // Deduplicate against Supabase while preserving distinct POS/CEFR/senses
      const seenInJobKeys = new Set<string>();
      const wordPosOrdinals = new Map<string, number>();
      const duplicateIds: string[] = [];
      let pendingCount = 0;

      for (const item of uploadedItems) {
        const candidate = {
          word: item.word,
          partOfSpeech: item.part_of_speech,
          cefrLevel: item.cefr_level,
          senseHint: item.sense_hint,
        };
        const senseKey = buildVocabSenseKey(candidate);
        if (seenInJobKeys.has(senseKey)) {
          duplicateIds.push(item.id);
          continue;
        }
        seenInJobKeys.add(senseKey);

        const posKey = normalizePosTokens(item.part_of_speech).join('+') || '_any';
        const wordPosKey = `${normalizeHeadwordKey(item.word)}|${posKey}`;
        const ordinal = (wordPosOrdinals.get(wordPosKey) ?? 0) + 1;
        wordPosOrdinals.set(wordPosKey, ordinal);

        if (matcher.isDuplicate(candidate, ordinal)) {
          duplicateIds.push(item.id);
        } else {
          pendingCount++;
        }
      }

      if (duplicateIds.length > 0) {
        await patchItemsInChunks(ctx, duplicateIds, {
          status: 'duplicate',
          batch_number: null,
        });
      }

      const nowIso = new Date(nowMs).toISOString();
      const totalBatches = Math.ceil(pendingCount / Math.max(1, job.words_per_lesson));
      const nextStatus: BulkImportJobStatus =
        pendingCount === 0 ? 'completed' : autoStart ? 'running' : 'paused';

      const logs = appendLog(
        job.recent_logs,
        pendingCount === 0 ? 'success' : 'info',
        pendingCount === 0
          ? `All ${uploadedItems.length} extracted entries already exist in Supabase. Existing words were preserved untouched.`
          : `Duplicate check finished: ${duplicateIds.length} already in Supabase, ${pendingCount} new words queued across ${totalBatches} batch(es).`,
        nowMs
      );

      const { data: updatedRows } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            status: nextStatus,
            total_extracted: uploadedItems.length,
            existing_duplicates: duplicateIds.length,
            new_to_import: pendingCount,
            generated_count: 0,
            saved_count: 0,
            failed_count: 0,
            total_batches: totalBatches,
            current_batch: 0,
            last_error: null,
            active_lock_token: null,
            lock_expires_at: null,
            recent_logs: logs,
            started_at: job.started_at || nowIso,
            finished_at: pendingCount === 0 ? nowIso : null,
          },
        }
      );

      const updatedJob = Array.isArray(updatedRows) ? updatedRows[0] : job;
      const stats = await fetchJobItemStats(ctx, jobId);
      const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx);

      res.status(200).json({
        success: true,
        job: toJobSnapshot(updatedJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    res.status(400).json(
      buildApiErrorBody(`Unsupported bulk import action "${action}".`, {
        code: 'VALIDATION_ERROR',
      })
    );
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const code = (err as { code?: string })?.code || 'BULK_IMPORT_FAILED';
    res.status(statusCode).json(
      buildApiErrorBody(extractErrorMessage(err, 'Bulk import job request failed.'), { code })
    );
  }
}

/**
 * Resolves GET & PATCH `/api/admin/bulk-import/jobs/:id`.
 */
export async function handleBulkImportJobByIdRequest(
  req: MinimalRequest,
  res: MinimalResponse,
  options: { jobId?: string } = {},
  deps: BulkImportManagerDependencies = {}
): Promise<void> {
  const verifyAdmin = deps.verifyAdmin ?? verifyAdminFromBearerToken;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowFn = deps.nowFn ?? Date.now;

  if (req.method !== 'GET' && req.method !== 'PATCH') {
    res.setHeader?.('Allow', 'GET, PATCH');
    res.status(405).json(
      buildApiErrorBody('Method not allowed. Use GET or PATCH.', { code: 'METHOD_NOT_ALLOWED' })
    );
    return;
  }

  try {
    const auth = await verifyAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json(
        buildApiErrorBody(auth.error, {
          code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
        })
      );
      return;
    }

    const jobId = (options.jobId || '').trim();
    if (!isValidUuid(jobId)) {
      res.status(400).json(
        buildApiErrorBody('Valid bulk import job ID is required.', { code: 'VALIDATION_ERROR' })
      );
      return;
    }

    const ctx = getSupabaseRestContext(auth, fetchImpl);
    const job = await fetchJobById(ctx, jobId);
    if (!job) {
      res.status(404).json(buildApiErrorBody('Bulk import job not found.', { code: 'NOT_FOUND' }));
      return;
    }

    if (req.method === 'GET') {
      const [stats, verifiedLibrary] = await Promise.all([
        fetchJobItemStats(ctx, jobId),
        fetchVerifiedLibrarySummary(ctx),
      ]);
      res.status(200).json({
        success: true,
        job: toJobSnapshot(job, stats.counts),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    // PATCH: pause | resume | retry_failed | cancel
    const body = parseJsonBody(req.body);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json(
        buildApiErrorBody('Request body must be a JSON object.', { code: 'VALIDATION_ERROR' })
      );
      return;
    }
    const action = String((body as Record<string, unknown>).action || '').trim();
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();

    if (action === 'pause') {
      if (job.status === 'completed' || job.status === 'cancelled') {
        res.status(409).json(
          buildApiErrorBody(`Job is already ${job.status}.`, { code: 'INVALID_JOB_STATE' })
        );
        return;
      }

      if (job.status === 'paused') {
        const [stats, verifiedLibrary] = await Promise.all([
          fetchJobItemStats(ctx, jobId),
          fetchVerifiedLibrarySummary(ctx),
        ]);
        res.status(200).json({
          success: true,
          job: toJobSnapshot(job, stats.counts),
          recentFailedItems: stats.recentFailedItems,
          verifiedLibrary,
        });
        return;
      }

      const logs = appendLog(
        job.recent_logs,
        'info',
        'Import paused by Admin. Already saved lessons and words remain safe in Supabase.',
        nowMs
      );

      // Preserve any active batch lease lock so an immediate Resume waits cleanly instead of overlapping
      const { data: updated } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            status: 'paused',
            recent_logs: logs,
          },
        }
      );

      const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : job;
      const stats = await fetchJobItemStats(ctx, jobId);
      const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx);

      res.status(200).json({
        success: true,
        job: toJobSnapshot(updatedJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    if (action === 'resume') {
      if (job.status === 'uploading' || job.status === 'cancelled' || job.status === 'completed') {
        res.status(409).json(
          buildApiErrorBody(`Cannot resume a job with status "${job.status}".`, {
            code: 'INVALID_JOB_STATE',
          })
        );
        return;
      }

      // Idempotent guard: if already running (e.g. double-click or second tab), NEVER wipe active lock or 'processing' items
      if (job.status === 'running') {
        const [stats, verifiedLibrary] = await Promise.all([
          fetchJobItemStats(ctx, jobId),
          fetchVerifiedLibrarySummary(ctx),
        ]);
        res.status(200).json({
          success: true,
          alreadyRunning: true,
          job: toJobSnapshot(job, stats.counts, nowMs),
          recentFailedItems: stats.recentFailedItems,
          verifiedLibrary,
        });
        return;
      }

      const priorCooldown = extractCooldownState(job.recent_logs, nowMs);
      const shouldKeepActiveCooldown =
        Boolean(priorCooldown?.isActive) &&
        priorCooldown?.category !== 'quota_exhausted' &&
        priorCooldown?.category !== 'config_error';

      const lockExp = job.lock_expires_at ? Date.parse(job.lock_expires_at) : 0;
      const hasUnexpiredLock =
        Boolean(job.active_lock_token) && Number.isFinite(lockExp) && lockExp > nowMs;

      // Atomically claim the paused/failed -> running transition so concurrent Resume requests cannot double-reset
      const { data: claimedRows } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}&status=in.(paused,failed)`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            status: 'running',
            last_error: null,
          },
        }
      );

      if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
        const latestJob = (await fetchJobById(ctx, jobId)) || job;
        const [stats, verifiedLibrary] = await Promise.all([
          fetchJobItemStats(ctx, jobId),
          fetchVerifiedLibrarySummary(ctx),
        ]);
        res.status(200).json({
          success: true,
          alreadyRunning: latestJob.status === 'running',
          job: toJobSnapshot(latestJob, stats.counts, nowMs),
          recentFailedItems: stats.recentFailedItems,
          verifiedLibrary,
        });
        return;
      }

      const claimedJob = claimedRows[0];

      // Only recover orphaned 'processing' items when no active in-flight batch holds an unexpired lease lock
      if (!hasUnexpiredLock) {
        await restRequest(
          ctx,
          `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&status=eq.processing`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { status: 'pending' },
          }
        );
      }

      // Reset retry attempt budget on incomplete pending items when resuming after cooldown/quota recovery
      if (!shouldKeepActiveCooldown) {
        await restRequest(
          ctx,
          `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&status=eq.pending`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { attempt_count: 0 },
          }
        );
      }

      const stats = await fetchJobItemStats(ctx, jobId);
      const hasRemaining = stats.counts.pending > 0 || stats.counts.processing > 0;
      const nextStatus: BulkImportJobStatus = hasRemaining ? 'running' : 'completed';
      const logs = appendLog(
        claimedJob.recent_logs,
        hasRemaining ? 'info' : 'success',
        hasRemaining
          ? shouldKeepActiveCooldown && priorCooldown
            ? `Resumed bulk import (${stats.counts.pending + stats.counts.processing} incomplete word(s) remaining). Waiting ${priorCooldown.remainingSeconds}s for Gemini cooldown before next batch.`
            : `Resumed bulk import (${stats.counts.pending + stats.counts.processing} incomplete word(s) remaining).`
          : 'No pending words remained; marked bulk import completed.',
        nowMs,
        shouldKeepActiveCooldown && priorCooldown
          ? {
              category: priorCooldown.category,
              retryAt: priorCooldown.retryAtIso,
              retryAfterSeconds: priorCooldown.remainingSeconds,
              guidance: priorCooldown.guidance ?? undefined,
            }
          : { cooldownCleared: true }
      );

      const patchPayload: Record<string, unknown> = {
        status: nextStatus,
        last_error: null,
        saved_count: stats.counts.saved,
        failed_count: stats.counts.failed,
        finished_at: hasRemaining ? null : nowIso,
        recent_logs: logs,
      };
      if (!hasUnexpiredLock) {
        patchPayload.active_lock_token = null;
        patchPayload.lock_expires_at = null;
      }

      const { data: updated } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: patchPayload,
        }
      );

      const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : claimedJob;
      const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx);

      res.status(200).json({
        success: true,
        job: toJobSnapshot(updatedJob, stats.counts, nowMs),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    if (action === 'retry_failed') {
      if (job.status === 'uploading' || job.status === 'cancelled') {
        res.status(409).json(
          buildApiErrorBody(`Cannot retry failed items on a "${job.status}" job.`, {
            code: 'INVALID_JOB_STATE',
          })
        );
        return;
      }
      if (job.status === 'running') {
        res.status(409).json(
          buildApiErrorBody('Pause the active import before triggering Retry Failed.', {
            code: 'INVALID_JOB_STATE',
          })
        );
        return;
      }

      // Reset ONLY failed or interrupted processing items — NEVER touch saved or duplicate items
      await restRequest(
        ctx,
        `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&status=in.(failed,processing)`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            status: 'pending',
            last_error: null,
          },
        }
      );

      const stats = await fetchJobItemStats(ctx, jobId);
      if (stats.counts.pending === 0) {
        res.status(400).json(
          buildApiErrorBody('There are no failed or pending words left to retry on this job.', {
            code: 'NO_FAILED_ITEMS',
          })
        );
        return;
      }

      const additionalBatches = Math.ceil(
        stats.counts.pending / Math.max(1, job.words_per_lesson)
      );
      const nextTotalBatches = Math.max(job.total_batches, job.current_batch + additionalBatches);
      const logs = appendLog(
        job.recent_logs,
        'info',
        `Queued ${stats.counts.pending} failed/pending word(s) for retry (previously saved words untouched).`,
        nowMs
      );

      const { data: updated } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            status: 'running',
            total_batches: nextTotalBatches,
            saved_count: stats.counts.saved,
            failed_count: stats.counts.failed,
            last_error: null,
            active_lock_token: null,
            lock_expires_at: null,
            finished_at: null,
            recent_logs: logs,
          },
        }
      );

      const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : job;
      const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx);

      res.status(200).json({
        success: true,
        job: toJobSnapshot(updatedJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    if (action === 'cancel') {
      if (job.status === 'completed' || job.status === 'cancelled') {
        res.status(409).json(
          buildApiErrorBody(`Job is already ${job.status}.`, { code: 'INVALID_JOB_STATE' })
        );
        return;
      }

      // Cancel ONLY un-saved pending/processing items; already saved vocabulary stays intact
      await restRequest(
        ctx,
        `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&status=in.(pending,processing)`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { status: 'cancelled' },
        }
      );

      const stats = await fetchJobItemStats(ctx, jobId);
      const logs = appendLog(
        job.recent_logs,
        'warning',
        `Import cancelled by Admin (${stats.counts.saved} already-saved words were preserved in Supabase).`,
        nowMs
      );

      const { data: updated } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            status: 'cancelled',
            saved_count: stats.counts.saved,
            failed_count: stats.counts.failed,
            active_lock_token: null,
            lock_expires_at: null,
            finished_at: nowIso,
            recent_logs: logs,
          },
        }
      );

      const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : job;
      const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx);

      res.status(200).json({
        success: true,
        job: toJobSnapshot(updatedJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    res.status(400).json(
      buildApiErrorBody(`Unsupported job control action "${action}".`, {
        code: 'VALIDATION_ERROR',
      })
    );
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const code = (err as { code?: string })?.code || 'BULK_JOB_UPDATE_FAILED';
    res.status(statusCode).json(
      buildApiErrorBody(extractErrorMessage(err, 'Failed updating bulk import job.'), { code })
    );
  }
}

/**
 * Resolves POST `/api/admin/bulk-import/process-batch`.
 * Processes strictly 1 batch (up to `words_per_lesson`, default 10) with optimistic lease locking
 * and idempotent curriculum persistence (`parts -> lessons -> vocabulary_words -> stories -> story_word_reviews`).
 */
export async function handleBulkImportProcessBatchRequest(
  req: MinimalRequest,
  res: MinimalResponse,
  deps: BulkImportManagerDependencies = {}
): Promise<void> {
  const verifyAdmin = deps.verifyAdmin ?? verifyAdminFromBearerToken;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const generateBatchFn = deps.generateBatchFn ?? generateVocabWithGemini;
  const nowFn = deps.nowFn ?? Date.now;

  if (req.method !== 'POST') {
    res.setHeader?.('Allow', 'POST');
    res.status(405).json(
      buildApiErrorBody('Method not allowed. Use POST.', { code: 'METHOD_NOT_ALLOWED' })
    );
    return;
  }

  try {
    const auth = await verifyAdmin(req.headers);
    if (!auth.ok) {
      res.status(auth.status).json(
        buildApiErrorBody(auth.error, {
          code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
        })
      );
      return;
    }

    const body = parseJsonBody(req.body);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json(
        buildApiErrorBody('Request body must be a JSON object.', { code: 'VALIDATION_ERROR' })
      );
      return;
    }

    const payload = body as Record<string, unknown>;
    const jobId = typeof payload.jobId === 'string' ? payload.jobId.trim() : '';
    const workerToken =
      typeof payload.workerToken === 'string' && payload.workerToken.trim()
        ? payload.workerToken.trim().slice(0, 80)
        : '';

    if (!isValidUuid(jobId)) {
      res.status(400).json(
        buildApiErrorBody('Valid jobId is required.', { code: 'VALIDATION_ERROR' })
      );
      return;
    }

    const ctx = getSupabaseRestContext(auth, fetchImpl);
    const job = await fetchJobById(ctx, jobId);
    if (!job) {
      res.status(404).json(buildApiErrorBody('Bulk import job not found.', { code: 'NOT_FOUND' }));
      return;
    }

    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();

    if (job.status !== 'running') {
      const [stats, verifiedLibrary] = await Promise.all([
        fetchJobItemStats(ctx, jobId),
        fetchVerifiedLibrarySummary(ctx),
      ]);
      res.status(200).json({
        success: true,
        done: job.status === 'completed',
        stopped: true,
        job: toJobSnapshot(job, stats.counts, nowMs),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    // Circuit breaker: refuse to call Gemini while a backoff/Retry-After cooldown is still active
    const activeCooldown = extractCooldownState(job.recent_logs, nowMs);
    if (activeCooldown && activeCooldown.isActive) {
      const stats = await fetchJobItemStats(ctx, jobId);
      res.status(200).json({
        success: true,
        done: false,
        cooldownActive: true,
        rateLimited:
          activeCooldown.category === 'rate_limited' ||
          activeCooldown.category === 'model_overloaded' ||
          activeCooldown.category === 'network_error',
        modelOverloaded: activeCooldown.category === 'model_overloaded',
        errorCategory: activeCooldown.category,
        retryAfterSeconds: activeCooldown.remainingSeconds,
        cooldownUntil: activeCooldown.retryAtIso,
        retryGuidance: activeCooldown.guidance,
        job: toJobSnapshot(job, stats.counts, nowMs),
        recentFailedItems: stats.recentFailedItems,
      });
      return;
    }

    const existingLockExpiry = job.lock_expires_at ? Date.parse(job.lock_expires_at) : 0;
    const hasFreshForeignLock =
      Boolean(job.active_lock_token) &&
      Number.isFinite(existingLockExpiry) &&
      existingLockExpiry > nowMs &&
      job.active_lock_token !== workerToken;

    if (hasFreshForeignLock) {
      const stats = await fetchJobItemStats(ctx, jobId);
      res.status(200).json({
        success: true,
        done: false,
        busy: true,
        retryAfterMs: 2500,
        job: toJobSnapshot(job, stats.counts, nowMs),
        recentFailedItems: stats.recentFailedItems,
      });
      return;
    }

    const hadExpiredLock =
      Boolean(job.active_lock_token) &&
      Number.isFinite(existingLockExpiry) &&
      existingLockExpiry <= nowMs;

    const leaseToken = workerToken || randomUUID();
    const leaseExpiresIso = new Date(nowMs + BATCH_LEASE_TTL_MS).toISOString();

    const lockOrParts = [
      'active_lock_token.is.null',
      `lock_expires_at.lt.${encodeURIComponent(nowIso)}`,
    ];
    if (workerToken) {
      lockOrParts.push(`active_lock_token.eq.${encodeURIComponent(workerToken)}`);
    }

    const { data: lockedRows } = await restRequest<BulkImportJobRecord[]>(
      ctx,
      `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.running&or=(${lockOrParts.join(',')})`,
      {
        method: 'PATCH',
        prefer: 'return=representation',
        body: {
          active_lock_token: leaseToken,
          lock_expires_at: leaseExpiresIso,
        },
      }
    );

    const lockedJob = Array.isArray(lockedRows) && lockedRows[0] ? lockedRows[0] : null;
    if (!lockedJob) {
      const [refreshed, stats] = await Promise.all([
        fetchJobById(ctx, jobId),
        fetchJobItemStats(ctx, jobId),
      ]);
      res.status(200).json({
        success: true,
        done: refreshed?.status === 'completed',
        busy: refreshed?.status === 'running',
        stopped: refreshed ? refreshed.status !== 'running' : false,
        retryAfterMs: 2500,
        job: toJobSnapshot(refreshed || job, stats.counts),
        recentFailedItems: stats.recentFailedItems,
      });
      return;
    }

    // Recover stale 'processing' items when taking over an expired lease or re-claiming orphaned rows
    if (hadExpiredLock || !job.active_lock_token) {
      await restRequest(
        ctx,
        `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&status=eq.processing`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { status: 'pending' },
        }
      );
    }

    const batchLimit = Math.max(1, lockedJob.words_per_lesson || DEFAULT_WORDS_PER_LESSON);
    const { data: nextPendingRows } = await restRequest<BulkImportItemRow[]>(
      ctx,
      `/rest/v1/bulk_import_items?job_id=eq.${encodeURIComponent(jobId)}&status=eq.pending&order=item_index.asc&limit=${batchLimit}`
    );
    const claimedItems = Array.isArray(nextPendingRows) ? nextPendingRows : [];

    if (claimedItems.length === 0) {
      const stats = await fetchJobItemStats(ctx, jobId);
      const finishedStatus: BulkImportJobStatus =
        stats.counts.failed > 0 && stats.counts.saved === 0 ? 'failed' : 'completed';
      const logs = appendLog(
        lockedJob.recent_logs,
        stats.counts.failed > 0 ? 'warning' : 'success',
        stats.counts.failed > 0
          ? `Bulk import finished with ${stats.counts.saved} saved and ${stats.counts.failed} failed word(s). Use "Retry Failed" to process remaining failures.`
          : `Bulk import completed cleanly (${stats.counts.saved} saved, ${stats.counts.duplicate} existing duplicates skipped).`,
        nowMs
      );

      const { data: doneRows } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            status: finishedStatus,
            saved_count: stats.counts.saved,
            failed_count: stats.counts.failed,
            existing_duplicates: stats.counts.duplicate,
            active_lock_token: null,
            lock_expires_at: null,
            finished_at: nowIso,
            recent_logs: logs,
          },
        }
      );
      const finalJob = Array.isArray(doneRows) && doneRows[0] ? doneRows[0] : lockedJob;
      const verifiedLibrary = await fetchVerifiedLibrarySummary(ctx);

      res.status(200).json({
        success: true,
        done: true,
        job: toJobSnapshot(finalJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
        verifiedLibrary,
      });
      return;
    }

    // Claim rows atomically as 'processing' with updated attempt_count
    const itemsByAttempt = new Map<number, string[]>();
    for (const item of claimedItems) {
      const nextAttempt = (Number(item.attempt_count) || 0) + 1;
      const list = itemsByAttempt.get(nextAttempt) ?? [];
      list.push(item.id);
      itemsByAttempt.set(nextAttempt, list);
    }
    for (const [attempt, ids] of itemsByAttempt.entries()) {
      await patchItemsInChunks(ctx, ids, {
        status: 'processing',
        attempt_count: attempt,
      });
    }

    // Live pre-generation duplicate re-check against Supabase vocabulary_words
    const existingDbWords = await fetchPagedRows<{
      word: string;
      part_of_speech: string | null;
      cefr_level: string | null;
    }>(ctx, '/rest/v1/vocabulary_words?select=word,part_of_speech,cefr_level');

    const matcher = createExistingVocabularyMatcher(
      existingDbWords.map((w) => ({
        word: w.word,
        partOfSpeech: w.part_of_speech,
        cefrLevel: w.cefr_level,
      }))
    );

    const lateDuplicateIds: string[] = [];
    const itemsToGenerate: BulkImportItemRow[] = [];
    const batchWordPosCount = new Map<string, number>();

    for (const item of claimedItems) {
      const posKey = normalizePosTokens(item.part_of_speech).join('+') || '_any';
      const wordPosKey = `${normalizeHeadwordKey(item.word)}|${posKey}`;
      const ordinal = (batchWordPosCount.get(wordPosKey) ?? 0) + 1;
      batchWordPosCount.set(wordPosKey, ordinal);

      if (
        matcher.isDuplicate(
          {
            word: item.word,
            partOfSpeech: item.part_of_speech,
            cefrLevel: item.cefr_level,
            senseHint: item.sense_hint,
          },
          ordinal
        )
      ) {
        lateDuplicateIds.push(item.id);
      } else {
        itemsToGenerate.push(item);
      }
    }

    if (lateDuplicateIds.length > 0) {
      await patchItemsInChunks(ctx, lateDuplicateIds, {
        status: 'duplicate',
        batch_number: null,
      });
    }

    if (itemsToGenerate.length === 0) {
      const stats = await fetchJobItemStats(ctx, jobId);
      const logs = appendLog(
        lockedJob.recent_logs,
        'info',
        `Skipped ${lateDuplicateIds.length} already-existing word(s) found during pre-generation duplicate check.`,
        nowMs
      );
      const { data: updated } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            existing_duplicates: stats.counts.duplicate,
            saved_count: stats.counts.saved,
            failed_count: stats.counts.failed,
            active_lock_token: null,
            lock_expires_at: null,
            recent_logs: logs,
          },
        }
      );
      const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : lockedJob;

      res.status(200).json({
        success: true,
        done: false,
        skippedAllDuplicates: true,
        job: toJobSnapshot(updatedJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
      });
      return;
    }

    // Build WordInputSpecs for Gemini batch generation
    const specsToGenerate: WordInputSpec[] = itemsToGenerate.map((item) => ({
      word: item.word,
      ...(item.part_of_speech ? { partOfSpeech: item.part_of_speech } : {}),
      ...(item.cefr_level ? { cefrLevel: item.cefr_level } : {}),
      ...(item.sense_hint ? { senseHint: item.sense_hint } : {}),
    }));

    const maxAttemptInBatch = itemsToGenerate.reduce(
      (max, it) => Math.max(max, (Number(it.attempt_count) || 0) + 1),
      1
    );

    let generated: GeneratedLessonBatch;
    try {
      generated =
        generateBatchFn === generateVocabWithGemini
          ? await generateVocabWithGemini(specsToGenerate, true, { maxRetries: 0 })
          : await generateBatchFn(specsToGenerate, true);
    } catch (genErr) {
      const classified = classifyGeminiError(genErr, nowMs);
      const errMsg = classified.safeMessage;
      const itemIds = itemsToGenerate.map((it) => it.id);

      // 1. Exhausted API quota or configuration/auth issue: auto-pause immediately, NEVER hammer or cancel
      if (classified.category === 'quota_exhausted' || classified.category === 'config_error') {
        await patchItemsInChunks(ctx, itemIds, {
          status: 'pending',
          last_error: errMsg,
        });
        const stats = await fetchJobItemStats(ctx, jobId);
        const waitSeconds = computeBackoffDelaySeconds({
          category: classified.category,
          attempt: 1,
          retryAfterSeconds: classified.retryAfterSeconds,
        });
        const retryAtIso = new Date(nowMs + waitSeconds * 1000).toISOString();
        const guidance = buildRetryGuidanceMessage({
          category: classified.category,
          waitSeconds,
          retryAtIso,
          paused: true,
          savedCount: stats.counts.saved,
          attempt: maxAttemptInBatch,
          rawError: errMsg,
        });
        const logs = appendLog(lockedJob.recent_logs, 'error', guidance, nowMs, {
          category: classified.category,
          retryAt: retryAtIso,
          retryAfterSeconds: waitSeconds,
          attempt: maxAttemptInBatch,
          guidance,
        });
        const { data: updated } = await restRequest<BulkImportJobRecord[]>(
          ctx,
          `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
          {
            method: 'PATCH',
            prefer: 'return=representation',
            body: {
              status: 'paused',
              active_lock_token: null,
              lock_expires_at: null,
              last_error: guidance,
              recent_logs: logs,
            },
          }
        );
        const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : lockedJob;
        res.status(200).json({
          success: true,
          done: false,
          pausedDueToError: true,
          quotaExhausted: classified.category === 'quota_exhausted',
          errorCategory: classified.category,
          retryAfterSeconds: waitSeconds,
          cooldownUntil: retryAtIso,
          retryGuidance: guidance,
          error: guidance,
          job: toJobSnapshot(updatedJob, stats.counts, nowMs),
          recentFailedItems: stats.recentFailedItems,
        });
        return;
      }

      // 2. Temporary high-demand (503), burst rate-limit (429), or transient network outage:
      //    Return items to 'pending', apply exponential backoff + Retry-After, and auto-pause safely if sustained.
      if (
        classified.category === 'model_overloaded' ||
        classified.category === 'rate_limited' ||
        classified.category === 'network_error'
      ) {
        await patchItemsInChunks(ctx, itemIds, {
          status: 'pending',
          last_error: errMsg,
        });
        const stats = await fetchJobItemStats(ctx, jobId);
        const waitSeconds = computeBackoffDelaySeconds({
          category: classified.category,
          attempt: maxAttemptInBatch,
          retryAfterSeconds: classified.retryAfterSeconds,
        });
        const retryAtIso = new Date(nowMs + waitSeconds * 1000).toISOString();
        const shouldAutoPause = maxAttemptInBatch >= 3 || waitSeconds > 90;
        const guidance = buildRetryGuidanceMessage({
          category: classified.category,
          waitSeconds,
          retryAtIso,
          paused: shouldAutoPause,
          savedCount: stats.counts.saved,
          attempt: maxAttemptInBatch,
          rawError: errMsg,
        });
        const logs = appendLog(
          lockedJob.recent_logs,
          shouldAutoPause ? 'error' : 'warning',
          guidance,
          nowMs,
          {
            category: classified.category,
            retryAt: retryAtIso,
            retryAfterSeconds: waitSeconds,
            attempt: maxAttemptInBatch,
            guidance,
          }
        );
        const { data: updated } = await restRequest<BulkImportJobRecord[]>(
          ctx,
          `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
          {
            method: 'PATCH',
            prefer: 'return=representation',
            body: {
              ...(shouldAutoPause ? { status: 'paused', last_error: guidance } : { last_error: null }),
              active_lock_token: null,
              lock_expires_at: null,
              recent_logs: logs,
            },
          }
        );
        const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : lockedJob;
        res.status(200).json({
          success: true,
          done: false,
          ...(shouldAutoPause
            ? {
                pausedDueToError: true,
                error: guidance,
              }
            : {
                cooldownActive: true,
                rateLimited: true,
              }),
          modelOverloaded: classified.category === 'model_overloaded',
          errorCategory: classified.category,
          backoffAttempt: maxAttemptInBatch,
          retryAfterSeconds: waitSeconds,
          cooldownUntil: retryAtIso,
          retryGuidance: guidance,
          job: toJobSnapshot(updatedJob, stats.counts, nowMs),
          recentFailedItems: stats.recentFailedItems,
        });
        return;
      }

      // 3. Per-batch validation/output error: mark ONLY this batch's claimed items as 'failed' so subsequent batches continue cleanly
      await patchItemsInChunks(ctx, itemIds, {
        status: 'failed',
        last_error: errMsg,
      });
      const stats = await fetchJobItemStats(ctx, jobId);
      const logs = appendLog(
        lockedJob.recent_logs,
        'error',
        `Batch failed for ${itemsToGenerate.length} word(s) (${itemsToGenerate
          .slice(0, 3)
          .map((i) => i.word)
          .join(', ')}...): ${errMsg}`,
        nowMs
      );
      const { data: updated } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            failed_count: stats.counts.failed,
            saved_count: stats.counts.saved,
            active_lock_token: null,
            lock_expires_at: null,
            last_error: errMsg,
            recent_logs: logs,
          },
        }
      );
      const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : lockedJob;
      res.status(200).json({
        success: true,
        done: false,
        batchFailed: true,
        error: errMsg,
        job: toJobSnapshot(updatedJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
      });
      return;
    }

    // Persist generated lesson + words + story + story_word_reviews idempotently
    const batchNumber = (Number(lockedJob.current_batch) || 0) + 1;
    const deterministicClientKey = `bulk_${jobId}_b${batchNumber}`;

    let savedLessonId = '';
    let savedLessonCode = '';
    let savedPartNumber = 1;
    let savedWordRows: Array<{ id: string; word_order: number }> = [];

    try {
      const { data: existingLessonByKey } = await restRequest<
        Array<{
          id: string;
          lesson_code: string;
          part_number: number;
          word_range_start: number;
        }>
      >(
        ctx,
        `/rest/v1/lessons?client_key=eq.${encodeURIComponent(deterministicClientKey)}&select=id,lesson_code,part_number,word_range_start&limit=1`
      );

      let wordRangeStartForInsert = 1;
      let needsWordAndStoryInsert = true;

      if (Array.isArray(existingLessonByKey) && existingLessonByKey[0]) {
        savedLessonId = existingLessonByKey[0].id;
        savedLessonCode = existingLessonByKey[0].lesson_code;
        savedPartNumber = existingLessonByKey[0].part_number;
        wordRangeStartForInsert = Math.max(
          1,
          Number(existingLessonByKey[0].word_range_start) || 1
        );

        const { data: existingBatchWords } = await restRequest<
          Array<{ id: string; word_order: number }>
        >(
          ctx,
          `/rest/v1/vocabulary_words?lesson_id=eq.${encodeURIComponent(savedLessonId)}&select=id,word_order&order=word_order.asc`
        );
        savedWordRows = Array.isArray(existingBatchWords) ? existingBatchWords : [];
        if (savedWordRows.length >= generated.entries.length) {
          needsWordAndStoryInsert = false;
        }
      } else {
        const slot = await computeNextSlotAndRange(
          ctx,
          Math.max(1, lockedJob.lessons_per_part || DEFAULT_LESSONS_PER_PART),
          generated.entries.length
        );
        const part = await ensurePartInSupabase(ctx, slot.partNumber);
        savedLessonCode = slot.lessonCode;
        savedPartNumber = slot.partNumber;
        wordRangeStartForInsert = slot.wordRangeStart;

        const { data: insertedLessons } = await restRequest<Array<{ id: string }>>(
          ctx,
          '/rest/v1/lessons',
          {
            method: 'POST',
            prefer: 'return=representation',
            body: {
              client_key: deterministicClientKey,
              part_id: part.id,
              part_number: slot.partNumber,
              lesson_number: slot.lessonNumber,
              lesson_code: slot.lessonCode,
              word_range_start: slot.wordRangeStart,
              word_range_end: slot.wordRangeEnd,
              title: `Lesson ${slot.lessonCode}`,
              raw_input: null,
              is_published: true,
            },
          }
        );

        savedLessonId = insertedLessons?.[0]?.id || '';
        if (!savedLessonId) {
          throw new Error(`Supabase did not return an ID for Lesson ${slot.lessonCode}.`);
        }
      }

      if (needsWordAndStoryInsert) {
        if (savedWordRows.length > 0 && savedWordRows.length < generated.entries.length) {
          await restRequest(
            ctx,
            `/rest/v1/vocabulary_words?lesson_id=eq.${encodeURIComponent(savedLessonId)}`,
            { method: 'DELETE', prefer: 'return=minimal' }
          );
        }

        const wordPayloads = generated.entries.map((entry, idx) => {
          const sourceItem = itemsToGenerate[idx];
          const preferredPos = sourceItem?.part_of_speech || entry.partOfSpeech;
          const preferredCefr = sourceItem?.cefr_level || entry.cefrLevel;
          return {
            lesson_id: savedLessonId,
            word: entry.word.trim(),
            part_of_speech: preferredPos?.trim() || null,
            cefr_level: preferredCefr?.trim().toUpperCase() || null,
            bangla_meaning: entry.banglaMeaning.trim(),
            english_example: entry.exampleSentence.trim(),
            bangla_translation: entry.banglaTranslation.trim(),
            synonyms: entry.synonyms ?? [],
            antonyms: entry.antonyms ?? [],
            source_number: wordRangeStartForInsert + idx,
            word_order: idx + 1,
          };
        });

        const { data: insertedWords } = await restRequest<
          Array<{ id: string; word_order: number }>
        >(ctx, '/rest/v1/vocabulary_words', {
          method: 'POST',
          prefer: 'return=representation',
          body: wordPayloads,
        });
        savedWordRows = Array.isArray(insertedWords) ? insertedWords : [];

        await restRequest(ctx, '/rest/v1/stories?on_conflict=lesson_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            lesson_id: savedLessonId,
            story_content: generated.story,
            bangla_summary: generated.banglaSummary,
          },
        });

        const reviewEntries = generated.storyWordReview.map((rev, idx) => ({
          id: `rev_bulk_${batchNumber}_${idx + 1}`,
          word: rev.word,
          meaning: rev.meaning || undefined,
          usage: rev.usage,
        }));

        await restRequest(ctx, '/rest/v1/story_word_reviews?on_conflict=lesson_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: {
            lesson_id: savedLessonId,
            review_content: formatReviewMarkdown(reviewEntries),
            review_entries: reviewEntries,
          },
        });
      }
    } catch (saveErr) {
      const saveErrMsg = extractErrorMessage(saveErr, 'Failed persisting generated batch to Supabase.');
      await patchItemsInChunks(
        ctx,
        itemsToGenerate.map((it) => it.id),
        {
          status: 'failed',
          last_error: saveErrMsg,
        }
      );
      const stats = await fetchJobItemStats(ctx, jobId);
      const logs = appendLog(
        lockedJob.recent_logs,
        'error',
        `Database save failed for batch #${batchNumber}: ${saveErrMsg}`,
        nowMs
      );
      const { data: updated } = await restRequest<BulkImportJobRecord[]>(
        ctx,
        `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            failed_count: stats.counts.failed,
            saved_count: stats.counts.saved,
            active_lock_token: null,
            lock_expires_at: null,
            last_error: saveErrMsg,
            recent_logs: logs,
          },
        }
      );
      const updatedJob = Array.isArray(updated) && updated[0] ? updated[0] : lockedJob;
      res.status(200).json({
        success: true,
        done: false,
        batchFailed: true,
        error: saveErrMsg,
        job: toJobSnapshot(updatedJob, stats.counts),
        recentFailedItems: stats.recentFailedItems,
      });
      return;
    }

    // Link each saved bulk_import_item to its saved lesson & vocabulary_word row
    await Promise.all(
      itemsToGenerate.map((item, idx) => {
        const matchedWordRow =
          savedWordRows.find((w) => w.word_order === idx + 1) || savedWordRows[idx] || null;
        return restRequest(
          ctx,
          `/rest/v1/bulk_import_items?id=eq.${encodeURIComponent(item.id)}`,
          {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: {
              status: 'saved',
              batch_number: batchNumber,
              saved_lesson_id: savedLessonId || null,
              saved_word_id: matchedWordRow?.id || null,
              last_error: null,
            },
          }
        );
      })
    );

    const [freshJobRow, stats, verifiedLibrary] = await Promise.all([
      fetchJobById(ctx, jobId),
      fetchJobItemStats(ctx, jobId),
      fetchVerifiedLibrarySummary(ctx),
    ]);

    const currentDbStatus = freshJobRow?.status || lockedJob.status;
    const allResolved = stats.counts.pending === 0 && stats.counts.processing === 0;
    const nextJobStatus: BulkImportJobStatus =
      currentDbStatus === 'paused' || currentDbStatus === 'cancelled'
        ? currentDbStatus
        : allResolved
          ? 'completed'
          : 'running';

    const previewWords = itemsToGenerate
      .slice(0, 3)
      .map((i) => i.word)
      .join(', ');
    const logs = appendLog(
      freshJobRow?.recent_logs ?? lockedJob.recent_logs,
      'success',
      `Batch ${batchNumber}: Saved Lesson ${savedLessonCode} (${itemsToGenerate.length} word(s): ${previewWords}${
        itemsToGenerate.length > 3 ? '...' : ''
      }).`,
      nowMs,
      { cooldownCleared: true }
    );

    const { data: finalizedJobRows } = await restRequest<BulkImportJobRecord[]>(
      ctx,
      `/rest/v1/bulk_import_jobs?id=eq.${encodeURIComponent(jobId)}`,
      {
        method: 'PATCH',
        prefer: 'return=representation',
        body: {
          status: nextJobStatus,
          generated_count: (freshJobRow?.generated_count ?? lockedJob.generated_count) + itemsToGenerate.length,
          saved_count: stats.counts.saved,
          failed_count: stats.counts.failed,
          existing_duplicates: stats.counts.duplicate,
          current_batch: batchNumber,
          last_error: null,
          active_lock_token: null,
          lock_expires_at: null,
          finished_at: nextJobStatus === 'completed' ? nowIso : null,
          recent_logs: logs,
        },
      }
    );

    const finalJob =
      Array.isArray(finalizedJobRows) && finalizedJobRows[0]
        ? finalizedJobRows[0]
        : freshJobRow || lockedJob;

    res.status(200).json({
      success: true,
      done: nextJobStatus === 'completed',
      batchSummary: {
        batchNumber,
        lessonId: savedLessonId,
        lessonCode: savedLessonCode,
        partNumber: savedPartNumber,
        savedWordsCount: itemsToGenerate.length,
      },
      job: toJobSnapshot(finalJob, stats.counts, nowMs),
      recentFailedItems: stats.recentFailedItems,
      verifiedLibrary,
    });
  } catch (err) {
    const statusCode = extractStatusCode(err, 500);
    const code = (err as { code?: string })?.code || 'BULK_PROCESS_BATCH_FAILED';
    res.status(statusCode).json(
      buildApiErrorBody(extractErrorMessage(err, 'Failed processing bulk vocabulary batch.'), {
        code,
      })
    );
  }
}
