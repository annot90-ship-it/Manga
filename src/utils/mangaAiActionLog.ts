export type MangaAiActionStatus = 'confirmed' | 'rejected' | 'undone' | 'redone';
export interface MangaAiActionLogEntry {
  id: string; timestamp: number; actionType: string; status: MangaAiActionStatus; summary: string;
  seriesId?: string; pageId?: string;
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
