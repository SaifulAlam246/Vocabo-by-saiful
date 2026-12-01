export type PronunciationAccent = 'en-US' | 'en-GB';

export interface MinimalVoiceInfo {
  name: string;
  lang: string;
  voiceURI?: string;
  localService?: boolean;
  default?: boolean;
}

export type PronunciationPlayResult =
  | {
      ok: true;
      accent: PronunciationAccent;
      voiceName: string;
      voiceLang: string;
    }
  | {
      ok: false;
      accent: PronunciationAccent;
      reason: 'unsupported' | 'empty-text' | 'voice-unavailable' | 'cancelled' | 'error';
      message: string;
      errorCode?: string;
    };

let currentPlaybackToken = 0;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let safetyTimer: ReturnType<typeof setTimeout> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;
let speakingPollTimer: ReturnType<typeof setInterval> | null = null;
let warmListenerAttached = false;
const voiceListeners = new Set<() => void>();

function clearTimers(): void {
  if (safetyTimer !== null) {
    clearTimeout(safetyTimer);
    safetyTimer = null;
  }
  if (startupTimer !== null) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (speakingPollTimer !== null) {
    clearInterval(speakingPollTimer);
    speakingPollTimer = null;
  }
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

function ensureVoiceWarmListener(): void {
  if (warmListenerAttached || !isSpeechSynthesisSupported()) return;
  warmListenerAttached = true;

  try {
    // Trigger initial async voice enumeration in Chromium/Safari
    window.speechSynthesis.getVoices();

    const notify = () => {
      for (const listener of voiceListeners) {
        try {
          listener();
        } catch {
          // Ignore listener errors
        }
      }
    };

    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', notify);
    }
  } catch (err) {
    console.warn('[SpeechSynthesis] Unable to initialize voice warm-up listener:', err);
  }
}

export function subscribeToSpeechVoices(listener: () => void): () => void {
  ensureVoiceWarmListener();
  voiceListeners.add(listener);
  return () => {
    voiceListeners.delete(listener);
  };
}

export function getAvailableSpeechVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  ensureVoiceWarmListener();
  try {
    return window.speechSynthesis.getVoices();
  } catch (err) {
    console.error('[SpeechSynthesis] Failed to call getVoices():', err);
    return [];
  }
}

function normalizeLangTag(lang: string | undefined): string {
  return (lang || '').replace(/_/g, '-').trim().toLowerCase();
}

function voiceQualityScore(name: string, localService?: boolean): number {
  const lower = name.toLowerCase();
  let score = 0;
  // Local OS voices play immediately inside iframes & offline without remote TTS stalls
  if (localService === true) score += 30;
  if (lower.includes('natural') || lower.includes('neural')) score += 20;
  if (lower.includes('google')) score += 15;
  if (lower.includes('microsoft')) score += 12;
  if (
    /\b(daniel|serena|kate|arthur|martha|oliver|libby|sonia|ryan|hazel|george|susan|samantha|ava|aria|jenny|guy|alex|david|zira|aaron|nicky)\b/.test(
      lower
    )
  ) {
    score += 10;
  }
  return score;
}

/**
 * Returns all strictly matching voices for the requested accent (en-GB or en-US),
 * ordered by reliability and quality. Never silently matches the opposite accent.
 */
export function findStrictAccentVoices<T extends MinimalVoiceInfo>(
  accent: PronunciationAccent,
  voices: T[]
): T[] {
  if (!Array.isArray(voices) || voices.length === 0) return [];

  const targetLang = accent.toLowerCase(); // 'en-gb' or 'en-us'
  const isBritishTarget = targetLang === 'en-gb';

  const scored: Array<{ voice: T; score: number }> = [];

  for (const voice of voices) {
    const lang = normalizeLangTag(voice.lang);
    const name = (voice.name || '').toLowerCase();

    if (isBritishTarget) {
      if (lang.startsWith('en-') && lang !== 'en-gb' && !lang.startsWith('en-gb-')) {
        continue;
      }

      if (lang === 'en-gb' || lang.startsWith('en-gb-')) {
        let score = 100 + voiceQualityScore(name, voice.localService);
        if (/\b(uk|british|great britain|england)\b/.test(name)) score += 8;
        scored.push({ voice, score });
        continue;
      }

      // Generic 'en' voice whose name explicitly indicates British English
      if (
        lang === 'en' &&
        /\b(uk|british|great britain|england|daniel|serena|kate|arthur|martha|oliver|libby|sonia|ryan)\b/.test(
          name
        ) &&
        !/\b(us|u\.s\.|american|united states)\b/.test(name)
      ) {
        scored.push({ voice, score: 60 + voiceQualityScore(name, voice.localService) });
      }
    } else {
      if (lang.startsWith('en-') && lang !== 'en-us' && !lang.startsWith('en-us-')) {
        continue;
      }

      if (lang === 'en-us' || lang.startsWith('en-us-')) {
        let score = 100 + voiceQualityScore(name, voice.localService);
        if (/\b(us|u\.s\.|american|united states)\b/.test(name)) score += 8;
        scored.push({ voice, score });
        continue;
      }

      // Generic 'en' voice whose name explicitly indicates US English
      if (
        lang === 'en' &&
        /\b(us|u\.s\.|american|united states|samantha|alex|ava|aria|jenny|guy|david|zira)\b/.test(
          name
        ) &&
        !/\b(uk|british|great britain|england)\b/.test(name)
      ) {
        scored.push({ voice, score: 60 + voiceQualityScore(name, voice.localService) });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.voice);
}

/**
 * Strictly selects the best voice matching the requested accent (en-GB or en-US).
 * Never silently substitutes American English for British English or vice versa.
 */
export function findStrictAccentVoice<T extends MinimalVoiceInfo>(
  accent: PronunciationAccent,
  voices: T[]
): T | undefined {
  return findStrictAccentVoices(accent, voices)[0];
}

export function getPreferredEnglishVoice(
  accent: PronunciationAccent
): SpeechSynthesisVoice | undefined {
  if (!isSpeechSynthesisSupported()) return undefined;
  return findStrictAccentVoice(accent, getAvailableSpeechVoices());
}

export async function waitForSpeechVoices(timeoutMs = 1200): Promise<SpeechSynthesisVoice[]> {
  if (!isSpeechSynthesisSupported()) return [];

  const initial = getAvailableSpeechVoices();
  if (initial.length > 0) return initial;

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(poller);
      if (typeof window.speechSynthesis.removeEventListener === 'function') {
        window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged);
      }
      resolve(window.speechSynthesis.getVoices());
    };

    const onVoicesChanged = () => {
      if (window.speechSynthesis.getVoices().length > 0) {
        finish();
      }
    };

    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged);
    }

    const poller = setInterval(() => {
      if (window.speechSynthesis.getVoices().length > 0) {
        finish();
      }
    }, 60);

    const timer = setTimeout(finish, timeoutMs);
  });
}

export function stopSpeech(): void {
  currentPlaybackToken++;
  clearTimers();
  activeUtterance = null;
  if (!isSpeechSynthesisSupported()) return;

  try {
    const synth = window.speechSynthesis;
    // Only call cancel() when actively speaking or queued so Chromium doesn't wedge idle engines
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }
  } catch (err) {
    console.warn('[SpeechSynthesis] Error during stopSpeech():', err);
  }
}

export function formatUnavailableAccentMessage(
  accent: PronunciationAccent,
  voices: MinimalVoiceInfo[]
): string {
  const accentLabel =
    accent === 'en-GB' ? 'British English (en-GB)' : 'American English (en-US)';
  if (voices.length === 0) {
    return `${accentLabel} voice is unavailable because no browser speech voices were detected on this device/browser.`;
  }
  const availableEnglish = Array.from(
    new Set(
      voices
        .filter((v) => normalizeLangTag(v.lang).startsWith('en'))
        .map((v) => v.lang)
    )
  ).slice(0, 5);

  return availableEnglish.length > 0
    ? `${accentLabel} voice is unavailable on this browser/device (detected: ${availableEnglish.join(', ')}). Install or switch to a browser with an ${accent} voice.`
    : `${accentLabel} voice is unavailable on this browser/device.`;
}

function mapSpeechErrorToUserMessage(
  errorCode: string,
  accent: PronunciationAccent,
  voice: SpeechSynthesisVoice
): string {
  const label = accent === 'en-GB' ? 'British (en-GB)' : 'American (en-US)';
  switch (errorCode) {
    case 'not-allowed':
      return `Browser blocked ${label} audio playback (autoplay restriction). Click the pronunciation button directly and allow sound for this site.`;
    case 'audio-busy':
      return `Audio playback is currently busy on your device. Please wait a moment and try ${label} pronunciation again.`;
    case 'audio-hardware':
      return `No active audio output device was detected for ${label} pronunciation.`;
    case 'network':
      return `The ${label} speech voice ("${voice.name}") could not reach its network speech service.`;
    case 'synthesis-unavailable':
    case 'synthesis-failed':
    case 'voice-unavailable':
    case 'language-unavailable':
      return `Browser speech voice "${voice.name}" (${voice.lang}) failed to play ${label} audio on this device.`;
    default:
      return `Unable to play ${label} pronunciation (${errorCode || 'playback error'}).`;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function speakWithVoiceAttempt(
  cleanText: string,
  accent: PronunciationAccent,
  voice: SpeechSynthesisVoice,
  token: number,
  rate: number,
  options?: {
    onStart?: (voice: SpeechSynthesisVoice) => void;
    onEnd?: () => void;
  }
): Promise<
  | { ok: true; voice: SpeechSynthesisVoice }
  | { ok: false; cancelled: boolean; errorCode: string; message: string }
> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    let settled = false;
    let started = false;
    let ended = false;

    const cleanupLocal = () => {
      clearTimers();
      if (activeUtterance === utterance) {
        activeUtterance = null;
      }
    };

    const markStarted = () => {
      if (started || token !== currentPlaybackToken) return;
      started = true;
      if (startupTimer !== null) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (speakingPollTimer !== null) {
        clearInterval(speakingPollTimer);
        speakingPollTimer = null;
      }
      options?.onStart?.(voice);
      if (!settled) {
        settled = true;
        resolve({ ok: true, voice });
      }
    };

    const finishEnd = () => {
      if (ended) return;
      ended = true;
      cleanupLocal();
      if (token === currentPlaybackToken) {
        options?.onEnd?.();
      }
    };

    const utterance = new SpeechSynthesisUtterance(cleanText);
    // Explicitly assign the matched SpeechSynthesisVoice AND its lang tag
    utterance.voice = voice;
    utterance.lang = voice.lang || accent;
    utterance.rate = rate;
    utterance.volume = 1;
    utterance.pitch = 1;
    activeUtterance = utterance;

    // Watchdog if a browser drops onend after starting
    safetyTimer = setTimeout(() => {
      if (token === currentPlaybackToken) {
        finishEnd();
      }
    }, 10000);

    // Watchdog if browser silently ignores speak() without firing onstart or onerror
    startupTimer = setTimeout(() => {
      if (started || settled) return;
      if (token !== currentPlaybackToken) {
        cleanupLocal();
        settled = true;
        resolve({ ok: false, cancelled: true, errorCode: 'canceled', message: '' });
        return;
      }

      if (synth.speaking) {
        markStarted();
        return;
      }

      const msg = `Browser speech engine did not start ${accent} audio using "${voice.name}" (${voice.lang}).`;
      console.error('[SpeechSynthesis] Startup timeout (no onstart/speaking):', {
        accent,
        text: cleanText,
        voiceName: voice.name,
        voiceLang: voice.lang,
        localService: voice.localService,
        synthSpeaking: synth.speaking,
        synthPending: synth.pending,
        synthPaused: synth.paused,
      });

      cleanupLocal();
      try {
        if (synth.speaking || synth.pending) synth.cancel();
      } catch {
        // Ignore cleanup errors
      }
      settled = true;
      resolve({ ok: false, cancelled: false, errorCode: 'startup-timeout', message: msg });
    }, 2200);

    // Some browsers set synth.speaking = true without dispatching onstart immediately
    speakingPollTimer = setInterval(() => {
      if (started || settled || token !== currentPlaybackToken) return;
      if (synth.speaking) {
        markStarted();
      }
    }, 80);

    utterance.onstart = () => {
      if (token !== currentPlaybackToken) {
        cleanupLocal();
        try {
          if (synth.speaking || synth.pending) synth.cancel();
        } catch {
          // ignore
        }
        if (!settled) {
          settled = true;
          resolve({ ok: false, cancelled: true, errorCode: 'canceled', message: '' });
        }
        return;
      }
      markStarted();
    };

    utterance.onend = () => {
      finishEnd();
      if (!settled) {
        settled = true;
        if (started) {
          resolve({ ok: true, voice });
        } else {
          // Finished synchronously in test/browser or fired onend after speaking
          options?.onStart?.(voice);
          resolve({ ok: true, voice });
        }
      }
    };

    utterance.onerror = (event) => {
      const errorCode =
        typeof (event as SpeechSynthesisErrorEvent)?.error === 'string'
          ? (event as SpeechSynthesisErrorEvent).error
          : 'unknown';
      const wasCancelled =
        token !== currentPlaybackToken || errorCode === 'canceled' || errorCode === 'interrupted';

      cleanupLocal();

      if (!wasCancelled) {
        console.error('[SpeechSynthesis] Utterance error:', {
          accent,
          text: cleanText,
          voiceName: voice.name,
          voiceLang: voice.lang,
          localService: voice.localService,
          error: errorCode,
        });
      }

      if (token === currentPlaybackToken) {
        options?.onEnd?.();
      }

      if (!settled) {
        settled = true;
        resolve({
          ok: false,
          cancelled: wasCancelled,
          errorCode,
          message: wasCancelled ? '' : mapSpeechErrorToUserMessage(errorCode, accent, voice),
        });
      }
    };

    try {
      // Unstick paused Chromium speech synthesis state before speaking
      if (synth.paused) {
        synth.resume();
      }
      synth.speak(utterance);
    } catch (err) {
      cleanupLocal();
      const message =
        err instanceof Error
          ? `Speech synthesis threw an error: ${err.message}`
          : 'Unable to start speech synthesis in this browser.';
      console.error('[SpeechSynthesis] speak() threw:', err);
      if (token === currentPlaybackToken) {
        options?.onEnd?.();
      }
      settled = true;
      resolve({ ok: false, cancelled: false, errorCode: 'speak-threw', message });
    }
  });
}

export async function playPronunciation(
  text: string,
  accent: PronunciationAccent,
  options?: {
    rate?: number;
    onLoading?: () => void;
    onStart?: (voice: SpeechSynthesisVoice) => void;
    onEnd?: () => void;
    onUnavailable?: (message: string) => void;
  }
): Promise<PronunciationPlayResult> {
  const clean = text.replace(/\*\*/g, '').trim();
  if (!clean) {
    return {
      ok: false,
      accent,
      reason: 'empty-text',
      message: 'No word text available to pronounce.',
    };
  }

  if (!isSpeechSynthesisSupported()) {
    const msg = 'Browser speech synthesis (window.speechSynthesis) is not supported here.';
    console.error('[SpeechSynthesis]', msg);
    options?.onUnavailable?.(msg);
    return {
      ok: false,
      accent,
      reason: 'unsupported',
      message: msg,
    };
  }

  const synth = window.speechSynthesis;
  const token = ++currentPlaybackToken;
  clearTimers();
  activeUtterance = null;

  // 1. If speech is already playing/queued, cancel first and yield briefly to avoid Chrome's cancel-kills-speak bug
  const wasBusy = Boolean(synth.speaking || synth.pending);
  if (wasBusy) {
    try {
      synth.cancel();
    } catch (err) {
      console.warn('[SpeechSynthesis] cancel() error before new utterance:', err);
    }
    options?.onLoading?.();
    await delay(70);
    if (token !== currentPlaybackToken) {
      return { ok: false, accent, reason: 'cancelled', message: '' };
    }
  }

  // 2. Prefer synchronous voice lookup to preserve browser transient user activation
  let voices = getAvailableSpeechVoices();
  if (voices.length === 0) {
    options?.onLoading?.();
    voices = await waitForSpeechVoices(1200);
    if (token !== currentPlaybackToken) {
      return { ok: false, accent, reason: 'cancelled', message: '' };
    }
  }

  // 3. Strictly filter matching voices for en-GB or en-US (never rely solely on utterance.lang)
  const candidateVoices = findStrictAccentVoices(accent, voices);
  if (candidateVoices.length === 0) {
    const message = formatUnavailableAccentMessage(accent, voices);
    console.warn('[SpeechSynthesis] No matching accent voice available:', {
      requestedAccent: accent,
      totalVoices: voices.length,
      availableVoices: voices.map((v) => `${v.name} (${v.lang})`),
    });
    options?.onUnavailable?.(message);
    options?.onEnd?.();
    return {
      ok: false,
      accent,
      reason: 'voice-unavailable',
      message,
    };
  }

  const rate = options?.rate ?? 0.92;
  let lastFailure: { errorCode: string; message: string } | null = null;

  // 4. Try strict-accent candidate voices in priority order if a voice fails/stalls
  for (let i = 0; i < candidateVoices.length; i++) {
    if (token !== currentPlaybackToken) {
      return { ok: false, accent, reason: 'cancelled', message: '' };
    }

    const voice = candidateVoices[i];
    const attempt = await speakWithVoiceAttempt(clean, accent, voice, token, rate, {
      onStart: options?.onStart,
      onEnd: options?.onEnd,
    });

    if (attempt.ok) {
      return {
        ok: true,
        accent,
        voiceName: voice.name,
        voiceLang: voice.lang,
      };
    }

    if (attempt.cancelled || token !== currentPlaybackToken) {
      return { ok: false, accent, reason: 'cancelled', message: '' };
    }

    lastFailure = { errorCode: attempt.errorCode, message: attempt.message };

    // Do not keep retrying other voices if user activation/autoplay was explicitly rejected
    if (attempt.errorCode === 'not-allowed') {
      break;
    }

    if (i < candidateVoices.length - 1) {
      console.warn(
        `[SpeechSynthesis] Retrying ${accent} with fallback strict voice (${candidateVoices[i + 1].name}) after ${attempt.errorCode}`
      );
      await delay(50);
    }
  }

  const finalMessage =
    lastFailure?.message ||
    `Unable to play ${accent === 'en-GB' ? 'British' : 'American'} pronunciation on this browser.`;
  console.error('[SpeechSynthesis] All matching accent voices failed:', {
    accent,
    text: clean,
    errorCode: lastFailure?.errorCode,
    message: finalMessage,
  });
  options?.onUnavailable?.(finalMessage);
  options?.onEnd?.();
  return {
    ok: false,
    accent,
    reason: 'error',
    errorCode: lastFailure?.errorCode,
    message: finalMessage,
  };
}

/**
 * Backward-compatible helper for secondary views (flashcards, modals, revision).
 */
export function speakEnglishText(
  text: string,
  accent: PronunciationAccent = 'en-US',
  options?: {
    rate?: number;
    onStart?: () => void;
    onEnd?: () => void;
    onUnavailable?: (message: string) => void;
  }
): boolean {
  if (!isSpeechSynthesisSupported() || !text.trim()) return false;
  void playPronunciation(text, accent, {
    rate: options?.rate,
    onStart: () => options?.onStart?.(),
    onEnd: () => options?.onEnd?.(),
    onUnavailable: options?.onUnavailable,
  });
  return true;
}
