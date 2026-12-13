import {
  getSupabaseRestConfig,
  isSupabaseConfigured,
  supabase,
} from '../lib/supabaseClient';
import { PracticeStudioProgressStore } from '../types/practiceStudio';
import { SentenceStructureProgressStore } from '../types/sentenceStructures';
import { PersonalProgressStore } from '../utils/personalProgress';
import { formatSupabaseError, isMissingTableError } from './supabaseVocabService';

export interface CloudUserProgressPayload {
  vocabProgress: PersonalProgressStore;
  sentenceProgress: SentenceStructureProgressStore;
  practiceStudioProgress: PracticeStudioProgressStore;
}

export interface CloudUserProgressSnapshot {
  vocabProgress: Partial<PersonalProgressStore> | null;
  sentenceProgress: Partial<SentenceStructureProgressStore> | null;
  practiceStudioProgress: Partial<PracticeStudioProgressStore> | null;
  updatedAt: string | null;
}

export type FetchCloudProgressResult =
  | { status: 'found'; data: CloudUserProgressSnapshot }
  | { status: 'empty' }
  | { status: 'missing_table'; error: string }
  | { status: 'error'; error: string };

export interface UpsertCloudProgressOptions {
  expectedServerUpdatedAt?: string | null;
  mergeWithCloud?: (
    cloud: CloudUserProgressSnapshot,
    local: CloudUserProgressPayload
  ) => CloudUserProgressPayload;
}

export interface UpsertCloudProgressResult {
  ok: boolean;
  missingTable?: boolean;
  updatedAt?: string;
  mergedPayload?: CloudUserProgressPayload;
  error?: string;
}

interface DbUserProgressRow {
  user_id: string;
  vocab_progress: Partial<PersonalProgressStore> | null;
  sentence_progress: Partial<SentenceStructureProgressStore> | null;
  practice_studio_progress: Partial<PracticeStudioProgressStore> | null;
  client_updated_at: string | null;
  updated_at: string | null;
}

export async function fetchUserCloudProgress(userId: string): Promise<FetchCloudProgressResult> {
  if (!isSupabaseConfigured || !supabase || !userId) {
    return { status: 'empty' };
  }

  try {
    const { data, error } = await supabase
      .from('user_learning_progress')
      .select(
        'user_id, vocab_progress, sentence_progress, practice_studio_progress, client_updated_at, updated_at'
      )
      .eq('user_id', userId)
      .maybeSingle<DbUserProgressRow>();

    if (error) {
      if (isMissingTableError(error)) {
        return {
          status: 'missing_table',
          error:
            'Cloud progress table (public.user_learning_progress) is not created yet. Run supabase/migrations/005_user_progress_sync.sql in Supabase SQL Editor.',
        };
      }
      return { status: 'error', error: formatSupabaseError(error) };
    }

    if (!data) {
      return { status: 'empty' };
    }

    return {
      status: 'found',
      data: {
        vocabProgress: data.vocab_progress ?? null,
        sentenceProgress: data.sentence_progress ?? null,
        practiceStudioProgress: data.practice_studio_progress ?? null,
        updatedAt: data.updated_at || data.client_updated_at || null,
      },
    };
  } catch (err) {
    return { status: 'error', error: formatSupabaseError(err) };
  }
}

export async function upsertUserCloudProgress(
  userId: string,
  payload: CloudUserProgressPayload,
  options?: UpsertCloudProgressOptions
): Promise<UpsertCloudProgressResult> {
  if (!isSupabaseConfigured || !supabase || !userId) {
    return { ok: false, error: 'Cloud progress sync requires an authenticated Supabase session.' };
  }

  let effectivePayload = payload;
  let wasMergedFromCloud = false;

  // Prevent stale Device A from silently overwriting newer Device B server progress
  if (options?.mergeWithCloud) {
    const latestCheck = await fetchUserCloudProgress(userId);
    if (latestCheck.status === 'missing_table') {
      return { ok: false, missingTable: true, error: latestCheck.error };
    }
    if (latestCheck.status === 'error') {
      return { ok: false, error: latestCheck.error };
    }
    if (latestCheck.status === 'found') {
      const serverTs = latestCheck.data.updatedAt;
      if (serverTs && serverTs !== options.expectedServerUpdatedAt) {
        effectivePayload = options.mergeWithCloud(latestCheck.data, payload);
        wasMergedFromCloud = true;
      }
    }
  }

  const nowIso = new Date().toISOString();
  const stampedVocab: PersonalProgressStore = {
    ...effectivePayload.vocabProgress,
    updatedAt: effectivePayload.vocabProgress.updatedAt || nowIso,
  };

  try {
    const { data, error } = await supabase
      .from('user_learning_progress')
      .upsert(
        {
          user_id: userId,
          vocab_progress: stampedVocab,
          sentence_progress: effectivePayload.sentenceProgress,
          practice_studio_progress: effectivePayload.practiceStudioProgress,
          client_updated_at: nowIso,
        },
        { onConflict: 'user_id' }
      )
      .select('updated_at, client_updated_at')
      .maybeSingle<{ updated_at: string | null; client_updated_at: string | null }>();

    if (error) {
      if (isMissingTableError(error)) {
        return {
          ok: false,
          missingTable: true,
          error:
            'Cloud progress table (public.user_learning_progress) is not created yet. Run supabase/migrations/005_user_progress_sync.sql in Supabase SQL Editor.',
        };
      }
      return { ok: false, error: formatSupabaseError(error) };
    }

    const authoritativeUpdatedAt = data?.updated_at || data?.client_updated_at || nowIso;

    return {
      ok: true,
      updatedAt: authoritativeUpdatedAt,
      ...(wasMergedFromCloud
        ? {
            mergedPayload: {
              ...effectivePayload,
              vocabProgress: stampedVocab,
            },
          }
        : {}),
    };
  } catch (err) {
    return { ok: false, error: formatSupabaseError(err) };
  }
}

/**
 * Best-effort synchronous keepalive REST flush for pagehide / browser tab closing.
 * Respects the browser's ~64KB keepalive body limit and relies on the user's JWT.
 */
export function buildKeepaliveProgressRequest(
  userId: string,
  payload: CloudUserProgressPayload,
  accessToken: string | null | undefined,
  restConfig: { origin: string; anonKey: string } | null = getSupabaseRestConfig()
): { url: string; init: RequestInit } | null {
  if (!userId || !accessToken || !restConfig) return null;

  const nowIso = new Date().toISOString();
  const bodyObj = {
    user_id: userId,
    vocab_progress: {
      ...payload.vocabProgress,
      updatedAt: payload.vocabProgress.updatedAt || nowIso,
    },
    sentence_progress: payload.sentenceProgress,
    practice_studio_progress: payload.practiceStudioProgress,
    client_updated_at: nowIso,
  };

  const body = JSON.stringify(bodyObj);
  if (body.length > 60_000) {
    return null;
  }

  return {
    url: `${restConfig.origin}/rest/v1/user_learning_progress?on_conflict=user_id`,
    init: {
      method: 'POST',
      keepalive: true,
      headers: {
        apikey: restConfig.anonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body,
    },
  };
}

export function flushUserCloudProgressKeepalive(
  userId: string,
  payload: CloudUserProgressPayload,
  accessToken: string | null | undefined
): boolean {
  if (typeof fetch !== 'function') return false;
  const req = buildKeepaliveProgressRequest(userId, payload, accessToken);
  if (!req) return false;
  try {
    void fetch(req.url, req.init).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
