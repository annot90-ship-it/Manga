import {
  analyzeDialogueLine,
  collapseOcrRepetitionLoops,
  joinHyphenatedWraps,
  type SpeakerGender,
} from './voiceAi';
import {
  verifyAndRepairTextWithDictionary,
  type DetectedFontStyle,
} from './russianMangaDict';
import type { OcrGroupedBlock } from '../types/manga';

export type FrameTemplateRole = 'auto_character' | 'neutral';

export type FrameShape =
  | 'oval'
  | 'spiky'
  | 'thought'
  | 'rect'
  | 'dark_box'
  | 'system'
  | 'caption'
  | 'whisper'
  | 'dark_bubble'
  | 'angular_box'
  | 'system_alert'
  | 'system_quest';

export const FRAME_SHAPE_LABELS: Record<FrameShape, string> = {
  oval: 'Овальное облако',
  spiky: 'Шипастое (крик)',
  thought: 'Облачко мыслей',
  rect: 'Прямоугольная плашка',
  dark_box: 'Тёмная плашка',
  system: 'Системное окно',
  caption: 'Серый комментарий',
  whisper: 'Шёпот (пунктирная рамка)',
  dark_bubble: 'Тёмное облако речи',
  angular_box: 'Угловая / скошенная панель',
  system_alert: 'Системное предупреждение',
  system_quest: 'Системное окно задания',
};

export interface TextCorrectionRule {
  id: string;
  from: string;
  to: string;
  gender?: SpeakerGender;
  note?: string;
  createdAt: number;
}

export interface MissedBubbleSample {
  id: string;
  pageKey?: string;
  pageTitle?: string;
  text: string;
  gender: SpeakerGender;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  createdAt: number;
}

export interface FrameVisualFingerprint {
  borderRgb: [number, number, number];
  fillRgb: [number, number, number];
  borderLuma: number;
  fillLuma: number;
  saturation: number;
  contrast: number;
  aspectRatio: number;
}

export interface FrameTemplate {
  id: string;
  label: string;
  role: FrameTemplateRole;
  shape?: FrameShape;
  description?: string;
  previewDataUrl?: string;
  isBuiltin?: boolean;
  fingerprint: FrameVisualFingerprint;
  createdAt: number;
}

/**
 * Built-in visual reference catalog explaining standard manga / manhwa / LitRPG window types
 * for characters (auto M/F) and narrator (neutral).
 */
export const BUILTIN_WINDOW_CATALOG: FrameTemplate[] = [
  {
    id: 'builtin-oval-speech',
    label: 'Овальное облачко (Реплика)',
    role: 'auto_character',
    shape: 'oval',
    description: 'Белое овальное или круглое облачко с тонким чёрным контуром — обычная речь персонажей.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [28, 32, 42],
      fillRgb: [252, 252, 252],
      borderLuma: 31,
      fillLuma: 252,
      saturation: 0.02,
      contrast: 221,
      aspectRatio: 1.4,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-spiky-shout',
    label: 'Шипастое облачко (Крик / Эмоция)',
    role: 'auto_character',
    shape: 'spiky',
    description: 'Белое облачко с острыми лучами или рваным жирным контуром — крик, шок, ярость персонажа.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [15, 18, 24],
      fillRgb: [255, 255, 255],
      borderLuma: 18,
      fillLuma: 255,
      saturation: 0,
      contrast: 237,
      aspectRatio: 1.35,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-thought-cloud',
    label: 'Облачко мыслей (Пузырьки / Пунктир)',
    role: 'auto_character',
    shape: 'thought',
    description: 'Светлое облачко с мягким, пунктирным или волнистым контуром — внутренний монолог героя.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [100, 116, 139],
      fillRgb: [248, 250, 252],
      borderLuma: 112,
      fillLuma: 250,
      saturation: 0.14,
      contrast: 138,
      aspectRatio: 1.45,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-rect-narration',
    label: 'Прямоугольная плашка (Светлая)',
    role: 'neutral',
    shape: 'rect',
    description: 'Ровный белый или кремовый прямоугольник с чёткими углами — слова рассказчика и описания.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [30, 41, 59],
      fillRgb: [248, 247, 242],
      borderLuma: 38,
      fillLuma: 247,
      saturation: 0.04,
      contrast: 209,
      aspectRatio: 2.2,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-dark-narration',
    label: 'Тёмная плашка (Нарратив / Заголовок)',
    role: 'neutral',
    shape: 'dark_box',
    description: 'Чёрный или тёмно-серый блок с белым текстом — повествование рассказчика, мысли мира, заголовки.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [226, 232, 240],
      fillRgb: [18, 22, 32],
      borderLuma: 230,
      fillLuma: 22,
      saturation: 0.18,
      contrast: 208,
      aspectRatio: 2.3,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-system-window',
    label: 'Системное окно (Статус / Квест / LitRPG)',
    role: 'neutral',
    shape: 'system',
    description: 'Синее, голубое или тёмно-неоновое окно с рамкой — сообщения Системы, навыки, уровни, награды.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [56, 189, 248],
      fillRgb: [12, 30, 61],
      borderLuma: 156,
      fillLuma: 28,
      saturation: 0.78,
      contrast: 128,
      aspectRatio: 1.85,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-gray-caption',
    label: 'Серый комментарий / сноска',
    role: 'neutral',
    shape: 'caption',
    description: 'Мелкий серый или бледный текст на белом фоне без жирной рамки — пояснения и заметки автора.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [180, 188, 198],
      fillRgb: [255, 255, 255],
      borderLuma: 186,
      fillLuma: 255,
      saturation: 0.05,
      contrast: 69,
      aspectRatio: 2.4,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-whisper-bubble',
    label: 'Шёпот (пунктирная рамка)',
    role: 'auto_character',
    shape: 'whisper',
    description: 'Светлое компактное облако с пунктирным или очень тонким контуром. Часто обозначает тихую речь; форма сама по себе не гарантирует шёпот.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [150, 156, 165],
      fillRgb: [250, 250, 250],
      borderLuma: 155,
      fillLuma: 250,
      saturation: 0.04,
      contrast: 95,
      aspectRatio: 1.35,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-dark-speech-bubble',
    label: 'Тёмное облако речи',
    role: 'auto_character',
    shape: 'dark_bubble',
    description: 'Тёмная округлая или овальная реплика с контрастным светлым текстом. Может обозначать необычный голос, монстра или стилистически выделенную речь; назначение зависит от сцены.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [210, 218, 230],
      fillRgb: [20, 24, 34],
      borderLuma: 216,
      fillLuma: 23,
      saturation: 0.12,
      contrast: 193,
      aspectRatio: 1.45,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-angular-panel',
    label: 'Угловая / скошенная панель',
    role: 'neutral',
    shape: 'angular_box',
    description: 'Прямоугольное сообщение с обрезанными углами, многоугольным контуром или технологическими декоративными элементами. Геометрию нужно подтверждать по изображению.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [80, 110, 145],
      fillRgb: [232, 238, 246],
      borderLuma: 105,
      fillLuma: 237,
      saturation: 0.18,
      contrast: 132,
      aspectRatio: 1.8,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-system-alert',
    label: 'Системное предупреждение / штраф',
    role: 'neutral',
    shape: 'system_alert',
    description: 'Системная панель с акцентным красным, оранжевым или контрастным цветом для опасности, штрафа или провала. Цвет — визуальный признак, не самостоятельная гарантия значения.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [248, 90, 72],
      fillRgb: [48, 20, 28],
      borderLuma: 130,
      fillLuma: 28,
      saturation: 0.72,
      contrast: 102,
      aspectRatio: 1.9,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-system-quest',
    label: 'Системное окно задания',
    role: 'neutral',
    shape: 'system_quest',
    description: 'Структурированная игровая панель с заголовком и блоками цели, условий, награды или статуса. Обычно использует ровную рамку и технологический стиль; внутри может быть несколько текстовых зон.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [70, 175, 225],
      fillRgb: [18, 38, 66],
      borderLuma: 145,
      fillLuma: 32,
      saturation: 0.68,
      contrast: 113,
      aspectRatio: 1.7,
    },
    createdAt: 0,
  },
];

export function suggestFrameShape(fp: FrameVisualFingerprint): FrameShape {
  if (fp.fillLuma < 85 && fp.saturation >= 0.28) return 'system';
  if (fp.fillLuma < 85) return 'dark_box';
  if (fp.saturation >= 0.35 && (fp.borderRgb[2] > fp.borderRgb[0] + 20 || fp.fillRgb[2] > fp.fillRgb[0] + 18)) {
    return 'system';
  }
  if (fp.contrast < 95 && fp.fillLuma > 220) return 'caption';
  if (fp.aspectRatio >= 1.95) return 'rect';
  return 'oval';
}

export interface IgnoredRegion {
  id: string;
  pageKey: string;
  pageTitle?: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  kind: 'empty_bg' | 'art' | 'false_text';
  reasonText?: string;
  fingerprint?: FrameVisualFingerprint;
  createdAt: number;
}

export interface SavedPageSnapshot {
  pageKey: string;
  pageTitle?: string;
  updatedAt: number;
  blocks: OcrGroupedBlock[];
}

export interface OcrCorrectionsDatabase {
  version: 2;
  updatedAt: number;
  textRules: TextCorrectionRule[];
  missedBubbles: MissedBubbleSample[];
  frameTemplates: FrameTemplate[];
  ignoredRegions: IgnoredRegion[];
  pageSnapshots: Record<string, SavedPageSnapshot>;
}

const STORAGE_KEY = 'mangareader_ocr_corrections_v1';

function createEmptyDb(): OcrCorrectionsDatabase {
  return {
    version: 2,
    updatedAt: Date.now(),
    textRules: [],
    missedBubbles: [],
    frameTemplates: [],
    ignoredRegions: [],
    pageSnapshots: {},
  };
}

const listeners = new Set<() => void>();

export function subscribeCorrections(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function emitChange(): void {
  listeners.forEach((cb) => cb());
}

function normalizeDb(parsed: Partial<OcrCorrectionsDatabase> | null | undefined): OcrCorrectionsDatabase {
  if (!parsed || typeof parsed !== 'object') return createEmptyDb();
  return {
    version: 2,
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    textRules: Array.isArray(parsed.textRules)
      ? parsed.textRules.filter(
          (r): r is TextCorrectionRule =>
            Boolean(r && typeof r.from === 'string' && typeof r.to === 'string')
        )
      : [],
    missedBubbles: Array.isArray(parsed.missedBubbles)
      ? parsed.missedBubbles.filter(
          (m): m is MissedBubbleSample =>
            Boolean(m && typeof m.text === 'string' && typeof m.gender === 'string')
        )
      : [],
    frameTemplates: Array.isArray(parsed.frameTemplates)
      ? parsed.frameTemplates.filter(
          (f): f is FrameTemplate =>
            Boolean(
              f &&
                typeof f.id === 'string' &&
                (f.role === 'auto_character' || f.role === 'neutral') &&
                f.fingerprint &&
                Array.isArray(f.fingerprint.borderRgb) &&
                Array.isArray(f.fingerprint.fillRgb)
            )
        )
      : [],
    ignoredRegions: Array.isArray(parsed.ignoredRegions)
      ? parsed.ignoredRegions.filter(
          (ig): ig is IgnoredRegion =>
            Boolean(
              ig &&
                typeof ig.id === 'string' &&
                typeof ig.pageKey === 'string' &&
                ig.bbox &&
                typeof ig.bbox.x0 === 'number' &&
                typeof ig.bbox.y0 === 'number' &&
                typeof ig.bbox.x1 === 'number' &&
                typeof ig.bbox.y1 === 'number'
            )
        )
      : [],
    pageSnapshots:
      parsed.pageSnapshots && typeof parsed.pageSnapshots === 'object'
        ? parsed.pageSnapshots
        : {},
  };
}

export function loadCorrectionsDb(): OcrCorrectionsDatabase {
  if (typeof window === 'undefined') return createEmptyDb();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyDb();
    return normalizeDb(JSON.parse(raw) as Partial<OcrCorrectionsDatabase>);
  } catch {
    return createEmptyDb();
  }
}

export function saveCorrectionsDb(db: OcrCorrectionsDatabase): void {
  if (typeof window === 'undefined') return;
  try {
    const next: OcrCorrectionsDatabase = {
      ...db,
      version: 2,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    emitChange();
  } catch {
    // ignore storage quota errors
  }
}

function mergeDbs(base: OcrCorrectionsDatabase, incoming: Partial<OcrCorrectionsDatabase>): OcrCorrectionsDatabase {
  const inc = normalizeDb(incoming);
  const rulesByFrom = new Map<string, TextCorrectionRule>();
  for (const r of base.textRules) rulesByFrom.set(r.from.trim().toLowerCase(), r);
  for (const r of inc.textRules) {
    const k = r.from.trim().toLowerCase();
    if (!k) continue;
    const existing = rulesByFrom.get(k);
    if (!existing || r.createdAt >= existing.createdAt) {
      rulesByFrom.set(k, r);
    }
  }

  const missedIds = new Set(base.missedBubbles.map((m) => m.id));
  const mergedMissed = [...base.missedBubbles];
  for (const m of inc.missedBubbles) {
    if (!missedIds.has(m.id)) {
      mergedMissed.push(m);
      missedIds.add(m.id);
    }
  }

  const tplIds = new Set(base.frameTemplates.map((t) => t.id));
  const mergedTemplates = [...base.frameTemplates];
  for (const t of inc.frameTemplates) {
    if (!tplIds.has(t.id)) {
      mergedTemplates.push(t);
      tplIds.add(t.id);
    }
  }

  const igIds = new Set(base.ignoredRegions.map((ig) => ig.id));
  const mergedIgnored = [...base.ignoredRegions];
  for (const ig of inc.ignoredRegions) {
    if (!igIds.has(ig.id)) {
      mergedIgnored.push(ig);
      igIds.add(ig.id);
    }
  }

  const mergedSnapshots: Record<string, SavedPageSnapshot> = { ...base.pageSnapshots };
  for (const [key, snap] of Object.entries(inc.pageSnapshots)) {
    const existing = mergedSnapshots[key];
    if (!existing || snap.updatedAt >= existing.updatedAt) {
      mergedSnapshots[key] = snap;
    }
  }

  return {
    version: 2,
    updatedAt: Date.now(),
    textRules: Array.from(rulesByFrom.values()),
    missedBubbles: mergedMissed.slice(0, 600),
    frameTemplates: mergedTemplates.slice(0, 300),
    ignoredRegions: mergedIgnored.slice(0, 800),
    pageSnapshots: mergedSnapshots,
  };
}

let bundledLoaded = false;

export async function loadBundledCorrectionsOnce(): Promise<void> {
  if (bundledLoaded || typeof window === 'undefined') return;
  bundledLoaded = true;
  try {
    // Prefer live server file (/api/corrections) with fallback to static /ocr-corrections.json
    let res = await fetch('/api/corrections', { cache: 'no-cache' });
    if (!res.ok) {
      res = await fetch('/ocr-corrections.json', { cache: 'no-cache' });
    }
    if (!res.ok) return;
    const bundled = (await res.json()) as Partial<OcrCorrectionsDatabase>;
    const merged = mergeDbs(loadCorrectionsDb(), bundled);
    saveCorrectionsDb(merged);
  } catch {
    // Offline or no bundled file yet — harmless
  }
}

export async function persistCorrectionsToServer(db?: OcrCorrectionsDatabase): Promise<boolean> {
  const payload = db ?? loadCorrectionsDb();
  saveCorrectionsDb(payload);
  try {
    const res = await fetch('/api/corrections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function buildPageSnapshotKey(
  pageTitle: string | undefined,
  width: number,
  height: number
): string {
  const cleanTitle = (pageTitle || 'page').trim().toLowerCase().slice(0, 80);
  return `${cleanTitle}::${Math.round(width)}x${Math.round(height)}`;
}

export function savePageSnapshot(
  pageKey: string,
  pageTitle: string | undefined,
  blocks: OcrGroupedBlock[]
): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  db.pageSnapshots[pageKey] = {
    pageKey,
    pageTitle,
    updatedAt: Date.now(),
    blocks: blocks.map((b, i) => ({
      ...b,
      id: i + 1,
      bbox: b.bbox ? { ...b.bbox } : undefined,
    })),
  };
  saveCorrectionsDb(db);
  return db;
}

export function getPageSnapshot(pageKey: string): SavedPageSnapshot | null {
  const db = loadCorrectionsDb();
  return db.pageSnapshots[pageKey] ?? null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PROTECTED_SHORT_WORDS = new Set([
  'я', 'и', 'а', 'в', 'к', 'с', 'о', 'у', 'не', 'ни', 'но', 'на', 'по',
  'из', 'за', 'от', 'до', 'то', 'же', 'ли', 'да', 'мы', 'ты', 'вы', 'он',
]);

function stripEdgePunct(token: string): string {
  return token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/**
 * Aligns OCR tokens against corrected tokens (LCS-based) so fixing a full sentence
 * containing multiple OCR errors (e.g. "/ выть может, \\ \\ ... д жизн! ви" ->
 * "БЫТЬ МОЖЕТ, ... ЖИЗНЬ!") extracts clean word-level rules ("выть"->"быть", "жизн"->"жизнь")
 * in addition to the full-phrase rule.
 */
function extractWordDiffs(
  fromText: string,
  toText: string
): Array<{ fromWord: string; toWord: string }> {
  const cleanTokens = (raw: string) =>
    raw
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .map(stripEdgePunct)
      .filter((t) => /[\p{L}\p{N}]/u.test(t));

  const a = cleanTokens(fromText);
  const b = cleanTokens(toText);
  if (a.length === 0 || b.length === 0 || a.length > 60 || b.length > 60) return [];

  // Exact same length: direct 1:1 comparison
  if (a.length === b.length) {
    const diffs: Array<{ fromWord: string; toWord: string }> = [];
    for (let i = 0; i < a.length; i++) {
      const fl = a[i].toLowerCase();
      const tl = b[i].toLowerCase();
      if (fl === tl) continue;
      if (fl.length < 3 || tl.length < 2) continue;
      if (PROTECTED_SHORT_WORDS.has(fl)) continue;
      diffs.push({ fromWord: a[i], toWord: b[i] });
    }
    return diffs;
  }

  // Different lengths (e.g. border debris added extra tokens like "д" / "ви"): align via LCS
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i].toLowerCase() === b[j].toLowerCase()) dp[i][j] = 1 + dp[i + 1][j + 1];
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const diffs: Array<{ fromWord: string; toWord: string }> = [];
  let ocrBuf: string[] = [];
  let fixBuf: string[] = [];

  const flushDiffChunk = () => {
    const ocrSpan = ocrBuf.filter((w) => w.length >= 2);
    const fixSpan = fixBuf.filter((w) => w.length >= 2);
    if (ocrSpan.length === 1 && fixSpan.length === 1) {
      const fl = ocrSpan[0].toLowerCase();
      if (fl.length >= 3 && !PROTECTED_SHORT_WORDS.has(fl) && fl !== fixSpan[0].toLowerCase()) {
        diffs.push({ fromWord: ocrSpan[0], toWord: fixSpan[0] });
      }
    } else if (ocrSpan.length >= 2 && ocrSpan.length === fixSpan.length) {
      for (let k = 0; k < ocrSpan.length; k++) {
        const fl = ocrSpan[k].toLowerCase();
        if (fl.length >= 3 && !PROTECTED_SHORT_WORDS.has(fl) && fl !== fixSpan[k].toLowerCase()) {
          diffs.push({ fromWord: ocrSpan[k], toWord: fixSpan[k] });
        }
      }
    } else if (ocrSpan.length === 2 && fixSpan.length === 1) {
      // e.g. OCR read ["жизн", "ви"] for "жизнь" — keep the longest matching OCR stem if >= 4 chars
      const best = ocrSpan.reduce((acc, w) => (w.length > acc.length ? w : acc), '');
      if (best.length >= 4 && !PROTECTED_SHORT_WORDS.has(best.toLowerCase())) {
        diffs.push({ fromWord: best, toWord: fixSpan[0] });
      }
    }
    ocrBuf = [];
    fixBuf = [];
  };

  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && a[i].toLowerCase() === b[j].toLowerCase()) {
      flushDiffChunk();
      i++;
      j++;
    } else if (i < m && (j >= n || dp[i + 1][j] >= dp[i][j + 1])) {
      ocrBuf.push(a[i]);
      i++;
    } else if (j < n) {
      fixBuf.push(b[j]);
      j++;
    }
  }
  flushDiffChunk();
  return diffs;
}

export function recordTextCorrection(params: {
  from: string;
  to: string;
  gender?: SpeakerGender;
  note?: string;
}): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  const cleanFrom = params.from.replace(/\s+/g, ' ').trim();
  const cleanTo = params.to.replace(/\s+/g, ' ').trim();
  if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return db;

  const upsertRule = (fromVal: string, toVal: string, gender?: SpeakerGender) => {
    const normFrom = fromVal.replace(/\s+/g, ' ').trim();
    const normTo = toVal.replace(/\s+/g, ' ').trim();
    if (!normFrom || !normTo || normFrom.toLowerCase() === normTo.toLowerCase()) return;
    const key = normFrom.toLowerCase();
    const idx = db.textRules.findIndex((r) => r.from.replace(/\s+/g, ' ').trim().toLowerCase() === key);
    const rule: TextCorrectionRule = {
      id:
        idx >= 0
          ? db.textRules[idx].id
          : `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      from: normFrom,
      to: normTo,
      gender,
      note: params.note,
      createdAt: Date.now(),
    };
    if (idx >= 0) db.textRules[idx] = rule;
    else db.textRules.unshift(rule);
  };

  upsertRule(cleanFrom, cleanTo, params.gender);
  for (const d of extractWordDiffs(cleanFrom, cleanTo)) {
    upsertRule(d.fromWord, d.toWord);
  }

  saveCorrectionsDb(db);
  return db;
}

export function recordMissedBubble(
  sample: Omit<MissedBubbleSample, 'id' | 'createdAt'>
): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  // Deduplicate if same pageKey and heavily overlapping bbox already saved
  const existingIdx = sample.bbox
    ? db.missedBubbles.findIndex(
        (m) =>
          m.pageKey === sample.pageKey &&
          m.bbox &&
          boxesOverlapRatio(m.bbox, sample.bbox!) > 0.55
      )
    : -1;
  const entry: MissedBubbleSample = {
    ...sample,
    id:
      existingIdx >= 0
        ? db.missedBubbles[existingIdx].id
        : `missed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  if (existingIdx >= 0) db.missedBubbles[existingIdx] = entry;
  else db.missedBubbles.unshift(entry);
  if (db.missedBubbles.length > 600) {
    db.missedBubbles = db.missedBubbles.slice(0, 600);
  }
  saveCorrectionsDb(db);
  return db;
}

export function recordFrameTemplate(params: {
  id?: string;
  label: string;
  role: FrameTemplateRole;
  shape?: FrameShape;
  description?: string;
  previewDataUrl?: string;
  isBuiltin?: boolean;
  fingerprint: FrameVisualFingerprint;
}): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  const shape = params.shape ?? suggestFrameShape(params.fingerprint);
  const existingIdx = params.id ? db.frameTemplates.findIndex((t) => t.id === params.id) : -1;
  const tpl: FrameTemplate = {
    id: params.id || `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: params.label.trim() || (params.role === 'neutral' ? 'Рамка Рассказчика' : 'Рамка М/Ж (авто)'),
    role: params.role,
    shape,
    description: params.description?.trim() || undefined,
    previewDataUrl: params.previewDataUrl,
    isBuiltin: params.isBuiltin,
    fingerprint: params.fingerprint,
    createdAt: Date.now(),
  };
  if (existingIdx >= 0) db.frameTemplates[existingIdx] = tpl;
  else db.frameTemplates.unshift(tpl);
  if (db.frameTemplates.length > 300) {
    db.frameTemplates = db.frameTemplates.slice(0, 300);
  }
  saveCorrectionsDb(db);
  return db;
}

export function updateFrameTemplate(
  id: string,
  patch: Partial<Pick<FrameTemplate, 'label' | 'role' | 'shape' | 'description'>>
): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  const idx = db.frameTemplates.findIndex((t) => t.id === id);
  if (idx >= 0) {
    db.frameTemplates[idx] = {
      ...db.frameTemplates[idx],
      ...patch,
    };
    saveCorrectionsDb(db);
  }
  return db;
}

export function removeFrameTemplate(id: string): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  db.frameTemplates = db.frameTemplates.filter((t) => t.id !== id);
  saveCorrectionsDb(db);
  return db;
}

export function recordIgnoredRegion(
  sample: Omit<IgnoredRegion, 'id' | 'createdAt'>
): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  const existingIdx = db.ignoredRegions.findIndex(
    (ig) => ig.pageKey === sample.pageKey && boxesOverlapRatio(ig.bbox, sample.bbox) > 0.45
  );
  const entry: IgnoredRegion = {
    ...sample,
    bbox: { ...sample.bbox },
    id:
      existingIdx >= 0
        ? db.ignoredRegions[existingIdx].id
        : `ign-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  if (existingIdx >= 0) db.ignoredRegions[existingIdx] = entry;
  else db.ignoredRegions.unshift(entry);
  if (db.ignoredRegions.length > 800) {
    db.ignoredRegions = db.ignoredRegions.slice(0, 800);
  }

  // Also remove any previously saved missed bubble or snapshot block overlapping this ignored zone
  db.missedBubbles = db.missedBubbles.filter(
    (m) => !(m.pageKey === sample.pageKey && m.bbox && boxesOverlapRatio(m.bbox, sample.bbox) > 0.42)
  );
  const snap = db.pageSnapshots[sample.pageKey];
  if (snap) {
    snap.blocks = snap.blocks
      .filter((blk) => !(blk.bbox && boxesOverlapRatio(blk.bbox, sample.bbox) > 0.42))
      .map((blk, i) => ({ ...blk, id: i + 1 }));
    snap.updatedAt = Date.now();
  }

  saveCorrectionsDb(db);
  return db;
}

export function removeIgnoredRegion(id: string): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  db.ignoredRegions = db.ignoredRegions.filter((ig) => ig.id !== id);
  saveCorrectionsDb(db);
  return db;
}

export function isBboxIgnoredOnPage(
  pageKey: string,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  db?: OcrCorrectionsDatabase
): boolean {
  const target = db ?? loadCorrectionsDb();
  return target.ignoredRegions.some(
    (ig) => ig.pageKey === pageKey && boxesOverlapRatio(ig.bbox, bbox) >= 0.42
  );
}

function rgbToLuma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function rgbToSaturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

/**
 * Extracts a compact visual fingerprint of a frame's outer border and interior background
 * (ignoring inner text strokes so only the frame's appearance is remembered).
 */
export function extractFrameFingerprintFromCanvas(
  canvas: HTMLCanvasElement
): FrameVisualFingerprint {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx || w < 8 || h < 8) {
    return {
      borderRgb: [30, 30, 30],
      fillRgb: [250, 250, 250],
      borderLuma: 30,
      fillLuma: 250,
      saturation: 0,
      contrast: 220,
      aspectRatio: Math.max(0.2, Math.min(5, w / Math.max(1, h))),
    };
  }

  const data = ctx.getImageData(0, 0, w, h).data;
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const fillR: number[] = [];
  const fillG: number[] = [];
  const fillB: number[] = [];

  const band = Math.max(2, Math.min(8, Math.round(Math.min(w, h) * 0.08)));
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 48))) {
    for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 48))) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const onEdge = x < band || x >= w - band || y < band || y >= h - band;
      if (onEdge) {
        borderR.push(r);
        borderG.push(g);
        borderB.push(b);
      } else {
        fillR.push(r);
        fillG.push(g);
        fillB.push(b);
      }
    }
  }

  const avg = (arr: number[], fallback: number) =>
    arr.length ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length) : fallback;

  const median = (arr: number[], fallback: number) => {
    if (!arr.length) return fallback;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length * 0.5)];
  };

  // Use median for fill so dark text strokes don't bias the bubble background color
  const fRgb: [number, number, number] = [
    median(fillR, 248),
    median(fillG, 248),
    median(fillB, 248),
  ];
  const bRgb: [number, number, number] = [
    avg(borderR, 40),
    avg(borderG, 40),
    avg(borderB, 40),
  ];
  const borderLuma = Math.round(rgbToLuma(bRgb[0], bRgb[1], bRgb[2]));
  const fillLuma = Math.round(rgbToLuma(fRgb[0], fRgb[1], fRgb[2]));
  const sat = Number(
    Math.max(
      rgbToSaturation(bRgb[0], bRgb[1], bRgb[2]),
      rgbToSaturation(fRgb[0], fRgb[1], fRgb[2])
    ).toFixed(3)
  );

  return {
    borderRgb: bRgb,
    fillRgb: fRgb,
    borderLuma,
    fillLuma,
    saturation: sat,
    contrast: Math.abs(fillLuma - borderLuma),
    aspectRatio: Number(Math.max(0.2, Math.min(5, w / Math.max(1, h))).toFixed(2)),
  };
}

function colorDist(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function matchFrameTemplate(
  fp: FrameVisualFingerprint,
  templates: FrameTemplate[]
): FrameTemplate | null {
  if (templates.length === 0) return null;
  let best: FrameTemplate | null = null;
  let bestScore = Infinity;

  for (const tpl of templates) {
    const t = tpl.fingerprint;
    const fillD = colorDist(fp.fillRgb, t.fillRgb);
    const borderD = colorDist(fp.borderRgb, t.borderRgb);
    const satD = Math.abs(fp.saturation - t.saturation) * 140;
    const lumaD = Math.abs(fp.fillLuma - t.fillLuma) * 0.8 + Math.abs(fp.borderLuma - t.borderLuma) * 0.5;
    const score = fillD * 0.45 + borderD * 0.45 + satD + lumaD * 0.35;
    if (score < bestScore) {
      bestScore = score;
      best = tpl;
    }
  }

  return bestScore <= 68 ? best : null;
}

export function boxesOverlapRatio(
  a: { x0: number; y0: number; x1: number; y1: number },
  b: { x0: number; y0: number; x1: number; y1: number }
): number {
  const ix0 = Math.max(a.x0, b.x0);
  const iy0 = Math.max(a.y0, b.y0);
  const ix1 = Math.min(a.x1, b.x1);
  const iy1 = Math.min(a.y1, b.y1);
  const iw = Math.max(0, ix1 - ix0);
  const ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const areaA = Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0));
  const areaB = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
  return inter / Math.min(areaA, areaB);
}

export function getUserLearnedWordSet(db?: OcrCorrectionsDatabase): Set<string> {
  const target = db ?? loadCorrectionsDb();
  const words = new Set<string>();
  const collect = (text: string) => {
    const matches = text.match(/[\p{Script=Cyrillic}]+(?:-[\p{Script=Cyrillic}]+)*/gu);
    if (!matches) return;
    for (const m of matches) {
      const clean = m.toLowerCase();
      if (clean.length >= 2) words.add(clean);
    }
  };
  for (const r of target.textRules) collect(r.to);
  for (const m of target.missedBubbles) collect(m.text);
  return words;
}

export function applyCorrectionsToText(
  rawText: string,
  options?: { fontStyle?: DetectedFontStyle }
): {
  text: string;
  genderOverride?: SpeakerGender;
  applied: boolean;
} {
  if (!rawText.trim()) return { text: rawText, applied: false };
  const unwrapped = joinHyphenatedWraps(rawText).replace(/\s+/g, ' ').trim();
  const db = loadCorrectionsDb();

  let next = unwrapped;
  let genderOverride: SpeakerGender | undefined;
  let applied = unwrapped !== rawText;

  // 1. Apply explicit user text correction rules first (highest priority, flexible whitespace)
  const sorted = [...db.textRules].sort((a, b) => b.from.length - a.from.length);
  for (const rule of sorted) {
    const cleanFrom = rule.from.replace(/\s+/g, ' ').trim();
    if (!cleanFrom) continue;
    const flexPattern = cleanFrom
      .split(' ')
      .map((part) => escapeRegex(part))
      .join('\\s+');
    const startsWithWord = /^[\p{L}\p{N}]/u.test(cleanFrom);
    const endsWithWord = /[\p{L}\p{N}]$/u.test(cleanFrom);
    const prefix = startsWithWord ? '(?<![\\p{L}\\p{N}])' : '';
    const suffix = endsWithWord ? '(?![\\p{L}\\p{N}])' : '';
    const re = new RegExp(`${prefix}${flexPattern}${suffix}`, 'giu');
    if (re.test(next)) {
      next = next.replace(re, (match) => {
        if (match === match.toUpperCase() && match !== match.toLowerCase()) {
          return rule.to.toUpperCase();
        }
        if (match[0] === match[0].toUpperCase() && match[0] !== match[0].toLowerCase()) {
          const rest =
            rule.to === rule.to.toUpperCase() && rule.to !== rule.to.toLowerCase()
              ? rule.to.slice(1).toLowerCase()
              : rule.to.slice(1);
          return rule.to.charAt(0).toUpperCase() + rest;
        }
        if (
          match === match.toLowerCase() &&
          match !== match.toUpperCase() &&
          rule.to === rule.to.toUpperCase() &&
          rule.to !== rule.to.toLowerCase()
        ) {
          return rule.to.toLowerCase();
        }
        return rule.to;
      });
      applied = true;
      if (
        rule.gender &&
        cleanFrom.toLowerCase() === rawText.replace(/\s+/g, ' ').trim().toLowerCase()
      ) {
        genderOverride = rule.gender;
      }
    }
  }

  // 2. Verify & repair against built-in Russian manga dictionary + user-learned words
  // (strips stray slashes like П/ЛЕВАТЬ -> ПЛЕВАТЬ, merges broken splits, fixes unambiguous 1-char confusions)
  const userWords = getUserLearnedWordSet(db);
  const verified = verifyAndRepairTextWithDictionary(next, {
    fontStyle: options?.fontStyle ?? 'print',
    userWords,
  });
  if (verified.text !== next) {
    next = verified.text;
    applied = true;
  }

  // 3. Guard against OCR word/phrase repetition loops (e.g. a word repeated 3-10x)
  const deduped = collapseOcrRepetitionLoops(next);
  if (deduped.collapsedCount > 0) {
    next = deduped.text;
    applied = true;
  }

  return { text: next, genderOverride, applied };
}

export function resolveRoleForTemplate(
  tpl: FrameTemplate,
  text: string,
  previousGender?: SpeakerGender
): { gender: SpeakerGender; reason: string } {
  if (tpl.role === 'neutral') {
    return {
      gender: 'neutral',
      reason: `Шаблон рамки «${tpl.label}» (Рассказчик)`,
    };
  }
  const analyzed = analyzeDialogueLine({
    text,
    mode: 'fixed',
    previousGender,
    frameKind: 'speech',
    isNarrationBox: false,
  });
  return {
    gender: analyzed.gender === 'female' ? 'female' : 'male',
    reason: `Шаблон рамки «${tpl.label}» (Авто М/Ж)`,
  };
}

export function exportCorrectionsJsonFile(): void {
  if (typeof window === 'undefined') return;
  const db = loadCorrectionsDb();
  const payload = JSON.stringify(db, null, 2);
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ocr-corrections.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function importCorrectionsJsonText(rawJson: string): OcrCorrectionsDatabase {
  const parsed = JSON.parse(rawJson) as Partial<OcrCorrectionsDatabase>;
  const merged = mergeDbs(loadCorrectionsDb(), parsed);
  saveCorrectionsDb(merged);
  return merged;
}

export function exportWindowCatalogJsonFile(): number {
  if (typeof window === 'undefined') return 0;
  const db = loadCorrectionsDb();
  const customIds = new Set(db.frameTemplates.map((t) => t.id));
  const combined = [
    ...db.frameTemplates,
    ...BUILTIN_WINDOW_CATALOG.filter((b) => !customIds.has(b.id)),
  ];
  const payload = JSON.stringify(
    {
      format: 'mangareader-windows',
      version: 1,
      updatedAt: Date.now(),
      count: combined.length,
      frameTemplates: combined,
    },
    null,
    2
  );
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'window-catalog.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return combined.length;
}

export function importWindowCatalogJsonText(rawJson: string): {
  db: OcrCorrectionsDatabase;
  imported: number;
} {
  const parsed = JSON.parse(rawJson) as unknown;
  let incoming: unknown[] = [];
  if (Array.isArray(parsed)) incoming = parsed;
  else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.frameTemplates)) incoming = obj.frameTemplates;
    else if (Array.isArray(obj.windows)) incoming = obj.windows;
  }

  const db = loadCorrectionsDb();
  const byId = new Map<string, FrameTemplate>(db.frameTemplates.map((t) => [t.id, t]));
  let imported = 0;

  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<FrameTemplate>;
    if (
      typeof item.id !== 'string' ||
      (item.role !== 'auto_character' && item.role !== 'neutral') ||
      !item.fingerprint ||
      !Array.isArray(item.fingerprint.borderRgb) ||
      !Array.isArray(item.fingerprint.fillRgb)
    ) {
      continue;
    }
    byId.set(item.id, {
      id: item.id,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : 'Окно',
      role: item.role,
      shape: item.shape ?? suggestFrameShape(item.fingerprint),
      description: typeof item.description === 'string' ? item.description : undefined,
      previewDataUrl: typeof item.previewDataUrl === 'string' ? item.previewDataUrl : undefined,
      isBuiltin: Boolean(item.isBuiltin),
      fingerprint: item.fingerprint,
      createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
    });
    imported++;
  }

  db.frameTemplates = Array.from(byId.values()).slice(0, 300);
  saveCorrectionsDb(db);
  return { db, imported };
}

export function clearCorrectionsDb(): void {
  saveCorrectionsDb(createEmptyDb());
}
