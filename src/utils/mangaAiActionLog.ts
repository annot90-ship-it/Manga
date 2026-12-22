export type MangaAiActionStatus = 'confirmed' | 'rejected' | 'undone' | 'redone';
export type MangaAiUndoData =
  | { kind: 'memory_note_add'; item: { id: string; text: string; createdAt: number } }
  | { kind: 'character_add'; item: { id: string; name: string; aliases: string[]; description: string; createdAt: number; updatedAt: number; confirmed: boolean } }
  | { kind: 'dialogue_add'; item: { id: string; seriesId: string; pageId: string; pageTitle: string; text: string; speakerId: string | null; confirmed: boolean; createdAt: number } }
  | { kind: 'settings_change'; before: { temperature: number; maxTokens: number; maxToolCalls: number; memoryItems: number }; after: { temperature: number; maxTokens: number; maxToolCalls: number; memoryItems: number } };
export interface MangaAiActionLogEntry {
  id: string; timestamp: number; actionType: string; status: MangaAiActionStatus; summary: string;
  seriesId?: string; pageId?: string; undoData?: MangaAiUndoData; undoOf?: string;
}
const STORAGE_KEY = 'manga-ai-action-log-v1';
export function normalizeMangaAiActionLog(value: unknown): MangaAiActionLogEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is MangaAiActionLogEntry =>
    !!item && typeof item === 'object' && typeof item.id === 'string' &&
    typeof item.timestamp === 'number' && typeof item.actionType === 'string' &&
    ['confirmed', 'rejected', 'undone', 'redone'].includes(String(item.status)) &&
    typeof item.summary === 'string'
  ).slice(-500).map((item) => ({
    id: item.id.slice(0, 120), timestamp: item.timestamp, actionType: item.actionType.slice(0, 120),
    status: item.status, summary: item.summary.slice(0, 500),
    ...(isMangaAiUndoData(item.undoData) ? { undoData: item.undoData } : {}),
    ...(typeof item.undoOf === 'string' ? { undoOf: item.undoOf.slice(0, 120) } : {}),
    ...(typeof item.seriesId === 'string' ? { seriesId: item.seriesId.slice(0, 120) } : {}),
    ...(typeof item.pageId === 'string' ? { pageId: item.pageId.slice(0, 120) } : {}),
  }));
}
export function appendMangaAiActionLog(current: unknown, entry: MangaAiActionLogEntry): MangaAiActionLogEntry[] {
  const normalized = normalizeMangaAiActionLog(current);
  if (normalized.some((item) => item.id === entry.id)) return normalized;
  return [...normalized, ...normalizeMangaAiActionLog([entry])].slice(-500);
}
export function mergeMangaAiActionLog(current: unknown, incoming: unknown): MangaAiActionLogEntry[] {
  const merged = new Map<string, MangaAiActionLogEntry>();
  for (const item of normalizeMangaAiActionLog(current)) merged.set(item.id, item);
  for (const item of normalizeMangaAiActionLog(incoming)) merged.set(item.id, item);
  return [...merged.values()].sort((a, b) => a.timestamp - b.timestamp).slice(-500);
}
export function loadMangaAiActionLog(): MangaAiActionLogEntry[] {
  if (typeof window === 'undefined') return [];
  try { return normalizeMangaAiActionLog(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]')); } catch { return []; }
}
export function saveMangaAiActionLog(value: unknown): MangaAiActionLogEntry[] {
  const next = normalizeMangaAiActionLog(value);
  if (typeof window !== 'undefined') { try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* storage quota */ } }
  return next;
}

export function isMangaAiUndoData(value: unknown): value is MangaAiUndoData {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  if (data.kind === 'memory_note_add') {
    const item = data.item as Record<string, unknown> | undefined;
    return !!item && typeof item.id === 'string' && typeof item.text === 'string' && typeof item.createdAt === 'number';
  }
  if (data.kind === 'character_add') {
    const item = data.item as Record<string, unknown> | undefined;
    return !!item && typeof item.id === 'string' && typeof item.name === 'string' &&
      Array.isArray(item.aliases) && typeof item.description === 'string' &&
      typeof item.createdAt === 'number' && typeof item.updatedAt === 'number' && typeof item.confirmed === 'boolean';
  }
  if (data.kind === 'dialogue_add') {
    const item = data.item as Record<string, unknown> | undefined;
    return !!item && typeof item.id === 'string' && typeof item.seriesId === 'string' &&
      typeof item.pageId === 'string' && typeof item.pageTitle === 'string' && typeof item.text === 'string' &&
      (item.speakerId === null || typeof item.speakerId === 'string') && typeof item.confirmed === 'boolean' && typeof item.createdAt === 'number';
  }
  if (data.kind === 'settings_change') {
    const valid = (candidate: unknown) => {
      if (!candidate || typeof candidate !== 'object') return false;
      const settings = candidate as Record<string, unknown>;
      return typeof settings.temperature === 'number' && typeof settings.maxTokens === 'number' &&
        typeof settings.maxToolCalls === 'number' && typeof settings.memoryItems === 'number';
    };
    return valid(data.before) && valid(data.after);
  }
  return false;
}
