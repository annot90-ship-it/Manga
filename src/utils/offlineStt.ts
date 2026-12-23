import type { KaldiRecognizer, Model } from 'vosk-browser';

export type OfflineSttStatus = {
  installed: boolean;
  downloading: boolean;
  extracting: boolean;
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
  model: string;
  cachedInBrowser?: boolean;
};

export type OfflineSttModelState = 'idle' | 'loading' | 'ready' | 'error';

const STT_CACHE_NAME = 'mangareader-offline-stt-v1';
const BUNDLED_STT_MODEL_URL = '/models/vosk-model-small-ru-0.22.tar.gz';
const STT_MODEL_URL = '/api/manga-ai/stt/model';
export const STT_MODEL_FALLBACK_BYTES = 46_105_474;

const MODEL_LOAD_TIMEOUT_MS = 90_000;

let cachedModel: Model | null = null;
let modelLoadPromise: Promise<Model> | null = null;
let cachedObjectUrl: string | null = null;
let lastKnownLocalUrl: string | null = null;
let currentModelState: OfflineSttModelState = 'idle';
const modelStateListeners = new Set<(state: OfflineSttModelState) => void>();

function setModelState(next: OfflineSttModelState): void {
  if (currentModelState === next) return;
  currentModelState = next;
  for (const listener of modelStateListeners) {
    try {
      listener(next);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function getOfflineSttModelState(): OfflineSttModelState {
  if (cachedModel && cachedModel.ready) return 'ready';
  return currentModelState;
}

export function onOfflineSttModelStateChange(
  listener: (state: OfflineSttModelState) => void
): () => void {
  modelStateListeners.add(listener);
  return () => {
    modelStateListeners.delete(listener);
  };
}

function combineDictationText(base: string, finalized: string, partial: string): string {
  const parts: string[] = [];
  const trimmedBase = base.trimEnd();
  if (trimmedBase) parts.push(trimmedBase);
  const trimmedFinal = finalized.trim();
  if (trimmedFinal) parts.push(trimmedFinal);
  const trimmedPartial = partial.trim();
  if (trimmedPartial) parts.push(trimmedPartial);
  return parts.join(' ');
}

async function isBundledSttModelAvailable(): Promise<boolean> {
  try {
    const response = await fetch(BUNDLED_STT_MODEL_URL, { method: 'HEAD' });
    if (!response.ok) return false;
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    // Защита от SPA fallback, который может вернуть index.html с кодом 200
    if (contentType.includes('text/html')) return false;
    const length = Number(response.headers.get('content-length') || 0);
    return length === 0 || length > 5 * 1024 * 1024;
  } catch {
    return false;
  }
}

export async function isSttModelCachedInBrowser(): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const cache = await window.caches.open(STT_CACHE_NAME);
    const match = (await cache.match(BUNDLED_STT_MODEL_URL)) || (await cache.match(STT_MODEL_URL));
    return Boolean(match);
  } catch {
    return false;
  }
}

export async function fetchOfflineSttStatus(): Promise<OfflineSttStatus> {
  const [cachedInBrowser, bundledAvailable] = await Promise.all([
    isSttModelCachedInBrowser(),
    isBundledSttModelAvailable(),
  ]);
  if (bundledAvailable) {
    lastKnownLocalUrl = BUNDLED_STT_MODEL_URL;
    return {
      installed: true,
      downloading: false,
      extracting: false,
      downloadedBytes: STT_MODEL_FALLBACK_BYTES,
      totalBytes: STT_MODEL_FALLBACK_BYTES,
      model: 'vosk-model-small-ru-0.22',
      cachedInBrowser,
    };
  }
  try {
    const response = await fetch('/api/manga-ai/stt/status');
    if (!response.ok) {
      throw new Error('Сервер офлайн-распознавания речи недоступен.');
    }
    const data = (await response.json()) as OfflineSttStatus;
    if (data.installed) {
      lastKnownLocalUrl = STT_MODEL_URL;
    }
    return { ...data, cachedInBrowser };
  } catch (error) {
    if (cachedInBrowser) {
      return {
        installed: true,
        downloading: false,
        extracting: false,
        downloadedBytes: STT_MODEL_FALLBACK_BYTES,
        totalBytes: STT_MODEL_FALLBACK_BYTES,
        model: 'vosk-model-small-ru-0.22',
        cachedInBrowser: true,
      };
    }
    throw error;
  }
}

export async function requestInstallOfflineSttModel(): Promise<string> {
  const response = await fetch('/api/manga-ai/stt/install', { method: 'POST' });
  const data = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!response.ok) {
    throw new Error(data.error || 'Не удалось запустить загрузку офлайн-модели речи.');
  }
  return data.message || 'Загрузка офлайн-модели речи началась.';
}

/**
 * Returns a stable relative local URL whenever possible so vosk-browser:
 * 1) streams the archive directly inside its Web Worker (no 44 MB main-thread copy / cache.put stall),
 * 2) gets a deterministic IDBFS path (`/vosk/_models_...`) instead of leaking random `blob:` UUID folders.
 * Falls back to Cache API blob URL only when neither local HTTP endpoint is available.
 */
async function resolveLocalModelSource(
  onStatus?: (message: string) => void
): Promise<{ url: string; isObjectUrl: boolean }> {
  if (lastKnownLocalUrl) {
    return { url: lastKnownLocalUrl, isObjectUrl: false };
  }

  if (await isBundledSttModelAvailable()) {
    lastKnownLocalUrl = BUNDLED_STT_MODEL_URL;
    return { url: BUNDLED_STT_MODEL_URL, isObjectUrl: false };
  }

  try {
    const statusResp = await fetch('/api/manga-ai/stt/status');
    if (statusResp.ok) {
      const data = (await statusResp.json()) as OfflineSttStatus;
      if (data.installed) {
        lastKnownLocalUrl = STT_MODEL_URL;
        return { url: STT_MODEL_URL, isObjectUrl: false };
      }
    }
  } catch {
    // Fallback to browser cache below
  }

  if (cachedObjectUrl) {
    return { url: cachedObjectUrl, isObjectUrl: true };
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(STT_CACHE_NAME);
      const cachedResponse =
        (await cache.match(BUNDLED_STT_MODEL_URL)) || (await cache.match(STT_MODEL_URL));
      if (cachedResponse && cachedResponse.ok) {
        onStatus?.('Загрузка встроенной офлайн-модели речи из кэша…');
        const blob = await cachedResponse.blob();
        if (blob.size > 5 * 1024 * 1024) {
          cachedObjectUrl = URL.createObjectURL(blob);
          return { url: cachedObjectUrl, isObjectUrl: true };
        }
      }
    } catch {
      // Cache API недоступен
    }
  }

  throw new Error('Офлайн-модель речи ещё не установлена.');
}

/**
 * Instantiates Vosk.Model directly so worker 'error' events reject cleanly
 * (vosk-browser's createModel helper only listens to 'load' and hangs forever on error).
 */
async function createVoskModelSafely(sourceUrl: string): Promise<Model> {
  const Vosk = await import('vosk-browser');
  return new Promise<Model>((resolve, reject) => {
    let settled = false;
    let model: Model | null = null;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        model?.terminate();
      } catch {
        // ignore
      }
      reject(new Error('Превышено время запуска офлайн-модели речи. Попробуйте снова.'));
    }, MODEL_LOAD_TIMEOUT_MS);

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      fn();
    };

    try {
      model = new Vosk.Model(sourceUrl, -2);
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(String(error))));
      return;
    }

    model.on('load', (message) => {
      if (message.event === 'load' && message.result && model) {
        const readyModel = model;
        finish(() => resolve(readyModel));
      } else {
        try {
          model?.terminate();
        } catch {
          // ignore
        }
        finish(() => reject(new Error('Не удалось загрузить офлайн-модель речи (Vosk RU).')));
      }
    });

    model.on('error', (message) => {
      const detail = message.event === 'error' ? message.error : 'Неизвестная ошибка Vosk.';
      try {
        model?.terminate();
      } catch {
        // ignore
      }
      finish(() => reject(new Error(`Ошибка инициализации офлайн-модели речи: ${detail}`)));
    });
  });
}

export async function loadOfflineSttModel(onStatus?: (message: string) => void): Promise<Model> {
  if (cachedModel && cachedModel.ready) {
    setModelState('ready');
    return cachedModel;
  }
  if (!modelLoadPromise) {
    setModelState('loading');
    modelLoadPromise = (async () => {
      const { url, isObjectUrl } = await resolveLocalModelSource(onStatus);
      onStatus?.('Инициализация офлайн-распознавания речи (Vosk RU)…');
      try {
        const model = await createVoskModelSafely(url);
        cachedModel = model;
        setModelState('ready');
        return model;
      } catch (error) {
        if (isObjectUrl && cachedObjectUrl) {
          URL.revokeObjectURL(cachedObjectUrl);
          cachedObjectUrl = null;
        }
        // Reset cached URL so a retry re-checks both bundled and server paths
        if (!isObjectUrl) {
          lastKnownLocalUrl = null;
        }
        setModelState('error');
        throw error;
      }
    })().finally(() => {
      modelLoadPromise = null;
    });
  }
  return modelLoadPromise;
}

/**
 * Silent background warm-up inside Vosk's Web Worker so clicking the microphone
 * starts dictation instantaneously when the local model is already present.
 */
export async function preloadOfflineSttModel(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (cachedModel && cachedModel.ready) {
    setModelState('ready');
    return true;
  }
  if (modelLoadPromise) {
    try {
      await modelLoadPromise;
      return true;
    } catch {
      return false;
    }
  }
  try {
    const status = await fetchOfflineSttStatus();
    if (!status.installed && !status.cachedInBrowser) return false;
    await loadOfflineSttModel();
    return true;
  } catch {
    return false;
  }
}

export function isOfflineSttModelLoaded(): boolean {
  return Boolean(cachedModel && cachedModel.ready);
}

export interface OfflineDictationSession {
  stop: () => Promise<void>;
}

export async function startOfflineDictation(params: {
  initialText: string;
  onTextChange: (fullText: string) => void;
  onStatus?: (message: string) => void;
  onError?: (message: string) => void;
  signal?: AbortSignal;
}): Promise<OfflineDictationSession> {
  const { initialText, onTextChange, onStatus, onError, signal } = params;

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw new Error('Браузер не предоставляет доступ к микрофону. Откройте приложение по HTTPS или localhost.');
  }

  const checkAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Подготовка микрофона отменена.', 'AbortError');
    }
  };

  checkAborted();

  // Start microphone access immediately in parallel with model warm-up (if still loading).
  // When the model is already preloaded in the Web Worker, this path starts instantaneously.
  const modelReady = isOfflineSttModelLoaded();
  onStatus?.(
    modelReady
      ? 'Подключение микрофона…'
      : 'Подготовка микрофона и офлайн-модели речи (Vosk RU)…'
  );

  const micPromise = navigator.mediaDevices.getUserMedia({
    video: false,
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

  const modelPromise = loadOfflineSttModel(modelReady ? undefined : onStatus);

  let mediaStream: MediaStream | null = null;
  let model: Model;
  try {
    const [resolvedStream, resolvedModel] = await Promise.all([micPromise, modelPromise]);
    mediaStream = resolvedStream;
    model = resolvedModel;
  } catch (error) {
    // Ensure microphone hardware is released if either step failed or was aborted
    void micPromise
      .then((stream) => stream.getTracks().forEach((track) => track.stop()))
      .catch(() => {});
    throw error;
  }

  if (signal?.aborted) {
    mediaStream.getTracks().forEach((track) => track.stop());
    throw new DOMException('Подготовка микрофона отменена.', 'AbortError');
  }

  let audioContext: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let processorNode: ScriptProcessorNode | null = null;
  let silentGainNode: GainNode | null = null;
  let recognizer: KaldiRecognizer | null = null;
  let finalizedText = '';
  let partialText = '';
  let stopped = false;

  const emitText = () => {
    onTextChange(combineDictationText(initialText, finalizedText, partialText));
  };

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioContext = new AudioCtx();
    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    const sampleRate = audioContext.sampleRate || 16000;
    recognizer = new model.KaldiRecognizer(sampleRate);
    recognizer.setWords(false);

    recognizer.on('result', (message) => {
      if (message.event !== 'result') return;
      const chunk = (message.result?.text || '').trim();
      if (chunk) {
        finalizedText = finalizedText ? `${finalizedText} ${chunk}` : chunk;
      }
      partialText = '';
      emitText();
    });

    recognizer.on('partialresult', (message) => {
      if (message.event !== 'partialresult') return;
      partialText = (message.result?.partial || '').trim();
      emitText();
    });

    recognizer.on('error', (message) => {
      if (message.event !== 'error') return;
      onError?.(`Ошибка распознавания речи: ${message.error}`);
    });

    sourceNode = audioContext.createMediaStreamSource(mediaStream);
    processorNode = audioContext.createScriptProcessor(4096, 1, 1);
    silentGainNode = audioContext.createGain();
    silentGainNode.gain.value = 0;

    processorNode.onaudioprocess = (event) => {
      if (stopped || !recognizer) return;
      try {
        recognizer.acceptWaveform(event.inputBuffer);
      } catch (err) {
        onError?.(err instanceof Error ? err.message : 'Ошибка обработки звука.');
      }
    };

    sourceNode.connect(processorNode);
    processorNode.connect(silentGainNode);
    silentGainNode.connect(audioContext.destination);

    onStatus?.('Идёт офлайн-диктовка (русский язык)… Нажмите микрофон, чтобы остановить.');
  } catch (error) {
    mediaStream.getTracks().forEach((track) => track.stop());
    if (processorNode) processorNode.disconnect();
    if (sourceNode) sourceNode.disconnect();
    if (silentGainNode) silentGainNode.disconnect();
    if (audioContext) void audioContext.close().catch(() => {});
    if (recognizer) {
      try { recognizer.remove(); } catch { /* ignore */ }
    }
    throw error;
  }

  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      try {
        if (processorNode) {
          processorNode.onaudioprocess = null;
          processorNode.disconnect();
        }
        if (sourceNode) sourceNode.disconnect();
        if (silentGainNode) silentGainNode.disconnect();
        mediaStream.getTracks().forEach((track) => track.stop());
        if (recognizer) {
          try {
            recognizer.retrieveFinalResult();
          } catch {
            // ignore
          }
          await new Promise((resolve) => window.setTimeout(resolve, 260));
          try {
            recognizer.remove();
          } catch {
            // ignore
          }
          recognizer = null;
        }
        if (audioContext) {
          await audioContext.close().catch(() => {});
          audioContext = null;
        }
      } catch {
        // ignore cleanup errors
      }
    },
  };
}
