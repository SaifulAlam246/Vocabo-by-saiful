import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import { PracticeStudioProgressStore } from '../types/practiceStudio';
import { SentenceStructureProgressStore } from '../types/sentenceStructures';
import { PersonalProgressStore } from '../utils/personalProgress';
import { formatSupabaseError, isMissingTableError } from './supabaseVocabService';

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

export interface UpsertCloudProgressResult {
  ok: boolean;
  missingTable?: boolean;
  updatedAt?: string;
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
  payload: {
    vocabProgress: PersonalProgressStore;
    sentenceProgress: SentenceStructureProgressStore;
    practiceStudioProgress: PracticeStudioProgressStore;
  }
): Promise<UpsertCloudProgressResult> {
  if (!isSupabaseConfigured || !supabase || !userId) {
    return { ok: false, error: 'Cloud progress sync requires an authenticated Supabase session.' };
  }

  const nowIso = new Date().toISOString();

  try {
    const { error } = await supabase.from('user_learning_progress').upsert(
      {
        user_id: userId,
        vocab_progress: { ...payload.vocabProgress, updatedAt: nowIso },
        sentence_progress: payload.sentenceProgress,
        practice_studio_progress: payload.practiceStudioProgress,
        client_updated_at: nowIso,
      },
      { onConflict: 'user_id' }
    );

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

    return { ok: true, updatedAt: nowIso };
  } catch (err) {
    return { ok: false, error: formatSupabaseError(err) };
  }
}
