export interface MangaAiArchiveIntegrity {
  algorithm: 'SHA-256';
  checksum: string;
}
export interface MangaAiArchive<T extends Record<string, unknown> = Record<string, unknown>> extends Record<string, unknown> {
  format: string;
  version: number;
  integrity?: MangaAiArchiveIntegrity;
  payload?: T;
}

async function sha256(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createMangaAiArchive<T extends Record<string, unknown>>(payload: T): Promise<T & { integrity: MangaAiArchiveIntegrity }> {
  const serialized = JSON.stringify(payload);
  const checksum = await sha256(serialized);
  return { ...payload, integrity: { algorithm: 'SHA-256', checksum } };
}

export interface MangaAiConversationEntry {
  id?: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt?: number;
}

export function mergeMangaAiConversation<T extends MangaAiConversationEntry>(
  current: T[],
  incoming: T[],
  limit = 80,
): T[] {
  const merged = new Map<string, T>();
  const identity = (item: T) => item.id ? 'id:' + item.id : 'legacy:' + item.role + ':' + (item.createdAt ?? 0) + ':' + item.text;
  for (const item of current) merged.set(identity(item), item);
  for (const item of incoming) {
    const key = identity(item);
    if (!merged.has(key)) merged.set(key, item);
  }
  return [...merged.values()].slice(-Math.max(0, limit));
}

export async function verifyMangaAiArchive(value: unknown): Promise<boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const archive = value as Record<string, unknown>;
  if (archive.format !== 'manga-ai-memory') return false;
  if (archive.version === 1) return true;
  if (archive.version !== 2 || !archive.integrity || typeof archive.integrity !== 'object') return false;
  const integrity = archive.integrity as Record<string, unknown>;
  if (integrity.algorithm !== 'SHA-256' || typeof integrity.checksum !== 'string') return false;
  const { integrity: _integrity, ...payload } = archive;
  return await sha256(JSON.stringify(payload)) === integrity.checksum;
}


export function validateMangaAiArchivePayload(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const archive = value as Record<string, unknown>;
  if (archive.format !== 'manga-ai-memory' || ![1, 2].includes(archive.version as number)) return false;
  if (!Array.isArray(archive.memory) || !Array.isArray(archive.conversation)) return false;
  if (archive.version === 1) return true;
  if (archive.structuredMemory !== undefined) {
    if (!archive.structuredMemory || typeof archive.structuredMemory !== 'object') return false;
    const memory = archive.structuredMemory as Record<string, unknown>;
    if (!Array.isArray(memory.characters) || !Array.isArray(memory.dialogues) || !Array.isArray(memory.confirmedExamples)) return false;
  }
  if (archive.ocrCorrections !== undefined) {
    if (!archive.ocrCorrections || typeof archive.ocrCorrections !== 'object') return false;
    const corrections = archive.ocrCorrections as Record<string, unknown>;
    if (!Array.isArray(corrections.textRules) || !Array.isArray(corrections.missedBubbles) ||
        !Array.isArray(corrections.frameTemplates) || !Array.isArray(corrections.ignoredRegions) ||
        !corrections.pageSnapshots || typeof corrections.pageSnapshots !== 'object') return false;
  }
  if (archive.manualAnnotations !== undefined) {
    if (!Array.isArray(archive.manualAnnotations)) return false;
    const kinds = new Set(['speech_bubble', 'spiky_bubble', 'narrator_panel', 'system_panel', 'free_text', 'text_glyphs', 'face', 'ignore_region', 'unknown']);
    for (const item of archive.manualAnnotations) {
      if (!item || typeof item !== 'object') return false;
      const annotation = item as Record<string, unknown>;
      if (typeof annotation.id !== 'string' || typeof annotation.pageId !== 'string' ||
          typeof annotation.seriesId !== 'string' || !kinds.has(String(annotation.kind)) ||
          !Array.isArray(annotation.polygon) || annotation.polygon.length < 3) return false;
      for (const point of annotation.polygon) {
        if (!Array.isArray(point) || point.length !== 2 ||
            typeof point[0] !== 'number' || typeof point[1] !== 'number' ||
            !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
            point[0] < 0 || point[0] > 1 || point[1] < 0 || point[1] > 1) return false;
      }
      if (typeof annotation.text !== 'string') return false;
    }
  }
  if (archive.actionLog !== undefined) {
    if (!Array.isArray(archive.actionLog) || archive.actionLog.length > 500) return false;
    for (const item of archive.actionLog) {
      if (!item || typeof item !== 'object') return false;
      const entry = item as Record<string, unknown>;
      if (typeof entry.id !== 'string' || typeof entry.timestamp !== 'number' ||
          typeof entry.actionType !== 'string' || typeof entry.summary !== 'string' ||
          !['confirmed', 'rejected', 'undone', 'redone'].includes(String(entry.status))) return false;
      if (entry.undoData !== undefined) {
        const data = entry.undoData as Record<string, unknown>;
        if (!data || !['memory_note_add', 'character_add', 'dialogue_add', 'settings_change'].includes(String(data.kind))) return false;
        if (!data.item && data.kind !== 'settings_change') return false;
        if (data.kind === 'settings_change' && (!data.before || !data.after || typeof data.before !== 'object' || typeof data.after !== 'object')) return false;
      }
      if (entry.undoOf !== undefined && typeof entry.undoOf !== 'string') return false;
    }
  }
  for (const key of ['ocrUndoHistory', 'ocrRedoHistory']) {
    if (archive[key] !== undefined) {
      if (!Array.isArray(archive[key]) || archive[key].length > 10) return false;
      for (const item of archive[key] as unknown[]) {
        if (!item || typeof item !== 'object') return false;
        const snapshot = item as Record<string, unknown>;
        if (typeof snapshot.seriesId !== 'string' || typeof snapshot.pageId !== 'string' || !Array.isArray(snapshot.bubbles)) return false;
      }
    }
  }
  if (archive.agentSettings !== undefined) {
    if (!archive.agentSettings || typeof archive.agentSettings !== 'object') return false;
    const settings = archive.agentSettings as Record<string, unknown>;
    for (const key of ['temperature', 'maxTokens', 'maxToolCalls', 'memoryItems']) {
      if (settings[key] !== undefined && typeof settings[key] !== 'number') return false;
    }
  }
  return true;
}
