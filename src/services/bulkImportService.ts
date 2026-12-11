import { supabase } from '../lib/supabaseClient';
import { parseJsonApiResponse } from '../utils/apiResponse';
import type { ExtractedPdfVocabItem } from '../utils/oxfordPdfExtractor';

export type BulkImportJobStatus =
  | 'uploading'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type BulkImportGeminiErrorCategory =
  | 'model_overloaded'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'config_error'
  | 'network_error'
  | 'generation_error';

export interface BulkImportLogEntry {
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
  meta?: {
    category?: BulkImportGeminiErrorCategory;
    retryAt?: string;
    retryAfterSeconds?: number;
    attempt?: number;
    guidance?: string;
    cooldownCleared?: boolean;
  };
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
  pauseReasonCategory?: BulkImportGeminiErrorCategory | null;
  cooldownUntil?: string | null;
  retryAfterSeconds?: number | null;
  retryGuidance?: string | null;
  recentLogs: BulkImportLogEntry[];
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BulkImportFailedItemPreview {
  id: string;
  itemIndex: number;
  word: string;
  partOfSpeech: string;
  cefrLevel: string;
  lastError: string;
}

export interface VerifiedLibrarySummary {
  totalParts: number;
  totalLessons: number;
  totalWords: number;
}

export interface BulkImportJobsResponse {
  success: boolean;
  schemaReady: boolean;
  sqlMigrationFile?: string;
  jobs: BulkImportJobSnapshot[];
  activeJob: BulkImportJobSnapshot | null;
  recentFailedItems: BulkImportFailedItemPreview[];
  verifiedLibrary?: VerifiedLibrarySummary;
}

export interface BulkImportControlResponse {
  success: boolean;
  alreadyRunning?: boolean;
  job: BulkImportJobSnapshot;
  recentFailedItems: BulkImportFailedItemPreview[];
  verifiedLibrary?: VerifiedLibrarySummary;
}

export interface ProcessBulkBatchResponse {
  success: boolean;
  done?: boolean;
  stopped?: boolean;
  busy?: boolean;
  retryAfterMs?: number;
  cooldownActive?: boolean;
  rateLimited?: boolean;
  modelOverloaded?: boolean;
  quotaExhausted?: boolean;
  errorCategory?: BulkImportGeminiErrorCategory;
  backoffAttempt?: number;
  retryAfterSeconds?: number;
  cooldownUntil?: string | null;
  retryGuidance?: string | null;
  skippedAllDuplicates?: boolean;
  pausedDueToError?: boolean;
  batchFailed?: boolean;
  error?: string;
  batchSummary?: {
    batchNumber: number;
    lessonId: string;
    lessonCode: string;
    partNumber: number;
    savedWordsCount: number;
  };
  job: BulkImportJobSnapshot;
  recentFailedItems: BulkImportFailedItemPreview[];
  verifiedLibrary?: VerifiedLibrarySummary;
}

async function getAdminBearerToken(): Promise<string> {
  if (!supabase) {
    throw new Error('Supabase is not configured. Admin sign-in is required.');
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new Error('Your Admin session has expired. Please sign in again.');
  }
  return data.session.access_token;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error(
        `Bulk import server request timed out after ${Math.round(timeoutMs / 1000)}s.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchBulkImportJobs(options?: {
  activeOnly?: boolean;
}): Promise<BulkImportJobsResponse> {
  const token = await getAdminBearerToken();
  const query = options?.activeOnly ? '?activeOnly=true' : '';
  const url = `/api/admin/bulk-import/jobs${query}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    25_000
  );
  return parseJsonApiResponse<BulkImportJobsResponse>(res, '/api/admin/bulk-import/jobs');
}

/**
 * Performs a 100% read-only paged SELECT against `vocabulary_words` to identify
 * existing vs. genuinely missing PDF entries prior to creating any import job.
 */
export async function fetchExistingVocabularySignaturesReadOnly(): Promise<
  Array<{
    word: string;
    partOfSpeech: string | null;
    cefrLevel: string | null;
  }>
> {
  if (!supabase) {
    throw new Error('Supabase is not configured. Unable to inspect vocabulary_words.');
  }

  const pageSize = 1000;
  const all: Array<{
    word: string;
    partOfSpeech: string | null;
    cefrLevel: string | null;
  }> = [];

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('vocabulary_words')
      .select('word,part_of_speech,cefr_level')
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(error.message || 'Unable to inspect existing Supabase vocabulary_words.');
    }

    const batch = Array.isArray(data) ? data : [];
    for (const row of batch) {
      all.push({
        word: String(row.word || ''),
        partOfSpeech: row.part_of_speech ? String(row.part_of_speech) : null,
        cefrLevel: row.cefr_level ? String(row.cefr_level) : null,
      });
    }

    if (batch.length < pageSize) break;
  }

  return all;
}

export async function createAndUploadBulkImportJob(params: {
  fileName: string;
  entries: ExtractedPdfVocabItem[];
  lessonsPerPart?: number;
  wordsPerLesson?: number;
  autoStart?: boolean;
  onUploadProgress?: (p: {
    uploaded: number;
    total: number;
    phase: 'creating' | 'uploading' | 'scanning';
  }) => void;
}): Promise<BulkImportControlResponse> {
  const {
    fileName,
    entries,
    lessonsPerPart = 5,
    wordsPerLesson = 10,
    autoStart = true,
    onUploadProgress,
  } = params;

  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('No extracted vocabulary entries are ready to upload.');
  }

  const token = await getAdminBearerToken();
  onUploadProgress?.({ uploaded: 0, total: entries.length, phase: 'creating' });

  const createRes = await fetchWithTimeout(
    '/api/admin/bulk-import/jobs',
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'create',
        fileName,
        totalExtracted: entries.length,
        lessonsPerPart,
        wordsPerLesson,
      }),
    },
    25_000
  );

  const createdPayload = await parseJsonApiResponse<{
    success: boolean;
    job: BulkImportJobSnapshot;
  }>(createRes, '/api/admin/bulk-import/jobs');

  const jobId = createdPayload.job.id;
  const chunkSize = 300;

  for (let offset = 0; offset < entries.length; offset += chunkSize) {
    const slice = entries.slice(offset, offset + chunkSize).map((item) => ({
      word: item.word,
      partOfSpeech: item.partOfSpeech,
      cefrLevel: item.cefrLevel,
      senseHint: item.senseHint,
    }));

    const appendRes = await fetchWithTimeout(
      '/api/admin/bulk-import/jobs',
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'append-items',
          jobId,
          startIndex: offset,
          items: slice,
        }),
      },
      30_000
    );

    await parseJsonApiResponse<{ success: boolean }>(
      appendRes,
      '/api/admin/bulk-import/jobs'
    );

    onUploadProgress?.({
      uploaded: Math.min(entries.length, offset + slice.length),
      total: entries.length,
      phase: 'uploading',
    });
  }

  onUploadProgress?.({
    uploaded: entries.length,
    total: entries.length,
    phase: 'scanning',
  });

  const finalizeRes = await fetchWithTimeout(
    '/api/admin/bulk-import/jobs',
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: 'finalize-upload',
        jobId,
        autoStart,
      }),
    },
    45_000
  );

  return parseJsonApiResponse<BulkImportControlResponse>(
    finalizeRes,
    '/api/admin/bulk-import/jobs'
  );
}

export async function controlBulkImportJob(
  jobId: string,
  action: 'pause' | 'resume' | 'retry_failed' | 'cancel'
): Promise<BulkImportControlResponse> {
  const token = await getAdminBearerToken();
  const route = `/api/admin/bulk-import/jobs/${encodeURIComponent(jobId)}`;
  const res = await fetchWithTimeout(
    route,
    {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action }),
    },
    25_000
  );
  return parseJsonApiResponse<BulkImportControlResponse>(res, route);
}

export async function fetchBulkImportJobSnapshot(
  jobId: string
): Promise<BulkImportControlResponse> {
  const token = await getAdminBearerToken();
  const route = `/api/admin/bulk-import/jobs/${encodeURIComponent(jobId)}`;
  const res = await fetchWithTimeout(
    route,
    {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    },
    20_000
  );
  return parseJsonApiResponse<BulkImportControlResponse>(res, route);
}

export async function processNextBulkImportBatch(
  jobId: string,
  workerToken: string,
  signal?: AbortSignal
): Promise<ProcessBulkBatchResponse> {
  const token = await getAdminBearerToken();
  const route = '/api/admin/bulk-import/process-batch';
  const res = await fetchWithTimeout(
    route,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jobId,
        workerToken,
      }),
    },
    68_000,
    signal
  );
  return parseJsonApiResponse<ProcessBulkBatchResponse>(res, route);
}
