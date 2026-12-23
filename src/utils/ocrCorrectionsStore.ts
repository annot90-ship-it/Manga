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

export type FrameTemplateRole = 'auto_character' | 'neutral' | 'male' | 'female';

export type FrameShape =
  | 'oval'
  | 'tailed'
  | 'round_circle'
  | 'spiky'
  | 'jagged_burst'
  | 'thought'
  | 'whisper'
  | 'wavy'
  | 'double_border'
  | 'dark_bubble'
  | 'colored_speech'
  | 'cloud_soft'
  | 'rect'
  | 'dark_box'
  | 'angular_box'
  | 'scroll_panel'
  | 'floating_black'
  | 'floating_color'
  | 'chapter_title'
  | 'caption'
  | 'chat_blue'
  | 'phone_message'
  | 'radio_box'
  | 'system'
  | 'system_quest'
  | 'system_alert'
  | 'system_reward';

export type FrameCatalogGroup = 'character' | 'narrator' | 'system_chat';

export const FRAME_SHAPE_GROUPS: Record<FrameShape, FrameCatalogGroup> = {
  oval: 'character',
  tailed: 'character',
  round_circle: 'character',
  spiky: 'character',
  jagged_burst: 'character',
  thought: 'character',
  whisper: 'character',
  wavy: 'character',
  double_border: 'character',
  dark_bubble: 'character',
  colored_speech: 'character',
  cloud_soft: 'character',
  rect: 'narrator',
  dark_box: 'narrator',
  angular_box: 'narrator',
  scroll_panel: 'narrator',
  floating_black: 'narrator',
  floating_color: 'narrator',
  chapter_title: 'narrator',
  caption: 'narrator',
  chat_blue: 'system_chat',
  phone_message: 'system_chat',
  radio_box: 'system_chat',
  system: 'system_chat',
  system_quest: 'system_chat',
  system_alert: 'system_chat',
  system_reward: 'system_chat',
};

export const FRAME_SHAPE_LABELS: Record<FrameShape, string> = {
  oval: 'Овальное облако',
  tailed: 'Облачко с указателем на персонажа',
  round_circle: 'Круглое компактное облако',
  spiky: 'Угловатое шипастое (крик)',
  jagged_burst: 'Рваный чёрный ореол (всплеск)',
  thought: 'Облачко мыслей',
  whisper: 'Шёпот (пунктирная рамка)',
  wavy: 'Волнистое / дрожащее облако',
  double_border: 'Двойная рамка (телепатия)',
  dark_bubble: 'Тёмное облако речи',
  colored_speech: 'Цветное облако (дух / магия)',
  cloud_soft: 'Пушистое облако (воспоминание)',
  rect: 'Прямоугольная плашка',
  dark_box: 'Тёмная плашка (нарратив)',
  angular_box: 'Угловая / скошенная панель',
  scroll_panel: 'Свиток / пергамент (маньхуа)',
  floating_black: 'Текст на чёрном фоне',
  floating_color: 'Текст на цветном фоне',
  chapter_title: 'Заголовок главы / сцены',
  caption: 'Серый комментарий / сноска',
  chat_blue: 'Мелкий голубой чат / форум',
  phone_message: 'Сообщение телефона / чата',
  radio_box: 'Радио / громкоговоритель',
  system: 'Системное окно (Статус)',
  system_quest: 'Системное окно задания',
  system_alert: 'Системное предупреждение',
  system_reward: 'Системная награда (золото)',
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

export interface FrameGeometryMarginsPx {
  /** Positive values expand the OCR crop; negative values tighten it. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface FrameMaxExpandPx { width: number; height: number; }
export const DEFAULT_FRAME_GEOMETRY_MARGINS: FrameGeometryMarginsPx = { left: 12, right: 12, top: 12, bottom: 12 };
export const DEFAULT_MAX_EXPAND_PX: FrameMaxExpandPx = { width: 40, height: 40 };
export const DEFAULT_MIN_NEIGHBOR_GAP_PX = 16;

export function normalizeFrameMaxExpandPx(input?: Partial<FrameMaxExpandPx> | null): FrameMaxExpandPx | undefined {
  if (!input) return undefined;
  const limit = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
    ? Math.max(0, Math.min(160, Math.round(v))) : 40;
  return { width: limit(input.width), height: limit(input.height) };
}
export function normalizeMinNeighborGapPx(input: unknown): number | undefined {
  if (typeof input !== 'number' || !Number.isFinite(input)) return undefined;
  return Math.max(0, Math.min(160, Math.round(input)));
}

export function normalizeFrameGeometryMargins(
  input?: Partial<FrameGeometryMarginsPx> | null
): FrameGeometryMarginsPx | undefined {
  if (!input) return undefined;
  const margin = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.max(-80, Math.min(160, Math.round(value)))
      : 0;
  const normalized = {
    left: margin(input.left),
    right: margin(input.right),
    top: margin(input.top),
    bottom: margin(input.bottom),
  };
  return normalized;
}

/** Apply side-specific OCR crop margins while keeping a valid rectangle inside the page. */
export function applyFrameGeometryMargins<T extends {
  x0: number; y0: number; x1: number; y1: number;
}>(
  bbox: T,
  margins: Partial<FrameGeometryMarginsPx> | null | undefined,
  width: number,
  height: number,
  constraints?: {
    maxExpandPx?: Partial<FrameMaxExpandPx> | null;
    minNeighborGapPx?: number;
    otherBoxes?: Array<{ x0: number; y0: number; x1: number; y1: number }>;
  }
): T {
  const m = normalizeFrameGeometryMargins(margins) ?? { left: 0, right: 0, top: 0, bottom: 0 };
  const maxX = Math.max(8, Math.floor(width));
  const maxY = Math.max(8, Math.floor(height));
  let x0 = Math.max(0, Math.min(maxX - 8, Math.round(bbox.x0 - m.left)));
  let y0 = Math.max(0, Math.min(maxY - 8, Math.round(bbox.y0 - m.top)));
  let x1 = Math.max(8, Math.min(maxX, Math.round(bbox.x1 + m.right)));
  let y1 = Math.max(8, Math.min(maxY, Math.round(bbox.y1 + m.bottom)));
  const maxExpand = normalizeFrameMaxExpandPx(constraints?.maxExpandPx);
  if (maxExpand) {
    x0 = Math.max(x0, bbox.x0 - maxExpand.width);
    x1 = Math.min(x1, bbox.x1 + maxExpand.width);
    y0 = Math.max(y0, bbox.y0 - maxExpand.height);
    y1 = Math.min(y1, bbox.y1 + maxExpand.height);
  }
  const neighbors = (constraints?.otherBoxes ?? []).filter((o) =>
    Number.isFinite(o.x0) && Number.isFinite(o.y0) && Number.isFinite(o.x1) &&
    Number.isFinite(o.y1) && o.x1 > o.x0 && o.y1 > o.y0
  );
  if (neighbors.length) {
    const gap = normalizeMinNeighborGapPx(constraints?.minNeighborGapPx) ?? DEFAULT_MIN_NEIGHBOR_GAP_PX;
    const left = neighbors.filter((o) => o.x1 <= bbox.x0 && o.y1 > bbox.y0 && o.y0 < bbox.y1).map((o) => o.x1);
    const right = neighbors.filter((o) => o.x0 >= bbox.x1 && o.y1 > bbox.y0 && o.y0 < bbox.y1).map((o) => o.x0);
    const top = neighbors.filter((o) => o.y1 <= bbox.y0 && o.x1 > bbox.x0 && o.x0 < bbox.x1).map((o) => o.y1);
    const bottom = neighbors.filter((o) => o.y0 >= bbox.y1 && o.x1 > bbox.x0 && o.x0 < bbox.x1).map((o) => o.y0);
    if (left.length) { const edge = Math.max(...left) + gap; if (x0 < edge) x0 = Math.min(bbox.x0, edge); }
    if (right.length) { const edge = Math.min(...right) - gap; if (x1 > edge) x1 = Math.max(bbox.x1, edge); }
    if (top.length) { const edge = Math.max(...top) + gap; if (y0 < edge) y0 = Math.min(bbox.y0, edge); }
    if (bottom.length) { const edge = Math.min(...bottom) - gap; if (y1 > edge) y1 = Math.max(bbox.y1, edge); }
  }
  x0 = Math.max(0, Math.min(maxX - 8, x0));
  y0 = Math.max(0, Math.min(maxY - 8, y0));
  x1 = Math.max(8, Math.min(maxX, x1));
  y1 = Math.max(8, Math.min(maxY, y1));
  if (x1 - x0 < 8) { x0 = Math.max(0, Math.min(maxX - 8, Math.round((x0 + x1) / 2 - 4))); x1 = x0 + 8; }
  if (y1 - y0 < 8) { y0 = Math.max(0, Math.min(maxY - 8, Math.round((y0 + y1) / 2 - 4))); y1 = y0 + 8; }
  return { ...bbox, x0, y0, x1, y1 };
}

export interface FrameTemplate {
  id: string;
  label: string;
  role: FrameTemplateRole;
  shape?: FrameShape;
  description?: string;
  previewDataUrl?: string;
  isBuiltin?: boolean;
  /** Всегда объединять текст внутри одного и того же замкнутого окна в единую реплику */
  forceSingleBlock?: boolean;
  /** Безопасный коэффициент усиления вертикальной склейки строк внутри окна (1.0–2.2) */
  verticalMergeBoost?: number;
  /** Дополнительный безопасный отступ захвата текста (0–16 px) */
  paddingExpandPx?: number;
  geometryMarginsPx?: FrameGeometryMarginsPx;
  maxExpandPx?: FrameMaxExpandPx;
  minNeighborGapPx?: number;
  fingerprint: FrameVisualFingerprint;
  createdAt: number;
}

export function normalizeTemplateBehavior(input?: {
  forceSingleBlock?: unknown;
  verticalMergeBoost?: unknown;
  paddingExpandPx?: unknown;
  geometryMarginsPx?: Partial<FrameGeometryMarginsPx> | null;
  maxExpandPx?: Partial<FrameMaxExpandPx> | null;
  minNeighborGapPx?: unknown;
}): Pick<FrameTemplate, 'forceSingleBlock' | 'verticalMergeBoost' | 'paddingExpandPx' | 'geometryMarginsPx' | 'maxExpandPx' | 'minNeighborGapPx'> {
  const out: Pick<FrameTemplate, 'forceSingleBlock' | 'verticalMergeBoost' | 'paddingExpandPx' | 'geometryMarginsPx' | 'maxExpandPx' | 'minNeighborGapPx'> = {};
  if (input?.forceSingleBlock === true) {
    out.forceSingleBlock = true;
  }
  if (typeof input?.verticalMergeBoost === 'number' && Number.isFinite(input.verticalMergeBoost)) {
    const clamped = Math.max(1.0, Math.min(2.2, Number(input.verticalMergeBoost.toFixed(2))));
    if (clamped > 1.0) out.verticalMergeBoost = clamped;
  }
  if (typeof input?.paddingExpandPx === 'number' && Number.isFinite(input.paddingExpandPx)) {
    const clamped = Math.max(0, Math.min(16, Math.round(input.paddingExpandPx)));
    if (clamped > 0) out.paddingExpandPx = clamped;
  }
  const geometryMarginsPx = normalizeFrameGeometryMargins(input?.geometryMarginsPx);
  if (geometryMarginsPx) out.geometryMarginsPx = geometryMarginsPx;
  const maxExpandPx = normalizeFrameMaxExpandPx(input?.maxExpandPx);
  if (maxExpandPx) out.maxExpandPx = maxExpandPx;
  const minNeighborGapPx = normalizeMinNeighborGapPx(input?.minNeighborGapPx);
  if (minNeighborGapPx !== undefined) out.minNeighborGapPx = minNeighborGapPx;
  return out;
}

export function hasTemplateBehaviorRules(tpl?: FrameTemplate | null): boolean {
  if (!tpl || tpl.isBuiltin) return false;
  return Boolean(
    tpl.forceSingleBlock ||
      (typeof tpl.verticalMergeBoost === 'number' && tpl.verticalMergeBoost > 1.0) ||
      (typeof tpl.paddingExpandPx === 'number' && tpl.paddingExpandPx > 0) ||
      Boolean(tpl.geometryMarginsPx) || Boolean(tpl.maxExpandPx) ||
      typeof tpl.minNeighborGapPx === 'number'
  );
}

/**
 * Built-in visual reference catalog covering Korean manhwa, Chinese manhua,
 * Japanese manga, webtoon chat comments, and LitRPG system window types.
 */
export const BUILTIN_WINDOW_CATALOG: FrameTemplate[] = [
  // --- Группа 1: Персонажи (Авто М/Ж) ---
  {
    id: 'builtin-oval-speech',
    label: 'Овальное облачко (Реплика)',
    role: 'auto_character',
    shape: 'oval',
    description: 'Белое овальное облачко с тонким чёрным контуром и хвостиком — стандартная речь персонажей.',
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
    id: 'builtin-round-circle',
    label: 'Круглое компактное облачко',
    role: 'auto_character',
    shape: 'round_circle',
    description: 'Небольшой круг с тонким контуром (например «АХ…», «Э?», «НАКОНЕЦ-ТО…») — короткая реплика.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [20, 24, 30],
      fillRgb: [254, 254, 254],
      borderLuma: 23,
      fillLuma: 254,
      saturation: 0.01,
      contrast: 231,
      aspectRatio: 1.0,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-spiky-shout',
    label: 'Угловатое шипастое облачко (Крик)',
    role: 'auto_character',
    shape: 'spiky',
    description: 'Белый многоугольник с длинными острыми шипами по углам — громкая или эмоциональная реплика персонажа.',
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
    id: 'builtin-jagged-burst',
    label: 'Рваный чёрный ореол (Всплеск)',
    role: 'auto_character',
    shape: 'jagged_burst',
    description: 'Плотная корона из частых чёрных зубцов вокруг белого центра (как в демо 1.jpg) — резкая мысль, шок, крик.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [10, 10, 14],
      fillRgb: [255, 255, 255],
      borderLuma: 10,
      fillLuma: 255,
      saturation: 0,
      contrast: 245,
      aspectRatio: 1.25,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-thought-cloud',
    label: 'Облачко мыслей (Пузырьки)',
    role: 'auto_character',
    shape: 'thought',
    description: 'Светлое облачко с мягким или пунктирным контуром и цепочкой кружков — внутренний монолог героя.',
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
    id: 'builtin-whisper-bubble',
    label: 'Шёпот (пунктирная рамка)',
    role: 'auto_character',
    shape: 'whisper',
    description: 'Светлое компактное облако с пунктирным или очень тонким серым контуром — тихая речь и шёпот.',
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
    id: 'builtin-wavy-bubble',
    label: 'Волнистое / дрожащее облако',
    role: 'auto_character',
    shape: 'wavy',
    description: 'Овал с волнистой линией контура — испуг, усталость, дрожащий голос, стон или эхо.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [48, 52, 64],
      fillRgb: [250, 251, 253],
      borderLuma: 52,
      fillLuma: 251,
      saturation: 0.05,
      contrast: 199,
      aspectRatio: 1.4,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-double-border',
    label: 'Двойная рамка (Телепатия / Связь)',
    role: 'auto_character',
    shape: 'double_border',
    description: 'Облако с двойным контуром — телепатия, передача голоса магией или внутренний диалог в культивации.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [64, 72, 96],
      fillRgb: [248, 250, 255],
      borderLuma: 72,
      fillLuma: 250,
      saturation: 0.08,
      contrast: 178,
      aspectRatio: 1.5,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-dark-speech-bubble',
    label: 'Тёмное облако речи (Злодей / Монстр)',
    role: 'auto_character',
    shape: 'dark_bubble',
    description: 'Чёрный или тёмно-серый овал с белым текстом — низкий/искажённый голос, дух, демон или драматичная реплика.',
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
    id: 'builtin-colored-speech',
    label: 'Цветное облако (Дух / Магия / Особый)',
    role: 'auto_character',
    shape: 'colored_speech',
    description: 'Пастельное или цветное облако речи (розовое, фиолетовое, мятное) — особый персонаж, магия, фея.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [147, 51, 234],
      fillRgb: [245, 233, 255],
      borderLuma: 102,
      fillLuma: 238,
      saturation: 0.42,
      contrast: 136,
      aspectRatio: 1.4,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-cloud-soft',
    label: 'Пушистое облачко (Мечты / Флешбэк)',
    role: 'auto_character',
    shape: 'cloud_soft',
    description: 'Мягкое фестончатое облако без острых углов — воспоминания, нежная речь, грёзы (часто в сёдзё/маньхуа).',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [110, 120, 145],
      fillRgb: [255, 252, 254],
      borderLuma: 121,
      fillLuma: 253,
      saturation: 0.06,
      contrast: 132,
      aspectRatio: 1.5,
    },
    createdAt: 0,
  },

  // --- Группа 2: Рассказчик и вне-рамочный текст (neutral) ---
  {
    id: 'builtin-rect-narration',
    label: 'Прямоугольная плашка (Светлая)',
    role: 'neutral',
    shape: 'rect',
    description: 'Ровный белый или кремовый прямоугольник с чёткими углами — речь рассказчика, время и место действия.',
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
    label: 'Тёмная плашка (Нарратив)',
    role: 'neutral',
    shape: 'dark_box',
    description: 'Чёрный или тёмно-серый прямоугольник с белым текстом — повествование, описание событий и вставки.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [226, 232, 240],
      fillRgb: [18, 22, 32],
      borderLuma: 230,
      fillLuma: 22,
      saturation: 0.14,
      contrast: 208,
      aspectRatio: 2.3,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-angular-panel',
    label: 'Угловая / скошенная панель',
    role: 'neutral',
    shape: 'angular_box',
    description: 'Плашка со срезанными углами или технологической фаской — аналитическая сводка, дата, локация.',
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
    id: 'builtin-scroll-panel',
    label: 'Свиток / пергамент (Маньхуа)',
    role: 'neutral',
    shape: 'scroll_panel',
    description: 'Бежевая, кремовая или золотистая плашка-свиток — характерна для китайских маньхуа о культивации и истории.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [146, 98, 48],
      fillRgb: [248, 235, 204],
      borderLuma: 107,
      fillLuma: 235,
      saturation: 0.45,
      contrast: 128,
      aspectRatio: 2.1,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-floating-black',
    label: 'Белый текст на чёрном фоне',
    role: 'neutral',
    shape: 'floating_black',
    description: 'Заглавные белые буквы прямо на чёрном переходе страницы (как в демо 1.jpg) — голос рассказчика.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [8, 8, 12],
      fillRgb: [12, 12, 16],
      borderLuma: 9,
      fillLuma: 12,
      saturation: 0.05,
      contrast: 225,
      aspectRatio: 2.6,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-floating-color',
    label: 'Текст на цветном фоне экрана',
    role: 'neutral',
    shape: 'floating_color',
    description: 'Чёткие русские слова поверх цветной сцены/градиента (сценарий, не логотипы на одежде и машинах) — рассказчик.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [24, 30, 44],
      fillRgb: [232, 224, 210],
      borderLuma: 30,
      fillLuma: 224,
      saturation: 0.16,
      contrast: 194,
      aspectRatio: 2.4,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-chapter-title',
    label: 'Заголовок главы / крупная вставка',
    role: 'neutral',
    shape: 'chapter_title',
    description: 'Крупный жирный текст без рамки (например «ОБЗОР НА 5700 ЗНАКОВ», «ГЛАВА 12») — рассказчик.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [18, 22, 28],
      fillRgb: [255, 255, 255],
      borderLuma: 22,
      fillLuma: 255,
      saturation: 0,
      contrast: 233,
      aspectRatio: 3.1,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-gray-caption',
    label: 'Серый комментарий / сноска',
    role: 'neutral',
    shape: 'caption',
    description: 'Мелкий серый или бледный текст на белом фоне без жирной рамки — отзывы, пояснения и заметки автора.',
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

  // --- Группа 3: Чат, экраны и Системные окна (neutral) ---
  {
    id: 'builtin-chat-blue',
    label: 'Мелкий голубой чат / форум',
    role: 'neutral',
    shape: 'chat_blue',
    description: 'Небольшой печатный голубой или сине-серый текст комментариев без рамки (как внизу демо 1.jpg) — обязательно читается рассказчиком.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [96, 148, 210],
      fillRgb: [250, 252, 255],
      borderLuma: 139,
      fillLuma: 252,
      saturation: 0.48,
      contrast: 113,
      aspectRatio: 3.2,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-phone-message',
    label: 'Сообщение мессенджера / телефона',
    role: 'neutral',
    shape: 'phone_message',
    description: 'Скруглённая плашка-пузырь внутри экрана смартфона (зелёная, голубая или светло-серая) — переписка.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [180, 210, 240],
      fillRgb: [220, 240, 255],
      borderLuma: 205,
      fillLuma: 237,
      saturation: 0.28,
      contrast: 32,
      aspectRatio: 2.1,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-radio-box',
    label: 'Радио / громкоговоритель / трансляция',
    role: 'neutral',
    shape: 'radio_box',
    description: 'Прямоугольная рамка с молнией или зубчатой стрелкой — голос из телефона, рации, динамика, экрана.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [55, 65, 81],
      fillRgb: [241, 245, 249],
      borderLuma: 64,
      fillLuma: 244,
      saturation: 0.08,
      contrast: 180,
      aspectRatio: 1.9,
    },
    createdAt: 0,
  },
  {
    id: 'builtin-system-window',
    label: 'Системное окно (Статус / LitRPG)',
    role: 'neutral',
    shape: 'system',
    description: 'Синее, голубое или тёмно-неоновое голографическое окно с рамкой — сообщения Системы, навыки, уровни.',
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
    id: 'builtin-system-quest',
    label: 'Системное окно задания (Квест)',
    role: 'neutral',
    shape: 'system_quest',
    description: 'Игровая панель с заголовком, целью, условиями и наградой — читается ровным голосом Системы/рассказчика.',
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
  {
    id: 'builtin-system-alert',
    label: 'Системное предупреждение / штраф',
    role: 'neutral',
    shape: 'system_alert',
    description: 'Красная или оранжевая рамка опасности, провала задания, тревоги или смертельного штрафа.',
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
    id: 'builtin-system-reward',
    label: 'Системная награда / артефакт (золото)',
    role: 'neutral',
    shape: 'system_reward',
    description: 'Золотая или янтарная сияющая панель получения титула, редкого предмета, достижения или S-ранга.',
    isBuiltin: true,
    fingerprint: {
      borderRgb: [245, 190, 55],
      fillRgb: [52, 38, 16],
      borderLuma: 192,
      fillLuma: 40,
      saturation: 0.78,
      contrast: 152,
      aspectRatio: 1.85,
    },
    createdAt: 0,
  },
];

export function suggestFrameShape(fp: FrameVisualFingerprint): FrameShape {
  const [fr, fg, fb] = fp.fillRgb;
  const [br, bg, bb] = fp.borderRgb;
  if (fp.fillLuma < 85 && fp.saturation >= 0.35) {
    if (br > bg + 60 && br > bb + 60 && bg < 130) return 'system_alert';
    if (br > 180 && bg > 140 && bb < 100) return 'system_reward';
    return 'system';
  }
  if (fp.fillLuma < 85) {
    if (fp.borderLuma < 40) return 'floating_black';
    return fp.aspectRatio < 1.55 ? 'dark_bubble' : 'dark_box';
  }
  if (fp.fillLuma > 215 && fr > fb + 22 && fg > fb + 10) {
    return 'scroll_panel';
  }
  if (fp.saturation >= 0.28 && fp.fillLuma > 220 && bb > br + 25) {
    return fp.aspectRatio >= 2.3 ? 'chat_blue' : 'phone_message';
  }
  if (fp.saturation >= 0.30 && fp.fillLuma > 200) {
    return 'colored_speech';
  }
  if (fp.contrast < 95 && fp.fillLuma > 220) return 'caption';
  if (fp.aspectRatio >= 2.6 && fp.fillLuma > 235) return 'chapter_title';
  if (fp.aspectRatio >= 1.95) return 'rect';
  if (fp.aspectRatio <= 1.15) return 'round_circle';
  return 'oval';
}

/**
 * Matches only visually distinctive built-in catalog frames (system windows,
 * gold rewards, red alerts, parchment scrolls, dark boxes, blue chat, gray captions)
 * so white oval speech bubbles and white rectangular narrator boxes are still separated by geometry.
 */
export function matchDistinctBuiltinTemplate(
  fp: FrameVisualFingerprint
): FrameTemplate | null {
  const [br, bg, bb] = fp.borderRgb;
  const [fr, fg, fb] = fp.fillRgb;

  // Dark neon/colored system panels
  if (fp.fillLuma < 88 && fp.saturation >= 0.32) {
    if (br > bg + 55 && br > bb + 55) {
      return BUILTIN_WINDOW_CATALOG.find((t) => t.shape === 'system_alert') ?? null;
    }
    if (br > 170 && bg > 125 && bb < 110) {
      return BUILTIN_WINDOW_CATALOG.find((t) => t.shape === 'system_reward') ?? null;
    }
    if (bb > br + 35 || fb > fr + 14) {
      return BUILTIN_WINDOW_CATALOG.find((t) => t.shape === 'system') ?? null;
    }
  }
  // Parchment / cultivation scroll panel
  if (fp.fillLuma >= 200 && fr >= fb + 22 && fg >= fb + 10 && fp.saturation >= 0.14) {
    return BUILTIN_WINDOW_CATALOG.find((t) => t.shape === 'scroll_panel') ?? null;
  }
  // Small printed blue chat comments on white background (like demo 1.jpg)
  if (fp.fillLuma >= 228 && bb >= br + 20 && fp.contrast <= 145 && fp.aspectRatio >= 2.0) {
    return BUILTIN_WINDOW_CATALOG.find((t) => t.shape === 'chat_blue') ?? null;
  }
  // Pastel colored speech bubble (e.g. lavender/pink/mint spirit speech)
  if (fp.fillLuma >= 210 && fp.saturation >= 0.25 && fp.aspectRatio <= 1.9 && !(fr >= fb + 22 && fg >= fb + 10)) {
    return BUILTIN_WINDOW_CATALOG.find((t) => t.shape === 'colored_speech') ?? null;
  }
  // Pure dark floating text or dark narration box
  if (fp.fillLuma < 52 && fp.saturation < 0.25 && fp.aspectRatio >= 1.55) {
    return BUILTIN_WINDOW_CATALOG.find((t) => t.shape === 'floating_black') ?? null;
  }
  return null;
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
      ? parsed.frameTemplates
          .filter(
            (f): f is FrameTemplate =>
              Boolean(
                f &&
                  typeof f.id === 'string' &&
                  (f.role === 'auto_character' ||
                    f.role === 'neutral' ||
                    f.role === 'male' ||
                    f.role === 'female') &&
                  f.fingerprint &&
                  Array.isArray(f.fingerprint.borderRgb) &&
                  Array.isArray(f.fingerprint.fillRgb)
              )
          )
          .map((f) => ({
            ...f,
            ...normalizeTemplateBehavior(f),
          }))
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

function mergeDbs(
  base: OcrCorrectionsDatabase,
  incoming: Partial<OcrCorrectionsDatabase>,
  options?: { preferIncoming?: boolean }
): OcrCorrectionsDatabase {
  const preferIncoming = Boolean(options?.preferIncoming);
  const inc = normalizeDb(incoming);
  const rulesByFrom = new Map<string, TextCorrectionRule>();
  for (const r of base.textRules) rulesByFrom.set(r.from.trim().toLowerCase(), r);
  for (const r of inc.textRules) {
    const k = r.from.trim().toLowerCase();
    if (!k) continue;
    const existing = rulesByFrom.get(k);
    if (!existing || preferIncoming || r.createdAt >= existing.createdAt) {
      rulesByFrom.set(k, r);
    }
  }

  const mergeById = <T extends { id: string; createdAt: number }>(
    baseItems: T[],
    incItems: T[],
    limit: number
  ): T[] => {
    const byId = new Map<string, T>();
    for (const item of baseItems) byId.set(item.id, item);
    for (const item of incItems) {
      const existing = byId.get(item.id);
      if (!existing || preferIncoming || item.createdAt >= existing.createdAt) {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values()).slice(0, limit);
  };

  const mergedMissed = mergeById(base.missedBubbles, inc.missedBubbles, 600);
  const mergedTemplates = mergeById(base.frameTemplates, inc.frameTemplates, 300);
  const mergedIgnored = mergeById(base.ignoredRegions, inc.ignoredRegions, 800);

  const mergedSnapshots: Record<string, SavedPageSnapshot> = { ...base.pageSnapshots };
  for (const [key, snap] of Object.entries(inc.pageSnapshots)) {
    const existing = mergedSnapshots[key];
    if (!existing || preferIncoming || snap.updatedAt >= existing.updatedAt) {
      mergedSnapshots[key] = snap;
    }
  }

  return {
    version: 2,
    updatedAt: Date.now(),
    textRules: Array.from(rulesByFrom.values()),
    missedBubbles: mergedMissed,
    frameTemplates: mergedTemplates,
    ignoredRegions: mergedIgnored,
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

export function normalizePageTitle(pageTitle: string | undefined): string {
  const raw = (pageTitle || 'page').trim().replace(/^.*[\\/]/, '');
  const withoutExt = raw.replace(/\.(jpe?g|png|webp|avif|bmp|gif|tiff?)$/i, '');
  return withoutExt.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'page';
}

function splitPageSnapshotKey(key: string): { title: string; dims: string } {
  const sep = key.lastIndexOf('::');
  if (sep < 0) return { title: key, dims: '' };
  return {
    title: key.slice(0, sep),
    dims: key.slice(sep + 2),
  };
}

export function isSamePageKey(storedKey: string, currentKey: string): boolean {
  if (!storedKey || !currentKey) return false;
  if (storedKey === currentKey) return true;
  const a = splitPageSnapshotKey(storedKey);
  const b = splitPageSnapshotKey(currentKey);
  if (!a.dims || a.dims !== b.dims) return false;
  return normalizePageTitle(a.title) === normalizePageTitle(b.title);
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

export function findPageSnapshot(
  db: OcrCorrectionsDatabase,
  pageKey: string
): SavedPageSnapshot | null {
  if (db.pageSnapshots[pageKey]) return db.pageSnapshots[pageKey];
  let best: SavedPageSnapshot | null = null;
  for (const [storedKey, snap] of Object.entries(db.pageSnapshots)) {
    if (!isSamePageKey(storedKey, pageKey)) continue;
    if (!best || snap.updatedAt > best.updatedAt) {
      best = snap;
    }
  }
  return best;
}

export function getPageSnapshot(pageKey: string): SavedPageSnapshot | null {
  const db = loadCorrectionsDb();
  return findPageSnapshot(db, pageKey);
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

  const sanitizedTo = collapseOcrRepetitionLoops(cleanTo).text;
  if (!sanitizedTo || cleanFrom.toLowerCase() === sanitizedTo.toLowerCase()) return db;

  const upsertRule = (fromVal: string, toVal: string, gender?: SpeakerGender) => {
    const normFrom = fromVal.replace(/\s+/g, ' ').trim();
    const normTo = collapseOcrRepetitionLoops(toVal.replace(/\s+/g, ' ').trim()).text;
    if (!normFrom || !normTo || normFrom.toLowerCase() === normTo.toLowerCase()) return;
    // Guard against accidentally learning a single-word self-duplicating rule (e.g. "слово" -> "слово слово")
    const fromTokens = normFrom.toLowerCase().split(/\s+/).filter(Boolean);
    const toTokens = normTo.toLowerCase().split(/\s+/).filter(Boolean);
    if (
      fromTokens.length === 1 &&
      toTokens.length > 2 &&
      toTokens.includes(fromTokens[0])
    ) {
      return;
    }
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

  upsertRule(cleanFrom, sanitizedTo, params.gender);
  for (const d of extractWordDiffs(cleanFrom, sanitizedTo)) {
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
  forceSingleBlock?: boolean;
  verticalMergeBoost?: number;
  paddingExpandPx?: number;
  geometryMarginsPx?: Partial<FrameGeometryMarginsPx>;
  maxExpandPx?: Partial<FrameMaxExpandPx>;
  minNeighborGapPx?: number;
  fingerprint: FrameVisualFingerprint;
}): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  const shape = params.shape ?? suggestFrameShape(params.fingerprint);
  const existingIdx = params.id ? db.frameTemplates.findIndex((t) => t.id === params.id) : -1;
  const behavior = normalizeTemplateBehavior(params);
  const tpl: FrameTemplate = {
    id: params.id || `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label:
      params.label.trim() ||
      (params.role === 'neutral'
        ? 'Рамка Рассказчика'
        : params.role === 'male'
          ? 'Окно мужского персонажа'
          : params.role === 'female'
            ? 'Окно женского персонажа'
            : 'Рамка М/Ж (авто)'),
    role: params.role,
    shape,
    description: params.description?.trim() || undefined,
    previewDataUrl: params.previewDataUrl,
    isBuiltin: params.isBuiltin,
    ...behavior,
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
  patch: Partial<
    Pick<
      FrameTemplate,
      | 'label'
      | 'role'
      | 'shape'
      | 'description'
      | 'forceSingleBlock'
      | 'verticalMergeBoost'
      | 'paddingExpandPx'
      | 'geometryMarginsPx'
      | 'maxExpandPx'
      | 'minNeighborGapPx'
    >
  >
): OcrCorrectionsDatabase {
  const db = loadCorrectionsDb();
  const idx = db.frameTemplates.findIndex((t) => t.id === id);
  if (idx >= 0) {
    const merged: FrameTemplate = {
      ...db.frameTemplates[idx],
      ...patch,
    };
    if ('forceSingleBlock' in patch && !patch.forceSingleBlock) delete merged.forceSingleBlock;
    if ('verticalMergeBoost' in patch) {
      const norm = normalizeTemplateBehavior({ verticalMergeBoost: patch.verticalMergeBoost });
      if (norm.verticalMergeBoost) merged.verticalMergeBoost = norm.verticalMergeBoost;
      else delete merged.verticalMergeBoost;
    }
    if ('paddingExpandPx' in patch) {
      const norm = normalizeTemplateBehavior({ paddingExpandPx: patch.paddingExpandPx });
      if (norm.paddingExpandPx) merged.paddingExpandPx = norm.paddingExpandPx;
      else delete merged.paddingExpandPx;
    }
    if ('geometryMarginsPx' in patch) {
      const norm = normalizeTemplateBehavior({ geometryMarginsPx: patch.geometryMarginsPx });
      if (norm.geometryMarginsPx) merged.geometryMarginsPx = norm.geometryMarginsPx;
      else delete merged.geometryMarginsPx;
    }
    if ('maxExpandPx' in patch) {
      const norm = normalizeTemplateBehavior({ maxExpandPx: patch.maxExpandPx });
      if (norm.maxExpandPx) merged.maxExpandPx = norm.maxExpandPx;
      else delete merged.maxExpandPx;
    }
    if ('minNeighborGapPx' in patch) {
      const norm = normalizeTemplateBehavior({ minNeighborGapPx: patch.minNeighborGapPx });
      if (norm.minNeighborGapPx !== undefined) merged.minNeighborGapPx = norm.minNeighborGapPx;
      else delete merged.minNeighborGapPx;
    }
    db.frameTemplates[idx] = merged;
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
    (ig) => isSamePageKey(ig.pageKey, pageKey) && boxesOverlapRatio(ig.bbox, bbox) >= 0.42
  );
}

function rgbToLuma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function rgbToSaturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 24) return 0;
  return (max - min) / Math.max(max, 48);
}

/**
 * Pure RGBA fingerprint extractor shared between canvas UI and automated tests.
 */
export function extractFrameFingerprintFromRgba(
  data: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number
): FrameVisualFingerprint {
  if (w < 8 || h < 8) {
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

  const borderPixels: Array<{ r: number; g: number; b: number; luma: number; dist: number }> = [];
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
        borderPixels.push({ r, g, b, luma: rgbToLuma(r, g, b), dist: 0 });
      } else {
        fillR.push(r);
        fillG.push(g);
        fillB.push(b);
      }
    }
  }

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
  const fillLuma = Math.round(rgbToLuma(fRgb[0], fRgb[1], fRgb[2]));

  // Select the strongest-contrast pixels in the outer band (the actual drawn border stroke,
  // insensitive to a few pixels of leaked interior fill or outer scene margin).
  for (const px of borderPixels) {
    px.dist = Math.abs(px.luma - fillLuma);
  }
  borderPixels.sort((a, b) => b.dist - a.dist);
  const keepCount = Math.max(1, Math.ceil(borderPixels.length * 0.35));
  const selected = borderPixels.slice(0, keepCount);
  const bRgb: [number, number, number] = [
    median(selected.map((p) => p.r), 40),
    median(selected.map((p) => p.g), 40),
    median(selected.map((p) => p.b), 40),
  ];
  const borderLuma = Math.round(rgbToLuma(bRgb[0], bRgb[1], bRgb[2]));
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
    return extractFrameFingerprintFromRgba(new Uint8ClampedArray(0), w, h);
  }
  const data = ctx.getImageData(0, 0, w, h).data;
  return extractFrameFingerprintFromRgba(data, w, h);
}

function colorDist(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export type DetectedFrameGeometry = 'rect_box' | 'spiky' | 'speech' | null;

const RECT_FAMILY_SHAPES = new Set<FrameShape>([
  'rect',
  'dark_box',
  'angular_box',
  'scroll_panel',
  'floating_black',
  'floating_color',
  'chapter_title',
  'caption',
  'chat_blue',
  'phone_message',
  'radio_box',
  'system',
  'system_quest',
  'system_alert',
  'system_reward',
]);

const SPIKY_FAMILY_SHAPES = new Set<FrameShape>(['spiky', 'jagged_burst']);

function templateShapeFamily(shape: FrameShape | undefined): DetectedFrameGeometry {
  if (!shape) return null;
  if (RECT_FAMILY_SHAPES.has(shape)) return 'rect_box';
  if (SPIKY_FAMILY_SHAPES.has(shape)) return 'spiky';
  return 'speech';
}

export function matchFrameTemplate(
  fp: FrameVisualFingerprint,
  templates: FrameTemplate[],
  detectedShape?: DetectedFrameGeometry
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
    const ratioD = Math.min(
      18,
      Math.abs(Math.log(Math.max(0.2, fp.aspectRatio || 1) / Math.max(0.2, t.aspectRatio || 1))) * 12
    );

    let shapeAdj = 0;
    if (detectedShape) {
      const tplFamily = templateShapeFamily(tpl.shape);
      if (tplFamily === detectedShape) {
        shapeAdj = -10;
      } else if (tplFamily !== null) {
        if (detectedShape === 'rect_box' || tplFamily === 'rect_box') {
          shapeAdj = 80;
        } else {
          // Both are speech/spiky character bubbles — gentle preference for exact type
          shapeAdj = 14;
        }
      }
    }

    const score = fillD * 0.45 + borderD * 0.45 + satD + lumaD * 0.35 + ratioD + shapeAdj;
    if (score < bestScore) {
      bestScore = score;
      best = tpl;
    }
  }

  return bestScore <= 68 ? best : null;
}

/**
 * Строгий подбор пользовательского шаблона с поведенческими правилами
 * (forceSingleBlock / verticalMergeBoost / paddingExpandPx).
 * Игнорирует встроенные шаблоны и требует более точного совпадения формы,
 * цвета и пропорций (score <= 40), чтобы случайное белое облачко не влияло
 * на все реплики подряд.
 */
export function matchStrictBehaviorTemplate(
  fp: FrameVisualFingerprint,
  templates: FrameTemplate[],
  detectedShape?: DetectedFrameGeometry
): FrameTemplate | null {
  const behaviorTemplates = templates.filter(hasTemplateBehaviorRules);
  if (behaviorTemplates.length === 0) return null;

  let best: FrameTemplate | null = null;
  let bestScore = Infinity;

  for (const tpl of behaviorTemplates) {
    const t = tpl.fingerprint;
    const fillD = colorDist(fp.fillRgb, t.fillRgb);
    const borderD = colorDist(fp.borderRgb, t.borderRgb);
    const satD = Math.abs(fp.saturation - t.saturation) * 160;
    const lumaD =
      Math.abs(fp.fillLuma - t.fillLuma) * 0.9 + Math.abs(fp.borderLuma - t.borderLuma) * 0.6;
    const ratioDiff = Math.abs(
      Math.log(Math.max(0.2, fp.aspectRatio || 1) / Math.max(0.2, t.aspectRatio || 1))
    );
    // Shape family and frame colors matter more than exact aspect ratio: the same bubble can be stretched.
    const ratioD = Math.min(10, ratioDiff * 7);

    // Если геометрия известна, запрещаем конфликт семейств формы (например rect_box vs oval)
    if (detectedShape) {
      const tplFamily = templateShapeFamily(tpl.shape);
      if (tplFamily !== null && tplFamily !== detectedShape) {
        continue;
      }
    }

    const score = fillD * 0.5 + borderD * 0.5 + satD + lumaD * 0.35 + ratioD;
    if (score < bestScore) {
      bestScore = score;
      best = tpl;
    }
  }

  return bestScore <= 48 ? best : null;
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

  // 1. Apply explicit user text correction rules in a SINGLE non-cascading pass
  //    (longest rule first, already-replaced spans are NEVER re-matched by other rules,
  //     eliminating chained/infinite word expansions like "слово -> слово слово слово").
  const validRules = [...db.textRules]
    .map((rule) => ({
      rule,
      cleanFrom: rule.from.replace(/\s+/g, ' ').trim(),
      cleanTo: collapseOcrRepetitionLoops(rule.to.replace(/\s+/g, ' ').trim()).text,
    }))
    .filter((entry) => {
      if (!entry.cleanFrom || !entry.cleanTo) return false;
      if (entry.cleanFrom.toLowerCase() === entry.cleanTo.toLowerCase()) return false;
      // Ignore corrupted single-word self-expanding rules that inject extra copies of the same word
      const fToks = entry.cleanFrom.toLowerCase().split(/\s+/).filter(Boolean);
      const tToks = entry.cleanTo.toLowerCase().split(/\s+/).filter(Boolean);
      if (fToks.length === 1 && tToks.length > 2 && tToks.includes(fToks[0])) return false;
      return true;
    })
    .sort((a, b) => b.cleanFrom.length - a.cleanFrom.length);

  if (validRules.length > 0) {
    const ruleFromSet = new Set(validRules.map((e) => e.cleanFrom.toLowerCase()));
    const shieldSet = new Set<string>();
    for (const entry of validRules) {
      const normTo = entry.cleanTo.toLowerCase();
      if (normTo.includes(' ') && !ruleFromSet.has(normTo)) {
        shieldSet.add(entry.cleanTo);
      }
    }

    type MatchCandidate = {
      pattern: string;
      isShield: boolean;
      entry?: (typeof validRules)[number];
    };
    const candidates: MatchCandidate[] = [
      ...validRules.map((entry) => ({ pattern: entry.cleanFrom, isShield: false, entry })),
      ...[...shieldSet].map((phrase) => ({ pattern: phrase, isShield: true })),
    ].sort((a, b) => b.pattern.length - a.pattern.length);

    const matchRule = (
      matchText: string
    ): { isShield: true } | { isShield: false; to: string; gender?: SpeakerGender; exactFrom: boolean } | null => {
      const normMatch = matchText.replace(/\s+/g, ' ').trim().toLowerCase();
      for (const c of candidates) {
        if (c.pattern.toLowerCase() === normMatch) {
          if (c.isShield || !c.entry) return { isShield: true };
          return {
            isShield: false,
            to: c.entry.cleanTo,
            gender: c.entry.rule.gender,
            exactFrom: c.entry.cleanFrom.toLowerCase() === unwrapped.toLowerCase(),
          };
        }
      }
      return null;
    };

    const altParts = candidates.map((c) => {
      const flexPattern = c.pattern
        .split(' ')
        .map((part) => escapeRegex(part))
        .join('\\s+');
      const startsWithWord = /^[\p{L}\p{N}]/u.test(c.pattern);
      const endsWithWord = /[\p{L}\p{N}]$/u.test(c.pattern);
      const prefix = startsWithWord ? '(?<![\\p{L}\\p{N}])' : '';
      const suffix = endsWithWord ? '(?![\\p{L}\\p{N}])' : '';
      return `${prefix}${flexPattern}${suffix}`;
    });

    const combinedRe = new RegExp(`(?:${altParts.join('|')})`, 'giu');
    const replaced = next.replace(combinedRe, (match, offset: number, full: string) => {
      const found = matchRule(match);
      if (!found || found.isShield) return match;

      // Preserve case style from the OCR match
      let out = found.to;
      if (match === match.toUpperCase() && match !== match.toLowerCase()) {
        out = found.to.toUpperCase();
      } else if (match[0] === match[0].toUpperCase() && match[0] !== match[0].toLowerCase()) {
        const rest =
          found.to === found.to.toUpperCase() && found.to !== found.to.toLowerCase()
            ? found.to.slice(1).toLowerCase()
            : found.to.slice(1);
        out = found.to.charAt(0).toUpperCase() + rest;
      } else if (
        match === match.toLowerCase() &&
        match !== match.toUpperCase() &&
        found.to === found.to.toUpperCase() &&
        found.to !== found.to.toLowerCase()
      ) {
        out = found.to.toLowerCase();
      }

      // Guard: if rule.to expands a short fragment into a multi-word phrase that already
      // exists right before or after the match, avoid duplicating those words.
      const beforeTail = full.slice(Math.max(0, offset - out.length - 4), offset).trimEnd().toLowerCase();
      const afterHead = full.slice(offset + match.length, offset + match.length + out.length + 4).trimStart().toLowerCase();
      const normOut = out.toLowerCase();
      if (
        normOut.includes(' ') &&
        (beforeTail.endsWith(normOut) || afterHead.startsWith(normOut))
      ) {
        return match;
      }

      if (found.gender && found.exactFrom) {
        genderOverride = found.gender;
      }
      return out;
    });

    if (replaced !== next) {
      next = replaced;
      applied = true;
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
  if (tpl.role === 'male') {
    return {
      gender: 'male',
      reason: `Шаблон рамки «${tpl.label}» (Мужской персонаж)`,
    };
  }
  if (tpl.role === 'female') {
    return {
      gender: 'female',
      reason: `Шаблон рамки «${tpl.label}» (Женский персонаж)`,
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
  const merged = mergeDbs(loadCorrectionsDb(), parsed, { preferIncoming: true });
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
      (item.role !== 'auto_character' &&
        item.role !== 'neutral' &&
        item.role !== 'male' &&
        item.role !== 'female') ||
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
      ...normalizeTemplateBehavior(item),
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
