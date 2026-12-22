export interface MangaAiCharacter {
  id: string;
  name: string;
  aliases: string[];
  description: string;
  createdAt: number;
  updatedAt: number;
  confirmed: boolean;
}
export interface MangaAiDialogue {
  id: string;
  seriesId: string;
  pageId: string;
  pageTitle: string;
  text: string;
  speakerId: string | null;
  confirmed: boolean;
  createdAt: number;
}
export interface MangaAiConfirmedExample {
  id: string;
  sampleId: string;
  pageId: string;
  status: 'confirmed' | 'needs_review';
  createdAt: number;
}
export interface MangaAiMemoryDatabase {
  version: 1;
  updatedAt: number;
  characters: MangaAiCharacter[];
  dialogues: MangaAiDialogue[];
  confirmedExamples: MangaAiConfirmedExample[];
}
const STORAGE_KEY = 'manga-ai-structured-memory-v1';

export function createEmptyMangaAiMemory(): MangaAiMemoryDatabase {
  return { version: 1, updatedAt: Date.now(), characters: [], dialogues: [], confirmedExamples: [] };
}
export function normalizeMangaAiMemory(input: Partial<MangaAiMemoryDatabase> | null | undefined): MangaAiMemoryDatabase {
  if (!input || typeof input !== 'object') return createEmptyMangaAiMemory();
  const characters = Array.isArray(input.characters) ? input.characters.filter((item) =>
    item && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim()
  ).slice(0, 2000) : [];
  const dialogues = Array.isArray(input.dialogues) ? input.dialogues.filter((item) =>
    item && typeof item.id === 'string' && typeof item.text === 'string' && typeof item.pageId === 'string'
  ).slice(0, 20000) : [];
  const confirmedExamples = Array.isArray(input.confirmedExamples) ? input.confirmedExamples.filter((item) =>
    item && typeof item.id === 'string' && typeof item.sampleId === 'string' &&
    (item.status === 'confirmed' || item.status === 'needs_review')
  ).slice(0, 20000) : [];
  return {
    version: 1,
    updatedAt: typeof input.updatedAt === 'number' ? input.updatedAt : Date.now(),
    characters: characters.map((item) => ({
      id: item.id.slice(0, 120), name: item.name.trim().slice(0, 160),
      aliases: Array.isArray(item.aliases) ? item.aliases.filter((v): v is string => typeof v === 'string').slice(0, 30) : [],
      description: typeof item.description === 'string' ? item.description.slice(0, 2000) : '',
      createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      confirmed: item.confirmed === true,
    })),
    dialogues: dialogues.map((item) => ({
      id: item.id.slice(0, 120), seriesId: typeof item.seriesId === 'string' ? item.seriesId.slice(0, 120) : '',
      pageId: item.pageId.slice(0, 120), pageTitle: typeof item.pageTitle === 'string' ? item.pageTitle.slice(0, 240) : '',
      text: item.text.trim().slice(0, 4000), speakerId: typeof item.speakerId === 'string' ? item.speakerId.slice(0, 120) : null,
      confirmed: item.confirmed === true, createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
    })),
    confirmedExamples: confirmedExamples.map((item) => ({
      id: item.id.slice(0, 120), sampleId: item.sampleId.slice(0, 160),
      pageId: typeof item.pageId === 'string' ? item.pageId.slice(0, 120) : '',
      status: item.status, createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
    })),
  };
}
export function mergeMangaAiMemory(
  baseInput: Partial<MangaAiMemoryDatabase>,
  incomingInput: Partial<MangaAiMemoryDatabase>,
): MangaAiMemoryDatabase {
  const base = normalizeMangaAiMemory(baseInput);
  const incoming = normalizeMangaAiMemory(incomingInput);
  const mergeById = <T extends { id: string; createdAt: number }>(a: T[], b: T[], limit: number): T[] => {
    const map = new Map(a.map((item) => [item.id, item]));
    for (const item of b) {
      const current = map.get(item.id);
      if (!current || item.createdAt >= current.createdAt) map.set(item.id, item);
    }
    return [...map.values()].slice(-limit);
  };
  const characters = new Map(base.characters.map((item) => [item.id, item]));
  for (const item of incoming.characters) {
    const existing = characters.get(item.id) || [...characters.values()].find((value) => value.name.toLowerCase() === item.name.toLowerCase());
    if (!existing || item.updatedAt >= existing.updatedAt) {
      if (existing) characters.delete(existing.id);
      characters.set(item.id, item);
    }
  }
  return {
    version: 1, updatedAt: Date.now(),
    characters: [...characters.values()].slice(-2000),
    dialogues: mergeById(base.dialogues, incoming.dialogues, 20000),
    confirmedExamples: mergeById(base.confirmedExamples, incoming.confirmedExamples, 20000),
  };
}
export function loadMangaAiMemory(): MangaAiMemoryDatabase {
  if (typeof window === 'undefined') return createEmptyMangaAiMemory();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeMangaAiMemory(JSON.parse(raw) as Partial<MangaAiMemoryDatabase>) : createEmptyMangaAiMemory();
  } catch { return createEmptyMangaAiMemory(); }
}
export function saveMangaAiMemory(db: MangaAiMemoryDatabase): MangaAiMemoryDatabase {
  const next = normalizeMangaAiMemory({ ...db, updatedAt: Date.now() });
  if (typeof window !== 'undefined') {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* storage quota */ }
  }
  return next;
}
