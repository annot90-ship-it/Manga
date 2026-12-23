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

const STT_CACHE_NAME = 'mangareader-offline-stt-v1';
const BUNDLED_STT_MODEL_URL = '/models/vosk-model-small-ru-0.22.tar.gz';
const STT_MODEL_URL = '/api/manga-ai/stt/model';
export const STT_MODEL_FALLBACK_BYTES = 46_105_474;

let cachedModel: Model | null = null;
let modelLoadPromise: Promise<Model> | null = null;
let cachedObjectUrl: string | null = null;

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

async function resolveLocalModelSource(onStatus?: (message: string) => void): Promise<string> {
  if (cachedObjectUrl) return cachedObjectUrl;

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(STT_CACHE_NAME);
      const cachedResponse = (await cache.match(BUNDLED_STT_MODEL_URL)) || (await cache.match(STT_MODEL_URL));
      if (cachedResponse && cachedResponse.ok) {
        onStatus?.('Загрузка встроенной офлайн-модели речи из кэша…');
        const blob = await cachedResponse.blob();
        if (blob.size > 5 * 1024 * 1024) {
          cachedObjectUrl = URL.createObjectURL(blob);
          return cachedObjectUrl;
        }
      }
    } catch {
      // Cache API недоступен или переполнен — читаем встроенный файл программы
    }
  }

  onStatus?.('Загрузка встроенной офлайн-модели речи…');
  let blob: Blob | null = null;
  let usedUrl = BUNDLED_STT_MODEL_URL;

  const isGzipBlob = async (candidate: Blob): Promise<boolean> => {
    if (candidate.size < 5 * 1024 * 1024) return false;
    const head = new Uint8Array(await candidate.slice(0, 2).arrayBuffer());
    return head[0] === 0x1f && head[1] === 0x8b;
  };

  for (const candidateUrl of [BUNDLED_STT_MODEL_URL, STT_MODEL_URL]) {
    try {
      const response = await fetch(candidateUrl);
      if (!response.ok) continue;
      const ct = (response.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) continue;
      const nextBlob = await response.blob();
      if (await isGzipBlob(nextBlob)) {
        blob = nextBlob;
        usedUrl = candidateUrl;
        break;
      }
    } catch {
      // пробуем резервный локальный URL
    }
  }

  if (!blob) {
    throw new Error('Офлайн-модель речи ещё не установлена.');
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(STT_CACHE_NAME);
      await cache.put(
        usedUrl,
        new Response(blob, {
          headers: { 'Content-Type': 'application/gzip' },
        })
      );
    } catch {
      // Игнорируем ошибку квоты Cache API — модель всё равно работает из встроенного файла
    }
  }

  cachedObjectUrl = URL.createObjectURL(blob);
  return cachedObjectUrl;
}

export async function loadOfflineSttModel(onStatus?: (message: string) => void): Promise<Model> {
  if (cachedModel && cachedModel.ready) return cachedModel;
  if (!modelLoadPromise) {
    modelLoadPromise = (async () => {
      const sourceUrl = await resolveLocalModelSource(onStatus);
      onStatus?.('Инициализация офлайн-распознавания речи (Vosk RU)…');
      const Vosk = await import('vosk-browser');
      const model = await Vosk.createModel(sourceUrl, -2);
      cachedModel = model;
      return model;
    })().catch((error) => {
      if (cachedObjectUrl) {
        URL.revokeObjectURL(cachedObjectUrl);
        cachedObjectUrl = null;
      }
      throw error;
    }).finally(() => {
      modelLoadPromise = null;
    });
  }
  return modelLoadPromise;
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
}): Promise<OfflineDictationSession> {
  const { initialText, onTextChange, onStatus, onError } = params;

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw new Error('Браузер не предоставляет доступ к микрофону. Откройте приложение по HTTPS или localhost.');
  }

  const model = await loadOfflineSttModel(onStatus);
  onStatus?.('Запрос доступа к микрофону…');

  const mediaStream = await navigator.mediaDevices.getUserMedia({
    video: false,
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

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
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
