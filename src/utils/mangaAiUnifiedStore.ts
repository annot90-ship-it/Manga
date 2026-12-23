export interface MangaAiUnifiedStore {
  version: 1;
  updatedAt: number;
  data: Record<string, unknown>;
  recovery?: Record<string, string>;
}

export const MANGA_AI_UNIFIED_STORE_KEY = 'manga-ai-unified-data-v1';

const LEGACY_KEYS = [
  'manga-ai-manual-annotations-v1',
  'manga-ai-structured-memory-v1',
  'mangareader_ocr_corrections_v1',
  'manga-ai-chat-v1',
  'manga-ai-memory-v1',
  'manga-ai-agent-settings-v1',
  'manga-ai-auto-speak-v1',
  'manga-ai-action-log-v1',
  'manga-ai-ocr-undo-v1',
  'manga-ai-ocr-redo-v1',
] as const;

function emptyStore(): MangaAiUnifiedStore {
  return { version: 1, updatedAt: Date.now(), data: {} };
}

function parseStore(raw: string | null): MangaAiUnifiedStore {
  if (!raw) return emptyStore();
  try {
    const parsed = JSON.parse(raw) as Partial<MangaAiUnifiedStore>;
    if (parsed && parsed.version === 1 && parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)) {
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        data: { ...parsed.data },
        ...(parsed.recovery && typeof parsed.recovery === 'object' ? { recovery: { ...parsed.recovery } } : {}),
      };
    }
    return { ...emptyStore(), recovery: { 'unrecognized-unified-store': raw } };
  } catch {
    return { ...emptyStore(), recovery: { 'corrupt-unified-store': raw } };
  }
}

/**
 * Reads the one canonical data document. Legacy keys are copied into it before
 * they are removed; a failed write leaves every legacy key untouched.
 */
function loadStore(): MangaAiUnifiedStore {
  if (typeof window === 'undefined') return emptyStore();
  const storage = window.localStorage;
  const rawStore = storage.getItem(MANGA_AI_UNIFIED_STORE_KEY);
  const store = parseStore(rawStore);
  let hasLegacy = false;
  let changed = false;

  for (const key of LEGACY_KEYS) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    hasLegacy = true;
    if (!Object.prototype.hasOwnProperty.call(store.data, key)) {
      try {
        store.data[key] = JSON.parse(raw) as unknown;
      } catch {
        store.data[key] = raw;
      }
      changed = true;
    }
  }

  if (hasLegacy || changed || !rawStore && Object.keys(store.recovery || {}).length > 0) {
    store.updatedAt = Date.now();
    try {
      storage.setItem(MANGA_AI_UNIFIED_STORE_KEY, JSON.stringify(store));
      for (const key of LEGACY_KEYS) storage.removeItem(key);
    } catch {
      // Keep the old keys until the canonical document is safely persisted.
    }
  }
  return store;
}

export function readMangaAiData<T>(key: string, fallback: T): T {
  const store = loadStore();
  if (Object.prototype.hasOwnProperty.call(store.data, key)) return store.data[key] as T;
  return fallback;
}

export function writeMangaAiData<T>(key: string, value: T): boolean {
  if (typeof window === 'undefined') return false;
  const store = loadStore();
  store.data[key] = value;
  store.updatedAt = Date.now();
  try {
    window.localStorage.setItem(MANGA_AI_UNIFIED_STORE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function removeMangaAiData(key: string): boolean {
  if (typeof window === 'undefined') return false;
  const store = loadStore();
  if (!Object.prototype.hasOwnProperty.call(store.data, key)) return true;
  delete store.data[key];
  store.updatedAt = Date.now();
  try {
    window.localStorage.setItem(MANGA_AI_UNIFIED_STORE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function readAllMangaAiData(): MangaAiUnifiedStore {
  return loadStore();
}
