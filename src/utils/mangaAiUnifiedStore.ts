export interface MangaAiUnifiedStore {
  version: 1;
  updatedAt: number;
  data: Record<string, unknown>;
  recovery?: Record<string, string>;
}

export const MANGA_AI_UNIFIED_STORE_KEY = 'manga-ai-unified-data-v1';
export const MANGA_AI_UNIFIED_DB_NAME = 'manga-ai-unified-db-v1';
const MANGA_AI_UNIFIED_DB_STORE = 'documents';
const MANGA_AI_UNIFIED_DB_KEY = 'root';
let unifiedDb: IDBDatabase | null = null;
let unifiedDbPromise: Promise<IDBDatabase | null> | null = null;
let cachedStore: MangaAiUnifiedStore | null = null;
let persistQueue: Promise<boolean> = Promise.resolve(true);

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
function openUnifiedDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  if (unifiedDb) return Promise.resolve(unifiedDb);
  if (unifiedDbPromise) return unifiedDbPromise;
  unifiedDbPromise = new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(MANGA_AI_UNIFIED_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(MANGA_AI_UNIFIED_DB_STORE)) db.createObjectStore(MANGA_AI_UNIFIED_DB_STORE);
      };
      request.onsuccess = () => {
        unifiedDb = request.result;
        unifiedDb.onversionchange = () => { unifiedDb?.close(); unifiedDb = null; unifiedDbPromise = null; };
        resolve(unifiedDb);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return unifiedDbPromise;
}

function readUnifiedDbStore(db: IDBDatabase): Promise<MangaAiUnifiedStore | null> {
  return new Promise((resolve) => {
    try {
      const request = db.transaction(MANGA_AI_UNIFIED_DB_STORE, 'readonly').objectStore(MANGA_AI_UNIFIED_DB_STORE).get(MANGA_AI_UNIFIED_DB_KEY);
      request.onsuccess = () => {
        const value = request.result;
        if (!value) return resolve(null);
        try { resolve(parseStore(typeof value === 'string' ? value : JSON.stringify(value))); }
        catch { resolve(null); }
      };
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

function writeUnifiedDbStore(db: IDBDatabase, store: MangaAiUnifiedStore): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MANGA_AI_UNIFIED_DB_STORE, 'readwrite');
      tx.objectStore(MANGA_AI_UNIFIED_DB_STORE).put(store, MANGA_AI_UNIFIED_DB_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch { resolve(false); }
  });
}

function readLegacyLocalStore(): MangaAiUnifiedStore {
  if (typeof window === 'undefined') return emptyStore();
  const storage = window.localStorage;
  const store = parseStore(storage.getItem(MANGA_AI_UNIFIED_STORE_KEY));
  for (const key of LEGACY_KEYS) {
    const raw = storage.getItem(key);
    if (raw === null || Object.prototype.hasOwnProperty.call(store.data, key)) continue;
    try { store.data[key] = JSON.parse(raw) as unknown; }
    catch { store.data[key] = raw; }
  }
  return store;
}

export async function initializeMangaAiUnifiedStore(): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  const db = await openUnifiedDb();
  if (!db) { cachedStore = null; loadStore(); return true; }
  const persisted = await readUnifiedDbStore(db);
  const legacy = readLegacyLocalStore();
  const store = persisted || legacy;
  if (persisted) {
    for (const [key, value] of Object.entries(legacy.data)) {
      store.data[key] = Object.prototype.hasOwnProperty.call(store.data, key)
        ? mergeDataSlot(key, store.data[key], value)
        : value;
    }
    store.updatedAt = Math.max(store.updatedAt, legacy.updatedAt);
  }
  const saved = await writeUnifiedDbStore(db, store);
  cachedStore = store;
  if (!saved) return false;
  try {
    window.localStorage.removeItem(MANGA_AI_UNIFIED_STORE_KEY);
    for (const key of LEGACY_KEYS) window.localStorage.removeItem(key);
  } catch { /* Keep legacy data if cleanup is blocked. */ }
  return true;
}

function loadStore(): MangaAiUnifiedStore {
  if (unifiedDb && cachedStore) return cachedStore;
  if (typeof window === 'undefined') return emptyStore();
  const storage = window.localStorage;
  const store = readLegacyLocalStore();
  const hasLegacy = LEGACY_KEYS.some((key) => storage.getItem(key) !== null);
  const rawStore = storage.getItem(MANGA_AI_UNIFIED_STORE_KEY);
  if (hasLegacy || !rawStore) {
    store.updatedAt = Date.now();
    try {
      storage.setItem(MANGA_AI_UNIFIED_STORE_KEY, JSON.stringify(store));
      for (const key of LEGACY_KEYS) storage.removeItem(key);
    } catch { /* Keep legacy keys until the canonical document is persisted. */ }
  }
  return store;
}

function queueUnifiedStoreWrite(store: MangaAiUnifiedStore): boolean {
  if (typeof window === 'undefined') return false;
  const snapshot: MangaAiUnifiedStore = {
    version: 1, updatedAt: store.updatedAt, data: { ...store.data },
    ...(store.recovery ? { recovery: { ...store.recovery } } : {}),
  };
  if (unifiedDb) {
    persistQueue = persistQueue.then(() => writeUnifiedDbStore(unifiedDb!, snapshot)).catch(() => false);
    return true;
  }
  try { window.localStorage.setItem(MANGA_AI_UNIFIED_STORE_KEY, JSON.stringify(snapshot)); return true; }
  catch { return false; }
}

export async function flushMangaAiUnifiedStore(): Promise<boolean> {
  return await persistQueue;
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
    return queueUnifiedStoreWrite(store);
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
    return queueUnifiedStoreWrite(store);
  } catch {
    return false;
  }
}


function mergeArrayRecords(current: unknown[], incoming: unknown[], identity: 'id' | 'text' | 'from' | 'name' = 'id'): unknown[] {
  const merged = new Map<string, unknown>();
  const keyOf = (item: unknown, index: number, prefix: string) => {
    const value = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    if (identity === 'text' && typeof value.text === 'string') return value.text.trim().toLowerCase();
    if (identity === 'from' && typeof value.from === 'string') return value.from.trim().toLowerCase();
    if (identity === 'name' && typeof value.name === 'string') return value.name.trim().toLowerCase();
    if (typeof value.id === 'string') return value.id;
    if (typeof value.text === 'string') return value.text.trim().toLowerCase();
    if (typeof value.seriesId === 'string' && typeof value.pageId === 'string') return value.seriesId + '/' + value.pageId;
    return JSON.stringify(item) || prefix + index;
  };
  current.forEach((item, index) => merged.set(keyOf(item, index, 'legacy-'), item));
  incoming.forEach((item, index) => merged.set(keyOf(item, index, 'incoming-'), item));
  return [...merged.values()];
}

function mergeDataSlot(key: string, current: unknown, incoming: unknown): unknown {
  if (Array.isArray(current) && Array.isArray(incoming)) {
    return mergeArrayRecords(current, incoming, key === 'manga-ai-memory-v1' ? 'text' : 'id');
  }
  if (!current || typeof current !== 'object' || !incoming || typeof incoming !== 'object' ||
      Array.isArray(current) || Array.isArray(incoming)) return incoming;
  const base = current as Record<string, unknown>;
  const next = incoming as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...base, ...next };
  if (key === 'mangareader_ocr_corrections_v1') {
    for (const field of ['textRules', 'missedBubbles', 'frameTemplates', 'ignoredRegions']) {
      if (Array.isArray(base[field]) && Array.isArray(next[field])) {
        merged[field] = mergeArrayRecords(base[field] as unknown[], next[field] as unknown[], field === 'textRules' ? 'from' : 'id');
      }
    }
    if (base.pageSnapshots && typeof base.pageSnapshots === 'object' &&
        next.pageSnapshots && typeof next.pageSnapshots === 'object') {
      merged.pageSnapshots = { ...(base.pageSnapshots as Record<string, unknown>), ...(next.pageSnapshots as Record<string, unknown>) };
    }
  } else if (key === 'manga-ai-structured-memory-v1') {
    for (const field of ['characters', 'dialogues', 'confirmedExamples']) {
      if (Array.isArray(base[field]) && Array.isArray(next[field])) {
        merged[field] = mergeArrayRecords(base[field] as unknown[], next[field] as unknown[]);
      }
    }
    if (Array.isArray(base.characters) && Array.isArray(next.characters)) {
      const characters = new Map<string, unknown>();
      for (const item of [...base.characters, ...next.characters]) {
        const value = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        const key = typeof value.name === 'string' ? value.name.trim().toLowerCase() : String(value.id || JSON.stringify(item));
        characters.set(key, item);
      }
      merged.characters = [...characters.values()];
    }
  }
  return merged;
}

export function writeMangaAiDataBatch(values: Record<string, unknown>, mode: 'merge' | 'replace' = 'merge'): boolean {
  if (typeof window === 'undefined') return false;
  const store = loadStore();
  const data = mode === 'replace' ? {} : { ...store.data };
  for (const [key, value] of Object.entries(values)) {
    data[key] = mode === 'replace' ? value : mergeDataSlot(key, data[key], value);
  }
  store.data = data;
  store.updatedAt = Date.now();
  try {
    if (!queueUnifiedStoreWrite(store)) return false;
    if (typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event('manga-ai-unified-store-imported'));
    }
    return true;
  } catch {
    return false;
  }
}

export function readAllMangaAiData(): MangaAiUnifiedStore {
  return loadStore();
}
