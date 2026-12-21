import { createWorker, PSM, type Worker } from 'tesseract.js';
import type {
  BubbleOverlay,
  ComicOrigin,
  ComicPage,
  OcrGroupedBlock,
  OcrLanguage,
  OcrLineBox,
  OcrRunResult,
  OcrSelectionMode,
  PipelineMode,
  ReadingDirection,
} from '../types/manga';
import { drawTileSetRegion, type CanvasTileSet } from './canvasCompositor';
import {
  analyzeDialogueLine,
  collapseOcrRepetitionLoops,
  joinBrokenLinePair,
  joinHyphenatedWraps,
  type BubbleFrameKind,
  type SpeakerGender,
} from './voiceAi';
import {
  checkWordInDictionary,
  detectFontStyleFromCanvas,
  stripStraySlashesInsideWords,
  verifyAndRepairTextWithDictionary,
  type DetectedFontStyle,
} from './russianMangaDict';
import { includeOcrFrame } from './ocrSelection';
import {
  countCyrillicAndDigits,
  isConfidentNumericDisplayTitle,
  hasDarkTextOnLightBackground,
  hasUniformChromaticTextOnLightBackground,
  isContourPolygonNearTextBounds,
  isSystemUiEdgeArtifact,
} from './ocrArtworkGuards';
import {
  applyFrameGeometryMargins,
  extractFrameFingerprintFromCanvas,
  hasTemplateBehaviorRules,
  matchStrictBehaviorTemplate,
  type FrameTemplate,
} from './ocrCorrectionsStore';
import {
  buildAdaptiveContourOcrCanvas,
  type ContourPoint,
} from './adaptiveTextContour';

async function yieldToUi(ms = 12): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function matchBehaviorTemplateForCanvasRoi(
  canvas: HTMLCanvasElement,
  roi: { x0: number; y0: number; x1: number; y1: number },
  templates: FrameTemplate[],
  detectedShape?: 'speech' | 'spiky' | 'rect_box' | null
): FrameTemplate | null {
  if (templates.length === 0) return null;
  const rx = Math.max(0, Math.floor(roi.x0));
  const ry = Math.max(0, Math.floor(roi.y0));
  const rw = Math.min(canvas.width - rx, Math.ceil(roi.x1 - rx));
  const rh = Math.min(canvas.height - ry, Math.ceil(roi.y1 - ry));
  if (rw < 14 || rh < 14) return null;
  const sample = document.createElement('canvas');
  const sampleScale = Math.min(1, 96 / rw, 96 / rh);
  sample.width = Math.max(1, Math.round(rw * sampleScale));
  sample.height = Math.max(1, Math.round(rh * sampleScale));
  const sctx = sample.getContext('2d');
  if (!sctx) return null;
  sctx.drawImage(canvas, rx, ry, rw, rh, 0, 0, sample.width, sample.height);
  const fp = extractFrameFingerprintFromCanvas(sample);
  return matchStrictBehaviorTemplate(fp, templates, detectedShape ?? undefined);
}

export type OcrCanvasSource = HTMLCanvasElement | CanvasTileSet;

function isTileSet(src: OcrCanvasSource): src is CanvasTileSet {
  return 'tiles' in src && Array.isArray(src.tiles);
}

function getSourceDims(src: OcrCanvasSource): { width: number; height: number } {
  return isTileSet(src)
    ? { width: src.width, height: src.totalHeight }
    : { width: src.width, height: src.height };
}

function drawSourceRegion(
  src: OcrCanvasSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  ctx: CanvasRenderingContext2D,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  if (isTileSet(src)) {
    drawTileSetRegion(src, sx, sy, sw, sh, ctx, dx, dy, dw, dh);
  } else {
    ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
  }
}

// Persistent hot Tesseract worker pool per language
const workerPool = new Map<string, Promise<Worker>>();
const workerQueue = new Map<string, Promise<unknown>>();
const activeProgressCallbacks = new Map<string, ((status: string, progress: number) => void) | null>();

async function getHotOcrWorker(lang: string): Promise<Worker> {
  const existing = workerPool.get(lang);
  if (existing) return existing;

  const isBundledLang = lang === 'rus';
  const originPrefix =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  const task = createWorker(lang, 1, {
    ...(isBundledLang
      ? {
          workerPath: `${originPrefix}/tesseract/worker.min.js`,
          corePath: `${originPrefix}/tesseract-core`,
          langPath: `${originPrefix}/tessdata`,
          workerBlobURL: false,
          gzip: true,
        }
      : {}),
    logger: (m) => {
      const progressCb = activeProgressCallbacks.get(lang);
      if (!progressCb) return;
      if (m.status === 'recognizing text') {
        progressCb(
          'Распознавание текста в облачках...',
          0.35 + m.progress * 0.55
        );
      } else if (m.status.includes('loading')) {
        progressCb('Загрузка языковой модели OCR...', 0.2);
      }
    },
  }).catch((err) => {
    workerPool.delete(lang);
    throw err;
  });

  workerPool.set(lang, task);
  return task;
}

function enqueueOcrTask<T>(
  lang: string,
  fn: (worker: Worker) => Promise<T>,
  onProgress?: (status: string, progress: number) => void
): Promise<T> {
  const prev = workerQueue.get(lang) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      activeProgressCallbacks.set(lang, onProgress ?? null);
      try {
        const worker = await getHotOcrWorker(lang);
        try {
          return await fn(worker);
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/terminate|worker|crash|memory|timeout/i.test(msg)) {
            workerPool.delete(lang);
            void worker.terminate().catch(() => {});
          }
          throw err;
        }
      } finally {
        activeProgressCallbacks.delete(lang);
      }
    });
  workerQueue.set(lang, next);
  return next;
}

export async function warmUpOcrWorker(lang: OcrLanguage = 'rus'): Promise<void> {
  try {
    await enqueueOcrTask(lang, async () => undefined);
  } catch {
    // Warmup errors are non-fatal; OCR retries when requested
  }
}

/**
 * Finds a quiet horizontal seam near targetY so OCR strip boundaries do not slice bubbles in half.
 */
export function findQuietGutterY(
  src: OcrCanvasSource,
  targetY: number,
  searchHalfRange = 140
): number {
  const { width, height } = getSourceDims(src);
  const clamped = Math.max(0, Math.min(height, Math.round(targetY)));
  if (clamped <= 24 || clamped >= height - 24) return clamped;

  const y0 = Math.max(0, clamped - searchHalfRange);
  const y1 = Math.min(height, clamped + searchHalfRange);
  const scanH = y1 - y0;
  if (scanH < 16) return clamped;

  const sampleW = 160;
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sampleW;
  sampleCanvas.height = scanH;
  const ctx = sampleCanvas.getContext('2d');
  if (!ctx) return clamped;

  drawSourceRegion(src, 0, y0, width, scanH, ctx, 0, 0, sampleW, scanH);
  const data = ctx.getImageData(0, 0, sampleW, scanH).data;

  let bestY = clamped;
  let bestScore = Infinity;

  for (let row = 2; row < scanH - 2; row += 2) {
    let rowDiff = 0;
    const rowOff = row * sampleW * 4;
    const prevOff = (row - 2) * sampleW * 4;
    for (let x = 4; x < sampleW - 4; x += 2) {
      const idx = rowOff + x * 4;
      const pidx = prevOff + x * 4;
      const g = data[idx] * 0.3 + data[idx + 1] * 0.59 + data[idx + 2] * 0.11;
      const gx = data[idx - 8] * 0.3 + data[idx - 7] * 0.59 + data[idx - 6] * 0.11;
      const gy = data[pidx] * 0.3 + data[pidx + 1] * 0.59 + data[pidx + 2] * 0.11;
      rowDiff += Math.abs(g - gx) + Math.abs(g - gy);
    }
    const distancePenalty = Math.abs(y0 + row - clamped) * 0.35;
    const score = rowDiff + distancePenalty;
    if (score < bestScore) {
      bestScore = score;
      bestY = y0 + row;
    }
  }

  return bestY;
}

const RUSSIAN_VOWELS_RE = /[аеёиоуыэюя]/i;
const VALID_CONSONANT_INTERJECTIONS = new Set([
  'хм', 'тсс', 'брр', 'грр', 'пф', 'пфф', 'кхм', 'чшш', 'чш', 'мда', 'мм', 'ммм', 'гм',
]);
const VALID_SINGLE_WORDS = new Set(['я', 'а', 'и', 'о', 'у', 'э']);
const CJK_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/gu;
const HERO_RANK_TOKEN_RE = /^(?:SSS|SS|[SABCDEF])(?:\+{1,2}|-{1,2})?$/;
const STANDALONE_HERO_RANK_RE = /^(?:(?:SSS|SS)(?:\+{1,2}|-{1,2})?|[SABCDEF](?:\+{1,2}|-{1,2}|[!?]))$/;

function isHeroRankToken(token: string): boolean {
  const stripped = token.replace(/^[.,!?;:…—–'"«»„“”()[\]]+|[.,!?;:…—–'"«»„“”()[\]]+$/gu, '');
  return HERO_RANK_TOKEN_RE.test(stripped);
}

function isDegenerateShortRepetition(text: string): boolean {
  const tokens = text
    .toLowerCase()
    .split(/[\s.,!?;:…—–\-'"«»„“”()[\]]+/)
    .filter((t) => t.length > 0 && /[а-яёa-z]/i.test(t));
  if (tokens.length < 3) return false;
  for (let i = 0; i <= tokens.length - 3; i++) {
    const tok = tokens[i];
    if (
      tok.length <= 3 &&
      tok === tokens[i + 1] &&
      tok === tokens[i + 2] &&
      !SHORT_RUSSIAN_INTERJECTIONS.has(tok) &&
      !VALID_SINGLE_WORDS.has(tok)
    ) {
      return true;
    }
  }
  return false;
}

function isValidComicText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const cjkLetters = trimmed.match(CJK_CHAR_RE) ?? [];
  const cyrillicLetters = trimmed.match(/[а-яёА-ЯЁ]/gu) ?? [];
  const digits = trimmed.match(/\p{N}/gu) ?? [];
  const alphanumeric = trimmed.match(/[\p{L}\p{N}]/gu) ?? [];

  // Reject Chinese/Japanese/Korean decorative glyphs / watermarks
  if (cjkLetters.length > 0 && cjkLetters.length >= cyrillicLetters.length) {
    return false;
  }

  // Allow standalone Latin hero rank grades used in Korean manhwa (e.g. "S+", "SS", "SSS+", "A-", "F!")
  const bareRankTrimmed = trimmed.replace(/^[.,;:…—–'"«»„“”()[\]\s]+|[.,;:…—–'"«»„“”()[\]\s]+$/gu, '');
  if (cyrillicLetters.length === 0) {
    return STANDALONE_HERO_RANK_RE.test(bareRankTrimmed);
  }

  // Reject CJK-as-Cyrillic repetitive short gibberish (e.g. "сай. сай. сай.")
  if (isDegenerateShortRepetition(trimmed)) {
    return false;
  }

  if (cyrillicLetters.length === 1) {
    const bare = trimmed.replace(/[.,!?;:…—–\-'"«»„“”()[\]\s]/g, '').toLowerCase();
    const hasSentencePunct = /[!?…]/.test(trimmed);
    if (!hasSentencePunct || !VALID_SINGLE_WORDS.has(bare) || digits.length > 0) {
      return false;
    }
  }

  // Reject UI watermark/comment IP or number-heavy lines (e.g. "125.134 ТГ", "180.71 А", "41109")
  if (digits.length > 0 && cyrillicLetters.length < 4) return false;
  if (digits.length > cyrillicLetters.length) return false;

  // Strip normal punctuation so short bubbles like "АХ..." or "ДА?!" are NOT rejected
  const nonSpace = trimmed.replace(/\s+/g, '');
  const withoutPunct = nonSpace.replace(/[.,!?;:…—–\-'"«»„“”()[\]]/g, '');
  if (!withoutPunct) return false;
  const alphanumericRatio = alphanumeric.length / Math.max(1, withoutPunct.length);
  if (alphanumericRatio < 0.52) return false;

  // Reject pure vertical line / screentone artifacts like "III", "lll", "|||"
  if (
    cyrillicLetters.length <= 3 &&
    /^[Il|!.;:,_-]+$/i.test(nonSpace) &&
    !/^(иль|или|ли)$/i.test(nonSpace)
  ) {
    return false;
  }

  // Reject tiny circular comment icon artifacts ("оо", "оэ", "эо") when there is no sentence punctuation
  if (
    !/[!?…]/.test(trimmed) &&
    cyrillicLetters.length <= 3 &&
    /^(?:о{2,3}|оэ|эо)$/iu.test(withoutPunct)
  ) {
    return false;
  }

  // Reject short consonant-only gibberish from fingers/clothing folds/hangul SFX (e.g. "ГТ", "КВ", "РП")
  const tokens = trimmed
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/^[^а-яё]+|[^а-яё]+$/giu, ''))
    .filter(Boolean);
  const meaningfulTokens = tokens.filter(
    (t) =>
      (t.length >= 2 && RUSSIAN_VOWELS_RE.test(t)) ||
      VALID_CONSONANT_INTERJECTIONS.has(t) ||
      VALID_SINGLE_WORDS.has(t)
  );
  if (meaningfulTokens.length === 0) return false;
  if (cyrillicLetters.length <= 6 && tokens.length >= 2 && meaningfulTokens.length < tokens.length * 0.5) {
    return false;
  }

  return true;
}

function hasImplausibleRussianGlyphSpacing(
  text: string,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  maxRatio = 0.95
): boolean {
  const trimmed = text.trim();
  if (!trimmed || STANDALONE_HERO_RANK_RE.test(trimmed)) return false;
  const letterCount = (trimmed.match(/[а-яёa-z]/giu) ?? []).length;
  if (letterCount === 0) return false;

  // Short Russian interjections & ellipsis/hyphenated speech bubbles ("АХ...", "НАКОНЕЦ-ТО...")
  // naturally have wide dot/hyphen/space spans relative to their 2-9 Cyrillic letters.
  const bare = trimmed.toLowerCase().replace(/[^а-яё]+/giu, '');
  if (SHORT_RUSSIAN_INTERJECTIONS.has(bare)) return false;
  if (/[…!?]|\.{2,}/.test(trimmed) && letterCount <= 12) return false;

  const width = Math.max(0, bbox.x1 - bbox.x0);
  const height = Math.max(1, bbox.y1 - bbox.y0);
  if (height < 7 || width < height * 0.8) return false;

  const punctCount = (trimmed.match(/[.,!?;:…—–\-'"«»„“”()[\]]/g) ?? []).length;
  const spaceCount = (trimmed.match(/\s+/g) ?? []).length;
  const visualUnits = letterCount + punctCount * 0.45 + spaceCount * 0.45;

  // Russian glyphs normally occupy substantially less than one line-height each.
  // Dense CJK title lettering misread as a few Cyrillic letters produces a much wider ratio.
  return width / (height * Math.max(1, visualUnits)) > maxRatio;
}

function rejoinSpacedCharacters(text: string): string {
  const standaloneWords = new Set(['я', 'и', 'а', 'в', 'к', 'с', 'о', 'у']);
  return text.replace(
    /(?<!\p{L})(?:\p{L}\s+){1,}\p{L}(?!\p{L})/gu,
    (sequence) => {
      const letters = sequence.match(/\p{L}/gu) ?? [];
      if (letters.every((letter) => standaloneWords.has(letter.toLowerCase()))) {
        return sequence;
      }
      return letters.join('');
    }
  );
}

export function fixNumericOrdinalConfusions(text: string): string {
  // Fix bold/stylized digits misread as Cyrillic letters strictly inside Russian ordinal tokens:
  //   "5Ё-ГО" / "5 Ё-ГО" / "5Е-ГО" / "5ЁГО" -> "52-ГО"
  //   "8О-ГО" / "1О-Й" / "1ОГО" -> "80-ГО" / "10-Й" / "10-ГО"
  //   "З-Й" / "1З-ГО" -> "3-Й" / "13-ГО"
  //   "Б-ГО" / "5Б-ГО" -> "6-ГО" / "56-ГО"
  const ORD_ALL = 'ГО|ОГО|МУ|ОМУ|М|ОМ|Й|ОЙ|Я|ЯЯ|Х|ЫХ|Е|ОЕ|го|ого|му|ому|м|ом|й|ой|я|яя|х|ых|е|ое';
  const ORD_GO = 'ГО|ОГО|МУ|ОМУ|го|ого|му|ому';
  return text
    // 2 misread as Ё/ё or Е/е
    .replace(
      new RegExp(`(\\d)\\s*[Ёё](-?(?:${ORD_ALL}))(?![\\p{L}\\d])`, 'gu'),
      '$12$2'
    )
    .replace(
      new RegExp(`(\\d)[Ее](-?(?:${ORD_GO}))(?![\\p{L}\\d])`, 'gu'),
      '$12$2'
    )
    // 0 misread as О/о after a digit (requires leading digit so "О-Й" is never rewritten)
    .replace(
      new RegExp(`(\\d)[Оо](-?(?:${ORD_ALL}))(?![\\p{L}\\d])`, 'gu'),
      '$10$2'
    )
    // 3 misread as З/з (standalone requires hyphen; after digit hyphen is optional)
    .replace(
      new RegExp(`(?<![\\p{L}\\d])[Зз](-(?:${ORD_ALL}))(?![\\p{L}\\d])`, 'gu'),
      '3$1'
    )
    .replace(
      new RegExp(`(\\d)\\s*[Зз](-?(?:${ORD_ALL}))(?![\\p{L}\\d])`, 'gu'),
      '$13$2'
    )
    // 6 misread as Б/б (standalone requires uppercase Б + hyphen; after digit hyphen is optional)
    .replace(
      new RegExp(`(?<![\\p{L}\\d])Б(-(?:${ORD_ALL}))(?![\\p{L}\\d])`, 'gu'),
      '6$1'
    )
    .replace(
      new RegExp(`(\\d)\\s*[Бб](-?(?:${ORD_ALL}))(?![\\p{L}\\d])`, 'gu'),
      '$16$2'
    )
    // Ensure hyphen before GO/OGO/MU/OMU when digit sits immediately before suffix (e.g. "52ГО" -> "52-ГО")
    .replace(
      new RegExp(`(\\d[0236])(${ORD_GO})(?![\\p{L}\\d])`, 'gu'),
      '$1-$2'
    );
}

function stripUnmatchedEdgeQuotes(text: string): string {
  const quoteChars = text.match(/["„“”«»]/g) ?? [];
  if (quoteChars.length % 2 === 1) {
    return text.replace(/^["„“”«»]+\s*/u, '').replace(/\s*["„“”«»]+$/u, '').trim();
  }
  return text;
}

function normalizeLatinHomoglyphsToCyrillic(text: string): string {
  return text.replace(/[\p{L}]+/gu, (word) => {
    if (isHeroRankToken(word)) return word;
    if (!/[A-Za-z]/.test(word)) return word;
    // Only convert tokens made 100% of Cyrillic letters + Latin lookalikes (e.g. "AX...", "HAKOHEU"->"НАКОНЕ...", "HАКОНЕЦ-ТО")
    let out = '';
    for (const ch of word) {
      if (/[а-яёА-ЯЁ]/.test(ch)) {
        out += ch;
      } else if (LATIN_TO_CYRILLIC_LOOKALIKES[ch]) {
        out += LATIN_TO_CYRILLIC_LOOKALIKES[ch];
      } else {
        return word;
      }
    }
    // Avoid converting valid English abbreviations unless already mixed with Cyrillic or clearly Russian interjection ("AX","OX","ЭХ")
    const hasCyr = /[а-яёА-ЯЁ]/.test(word);
    const low = out.toLowerCase();
    if (hasCyr || low === 'ах' || low === 'ох' || low === 'эх' || low === 'ух' || low === 'ха' || low === 'хе' || low === 'хо' || low === 'на' || low === 'не' || low === 'но' || low === 'то' || low === 'по' || low === 'он' || low === 'мы' || low === 'ты') {
      return out;
    }
    return word;
  });
}

function cleanLine(raw: string, mode: PipelineMode, userWords?: Set<string>): string {
  let s = rejoinSpacedCharacters(raw.replace(/\s+/g, ' ').trim());
  s = normalizeLatinHomoglyphsToCyrillic(s);
  // Fix common Cyrillic/symbol OCR misreads on bold uppercase manga letters (e.g. "ФУ" -> "0$" / "O$" / "О$" / "Ф$")
  // IMPORTANT: run these BEFORE stripping stray $ next to Cyrillic letters!
  s = s
    .replace(/(?<![\p{L}\d])[ФОO0][\$§](?![\p{L}\d])/gu, 'ФУ')
    .replace(/(?<![\p{L}\d])[фоo][\$§](?![\p{L}\d])/gu, 'фу')
    .replace(/([\p{Script=Cyrillic}])[\$§]+/gu, '$1')
    .replace(/[\$§]+([\p{Script=Cyrillic}])/gu, '$1');
  s = fixNumericOrdinalConfusions(s);
  // Merge stray OCR slashes inside Cyrillic words (e.g. "П/ЛЕВАТЬ" / "П/ ЛЕВАТЬ" -> "ПЛЕВАТЬ")
  // BEFORE stripShortNoise runs so the leading fragment isn't dropped
  s = stripStraySlashesInsideWords(s);
  s = s.replace(/^(?:[БВГДЖЗЙКЛМНПРСТФХЦЧШЩЪЬ]{4,}|[АЕЁИОУЫЭЮЯ][БВГДЖЗЙКЛМНПРСТФХЦЧШЩЪЬ]{3,})\s+(?=\p{L})/u, '');

  const meaningfulShortTokens = new Set([
    'я', 'и', 'а', 'в', 'к', 'с', 'о', 'у', 'не', 'ни', 'но', 'на', 'по',
    'за', 'из', 'от', 'до', 'то', 'ли', 'же', 'он', 'мы', 'ты', 'вы',
    'да', 'нет', 'ну', 'ах', 'ох', 'эх', 'ух', 'ой', 'ай', 'хм', 'эй', 'фу', 'оу',
    'аа', 'оо', 'ээ', 'уу', 'ии', 'мм', 'ха', 'хи', 'хе', 'хо', 'гы', 'га', 'ба',
    'аха', 'ого', 'эге', 'тс', 'тсс', 'бр', 'брр', 'пф', 'пфф', 'ура',
  ]);

  const rawTokens = s.split(/\s+/).filter(Boolean);
  const hasRealRussianWord = rawTokens.some((tok) => {
    const letters = tok.replace(/[^а-яёА-ЯЁ]/g, '');
    return letters.length >= 3 && RUSSIAN_VOWELS_RE.test(letters);
  });

  const stripShortNoise = (value: string) =>
    value
      .replace(CJK_CHAR_RE, ' ')
      .split(/\s+/)
      .filter((token) => {
        if (!token) return false;
        // Reject stray "0$" / "$0" currency OCR glitches that aren't real amounts
        if (/^[\$§€£¥]*0[\$§€£¥]+$|^[\$§€£¥]+0[\$§€£¥]*$/.test(token)) return false;
        // Preserve Latin hero rank grades (S, A, B, C, D, E, F, SS, SSS, S+, A-, etc.)
        if (isHeroRankToken(token)) return true;
        const normalized = token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const cyrCount = (normalized.match(/[а-яё]/gi) ?? []).length;
        const digitCount = (normalized.match(/\d/g) ?? []).length;
        if (digitCount > 0 && cyrCount === 0) {
          // Keep clean numbers ONLY when part of a real Russian sentence (e.g. "5700 ЗНАКОВ")
          return hasRealRussianWord && /^\d{1,6}$/.test(normalized);
        }
        return (
          (cyrCount >= 2 && (RUSSIAN_VOWELS_RE.test(normalized) || VALID_CONSONANT_INTERJECTIONS.has(normalized))) ||
          meaningfulShortTokens.has(normalized.replace(/[^а-яё]/gi, ''))
        );
      })
      .join(' ');

  if (mode === 'legacy') {
    s = s.replace(/[|_~*=/\\^°¬©®™[\]{}]/g, '');
    s = s.replace(/\.{2,}/g, '.').replace(/!{2,}/g, '!');
    const allowed = new Set(['я', 'и', 'а', 'в', 'к', 'с', 'о', 'у']);
    s = s
      .split(/\s+/)
      .filter((w) => !(w.length === 1 && !allowed.has(w.toLowerCase())))
      .join(' ');
    return stripShortNoise(s.trim());
  }
  const cleaned = stripUnmatchedEdgeQuotes(
    joinHyphenatedWraps(
      stripShortNoise(
        s
          .replace(/[|_~^°¬©®™[\]{}`´′″•·¨¸\\]/g, ' ')
          .replace(/(?:^|\s)\/+(?=\s|$|\p{L})/gu, ' ')
          .replace(/(?<=\s|^|\p{L})\/+(?=\s|$)/gu, ' ')
          .replace(/\s+/g, ' ')
          .replace(/([!?…])\s*[,;:'`´′″•·¨¸]+$/u, '$1')
          .trim()
      )
    )
  );
  const repaired = verifyAndRepairTextWithDictionary(cleaned, {
    fontStyle: 'print',
    userWords,
  }).text;
  return collapseOcrRepetitionLoops(fixNumericOrdinalConfusions(repaired)).text;
}

interface RawBox {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  speakerName?: string;
  isNarrationBox?: boolean;
  frameKind?: BubbleFrameKind;
  roiGroupId?: string;
  isHeaderCandidate?: boolean;
  contourPolygon?: ContourPoint[];
}

function boxIoU(
  a: { x0: number; y0: number; x1: number; y1: number },
  b: { x0: number; y0: number; x1: number; y1: number }
): number {
  const interX = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const interY = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  if (interX <= 0 || interY <= 0) return 0;
  const inter = interX * interY;
  const areaA = Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0));
  const areaB = Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
  return inter / Math.min(areaA, areaB);
}

function tokenOverlapSimilarity(a: string, b: string): number {
  const toks = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^а-яёa-z0-9\s]/giu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);
  const ta = toks(a);
  const tb = toks(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const setA = new Set(ta);
  const setB = new Set(tb);
  let shared = 0;
  for (const w of setA) {
    if (setB.has(w)) shared++;
  }
  return shared / Math.min(setA.size, setB.size);
}

function mergeDualPassBoxes(primary: RawBox[], secondary: RawBox[]): RawBox[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^а-яёa-z0-9]/giu, '');
  const merged: RawBox[] = [...primary];
  for (const cand of secondary) {
    const overlapIdx = merged.findIndex((m) => {
      if (boxIoU(m.bbox, cand.bbox) > 0.22) return true;
      const yInter = Math.max(0, Math.min(m.bbox.y1, cand.bbox.y1) - Math.max(m.bbox.y0, cand.bbox.y0));
      const minH = Math.max(1, Math.min(m.bbox.y1 - m.bbox.y0, cand.bbox.y1 - cand.bbox.y0));
      if (yInter / minH < 0.48) return false;
      const xInter = Math.max(0, Math.min(m.bbox.x1, cand.bbox.x1) - Math.max(m.bbox.x0, cand.bbox.x0));
      if (xInter <= 0) return false;
      const a = norm(m.text);
      const b = norm(cand.text);
      if (a && b && (a.includes(b) || b.includes(a))) return true;
      // Fuzzy token overlap catches overlapping duplicates with a 1-letter OCR typo
      return tokenOverlapSimilarity(m.text, cand.text) >= 0.65;
    });
    if (overlapIdx === -1) {
      merged.push(cand);
    } else {
      const existing = merged[overlapIdx];
      const existingLetters = (existing.text.match(/\p{L}/gu) ?? []).length;
      const candLetters = (cand.text.match(/\p{L}/gu) ?? []).length;
      const candExtendsExisting =
        candLetters > existingLetters + 1 &&
        norm(cand.text).includes(norm(existing.text)) &&
        cand.confidence >= 52;
      const candScore = cand.confidence + Math.min(28, candLetters * 2.1);
      const existScore = existing.confidence + Math.min(28, existingLetters * 2.1);
      const candIsFullRoiRect =
        Boolean(cand.roiGroupId?.startsWith('roi-')) &&
        cand.frameKind === 'rect_box' &&
        !existing.roiGroupId;
      const existIsFullRoiRect =
        Boolean(existing.roiGroupId?.startsWith('roi-')) &&
        existing.frameKind === 'rect_box' &&
        !cand.roiGroupId;
      const combinedSpeechFrame =
        candIsFullRoiRect || existIsFullRoiRect
          ? 'rect_box'
          : existing.frameKind === 'speech' || existing.frameKind === 'spiky'
            ? existing.frameKind
            : cand.frameKind === 'speech' || cand.frameKind === 'spiky'
              ? cand.frameKind
              : existing.frameKind ?? cand.frameKind;
      const combinedIsNarration =
        combinedSpeechFrame === 'rect_box'
          ? true
          : combinedSpeechFrame === 'speech' || combinedSpeechFrame === 'spiky'
            ? false
            : Boolean(existing.isNarrationBox && cand.isNarrationBox);
      const combinedIsHeader =
        combinedSpeechFrame === 'speech' || combinedSpeechFrame === 'spiky'
          ? false
          : existing.isHeaderCandidate || cand.isHeaderCandidate;
      const bestPoly = cand.contourPolygon ?? existing.contourPolygon;

      if (candExtendsExisting || candScore > existScore + 4) {
        merged[overlapIdx] = {
          ...cand,
          isNarrationBox: combinedIsNarration,
          frameKind: combinedSpeechFrame,
          roiGroupId: existing.roiGroupId ?? cand.roiGroupId,
          isHeaderCandidate: combinedIsHeader,
          contourPolygon: bestPoly,
        };
      } else if (candIsFullRoiRect) {
        merged[overlapIdx] = {
          ...existing,
          isNarrationBox: true,
          frameKind: 'rect_box',
          roiGroupId: cand.roiGroupId,
          isHeaderCandidate: true,
          contourPolygon: bestPoly,
        };
      } else if (
        (combinedSpeechFrame === 'speech' || combinedSpeechFrame === 'spiky') &&
        (existing.isNarrationBox || existing.isHeaderCandidate)
      ) {
        merged[overlapIdx] = {
          ...existing,
          isNarrationBox: false,
          isHeaderCandidate: false,
          frameKind: combinedSpeechFrame,
          roiGroupId: existing.roiGroupId ?? cand.roiGroupId,
          contourPolygon: bestPoly,
        };
      } else if (!existing.roiGroupId && cand.roiGroupId) {
        merged[overlapIdx] = {
          ...existing,
          roiGroupId: cand.roiGroupId,
          contourPolygon: bestPoly,
        };
      } else if (!existing.contourPolygon && cand.contourPolygon) {
        merged[overlapIdx] = {
          ...existing,
          contourPolygon: cand.contourPolygon,
        };
      }
    }
  }
  return merged;
}

function joinClusterLines(items: RawBox[], userWords?: Set<string>): string {
  const normLine = (s: string) => s.toLowerCase().replace(/[^а-яёa-z0-9]/giu, '');
  let out = '';
  const seenExactLines = new Set<string>();
  for (const item of items) {
    const t = item.text.trim();
    if (!t) continue;
    const key = normLine(t);
    // Drop exact duplicate line fragments (>= 4 chars) inside the same bubble
    if (key.length >= 4 && seenExactLines.has(key)) continue;
    if (key.length >= 4) seenExactLines.add(key);
    // Join Russian/Latin hyphenated line wraps cleanly: "НЕЗНАКОМЫЙ ПО-" + "ТОЛОК" -> "НЕЗНАКОМЫЙ ПОТОЛОК"
    out = out ? joinBrokenLinePair(out, t) : t;
  }
  const repaired = verifyAndRepairTextWithDictionary(
    joinHyphenatedWraps(rejoinSpacedCharacters(out.replace(/\s+/g, ' ').trim())),
    { fontStyle: 'print', userWords }
  ).text;
  return collapseOcrRepetitionLoops(repaired).text;
}

function clusterAndSortBoxes(
  rawBoxes: RawBox[],
  direction: ReadingDirection,
  mode: PipelineMode,
  userWords?: Set<string>,
  selectionMode: OcrSelectionMode = 'combined',
  pageHeight = Number.POSITIVE_INFINITY
): { lines: OcrLineBox[]; groupedBlocks: OcrGroupedBlock[] } {
  rawBoxes = rawBoxes.filter((box) =>
    !isSystemUiEdgeArtifact(box.text, box.bbox, pageHeight, box.frameKind)
  );
  if (selectionMode !== 'combined') {
    rawBoxes = rawBoxes.filter((box) => includeOcrFrame(box.frameKind, selectionMode));
  }
  if (rawBoxes.length === 0) {
    return { lines: [], groupedBlocks: [] };
  }

  if (mode === 'legacy') {
    const sorted = [...rawBoxes].sort((a, b) => {
      if (a.bbox.y0 !== b.bbox.y0) return a.bbox.y0 - b.bbox.y0;
      return a.bbox.x0 - b.bbox.x0;
    });

    const lines: OcrLineBox[] = [];
    const groupedBlocks: OcrGroupedBlock[] = [];
    let currentGroup = 1;
    let prevBottom = -1;
    let prevRight = -1;
    let prevY = -1;
    let prevH = 0;

    let accText = '';
    let accConf = 0;
    let accCount = 0;
    let accBox: { x0: number; y0: number; x1: number; y1: number } | null = null;

    sorted.forEach((box, idx) => {
      const h = box.bbox.y1 - box.bbox.y0;
      if (prevBottom >= 0) {
        const vGap = box.bbox.y0 - prevBottom;
        const hGap = box.bbox.x0 - prevRight;
        const lineH = Math.max(h, prevH);
        const newBubble =
          vGap > Math.max(12, lineH * 1.45) ||
          (box.bbox.y0 - prevY < lineH * 0.6 && hGap > lineH * 1.5);
        if (newBubble) {
          const analysis = analyzeDialogueLine({ text: accText.trim(), mode: 'legacy' });
          groupedBlocks.push({
            id: currentGroup,
            text: accText.trim(),
            confidence: Math.round(accConf / Math.max(1, accCount)),
            gender: analysis.gender,
            emotion: analysis.emotion,
            genderReason: analysis.reason,
            aiConfidence: analysis.confidence,
            bbox: accBox ?? undefined,
          });
          currentGroup++;
          accText = '';
          accConf = 0;
          accCount = 0;
          accBox = null;
        }
      }
      const nextText = box.text.trim();
      accText = accText ? joinBrokenLinePair(accText, nextText) : nextText;
      accConf += box.confidence;
      accCount++;
      accBox = accBox
        ? {
            x0: Math.min(accBox.x0, box.bbox.x0),
            y0: Math.min(accBox.y0, box.bbox.y0),
            x1: Math.max(accBox.x1, box.bbox.x1),
            y1: Math.max(accBox.y1, box.bbox.y1),
          }
        : { ...box.bbox };
      prevBottom = box.bbox.y1;
      prevRight = box.bbox.x1;
      prevY = box.bbox.y0;
      prevH = h;

      const lineAnalysis = analyzeDialogueLine({ text: box.text, mode: 'legacy' });
      lines.push({
        id: `line-${idx}`,
        order: idx + 1,
        bubbleGroup: currentGroup,
        text: box.text,
        confidence: Math.round(box.confidence),
        bbox: box.bbox,
        inferredGender: lineAnalysis.gender,
      });
    });

    if (accText.trim()) {
      const analysis = analyzeDialogueLine({ text: accText.trim(), mode: 'legacy' });
      groupedBlocks.push({
        id: currentGroup,
        text: accText.trim(),
        confidence: Math.round(accConf / Math.max(1, accCount)),
        gender: analysis.gender,
        emotion: analysis.emotion,
        genderReason: analysis.reason,
        aiConfidence: analysis.confidence,
        bbox: accBox ?? undefined,
      });
    }

    return { lines, groupedBlocks };
  }

  // Fixed Pipeline: cluster nearby lines inside each bubble/caption box without merging distant bubbles
  const clusters: RawBox[][] = [];
  const used = new Set<number>();

  for (let i = 0; i < rawBoxes.length; i++) {
    if (used.has(i)) continue;
    const queue = [i];
    used.add(i);
    const cluster: RawBox[] = [];

    while (queue.length > 0) {
      const idx = queue.shift()!;
      const curr = rawBoxes[idx];
      cluster.push(curr);

      const currH = Math.max(14, curr.bbox.y1 - curr.bbox.y0);
      for (let j = 0; j < rawBoxes.length; j++) {
        if (used.has(j)) continue;
        const cand = rawBoxes[j];

        // Lines from the exact same isolated comic bubble ROI belong together
        if (curr.roiGroupId && cand.roiGroupId && curr.roiGroupId === cand.roiGroupId) {
          used.add(j);
          queue.push(j);
          continue;
        }
        // Separate distinct ROI bubbles if they are clearly separated
        if (curr.roiGroupId && cand.roiGroupId && curr.roiGroupId !== cand.roiGroupId) {
          continue;
        }

        // Don't merge dark narration boxes with white speech bubbles
        if (Boolean(curr.isNarrationBox) !== Boolean(cand.isNarrationBox)) continue;

        const candH = Math.max(14, cand.bbox.y1 - cand.bbox.y0);
        const refH = Math.max(currH, candH);

        const xOverlap =
          Math.min(curr.bbox.x1, cand.bbox.x1) - Math.max(curr.bbox.x0, cand.bbox.x0);
        const yDist = Math.max(
          0,
          Math.max(curr.bbox.y0 - cand.bbox.y1, cand.bbox.y0 - curr.bbox.y1)
        );
        const xDist = Math.max(
          0,
          Math.max(curr.bbox.x0 - cand.bbox.x1, cand.bbox.x0 - curr.bbox.x1)
        );
        const sameRow =
          Math.abs((curr.bbox.y0 + curr.bbox.y1) / 2 - (cand.bbox.y0 + cand.bbox.y1) / 2) <
          refH * 0.55;

        if (
          (xOverlap > -refH * 0.35 && yDist < refH * 1.15) ||
          (sameRow && xDist < refH * 1.1)
        ) {
          used.add(j);
          queue.push(j);
        }
      }
    }
    clusters.push(cluster);
  }

  const bubbleInfos = clusters.map((items) => {
    items.sort((a, b) => {
      const aCy = (a.bbox.y0 + a.bbox.y1) / 2;
      const bCy = (b.bbox.y0 + b.bbox.y1) / 2;
      const avgH = (a.bbox.y1 - a.bbox.y0 + (b.bbox.y1 - b.bbox.y0)) / 2;
      if (Math.abs(aCy - bCy) > avgH * 0.52) {
        return aCy - bCy;
      }
      return direction === 'rtl' ? b.bbox.x1 - a.bbox.x1 : a.bbox.x0 - b.bbox.x0;
    });

    const minX = Math.min(...items.map((x) => x.bbox.x0));
    const minY = Math.min(...items.map((x) => x.bbox.y0));
    const maxX = Math.max(...items.map((x) => x.bbox.x1));
    const maxY = Math.max(...items.map((x) => x.bbox.y1));

    return { items, minX, minY, maxX, maxY };
  });

  bubbleInfos.sort((a, b) => {
    if (direction === 'vertical') {
      if (Math.abs(a.minY - b.minY) > 26) return a.minY - b.minY;
      return a.minX - b.minX;
    }
    if (direction === 'rtl') {
      if (Math.abs(a.minY - b.minY) > 100) return a.minY - b.minY;
      return b.maxX - a.maxX;
    }
    if (Math.abs(a.minY - b.minY) > 100) return a.minY - b.minY;
    return a.minX - b.minX;
  });

  const lines: OcrLineBox[] = [];
  const groupedBlocks: OcrGroupedBlock[] = [];
  let lineOrder = 1;
  let prevSpeakerGender: SpeakerGender | undefined;

  const commentBands: Array<{ y0: number; y1: number }> = [];
  const COMMENT_UI_RE =
    /(?:комментари|топовый\s+комм|все\s+коммент|пожаловат|ответит|часов\s+назад|дней\s+назад|автор\s+только|обзор\s+на\s+\d|сериализац|выгорани|веб-новелл|вебтун|исекай|лмао|лол\b|бедный\s+автор|держись\s+там|знаков\.\s*это|т_т|ким\s+сану|ким\s+сону|ходячий\s+ии|лайкни\s+этот|аяйкни)/iu;
  for (const bi of bubbleInfos) {
    const t = joinClusterLines(bi.items, userWords);
    if (COMMENT_UI_RE.test(t) || /^\s*\d{2,3}\.\d{2,3}\s+/.test(t)) {
      commentBands.push({ y0: bi.minY, y1: bi.maxY });
    }
  }
  const commentFeedMinY = commentBands.length >= 2 ? Math.min(...commentBands.map((b) => b.y0)) - 120 : Infinity;
  const commentFeedMaxY = commentBands.length >= 2 ? Math.max(...commentBands.map((b) => b.y1)) + 120 : -Infinity;

  bubbleInfos.forEach((bubble, bIdx) => {
    const groupNum = bIdx + 1;
    const text = joinClusterLines(bubble.items, userWords);
    if (!isValidComicText(text)) return;

    // Hard guard against 1-3 char non-word sword/armor/crystal hallucinations (e.g. "ФО", "ЫХ", "ВЕ").
    // Note: custom-dictionary.txt (275k forms) includes obscure 2-letter tokens like "фо" and "ве",
    // so <= 2 Cyrillic letters without punctuation must match real interjections / common words.
    const blkCyrCount = (text.match(/[а-яё]/gi) ?? []).length;
    if (blkCyrCount <= 3 && !/[!?…]/.test(text)) {
      const bareBlk = text.toLowerCase().replace(/[^а-яё]+/giu, '');
      const isCommonTwo =
        bareBlk.length <= 2 &&
        (COMMON_2LETTER_RUSSIAN_WORDS.has(bareBlk) ||
          SHORT_RUSSIAN_INTERJECTIONS.has(bareBlk) ||
          VALID_CONSONANT_INTERJECTIONS.has(bareBlk) ||
          Boolean(userWords?.has(bareBlk)));
      const inDictOrInterj =
        bareBlk.length <= 2
          ? isCommonTwo
          : SHORT_RUSSIAN_INTERJECTIONS.has(bareBlk) ||
            VALID_CONSONANT_INTERJECTIONS.has(bareBlk) ||
            Boolean(checkWordInDictionary(bareBlk)) ||
            Boolean(userWords?.has(bareBlk));
      if (!inDictOrInterj) return;
    }

    const avgConf = Math.round(
      bubble.items.reduce((acc, i) => acc + i.confidence, 0) / bubble.items.length
    );

    const speakerName = bubble.items.find((i) => i.speakerName)?.speakerName;
    // Prefer authoritative ROI items when voting frameKind so 1 stale Pass 1 fragment
    // cannot force an entire speech/starburst bubble into narrator mode (e.g. #18).
    const roiItems = bubble.items.filter((i) => Boolean(i.roiGroupId?.startsWith('roi-')));
    const votePool = roiItems.length > 0 ? roiItems : bubble.items;
    const frameCounts = new Map<BubbleFrameKind, number>();
    for (const item of votePool) {
      if (!item.frameKind) continue;
      frameCounts.set(item.frameKind, (frameCounts.get(item.frameKind) ?? 0) + 1);
    }
    let frameKind: BubbleFrameKind | undefined;
    let bestFrameCnt = 0;
    for (const [fk, cnt] of frameCounts.entries()) {
      if (cnt > bestFrameCnt) {
        bestFrameCnt = cnt;
        frameKind = fk;
      } else if (cnt === bestFrameCnt && frameKind) {
        if (fk === 'rect_box' || fk === 'dark_box' || fk === 'title_banner') frameKind = fk;
        else if ((fk === 'speech' || fk === 'spiky') && frameKind === 'floating_caption') {
          frameKind = fk;
        }
      }
    }
    if (!frameKind) {
      // Unclassified text outside a confirmed speech/spiky bubble defaults to narrator
      frameKind = bubble.items.some((i) => i.isNarrationBox) ? 'dark_box' : 'floating_caption';
    }
    // Forum/comment UI lines & metadata (plus flat rows inside a multi-comment feed) always use narrator voice
    const blkW = bubble.maxX - bubble.minX;
    const blkH = Math.max(1, bubble.maxY - bubble.minY);
    const inCommentFeed =
      commentBands.length >= 2 &&
      bubble.minY >= commentFeedMinY &&
      bubble.maxY <= commentFeedMaxY &&
      (blkH <= 96 || blkW / blkH >= 2.2);
    const looksLikeCommentOrUi =
      inCommentFeed ||
      COMMENT_UI_RE.test(text) ||
      /^\s*\d{2,3}\.\d{2,3}\s+/.test(text);
    if (looksLikeCommentOrUi && (frameKind === 'speech' || frameKind === 'spiky')) {
      frameKind = 'floating_caption';
    }
    const isNarrationBox = frameKind !== 'speech' && frameKind !== 'spiky';
    const isHeaderCandidate =
      isNarrationBox &&
      (frameKind === 'title_banner' || votePool.some((i) => i.isHeaderCandidate));

    const analysis = analyzeDialogueLine({
      text,
      mode: 'fixed',
      speakerName,
      previousGender: prevSpeakerGender,
      isNarrationBox,
      frameKind,
      isHeaderCandidate,
    });

    if (analysis.gender !== 'neutral') {
      prevSpeakerGender = analysis.gender;
    }

    const rawContourPolygon =
      votePool.find((i) => i.contourPolygon && i.contourPolygon.length >= 3)?.contourPolygon ??
      bubble.items.find((i) => i.contourPolygon && i.contourPolygon.length >= 3)?.contourPolygon;
    // Never let a stale 1-line contour polygon hide line 2+ of a multi-line bubble (e.g. #14)
    let contourPolygon: ContourPoint[] | undefined = rawContourPolygon;
    if (rawContourPolygon && rawContourPolygon.length >= 3) {
      let py0 = Infinity;
      let py1 = -Infinity;
      for (const p of rawContourPolygon) {
        if (p.y < py0) py0 = p.y;
        if (p.y > py1) py1 = p.y;
      }
      const blkHeight = Math.max(1, bubble.maxY - bubble.minY);
      const polyHeight = Math.max(0, py1 - py0);
      const staysNearText = isContourPolygonNearTextBounds(rawContourPolygon, {
        x0: bubble.minX, y0: bubble.minY, x1: bubble.maxX, y1: bubble.maxY,
      });
      if (
        (bubble.items.length >= 2 && polyHeight < blkHeight * 0.72) ||
        polyHeight > blkHeight * 2.2 + 48 ||
        !staysNearText
      ) {
        // Discard stale contour polygons that leak onto a bubble border or speech tail.
        contourPolygon = undefined;
      }
    }

    groupedBlocks.push({
      id: groupNum,
      text,
      confidence: avgConf,
      gender: analysis.gender,
      emotion: analysis.emotion,
      genderReason: analysis.reason,
      aiConfidence: analysis.confidence,
      frameKind,
      bbox: {
        x0: bubble.minX,
        y0: bubble.minY,
        x1: bubble.maxX,
        y1: bubble.maxY,
      },
      ...(contourPolygon ? { contourPolygon } : {}),
    });

    bubble.items.forEach((item) => {
      lines.push({
        id: `line-${lineOrder}`,
        order: lineOrder++,
        bubbleGroup: groupNum,
        text: item.text,
        confidence: Math.round(item.confidence),
        bbox: item.bbox,
        inferredGender: analysis.gender,
      });
    });
  });

  // Ensure sequential block IDs starting from 1
  const idRemap = new Map<number, number>();
  groupedBlocks.forEach((blk, idx) => {
    idRemap.set(blk.id, idx + 1);
    blk.id = idx + 1;
  });
  lines.forEach((ln) => {
    ln.bubbleGroup = idRemap.get(ln.bubbleGroup) ?? ln.bubbleGroup;
  });

  return { lines, groupedBlocks };
}

function cropBubbleCanvas(
  source: OcrCanvasSource,
  bubble: BubbleOverlay
): { crop: HTMLCanvasElement; offsetX: number; offsetY: number } {
  const { width, height } = getSourceDims(source);
  const bx = Math.max(0, Math.round(bubble.x * width));
  const by = Math.max(0, Math.round(bubble.y * height));
  const bw = Math.max(20, Math.round(bubble.w * width));
  const bh = Math.max(20, Math.round(bubble.h * height));
  const pad = 14;

  const crop = document.createElement('canvas');
  crop.width = bw + pad * 2;
  crop.height = bh + pad * 2;
  const ctx = crop.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, crop.width, crop.height);
    drawSourceRegion(source, bx, by, bw, bh, ctx, pad, pad, bw, bh);
  }
  return { crop, offsetX: bx - pad, offsetY: by - pad };
}

interface TextRoiCandidate {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  isDarkBox: boolean;
}

function isLikelyIllustrationRegion(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const width = Math.max(1, x1 - x0);
  const height = Math.max(1, y1 - y0);
  // Sample the interior region (not outer artwork padding) so white bubbles sitting on colorful backgrounds pass cleanly
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cropWidth = right - left;
  const cropHeight = bottom - top;
  if (cropWidth < 12 || cropHeight < 12) return false;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const pixels = ctx.getImageData(left, top, cropWidth, cropHeight).data;
  if (hasDarkTextOnLightBackground(pixels, cropWidth, cropHeight) || hasUniformChromaticTextOnLightBackground(pixels, cropWidth, cropHeight)) return false;
  const step = Math.max(2, Math.floor(Math.min(cropWidth, cropHeight) / 28));
  const palette = new Set<number>();
  let colorfulPixels = 0;
  let midTonePixels = 0;
  let pureWhitePaperPixels = 0;
  let crispDarkInkPixels = 0;
  let samples = 0;

  for (let y = 0; y < cropHeight; y += step) {
    for (let x = 0; x < cropWidth; x += step) {
      const offset = (y * cropWidth + x) * 4;
      const red = pixels[offset];
      const green = pixels[offset + 1];
      const blue = pixels[offset + 2];
      const lum = red * 0.3 + green * 0.59 + blue * 0.11;
      const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
      if (chroma >= 32) colorfulPixels++;
      if (lum >= 85 && lum <= 198) midTonePixels++;
      if (lum >= 225 && chroma < 20) pureWhitePaperPixels++;
      if (lum < 58 && chroma < 24) crispDarkInkPixels++;
      palette.add(((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5));
      samples++;
    }
  }

  if (samples < 12) return false;
  const whiteFrac = pureWhitePaperPixels / samples;
  const colorFrac = colorfulPixels / samples;
  const midFrac = midTonePixels / samples;
  const darkInkFrac = crispDarkInkPixels / samples;

  // Clean white/light bubble paper interiors should never be skipped even if outer border touches color
  if (whiteFrac >= 0.50) return false;

  // Allow uniform single-color giant display titles on pure white paper (e.g. purple "ОБЗОР НА 5700 ЗНАКОВ")
  if (whiteFrac >= 0.22 && palette.size <= 16) return false;

  // Allow crisp black outlined lettering over bright glowing skies/gold panels (e.g. "И ДАЖЕ МЕСТОПОЛОЖЕНИЕ...")
  // Keep tight enough to reject narrow dark sword hilts over saturated golden glow (#17 ФО).
  if (darkInkFrac >= 0.045 && darkInkFrac <= 0.36 && whiteFrac >= 0.20) return false;

  // Allow neutral achromatic light-gray gradient narrator panels (e.g. ornate metal-framed boxes)
  if (isNeutralFramedPanelBox(canvas, x0, y0, x1, y1)) {
    return false;
  }
  if (isColorFramedPanelBox(canvas, x0, y0, x1, y1)) {
    return false;
  }

  // Empty colored sky / gradient backgrounds, skin, clothing folds, armor lack clean white paper interiors
  if (colorFrac >= 0.16 && whiteFrac < 0.42) return true;
  if (midFrac >= 0.40 && whiteFrac < 0.36 && palette.size >= 14) return true;
  return colorFrac >= 0.24 && palette.size >= 18;
}

/**
 * Detects neutral achromatic light-to-mid gray gradient narrator/title panels
 * (e.g. ornate metal-framed info boxes with dark charcoal text + white glow).
 */
function isColorFramedPanelBox(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cw = right - left;
  const ch = bottom - top;
  if (cw < 48 || ch < 24) return false;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const data = ctx.getImageData(left, top, cw, ch).data;
  const stepX = Math.max(1, Math.floor(cw / 64));
  const stepY = Math.max(1, Math.floor(ch / 48));
  let total = 0;
  let coloredPanel = 0;
  let crispWhiteInk = 0;
  let darkInk = 0;
  let darkBorder = 0;
  let lumSum = 0;
  let lumSqSum = 0;
  for (let y = 0; y < ch; y += stepY) {
    for (let x = 0; x < cw; x += stepX) {
      const idx = (y * cw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma >= 42 && lum >= 48 && lum <= 210) {
        coloredPanel++;
        lumSum += lum;
        lumSqSum += lum * lum;
      }
      // Require genuine low-chroma white or dark neutral ink (prevents cyan magic glow on pants like #13!)
      if (lum >= 225 && chroma < 48) crispWhiteInk++;
      if (lum <= 65 && chroma < 38) darkInk++;
      if (lum <= 62) darkBorder++;
      total++;
    }
  }
  if (total < 24) return false;
  const panelFrac = coloredPanel / total;
  const whiteInkFrac = crispWhiteInk / total;
  const darkInkFrac = darkInk / total;
  const borderFrac = darkBorder / total;
  const panelMeanLum = coloredPanel > 0 ? lumSum / coloredPanel : 0;
  const panelStdLum =
    coloredPanel > 0
      ? Math.sqrt(Math.max(0, lumSqSum / coloredPanel - panelMeanLum * panelMeanLum))
      : 999;

  const hasValidInk =
    (whiteInkFrac >= 0.01 && whiteInkFrac <= 0.36) ||
    (panelMeanLum >= 135 && darkInkFrac >= 0.015 && darkInkFrac <= 0.36);

  if (panelFrac < 0.30 || !hasValidInk || borderFrac < 0.008) {
    return false;
  }
  const ring = detectEnclosingBubbleRing(
    canvas,
    { x0: left, y0: top, x1: right, y1: bottom },
    false,
    true
  );
  // Accept non-rectangular colored bubbles only if background fill is uniform (not textured glowing artwork)
  if (ring === 'rect_box') return true;
  if (ring !== null && panelStdLum <= 30 && panelFrac <= 0.85) return true;
  return false;
}

function isNeutralFramedPanelBox(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cw = right - left;
  const ch = bottom - top;
  if (cw < 48 || ch < 24) return false;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const data = ctx.getImageData(left, top, cw, ch).data;
  const stepX = Math.max(1, Math.floor(cw / 64));
  const stepY = Math.max(1, Math.floor(ch / 48));

  let total = 0;
  let chromaPx = 0;
  let neutralLightMid = 0;
  let darkInk = 0;
  let minLum = 255;
  let maxLum = 0;

  for (let y = 0; y < ch; y += stepY) {
    for (let x = 0; x < cw; x += stepX) {
      const idx = (y * cw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      if (chroma >= 50) chromaPx++;
      if (lum >= 108 && chroma < 46) neutralLightMid++;
      if (lum < 115 && chroma < 28) darkInk++;
      total++;
    }
  }

  if (total < 24) return false;
  const chromaFrac = chromaPx / total;
  const bgFrac = neutralLightMid / total;
  const inkFrac = darkInk / total;
  if (chromaFrac >= 0.24 || bgFrac < 0.46 || inkFrac < 0.012 || inkFrac > 0.44 || maxLum - minLum < 68) {
    return false;
  }

  // Confirm there is a closed rectangular neutral border around the panel (prevents accepting raw gray art)
  return detectEnclosingBubbleRing(canvas, { x0: left, y0: top, x1: right, y1: bottom }, true) === 'rect_box';
}

/**
 * Interior-only check for single-crop OCR (where the user may have drawn/expanded a box
 * strictly inside a shaded gray/metallic narrator panel so outer borders sit outside the crop).
 */
function isGrayGradientTextCrop(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cw = right - left;
  const ch = bottom - top;
  if (cw < 48 || ch < 24) return false;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const data = ctx.getImageData(left, top, cw, ch).data;
  const stepX = Math.max(1, Math.floor(cw / 64));
  const stepY = Math.max(1, Math.floor(ch / 48));

  let total = 0;
  let chromaPx = 0;
  let grayBg = 0;
  let pureWhite = 0;
  let darkInk = 0;
  let minLum = 255;
  let maxLum = 0;

  for (let y = 0; y < ch; y += stepY) {
    for (let x = 0; x < cw; x += stepX) {
      const idx = (y * cw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      if (chroma >= 50) chromaPx++;
      if (lum >= 108 && lum <= 212 && chroma < 46) grayBg++;
      if (lum >= 225 && chroma < 24) pureWhite++;
      if (lum < 105 && chroma < 30) darkInk++;
      total++;
    }
  }
  if (total < 24) return false;
  return (
    chromaPx / total < 0.24 &&
    grayBg / total >= 0.42 &&
    pureWhite / total < 0.36 &&
    darkInk / total >= 0.015 &&
    darkInk / total <= 0.46 &&
    minLum < 105 &&
    maxLum - minLum >= 68
  );
}

/**
 * Checks that short unframed text (<= 3 Cyrillic letters without sentence punctuation)
 * sits on clean uniform paper/background on all 4 sides rather than blurry trees,
 * roof silhouettes, or sword edges.
 */
function hasCleanPaperBackgroundForUnframedShortText(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  const padOut = 20;
  const padIn = 3;
  const sx0 = Math.max(0, Math.floor(x0 - padOut));
  const sy0 = Math.max(0, Math.floor(y0 - padOut));
  const sx1 = Math.min(canvas.width, Math.ceil(x1 + padOut));
  const sy1 = Math.min(canvas.height, Math.ceil(y1 + padOut));
  const sw = sx1 - sx0;
  const sh = sy1 - sy0;
  if (sw < 16 || sh < 16) return false;

  const data = ctx.getImageData(sx0, sy0, sw, sh).data;
  const ix0 = Math.floor(x0 - sx0) - padIn;
  const iy0 = Math.floor(y0 - sy0) - padIn;
  const ix1 = Math.ceil(x1 - sx0) + padIn;
  const iy1 = Math.ceil(y1 - sy0) + padIn;

  const sideStats = [
    { white: 0, dark: 0, total: 0 }, // top
    { white: 0, dark: 0, total: 0 }, // bottom
    { white: 0, dark: 0, total: 0 }, // left
    { white: 0, dark: 0, total: 0 }, // right
  ];

  for (let y = 0; y < sh; y += 2) {
    for (let x = 0; x < sw; x += 2) {
      let side = -1;
      if (y < iy0) side = 0;
      else if (y > iy1) side = 1;
      else if (x < ix0) side = 2;
      else if (x > ix1) side = 3;
      if (side === -1) continue;

      const idx = (y * sw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      sideStats[side].total++;
      if (lum >= 216 && chroma < 24) sideStats[side].white++;
      else if (lum <= 48 && chroma < 26) sideStats[side].dark++;
    }
  }

  let cleanWhiteSides = 0;
  let cleanDarkSides = 0;
  let totalWhite = 0;
  let totalDark = 0;
  let totalPx = 0;
  for (const s of sideStats) {
    if (s.total < 6) continue;
    totalWhite += s.white;
    totalDark += s.dark;
    totalPx += s.total;
    if (s.white / s.total >= 0.70) cleanWhiteSides++;
    if (s.dark / s.total >= 0.70) cleanDarkSides++;
  }
  if (totalPx < 12) return false;
  return (
    (totalWhite / totalPx >= 0.74 && cleanWhiteSides >= 3) ||
    (totalDark / totalPx >= 0.74 && cleanDarkSides >= 3)
  );
}

/**
 * Detects drawn artwork regions that commonly fool OCR into hallucinating text:
 * - Dense vertical speedlines / shadow hatching across faces (e.g. dramatic manga shading)
 * - Continuous full-height/full-width structural edges (pillars, roof ledges, sword crossguards)
 * - Colorful glowing portals / gradients where the dark/mid "ink" is strongly chromatic
 */
function isArtworkNoiseRegion(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  options?: { skipSpeedlineCheck?: boolean }
): boolean {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cw = right - left;
  const ch = bottom - top;
  if (cw < 16 || ch < 12) return false;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const data = ctx.getImageData(left, top, cw, ch).data;
  if (hasDarkTextOnLightBackground(data, cw, ch) || hasUniformChromaticTextOnLightBackground(data, cw, ch)) return false;

  const strideX = Math.max(1, Math.floor(cw / 96));
  const strideY = Math.max(1, Math.floor(ch / 48));
  const gridW = Math.floor(cw / strideX);
  const gridH = Math.floor(ch / strideY);
  if (gridW < 6 || gridH < 6) return false;

  const lumGrid = new Float32Array(gridW * gridH);
  let nonWhiteSamples = 0;
  let chromaticDarkInk = 0;
  let darkNeutralInk = 0;
  let whiteSamples = 0;
  let pureWhiteSamples = 0;
  let totalSamples = 0;
  let chrRSum = 0;
  let chrGSum = 0;
  let chrBSum = 0;
  let chrRSq = 0;
  let chrGSq = 0;
  let chrBSq = 0;

  for (let gy = 0; gy < gridH; gy++) {
    const sy = gy * strideY;
    for (let gx = 0; gx < gridW; gx++) {
      const sx = gx * strideX;
      const idx = (sy * cw + sx) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      lumGrid[gy * gridW + gx] = lum;
      totalSamples++;
      if (lum >= 218 && chroma < 24) {
        whiteSamples++;
        if (lum >= 238 && chroma < 16) pureWhiteSamples++;
      } else {
        nonWhiteSamples++;
        if (lum < 58 && chroma < 24) {
          darkNeutralInk++;
        } else if (lum < 175 && chroma >= 30) {
          chromaticDarkInk++;
          chrRSum += r;
          chrGSum += g;
          chrBSum += b;
          chrRSq += r * r;
          chrGSq += g * g;
          chrBSq += b * b;
        }
      }
    }
  }

  // 1. If most of the dark/mid-tone "ink" pixels are strongly colored (glowing portal, aura, skin, sky)
  //    rather than neutral black/gray lettering, reject as artwork.
  //    EXCEPTIONS:
  //    (a) Uniform single-color giant display titles on pure white paper (e.g. purple "ОБЗОР НА 5700 ЗНАКОВ")
  //    (b) Crisp black outlined lettering sitting on bright glowing skies/gold panels
  const whiteFrac = whiteSamples / Math.max(1, totalSamples);
  const pureWhiteFrac = pureWhiteSamples / Math.max(1, totalSamples);
  const darkNeutralFrac = darkNeutralInk / Math.max(1, totalSamples);
  const chromaInkFrac = nonWhiteSamples > 0 ? chromaticDarkInk / nonWhiteSamples : 0;

  let isUniformColoredTitleOnWhite = false;
  if (pureWhiteFrac >= 0.22 && chromaticDarkInk >= 12) {
    const mr = chrRSum / chromaticDarkInk;
    const mg = chrGSum / chromaticDarkInk;
    const mb = chrBSum / chromaticDarkInk;
    const varR = Math.max(0, chrRSq / chromaticDarkInk - mr * mr);
    const varG = Math.max(0, chrGSq / chromaticDarkInk - mg * mg);
    const varB = Math.max(0, chrBSq / chromaticDarkInk - mb * mb);
    const stdAvg = (Math.sqrt(varR) + Math.sqrt(varG) + Math.sqrt(varB)) / 3;
    if (stdAvg <= 42) isUniformColoredTitleOnWhite = true;
  }

  // Uniform single-color giant display titles on pure white paper (e.g. purple "ОБЗОР НА 5700 ЗНАКОВ")
  // must bypass speedline detection as well (tall condensed purple stems mimic vertical lines).
  if (isUniformColoredTitleOnWhite) {
    return false;
  }

  const hasCrispBlackOutlinedText =
    darkNeutralFrac >= 0.045 && darkNeutralFrac <= 0.36 && whiteFrac >= 0.20;

  if (
    !hasCrispBlackOutlinedText &&
    nonWhiteSamples >= 12 &&
    chromaInkFrac >= 0.42 &&
    whiteFrac < 0.72
  ) {
    return true;
  }

  if (options?.skipSpeedlineCheck) {
    return false;
  }

  // 2. Vertical speedlines / shadow hatching detector:
  //    Strong horizontal gradients (|dx|) dominating vertical gradients (|dy|),
  //    paired with high vertical row-to-row continuity (stripes run straight top-to-bottom).
  let sumGx = 0;
  let sumGy = 0;
  let sameTonePairs = 0;
  let activeVertPairs = 0;
  let continuousDarkCols = 0;

  for (let gy = 1; gy < gridH - 1; gy++) {
    for (let gx = 1; gx < gridW - 1; gx++) {
      const i = gy * gridW + gx;
      const dx = Math.abs(lumGrid[i + 1] - lumGrid[i - 1]);
      const dy = Math.abs(lumGrid[i + gridW] - lumGrid[i - gridW]);
      sumGx += dx;
      sumGy += dy;
      if (dx > 18 || lumGrid[i] < 165) {
        activeVertPairs++;
        if (Math.abs(lumGrid[i] - lumGrid[i + gridW]) < 26) {
          sameTonePairs++;
        }
      }
    }
  }

  let interiorDarkCols = 0;
  const colInset = Math.min(4, Math.floor(gridW * 0.08));
  for (let gx = 0; gx < gridW; gx++) {
    let darkRows = 0;
    for (let gy = 0; gy < gridH; gy++) {
      if (lumGrid[gy * gridW + gx] < 145) darkRows++;
    }
    if (darkRows / gridH >= 0.74) {
      continuousDarkCols++;
      if (gx >= colInset && gx < gridW - colInset) interiorDarkCols++;
    }
  }

  let continuousDarkRows = 0;
  let interiorDarkRows = 0;
  const rowInset = Math.min(3, Math.floor(gridH * 0.08));
  for (let gy = 0; gy < gridH; gy++) {
    let darkCols = 0;
    for (let gx = 0; gx < gridW; gx++) {
      if (lumGrid[gy * gridW + gx] < 145) darkCols++;
    }
    if (darkCols / gridW >= 0.72) {
      continuousDarkRows++;
      if (gy >= rowInset && gy < gridH - rowInset) interiorDarkRows++;
    }
  }

  const vertToHorizRatio = sumGx / Math.max(1, sumGy);
  const rowContinuity = activeVertPairs > 0 ? sameTonePairs / activeVertPairs : 0;
  // Dense parallel vertical lines / speedlines across faces (Photo 3 & Photo 5)
  if (vertToHorizRatio >= 2.15 && rowContinuity >= 0.65 && sumGx / (gridW * gridH) >= 14) {
    return true;
  }
  if (vertToHorizRatio >= 1.50 && rowContinuity >= 0.76 && sumGx / (gridW * gridH) >= 14 && interiorDarkCols >= 2) {
    return true;
  }
  // Multiple continuous interior dark vertical stripes (speedlines, hair/shadow hatching, trees)
  if (interiorDarkCols >= Math.max(3, Math.round(gridW * 0.12)) && (vertToHorizRatio >= 1.45 || rowContinuity >= 0.74)) {
    return true;
  }
  // Architectural crossing bars (pillars + horizontal lintel over dark/teal portal)
  if (interiorDarkCols >= 3 && interiorDarkRows >= 2 && (chromaInkFrac >= 0.24 || rowContinuity >= 0.72)) {
    return true;
  }

  // 3. Almost empty white area with a single long horizontal/vertical bar (pillars / sword hilt edge)
  // Do NOT reject a closed rectangular white narrator box (which has dark borders on both top/bottom AND left/right).
  if (
    whiteFrac >= 0.50 &&
    continuousDarkRows >= 1 &&
    (continuousDarkRows < 2 || continuousDarkCols < 2) &&
    nonWhiteSamples / totalSamples < 0.28 &&
    sumGy / (gridW * gridH) < 18
  ) {
    return true;
  }

  return false;
}

/**
 * Verifies that a region truly has a neutral dark background with crisp light text
 * (used to harden Pass 3b inverted dark-box OCR against cyan portals, hair, and faces).
 */
function hasNeutralDarkCaptionBackground(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cw = right - left;
  const ch = bottom - top;
  if (cw < 16 || ch < 12) return false;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const d = ctx.getImageData(left, top, cw, ch).data;
  const step = Math.max(1, Math.floor((cw * ch) / 2400));

  let darkPx = 0;
  let darkChromaSum = 0;
  let brightPx = 0;
  let brightChromaSum = 0;
  let lumMin = 255;
  let lumMax = 0;
  let total = 0;

  for (let i = 0; i < d.length; i += 4 * step) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = r * 0.299 + g * 0.587 + b * 0.114;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum < lumMin) lumMin = lum;
    if (lum > lumMax) lumMax = lum;
    if (lum < 90) {
      darkPx++;
      darkChromaSum += chroma;
    } else if (lum >= 182) {
      brightPx++;
      brightChromaSum += chroma;
    }
    total++;
  }

  if (total < 16) return false;
  const darkFrac = darkPx / total;
  const brightFrac = brightPx / total;
  if (darkFrac < 0.28 || brightFrac < 0.02 || brightFrac > 0.78) return false;
  const avgDarkChroma = darkChromaSum / Math.max(1, darkPx);
  const avgBrightChroma = brightChromaSum / Math.max(1, brightPx);
  return avgDarkChroma <= 34 && avgBrightChroma <= 42 && lumMax - lumMin >= 110;
}

/**
 * Detects semi-transparent / faded comment blocks and tiny low-contrast blue/gray UI labels.
 * Clean monochrome gray-on-white text blocks (e.g. reader comments) are allowed through
 * and enhanced via contrast stretching as narrator text.
 */
function isFadedGrayTextBlock(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cw = right - left;
  const ch = bottom - top;
  if (cw < 48 || ch < 16) return false;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const pixels = ctx.getImageData(left, top, cw, ch).data;
  const stepX = cw > 240 ? 2 : 1;
  const stepY = ch > 240 ? 2 : 1;

  let minLum = 255;
  let maxLum = 0;
  let dark95 = 0;
  let midGrayInk = 0;
  let whitePx = 0;
  let chromaPx = 0;
  let samples = 0;

  for (let y = 0; y < ch; y += stepY) {
    for (let x = 0; x < cw; x += stepX) {
      const idx = (y * cw + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const lum = r * 0.3 + g * 0.59 + b * 0.11;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      if (lum < 95) dark95++;
      if (lum >= 95 && lum < 212) midGrayInk++;
      if (lum >= 224) whitePx++;
      if (chroma >= 26) chromaPx++;
      samples++;
    }
  }

  if (samples < 20) return false;
  const dark95Frac = dark95 / samples;
  const midGrayInkFrac = midGrayInk / samples;
  const whiteFrac = whitePx / samples;
  const chromaFrac = chromaPx / samples;

  let blueInk = 0;
  for (let y = 0; y < ch; y += stepY) {
    for (let x = 0; x < cw; x += stepX) {
      const idx = (y * cw + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const lum = r * 0.3 + g * 0.59 + b * 0.11;
      if (lum >= 90 && lum < 220 && b >= r + 10) blueInk++;
    }
  }
  const blueInkFrac = blueInk / samples;

  // Must be predominantly gray-on-white OR small printed blue/slate chat comment text on white
  const isGrayComment =
    dark95Frac < 0.012 &&
    whiteFrac >= 0.38 &&
    chromaFrac < 0.12 &&
    maxLum - minLum >= 32 &&
    ((cw >= 90 && ch >= 20 && midGrayInkFrac >= 0.025) || midGrayInkFrac >= 0.045);

  const isBlueChatComment =
    whiteFrac >= 0.62 &&
    blueInkFrac >= 0.016 &&
    chromaFrac < 0.32 &&
    maxLum - minLum >= 28 &&
    cw >= 72 &&
    ch >= 14;

  return isGrayComment || isBlueChatComment;
}

function isFadedLowContrastRegion(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  const left = Math.max(0, Math.floor(x0));
  const top = Math.max(0, Math.floor(y0));
  const right = Math.min(canvas.width, Math.ceil(x1));
  const bottom = Math.min(canvas.height, Math.ceil(y1));
  const cw = right - left;
  const ch = bottom - top;
  if (cw < 8 || ch < 8) return false;

  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const pixels = ctx.getImageData(left, top, cw, ch).data;
  const stepX = cw > 180 ? 2 : 1;
  const stepY = ch > 180 ? 2 : 1;

  let minLum = 255;
  let maxLum = 0;
  let dark95 = 0;
  let dark145 = 0;
  let paleGrayInk = 0;
  let whitePx = 0;
  let chromaPx = 0;
  let samples = 0;

  // Shrink slightly inward on larger crops so colorful outer backgrounds behind spiky/oval polygons
  // do not trip the chroma rejection check for crisp dark-gray text on white paper.
  const insetX = cw >= 64 ? Math.floor(cw * 0.08) : 0;
  const insetY = ch >= 48 ? Math.floor(ch * 0.08) : 0;

  for (let y = insetY; y < ch - insetY; y += stepY) {
    for (let x = insetX; x < cw - insetX; x += stepX) {
      const idx = (y * cw + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const lum = r * 0.3 + g * 0.59 + b * 0.11;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      if (lum < 95) dark95++;
      if (lum < 145) dark145++;
      if (lum >= 95 && lum < 210) paleGrayInk++;
      if (lum >= 220) whitePx++;
      if (chroma >= 26) chromaPx++;
      samples++;
    }
  }

  if (samples < 10) return false;
  const dark95Frac = dark95 / samples;
  const dark145Frac = dark145 / samples;
  const paleGrayFrac = paleGrayInk / samples;
  const whiteFrac = whitePx / samples;
  const chromaFrac = chromaPx / samples;

  // Reject ultra-faint ghosts regardless of color
  if (maxLum - minLum < 22) return true;

  // Allow crisp dark-gray lettering on bright white speech bubble paper (e.g. thin uppercase manga fonts)
  if (
    whiteFrac >= 0.42 &&
    dark145Frac >= 0.025 &&
    maxLum - minLum >= 78 &&
    chromaFrac < 0.22
  ) {
    return false;
  }

  // Allow clean monochrome gray-on-white text blocks (comments, disclaimers, footnotes — including faint gradients)
  if (
    whiteFrac >= 0.36 &&
    chromaFrac < 0.16 &&
    maxLum - minLum >= 22 &&
    ((cw >= 70 && ch >= 16 && paleGrayFrac >= 0.014) || paleGrayFrac >= 0.03)
  ) {
    return false;
  }

  // Allow small printed blue/slate chat/forum comments on white (like bottom-right of demo 1.jpg)
  if (whiteFrac >= 0.62 && chromaFrac < 0.32 && maxLum - minLum >= 28 && paleGrayFrac >= 0.018) {
    return false;
  }

  // Allow neutral light-gray gradient narrator panels (e.g. ornate metal-framed boxes with dark text)
  if (chromaFrac < 0.12 && dark145Frac >= 0.015 && maxLum - minLum >= 68 && isNeutralFramedPanelBox(canvas, left, top, right, bottom)) {
    return false;
  }

  if (minLum >= 66 && dark95Frac < 0.008) return true;
  if (dark95Frac < 0.004 && paleGrayFrac >= 0.03) return true;
  return false;
}

/**
 * Casts 24 radial rays outward from the text ROI on normalCanvas to verify whether
 * a closed speech bubble (oval), angular spiky shout bubble (polygon with sharp spikes),
 * or axis-aligned rectangular narrator box surrounds the text.
 */
function detectEnclosingBubbleRing(
  canvas: HTMLCanvasElement,
  roi: { x0: number; y0: number; x1: number; y1: number },
  allowGrayPanelInterior = false,
  allowColorPanelInterior = false
): 'speech' | 'spiky' | 'rect_box' | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const roiW = Math.max(16, roi.x1 - roi.x0);
  const roiH = Math.max(16, roi.y1 - roi.y0);
  const maxReach = Math.min(
    Math.round(canvas.width * 0.42),
    Math.max(190, Math.round(Math.max(roiW, roiH) * 1.45))
  );

  const scanX0 = Math.max(0, Math.floor(roi.x0 - maxReach));
  const scanY0 = Math.max(0, Math.floor(roi.y0 - maxReach));
  const scanX1 = Math.min(canvas.width, Math.ceil(roi.x1 + maxReach));
  const scanY1 = Math.min(canvas.height, Math.ceil(roi.y1 + maxReach));
  const sw = scanX1 - scanX0;
  const sh = scanY1 - scanY0;
  if (sw < 24 || sh < 24) return null;

  const data = ctx.getImageData(scanX0, scanY0, sw, sh).data;
  const cx = (roi.x0 + roi.x1) / 2;
  const cy = (roi.y0 + roi.y1) / 2;

  const interiorMinLum = allowColorPanelInterior ? 28 : allowGrayPanelInterior ? 104 : 188;
  const borderMaxLum = allowColorPanelInterior ? 18 : allowGrayPanelInterior ? 96 : 155;

  const numRays = 24;
  let enclosedRays = 0;
  let leftHit = false;
  let rightHit = false;
  let topHit = false;
  let bottomHit = false;
  const radii: (number | null)[] = new Array(numRays).fill(null);
  const hitPoints: Array<{ x: number; y: number; dx: number; dy: number; r: number }> = [];

  for (let r = 0; r < numRays; r++) {
    const angle = (r / numRays) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    // Start near the edge of the inner text box and march outward across the bubble interior
    const tx = Math.abs(dx) > 0.001 ? (roiW * 0.44) / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 0.001 ? (roiH * 0.44) / Math.abs(dy) : Infinity;
    const startDist = Math.max(4, Math.min(tx, ty));

    let cleanInteriorSteps = 0;
    let totalSteps = 0;
    let hitBorderAt = -1;
    let hitX = cx;
    let hitY = cy;

    for (let dist = startDist; dist <= startDist + maxReach; dist += 2) {
      const gx = Math.round(cx + dx * dist);
      const gy = Math.round(cy + dy * dist);
      if (gx < scanX0 || gx >= scanX1 || gy < scanY0 || gy >= scanY1) break;

      const idx = ((gy - scanY0) * sw + (gx - scanX0)) * 4;
      const lum = data[idx] * 0.3 + data[idx + 1] * 0.59 + data[idx + 2] * 0.11;
      const chroma = Math.max(data[idx], data[idx + 1], data[idx + 2]) - Math.min(data[idx], data[idx + 1], data[idx + 2]);
      totalSteps++;

      // Ignore the first few pixels in case a letter glyph extends to the ROI edge
      if (totalSteps <= 4) {
        if (lum >= interiorMinLum && (allowColorPanelInterior || chroma < (allowGrayPanelInterior ? 48 : 34))) cleanInteriorSteps++;
        continue;
      }

      if (lum < borderMaxLum) {
        if (cleanInteriorSteps >= 2) {
          hitBorderAt = dist;
          hitX = gx;
          hitY = gy;
        }
        break;
      }

      if (lum >= interiorMinLum && (allowColorPanelInterior || chroma < (allowGrayPanelInterior ? 48 : 34))) {
        cleanInteriorSteps++;
      } else if (chroma >= (allowGrayPanelInterior ? 56 : 44)) {
        // Reached colorful outer background right past a thin/pale anti-aliased wall
        if (cleanInteriorSteps >= 5) {
          hitBorderAt = dist;
          hitX = gx;
          hitY = gy;
        }
        break;
      }
    }

    if (hitBorderAt > 0) {
      enclosedRays++;
      radii[r] = hitBorderAt;
      hitPoints.push({ x: hitX, y: hitY, dx, dy, r: hitBorderAt });
      if (dx < -0.5) leftHit = true;
      if (dx > 0.5) rightHit = true;
      if (dy < -0.5) topHit = true;
      if (dy > 0.5) bottomHit = true;
    }
  }

  // Must enclose both horizontal sides AND at least one vertical side
  // Permit partially clipped speech frames near a page edge: off-canvas rays are not counted as hits.
  const nearCanvasEdge =
    roi.x0 <= 24 || roi.y0 <= 24 || roi.x1 >= canvas.width - 24 || roi.y1 >= canvas.height - 24;
  if (
    enclosedRays < 10 ||
    (!leftHit && !nearCanvasEdge) ||
    (!rightHit && !nearCanvasEdge) ||
    (!(topHit || bottomHit) && !nearCanvasEdge)
  ) {
    return null;
  }

  // Fit hit points directly to an axis-aligned rectangle using tight cardinal wall cones
  // (works reliably for ANY aspect ratio — wide, square, or tall narrator boxes!)
  const median = (arr: number[]): number => {
    if (arr.length === 0) return NaN;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  const leftWallXs = hitPoints.filter((p) => p.dx < -0.9).map((p) => p.x);
  const rightWallXs = hitPoints.filter((p) => p.dx > 0.9).map((p) => p.x);
  const topWallYs = hitPoints.filter((p) => p.dy < -0.9).map((p) => p.y);
  const botWallYs = hitPoints.filter((p) => p.dy > 0.9).map((p) => p.y);

  if (
    leftWallXs.length >= 2 &&
    rightWallXs.length >= 2 &&
    topWallYs.length >= 2 &&
    botWallYs.length >= 2
  ) {
    const lX = median(leftWallXs);
    const rX = median(rightWallXs);
    const tY = median(topWallYs);
    const bY = median(botWallYs);
    const minSide = Math.max(24, Math.min(rX - lX, bY - tY));
    if (rX - lX >= 24 && bY - tY >= 20) {
      const wallDists = hitPoints.map(
        (p) =>
          Math.min(
            Math.abs(p.x - lX),
            Math.abs(p.x - rX),
            Math.abs(p.y - tY),
            Math.abs(p.y - bY)
          ) / minSide
      );
      const closeToWall = wallDists.filter((d) => d <= (allowGrayPanelInterior ? 0.085 : 0.065)).length;
      const medWallDist = median(wallDists);
      const razorStraight = medWallDist <= 0.018;
      const minClose = allowGrayPanelInterior
        ? Math.max(13, Math.ceil(hitPoints.length * 0.72))
        : razorStraight
          ? Math.max(14, Math.ceil(hitPoints.length * 0.78))
          : Math.max(15, Math.ceil(hitPoints.length * 0.84));
      const maxMedDist = allowGrayPanelInterior ? 0.048 : 0.032;
      if (closeToWall >= minClose && medWallDist <= maxMedDist) {
        return 'rect_box';
      }
    }
  }

  // Detect sharp outward spikes / angular polygon shout bubbles (Photos 4 & 5)
  // AND dense jagged black sunburst borders (demo 1.jpg / dfb668a2)
  let spikePeaks = 0;
  let highFreqOscillations = 0;
  for (let i = 0; i < numRays; i++) {
    const curr = radii[i];
    const prev = radii[(i - 1 + numRays) % numRays];
    const next = radii[(i + 1) % numRays];
    if (curr === null || prev === null || next === null) continue;
    const neighborAvg = (prev + next) / 2;
    if (curr >= neighborAvg * 1.18 && curr - neighborAvg >= 12) {
      spikePeaks++;
    }
    if (Math.abs(curr - prev) >= 5 && Math.abs(curr - next) >= 5 && (curr - prev) * (curr - next) > 0) {
      highFreqOscillations++;
    }
  }
  if (spikePeaks >= 2 || highFreqOscillations >= 5 || (enclosedRays < 18 && (spikePeaks >= 1 || highFreqOscillations >= 3))) {
    return 'spiky';
  }

  return 'speech';
}

export interface ExpandedFrameResult {
  bbox: { x0: number; y0: number; x1: number; y1: number };
  detectedShape: 'rect_box' | 'spiky' | 'speech' | null;
}

/**
 * Pure RGBA outer-frame finder: walks outward from a tight text bbox across
 * the bubble/box interior until hitting the real enclosing border so frame
 * fingerprints match what the user captured with "Запомнить рамку".
 */
export function findEnclosingFrameFromRgba(
  data: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  roi: { x0: number; y0: number; x1: number; y1: number },
  innerInsetPx = 0
): ExpandedFrameResult {
  const roiW = Math.max(12, roi.x1 - roi.x0);
  const roiH = Math.max(12, roi.y1 - roi.y0);
  const cx = (roi.x0 + roi.x1) / 2;
  const cy = (roi.y0 + roi.y1) / 2;
  const maxReach = Math.max(
    60,
    Math.min(Math.max(w, h), Math.round(Math.max(roiW, roiH) * 1.45))
  );
  const numRays = 24;

  const median = (arr: number[]): number => {
    if (arr.length === 0) return NaN;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  const tryPass = (
    interiorMode: 'white' | 'gray' | 'dark'
  ): ExpandedFrameResult | null => {
    const interiorMinLum = interiorMode === 'gray' ? 104 : 184;
    const borderMaxLum = interiorMode === 'gray' ? 96 : 155;

    let baseDarkLum = 30;
    if (interiorMode === 'dark') {
      const lumSamples: number[] = [];
      for (let y = Math.max(0, Math.floor(roi.y0)); y < Math.min(h, Math.ceil(roi.y1)); y += Math.max(1, Math.floor(roiH / 12))) {
        for (let x = Math.max(0, Math.floor(roi.x0)); x < Math.min(w, Math.ceil(roi.x1)); x += Math.max(1, Math.floor(roiW / 12))) {
          const i = (y * w + x) * 4;
          lumSamples.push(data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11);
        }
      }
      baseDarkLum = lumSamples.length ? median(lumSamples) : 30;
      if (baseDarkLum > 110) return null;
    }

    let enclosedRays = 0;
    let leftHit = false;
    let rightHit = false;
    let topHit = false;
    let bottomHit = false;
    const radii: (number | null)[] = new Array(numRays).fill(null);
    const hitPoints: Array<{ x: number; y: number; dx: number; dy: number; r: number }> = [];

    for (let r = 0; r < numRays; r++) {
      const angle = (r / numRays) * Math.PI * 2;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const tx = Math.abs(dx) > 0.001 ? (roiW * 0.46) / Math.abs(dx) : Infinity;
      const ty = Math.abs(dy) > 0.001 ? (roiH * 0.46) / Math.abs(dy) : Infinity;
      const startDist = Math.max(2, Math.min(tx, ty));

      let cleanInteriorSteps = 0;
      let totalSteps = 0;
      let hitBorderAt = -1;
      let hitX = cx;
      let hitY = cy;

      for (let dist = startDist; dist <= startDist + maxReach; dist += 2) {
        const gx = Math.round(cx + dx * dist);
        const gy = Math.round(cy + dy * dist);
        if (gx < 0 || gx >= w || gy < 0 || gy >= h) break;

        const idx = (gy * w + gx) * 4;
        const rr = data[idx];
        const gg = data[idx + 1];
        const bb = data[idx + 2];
        const lum = rr * 0.3 + gg * 0.59 + bb * 0.11;
        const chroma = Math.max(rr, gg, bb) - Math.min(rr, gg, bb);
        totalSteps++;

        if (totalSteps <= 3) {
          if (interiorMode === 'dark') {
            if (Math.abs(lum - baseDarkLum) < 35) cleanInteriorSteps++;
          } else if (lum >= interiorMinLum && chroma < 48) {
            cleanInteriorSteps++;
          }
          continue;
        }

        if (interiorMode === 'dark') {
          if (lum - baseDarkLum >= 36 || (chroma >= 44 && cleanInteriorSteps >= 3)) {
            if (cleanInteriorSteps >= 2) {
              hitBorderAt = dist;
              hitX = gx;
              hitY = gy;
            }
            break;
          }
          if (Math.abs(lum - baseDarkLum) < 34) cleanInteriorSteps++;
          continue;
        }

        if (lum < borderMaxLum) {
          if (cleanInteriorSteps >= 2) {
            hitBorderAt = dist;
            hitX = gx;
            hitY = gy;
          }
          break;
        }
        if (lum >= interiorMinLum && chroma < 48) {
          cleanInteriorSteps++;
        } else if (chroma >= 56) {
          if (cleanInteriorSteps >= 4) {
            hitBorderAt = dist;
            hitX = gx;
            hitY = gy;
          }
          break;
        }
      }

      if (hitBorderAt > 0) {
        enclosedRays++;
        radii[r] = hitBorderAt;
        hitPoints.push({ x: hitX, y: hitY, dx, dy, r: hitBorderAt });
        if (dx < -0.5) leftHit = true;
        if (dx > 0.5) rightHit = true;
        if (dy < -0.5) topHit = true;
        if (dy > 0.5) bottomHit = true;
      }
    }

    if (enclosedRays < 14 || !leftHit || !rightHit || !(topHit || bottomHit)) {
      return null;
    }

    // Fit rectangle first using tight cardinal wall cones
    const leftWallXs = hitPoints.filter((p) => p.dx < -0.9).map((p) => p.x);
    const rightWallXs = hitPoints.filter((p) => p.dx > 0.9).map((p) => p.x);
    const topWallYs = hitPoints.filter((p) => p.dy < -0.9).map((p) => p.y);
    const botWallYs = hitPoints.filter((p) => p.dy > 0.9).map((p) => p.y);

    if (
      leftWallXs.length >= 2 &&
      rightWallXs.length >= 2 &&
      topWallYs.length >= 2 &&
      botWallYs.length >= 2
    ) {
      const lX = median(leftWallXs);
      const rX = median(rightWallXs);
      const tY = median(topWallYs);
      const bY = median(botWallYs);
      const minSide = Math.max(24, Math.min(rX - lX, bY - tY));
      if (rX - lX >= 24 && bY - tY >= 20) {
        const wallDists = hitPoints.map(
          (p) =>
            Math.min(
              Math.abs(p.x - lX),
              Math.abs(p.x - rX),
              Math.abs(p.y - tY),
              Math.abs(p.y - bY)
            ) / minSide
        );
        const closeToWall = wallDists.filter((d) => d <= (interiorMode === 'gray' ? 0.085 : 0.075)).length;
        const medWallDist = median(wallDists);
        const razorStraight = medWallDist <= 0.018;
        const minClose = interiorMode === 'gray'
          ? Math.max(13, Math.ceil(hitPoints.length * 0.72))
          : razorStraight
            ? Math.max(14, Math.ceil(hitPoints.length * 0.78))
            : Math.max(15, Math.ceil(hitPoints.length * 0.82));
        const maxMedDist = interiorMode === 'gray' ? 0.048 : 0.036;
        if (closeToWall >= minClose && medWallDist <= maxMedDist) {
          const pad = innerInsetPx > 0 ? innerInsetPx : -3;
          const bx0 = Math.max(0, Math.floor(lX + pad));
          const by0 = Math.max(0, Math.floor(tY + pad));
          const bx1 = Math.min(w, Math.ceil(rX - pad));
          const by1 = Math.min(h, Math.ceil(bY - pad));
          if (bx1 - bx0 >= 16 && by1 - by0 >= 12) {
            return {
              bbox: { x0: bx0, y0: by0, x1: bx1, y1: by1 },
              detectedShape: 'rect_box',
            };
          }
        }
      }
    }

    let spikePeaks = 0;
    let highFreqOscillations = 0;
    for (let i = 0; i < numRays; i++) {
      const curr = radii[i];
      const prev = radii[(i - 1 + numRays) % numRays];
      const next = radii[(i + 1) % numRays];
      if (curr === null || prev === null || next === null) continue;
      const neighborAvg = (prev + next) / 2;
      if (curr >= neighborAvg * 1.18 && curr - neighborAvg >= 12) spikePeaks++;
      if (Math.abs(curr - prev) >= 5 && Math.abs(curr - next) >= 5 && (curr - prev) * (curr - next) > 0) {
        highFreqOscillations++;
      }
    }
    const xs = hitPoints.map((p) => p.x).sort((a, b) => a - b);
    const ys = hitPoints.map((p) => p.y).sort((a, b) => a - b);
    const pick = (arr: number[], q: number) =>
      arr[Math.max(0, Math.min(arr.length - 1, Math.floor((arr.length - 1) * q)))];

    const pad = innerInsetPx > 0 ? innerInsetPx : -3;
    const bx0 = Math.max(0, Math.floor(pick(xs, 0.04) + pad));
    const by0 = Math.max(0, Math.floor(pick(ys, 0.04) + pad));
    const bx1 = Math.min(w, Math.ceil(pick(xs, 0.96) - pad));
    const by1 = Math.min(h, Math.ceil(pick(ys, 0.96) - pad));
    if (bx1 - bx0 < 16 || by1 - by0 < 12) {
      return null;
    }

    return {
      bbox: { x0: bx0, y0: by0, x1: bx1, y1: by1 },
      detectedShape: spikePeaks >= 2 || highFreqOscillations >= 5 ? 'spiky' : 'speech',
    };
  };

  return (
    tryPass('white') ??
    tryPass('gray') ??
    tryPass('dark') ?? { bbox: { ...roi }, detectedShape: null }
  );
}

/**
 * Expands a tight OCR text bbox on an HTMLCanvasElement or CanvasTileSet out to its
 * enclosing frame border so visual template matching compares real borders + fills.
 */
export function expandBboxToEnclosingFrame(
  source: OcrCanvasSource,
  bbox: { x0: number; y0: number; x1: number; y1: number }
): ExpandedFrameResult {
  const { width: srcW, height: srcH } = getSourceDims(source);
  const roiW = Math.max(12, bbox.x1 - bbox.x0);
  const roiH = Math.max(12, bbox.y1 - bbox.y0);
  const padX = Math.min(Math.round(srcW * 0.42), Math.max(90, Math.round(roiW * 0.95)));
  const padY = Math.min(280, Math.max(90, Math.round(roiH * 1.45)));

  const cropX0 = Math.max(0, Math.floor(bbox.x0 - padX));
  const cropY0 = Math.max(0, Math.floor(bbox.y0 - padY));
  const cropX1 = Math.min(srcW, Math.ceil(bbox.x1 + padX));
  const cropY1 = Math.min(srcH, Math.ceil(bbox.y1 + padY));
  const cw = cropX1 - cropX0;
  const ch = cropY1 - cropY0;
  if (cw < 20 || ch < 20 || typeof document === 'undefined') {
    return { bbox: { ...bbox }, detectedShape: null };
  }

  const work = document.createElement('canvas');
  work.width = cw;
  work.height = ch;
  const ctx = work.getContext('2d');
  if (!ctx) return { bbox: { ...bbox }, detectedShape: null };
  drawSourceRegion(source, cropX0, cropY0, cw, ch, ctx, 0, 0, cw, ch);
  const data = ctx.getImageData(0, 0, cw, ch).data;

  const localRes = findEnclosingFrameFromRgba(data, cw, ch, {
    x0: bbox.x0 - cropX0,
    y0: bbox.y0 - cropY0,
    x1: bbox.x1 - cropX0,
    y1: bbox.y1 - cropY0,
  });
  return {
    bbox: {
      x0: cropX0 + localRes.bbox.x0,
      y0: cropY0 + localRes.bbox.y0,
      x1: cropX0 + localRes.bbox.x1,
      y1: cropY0 + localRes.bbox.y1,
    },
    detectedShape: localRes.detectedShape,
  };
}

/**
 * Expands a text bbox to the INNER area of its enclosing bubble/panel (minus insetPx from the wall)
 * so OCR captures every line inside the frame without dragging black outer borders into Tesseract.
 * Used identically by full-page Pass 2, Training mode, and the voiced-line edit/add OCR buttons.
 */
export function expandBboxToInnerFrame(
  source: OcrCanvasSource,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  insetPx = 4
): ExpandedFrameResult {
  const { width: srcW, height: srcH } = getSourceDims(source);
  const origW = Math.max(12, bbox.x1 - bbox.x0);
  const origH = Math.max(12, bbox.y1 - bbox.y0);
  const padX = Math.min(Math.round(srcW * 0.42), Math.max(90, Math.round(origW * 0.95)));
  const padY = Math.min(280, Math.max(90, Math.round(origH * 1.45)));

  const cropX0 = Math.max(0, Math.floor(bbox.x0 - padX));
  const cropY0 = Math.max(0, Math.floor(bbox.y0 - padY));
  const cropX1 = Math.min(srcW, Math.ceil(bbox.x1 + padX));
  const cropY1 = Math.min(srcH, Math.ceil(bbox.y1 + padY));
  const cw = cropX1 - cropX0;
  const ch = cropY1 - cropY0;
  if (cw < 20 || ch < 20 || typeof document === 'undefined') {
    return { bbox: { ...bbox }, detectedShape: null };
  }

  const work = document.createElement('canvas');
  work.width = cw;
  work.height = ch;
  const ctx = work.getContext('2d');
  if (!ctx) return { bbox: { ...bbox }, detectedShape: null };
  drawSourceRegion(source, cropX0, cropY0, cw, ch, ctx, 0, 0, cw, ch);
  const data = ctx.getImageData(0, 0, cw, ch).data;

  const safeInset = Math.max(2, Math.min(12, Math.round(insetPx)));
  const localRes = findEnclosingFrameFromRgba(
    data,
    cw,
    ch,
    {
      x0: bbox.x0 - cropX0,
      y0: bbox.y0 - cropY0,
      x1: bbox.x1 - cropX0,
      y1: bbox.y1 - cropY0,
    },
    safeInset
  );
  if (!localRes.detectedShape) {
    return { bbox: { ...bbox }, detectedShape: null };
  }

  const nx0 = Math.max(0, cropX0 + localRes.bbox.x0);
  const ny0 = Math.max(0, cropY0 + localRes.bbox.y0);
  const nx1 = Math.min(srcW, cropX0 + localRes.bbox.x1);
  const ny1 = Math.min(srcH, cropY0 + localRes.bbox.y1);
  const nw = nx1 - nx0;
  const nh = ny1 - ny0;

  // Runaway & collapse guards: never swallow neighboring bubbles or collapse a valid manual box
  if (
    nw < Math.max(24, origW * 0.6) ||
    nh < Math.max(20, origH * 0.6) ||
    nw > Math.min(srcW * 0.85, origW * 2.6) ||
    nh > Math.min(srcH * 0.85, origH * 2.6)
  ) {
    return { bbox: { ...bbox }, detectedShape: localRes.detectedShape };
  }
  return {
    bbox: { x0: nx0, y0: ny0, x1: nx1, y1: ny1 },
    detectedShape: localRes.detectedShape,
  };
}

function expandRoiToInnerFrame(
  normalCanvas: HTMLCanvasElement,
  roi: TextRoiCandidate,
  insetPx = 4
): TextRoiCandidate {
  const ctx = normalCanvas.getContext('2d');
  if (!ctx) return roi;
  const cw = normalCanvas.width;
  const ch = normalCanvas.height;
  const origW = Math.max(12, roi.x1 - roi.x0);
  const origH = Math.max(12, roi.y1 - roi.y0);
  const padX = Math.min(Math.round(cw * 0.35), Math.max(60, Math.round(origW * 0.85)));
  const padY = Math.min(220, Math.max(60, Math.round(origH * 1.15)));
  const sx0 = Math.max(0, Math.floor(roi.x0 - padX));
  const sy0 = Math.max(0, Math.floor(roi.y0 - padY));
  const sx1 = Math.min(cw, Math.ceil(roi.x1 + padX));
  const sy1 = Math.min(ch, Math.ceil(roi.y1 + padY));
  const sw = sx1 - sx0;
  const sh = sy1 - sy0;
  if (sw < 24 || sh < 24) return roi;

  const data = ctx.getImageData(sx0, sy0, sw, sh).data;
  const safeInset = Math.max(2, Math.min(12, Math.round(insetPx)));
  const res = findEnclosingFrameFromRgba(
    data,
    sw,
    sh,
    {
      x0: roi.x0 - sx0,
      y0: roi.y0 - sy0,
      x1: roi.x1 - sx0,
      y1: roi.y1 - sy0,
    },
    safeInset
  );
  if (!res.detectedShape) return roi;

  // Union with original ROI so already-found text edges are never clipped, while capping runaway growth
  const ex0 = Math.max(0, Math.min(roi.x0, sx0 + res.bbox.x0));
  const ey0 = Math.max(0, Math.min(roi.y0, sy0 + res.bbox.y0));
  const ex1 = Math.min(cw, Math.max(roi.x1, sx0 + res.bbox.x1));
  const ey1 = Math.min(ch, Math.max(roi.y1, sy0 + res.bbox.y1));
  const ew = ex1 - ex0;
  const eh = ey1 - ey0;
  if (
    ew > Math.min(cw * 0.85, origW * 2.6) ||
    eh > Math.min(ch * 0.85, origH * 2.6)
  ) {
    return roi;
  }
  return { ...roi, x0: ex0, y0: ey0, x1: ex1, y1: ey1 };
}

/**
 * Scans the upscaled slice on an 8x8 grid for text-stroke clusters inside
 * speech bubbles (light interiors), starbursts, and dark narration boxes.
 */
interface IsolatedBubbleCrop {
  innerBox: { x0: number; y0: number; x1: number; y1: number };
  cropX0: number;
  cropY0: number;
  cropScale: number;
  softCanvas: HTMLCanvasElement;
  binCanvas: HTMLCanvasElement;
  isGray: boolean;
}

/**
 * Flood-fills the bright uniform interior of a speech/spiky/rectangular bubble (or neutral gray panel)
 * starting from a seed text box. Stops cleanly at the bubble's own dark outline so sky, clouds,
 * artwork, and page margins can NEVER merge into the bubble ROI, and erases all exterior pixels/spikes
 * to pure #FFFFFF while keeping 100% of enclosed text glyphs intact (including wide middle lines).
 */
function isolateBubbleInteriorFromSeed(
  normalCanvas: HTMLCanvasElement,
  seed: { x0: number; y0: number; x1: number; y1: number },
  allowGray = false,
  relatedTextBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = []
): IsolatedBubbleCrop | null {
  const ctx = normalCanvas.getContext('2d');
  if (!ctx) return null;
  const cw = normalCanvas.width;
  const ch = normalCanvas.height;
  const seedW = Math.max(12, seed.x1 - seed.x0);
  const seedH = Math.max(12, seed.y1 - seed.y0);
  const cx = Math.round((seed.x0 + seed.x1) / 2);
  const cy = Math.round((seed.y0 + seed.y1) / 2);
  const halfX = Math.min(Math.round(cw * 0.48), Math.max(260, Math.round(seedW * 1.8)));
  const halfY = Math.min(Math.round(ch * 0.48), Math.max(280, Math.round(seedH * 3.2)));

  const wx0 = Math.max(0, cx - halfX);
  const wy0 = Math.max(0, cy - halfY);
  const wx1 = Math.min(cw, cx + halfX);
  const wy1 = Math.min(ch, cy + halfY);
  const ww = wx1 - wx0;
  const wh = wy1 - wy0;
  if (ww < 36 || wh < 24) return null;

  const imgData = ctx.getImageData(wx0, wy0, ww, wh).data;
  const lumMin = allowGray ? 108 : 195;
  const maxChroma = allowGray ? 46 : 36;

  const isBg = (x: number, y: number): boolean => {
    const idx = (y * ww + x) * 4;
    const r = imgData[idx];
    const g = imgData[idx + 1];
    const b = imgData[idx + 2];
    const lum = r * 0.3 + g * 0.59 + b * 0.11;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return lum >= lumMin && chroma < maxChroma;
  };

  const vis = new Uint8Array(ww * wh);
  const qx: number[] = [];
  const qy: number[] = [];
  const sy0 = Math.max(0, Math.floor(seed.y0 - wy0));
  const sy1 = Math.min(wh - 1, Math.ceil(seed.y1 - wy0));
  const sx0 = Math.max(0, Math.floor(seed.x0 - wx0));
  const sx1 = Math.min(ww - 1, Math.ceil(seed.x1 - wx0));
  for (let y = sy0; y <= sy1; y += 2) {
    for (let x = sx0; x <= sx1; x += 2) {
      const idx = y * ww + x;
      if (!vis[idx] && isBg(x, y)) {
        vis[idx] = 1;
        qx.push(x);
        qy.push(y);
      }
    }
  }
  if (qx.length < 4) return null;

  let qHead = 0;
  let minX = ww;
  let maxX = 0;
  let minY = wh;
  let maxY = 0;
  let touchesEdge = false;
  const maxPixels = Math.min(200000, Math.round(ww * wh * 0.72));

  while (qHead < qx.length) {
    if (qHead >= maxPixels) return null;
    const x = qx[qHead];
    const y = qy[qHead];
    qHead++;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (x <= 1 || y <= 1 || x >= ww - 2 || y >= wh - 2) {
      touchesEdge = true;
      break;
    }
    if (x > 0) {
      const ni = y * ww + (x - 1);
      if (!vis[ni] && isBg(x - 1, y)) {
        vis[ni] = 1;
        qx.push(x - 1);
        qy.push(y);
      }
    }
    if (x + 1 < ww) {
      const ni = y * ww + (x + 1);
      if (!vis[ni] && isBg(x + 1, y)) {
        vis[ni] = 1;
        qx.push(x + 1);
        qy.push(y);
      }
    }
    if (y > 0) {
      const ni = (y - 1) * ww + x;
      if (!vis[ni] && isBg(x, y - 1)) {
        vis[ni] = 1;
        qx.push(x);
        qy.push(y - 1);
      }
    }
    if (y + 1 < wh) {
      const ni = (y + 1) * ww + x;
      if (!vis[ni] && isBg(x, y + 1)) {
        vis[ni] = 1;
        qx.push(x);
        qy.push(y + 1);
      }
    }
  }

  // Reject open background leaks (sky, white margins, unframed gradients)
  if (touchesEdge) return null;
  const innerW = maxX - minX + 1;
  const innerH = maxY - minY + 1;
  if (
    innerW < 36 ||
    innerH < 20 ||
    innerW > cw * 0.88 ||
    innerH > Math.min(ch * 0.65, 920)
  ) {
    return null;
  }

  const innerBox = {
    x0: wx0 + minX,
    y0: wy0 + minY,
    x1: wx0 + maxX,
    y1: wy0 + maxY,
  };
  // Use only confirmed Pass 1 text boxes whose centers belong to this flood-filled interior.
  // The seed is always retained; ambiguous neighboring lines are excluded.
  const bubbleTextBoxes = [
    seed,
    ...relatedTextBoxes.filter((box) => {
      const boxWidth = box.x1 - box.x0;
      const boxHeight = box.y1 - box.y0;
      if (
        !Number.isFinite(box.x0) ||
        !Number.isFinite(box.y0) ||
        !Number.isFinite(box.x1) ||
        !Number.isFinite(box.y1) ||
        boxWidth < 2 ||
        boxHeight < 2
      ) {
        return false;
      }
      const centerX = (box.x0 + box.x1) / 2;
      const centerY = (box.y0 + box.y1) / 2;
      const overlapsInterior =
        box.x1 > innerBox.x0 &&
        box.x0 < innerBox.x1 &&
        box.y1 > innerBox.y0 &&
        box.y0 < innerBox.y1;
      return (
        overlapsInterior &&
        centerX >= innerBox.x0 - 8 &&
        centerX <= innerBox.x1 + 8 &&
        centerY >= innerBox.y0 - 8 &&
        centerY <= innerBox.y1 + 8
      );
    }),
  ];
  // Small text-side margin (3–8 canvas px); the existing 3 px ink trim remains in place.
  const textPad = Math.max(3, Math.min(8, Math.round(seedH * 0.08)));
  const textMinX = Math.floor(Math.min(...bubbleTextBoxes.map((box) => box.x0)) - wx0) - textPad;
  const textMinY = Math.floor(Math.min(...bubbleTextBoxes.map((box) => box.y0)) - wy0) - textPad;
  const textMaxX = Math.ceil(Math.max(...bubbleTextBoxes.map((box) => box.x1)) - wx0) + textPad;
  const textMaxY = Math.ceil(Math.max(...bubbleTextBoxes.map((box) => box.y1)) - wy0) + textPad;

  // One common rectangle: bubble interior ink union confirmed line boxes + a small reading margin.
  // The rectangle may cross the bubble outline only where Pass 1 actually detected text.
  const bx0 = Math.max(0, Math.min(minX - 2, textMinX));
  const by0 = Math.max(0, Math.min(minY - 2, textMinY));
  const bx1 = Math.min(ww - 1, Math.max(maxX + 2, textMaxX));
  const by1 = Math.min(wh - 1, Math.max(maxY + 2, textMaxY));
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const state = new Uint8Array(bw * bh); // 0=ink/wall, 1=interior bg, 2=exterior, 3=confirmed text outside outline
  for (let y = 0; y < bh; y++) {
    const srcOff = (by0 + y) * ww + bx0;
    const dstOff = y * bw;
    for (let x = 0; x < bw; x++) {
      if (vis[srcOff + x]) state[dstOff + x] = 1;
    }
  }
  const oq: number[] = [];
  for (let x = 0; x < bw; x++) {
    if (state[x] === 0) {
      state[x] = 2;
      oq.push(x);
    }
    const bi = (bh - 1) * bw + x;
    if (state[bi] === 0) {
      state[bi] = 2;
      oq.push(bi);
    }
  }
  for (let y = 0; y < bh; y++) {
    const li = y * bw;
    if (state[li] === 0) {
      state[li] = 2;
      oq.push(li);
    }
    const ri = y * bw + bw - 1;
    if (state[ri] === 0) {
      state[ri] = 2;
      oq.push(ri);
    }
  }
  let oh = 0;
  while (oh < oq.length) {
    const p = oq[oh++];
    const x = p % bw;
    const y = (p - x) / bw;
    if (x > 0 && state[p - 1] === 0) {
      state[p - 1] = 2;
      oq.push(p - 1);
    }
    if (x + 1 < bw && state[p + 1] === 0) {
      state[p + 1] = 2;
      oq.push(p + 1);
    }
    if (y > 0 && state[p - bw] === 0) {
      state[p - bw] = 2;
      oq.push(p - bw);
    }
    if (y + 1 < bh && state[p + bw] === 0) {
      state[p + bw] = 2;
      oq.push(p + bw);
    }
  }

  // Restore source pixels outside the outline only inside confirmed text-line boxes.
  // This rescues edge glyphs/dashes without opening the mask to the surrounding artwork.
  for (const box of bubbleTextBoxes) {
    const tx0 = Math.max(0, Math.floor(box.x0 - wx0 - bx0) - textPad);
    const ty0 = Math.max(0, Math.floor(box.y0 - wy0 - by0) - textPad);
    const tx1 = Math.min(bw - 1, Math.ceil(box.x1 - wx0 - bx0) + textPad);
    const ty1 = Math.min(bh - 1, Math.ceil(box.y1 - wy0 - by0) + textPad);
    for (let y = ty0; y <= ty1; y++) {
      for (let x = tx0; x <= tx1; x++) {
        const p = y * bw + x;
        if (state[p] === 2) state[p] = 3;
      }
    }
  }

  let ix0 = bw;
  let iy0 = bh;
  let ix1 = 0;
  let iy1 = 0;
  let inkPixels = 0;
  const maskedGray = new Uint8ClampedArray(bw * bh);
  maskedGray.fill(255);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const p = y * bw + x;
      if (state[p] === 2) continue;
      const sIdx = ((by0 + y) * ww + (bx0 + x)) * 4;
      const lum = Math.max(
        0,
        Math.min(255, Math.round(imgData[sIdx] * 0.3 + imgData[sIdx + 1] * 0.59 + imgData[sIdx + 2] * 0.11))
      );
      maskedGray[p] = lum;
      if ((state[p] === 0 || state[p] === 3) && lum < 175) {
        inkPixels++;
        if (x < ix0) ix0 = x;
        if (x > ix1) ix1 = x;
        if (y < iy0) iy0 = y;
        if (y > iy1) iy1 = y;
      }
    }
  }
  if (inkPixels < 24 || ix1 <= ix0 || iy1 <= iy0) return null;

  const trimX0 = Math.max(0, ix0 - 3);
  const trimY0 = Math.max(0, iy0 - 3);
  const trimX1 = Math.min(bw - 1, ix1 + 3);
  const trimY1 = Math.min(bh - 1, iy1 + 3);
  const tw = Math.max(12, trimX1 - trimX0 + 1);
  const th = Math.max(12, trimY1 - trimY0 + 1);

  const rawIsolated = document.createElement('canvas');
  rawIsolated.width = tw;
  rawIsolated.height = th;
  const riCtx = rawIsolated.getContext('2d');
  if (!riCtx) return null;
  const riImg = riCtx.createImageData(tw, th);
  const riD = riImg.data;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const v = maskedGray[(trimY0 + y) * bw + (trimX0 + x)];
      const di = (y * tw + x) * 4;
      riD[di] = v;
      riD[di + 1] = v;
      riD[di + 2] = v;
      riD[di + 3] = 255;
    }
  }
  riCtx.putImageData(riImg, 0, 0);

  // Scale multi-line bubbles up to ~2.0x (Tesseract's sweet spot for small comic lettering),
  // never disabling upscale just because the total bubble height is tall.
  const pad = 28;
  const targetScale = th < 72 ? 2.6 : th < 320 ? 2.0 : 1.5;
  const cropScale = Math.min(targetScale, (1600 - pad * 2) / Math.max(tw, th));
  const dw = Math.max(24, Math.round(tw * cropScale));
  const dh = Math.max(20, Math.round(th * cropScale));

  const softCanvas = document.createElement('canvas');
  softCanvas.width = dw + pad * 2;
  softCanvas.height = dh + pad * 2;
  const sCtx = softCanvas.getContext('2d');
  if (!sCtx) return null;
  sCtx.fillStyle = '#FFFFFF';
  sCtx.fillRect(0, 0, softCanvas.width, softCanvas.height);
  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  sCtx.drawImage(rawIsolated, 0, 0, tw, th, pad, pad, dw, dh);

  // Build crisp binarized 2x copy (dramatically boosts Tesseract confidence on comic uppercase fonts)
  const binCanvas = document.createElement('canvas');
  binCanvas.width = softCanvas.width;
  binCanvas.height = softCanvas.height;
  const bCtx = binCanvas.getContext('2d');
  if (bCtx) {
    bCtx.drawImage(softCanvas, 0, 0);
    const bImg = bCtx.getImageData(pad, pad, dw, dh);
    const bd = bImg.data;
    const thresh = allowGray ? 142 : 160;
    for (let i = 0; i < bd.length; i += 4) {
      const v = bd[i] < thresh ? 0 : 255;
      bd[i] = v;
      bd[i + 1] = v;
      bd[i + 2] = v;
      bd[i + 3] = 255;
    }
    bCtx.putImageData(bImg, pad, pad);
  }

  return {
    innerBox,
    cropX0: wx0 + bx0 + trimX0 - pad / cropScale,
    cropY0: wy0 + by0 + trimY0 - pad / cropScale,
    cropScale,
    softCanvas,
    binCanvas,
    isGray: allowGray,
  };
}

function detectTextRoiCandidates(
  imgData: ImageData,
  outW: number,
  outH: number
): {
  lightRois: TextRoiCandidate[];
  darkRois: TextRoiCandidate[];
  darkCellMask: Uint8Array;
  darkCellHits: number;
  cols: number;
  rows: number;
} {
  const d = imgData.data;
  const cell = 8;
  const cols = Math.ceil(outW / cell);
  const rows = Math.ceil(outH / cell);

  const lightTextMask = new Uint8Array(cols * rows);
  const darkBoxMask = new Uint8Array(cols * rows);
  const pureDarkBoxMask = new Uint8Array(cols * rows);
  let darkCellHits = 0;

  for (let cy = 0; cy < rows; cy++) {
    const pyStart = cy * cell;
    const pyEnd = Math.min(outH, pyStart + cell);
    for (let cx = 0; cx < cols; cx++) {
      const pxStart = cx * cell;
      const pxEnd = Math.min(outW, pxStart + cell);

      let darkPx = 0;
      let neutralDarkPx = 0;
      let textInkPx = 0;
      let brightPx = 0;
      let neutralBrightPx = 0;
      let veryBrightPx = 0;
      let minLum = 255;
      let maxLum = 0;
      let samples = 0;

      let neutralLightGrayPx = 0;
      for (let y = pyStart; y < pyEnd; y += 2) {
        const rowOff = y * outW * 4;
        for (let x = pxStart; x < pxEnd; x += 2) {
          const idx = rowOff + x * 4;
          const r = d[idx];
          const g = d[idx + 1];
          const b = d[idx + 2];
          const lum = r * 0.3 + g * 0.59 + b * 0.11;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (lum < minLum) minLum = lum;
          if (lum > maxLum) maxLum = lum;
          if (lum < 120) darkPx++;
          if (lum < 65 && chroma < 32) neutralDarkPx++;
          if (lum < 200) textInkPx++;
          if (lum > 175) brightPx++;
          if (lum > 180 && chroma < 38) neutralBrightPx++;
          if (lum > 205) veryBrightPx++;
          if (lum >= 140 && chroma < 44) neutralLightGrayPx++;
          samples++;
        }
      }

      if (samples === 0) continue;
      const darkFrac = darkPx / samples;
      const textInkFrac = textInkPx / samples;
      const brightFrac = brightPx / samples;
      const neutralLightGrayFrac = neutralLightGrayPx / samples;

      // Light-paper text stroke cell (dark or faded gray ink on bright paper, OR dark ink on neutral gray gradient panel)
      if (
        (brightFrac >= 0.14 &&
          veryBrightPx >= 1 &&
          textInkFrac >= 0.06 &&
          textInkFrac <= 0.92 &&
          maxLum - minLum >= 28) ||
        (neutralLightGrayFrac >= 0.28 &&
          darkPx >= 1 &&
          textInkFrac >= 0.06 &&
          textInkFrac <= 0.92 &&
          maxLum - minLum >= 58)
      ) {
        lightTextMask[cy * cols + cx] = 1;
      }

      // Dark caption box cell (white lettering on black/dark fill)
      if (darkFrac >= 0.25 && brightPx >= 1 && maxLum - minLum >= 70) {
        darkBoxMask[cy * cols + cx] = 1;
        darkCellHits++;
      }

      // Clean achromatic white-on-black cell (avoids warm/golden artwork highlights)
      if (neutralDarkPx >= 1 && neutralBrightPx >= 1 && maxLum - minLum >= 120) {
        pureDarkBoxMask[cy * cols + cx] = 1;
      }
    }
  }

  const groupMaskIntoRois = (
    mask: Uint8Array,
    isDarkBox: boolean,
    minActiveCells: number,
    padX: number,
    padY: number,
    limit: number,
    bridgeX = 4,
    bridgeY = 3
  ): TextRoiCandidate[] => {
    const visited = new Uint8Array(cols * rows);
    const rawRois: TextRoiCandidate[] = [];

    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const startIdx = cy * cols + cx;
        if (!mask[startIdx] || visited[startIdx]) continue;

        const queueX: number[] = [cx];
        const queueY: number[] = [cy];
        visited[startIdx] = 1;

        let minCx = cx;
        let maxCx = cx;
        let minCy = cy;
        let maxCy = cy;
        let activeCells = 0;

        let qHead = 0;
        while (qHead < queueX.length) {
          const x = queueX[qHead];
          const y = queueY[qHead];
          qHead++;
          activeCells++;

          if (x < minCx) minCx = x;
          if (x > maxCx) maxCx = x;
          if (y < minCy) minCy = y;
          if (y > maxCy) maxCy = y;

          const ny0 = Math.max(0, y - bridgeY);
          const ny1 = Math.min(rows - 1, y + bridgeY);
          const nx0 = Math.max(0, x - bridgeX);
          const nx1 = Math.min(cols - 1, x + bridgeX);

          for (let ny = ny0; ny <= ny1; ny++) {
            for (let nx = nx0; nx <= nx1; nx++) {
              const nIdx = ny * cols + nx;
              if (mask[nIdx] && !visited[nIdx]) {
                visited[nIdx] = 1;
                queueX.push(nx);
                queueY.push(ny);
              }
            }
          }
        }

        if (activeCells < minActiveCells) continue;

        const x0 = Math.max(0, minCx * cell - padX);
        const y0 = Math.max(0, minCy * cell - padY);
        const x1 = Math.min(outW, (maxCx + 1) * cell + padX);
        const y1 = Math.min(outH, (maxCy + 1) * cell + padY);
        const w = x1 - x0;
        const h = y1 - y0;

        if (w < 24 || h < 16) continue;
        // Skip huge sparse full-page artwork meshes
        const gridArea = (maxCx - minCx + 1) * (maxCy - minCy + 1);
        if (w > outW * 0.94 && h > outH * 0.65 && activeCells / Math.max(1, gridArea) < 0.14) {
          continue;
        }

        rawRois.push({ x0, y0, x1, y1, isDarkBox });
      }
    }

    const mergedRois: TextRoiCandidate[] = [];
    for (const r of rawRois.sort((a, b) => a.y0 - b.y0)) {
      const overlap = mergedRois.find((m) => {
        const ix = Math.max(0, Math.min(m.x1, r.x1) - Math.max(m.x0, r.x0));
        const iy = Math.max(0, Math.min(m.y1, r.y1) - Math.max(m.y0, r.y0));
        if (ix <= 0 || iy <= 0) return false;
        const inter = ix * iy;
        const minA = Math.min((m.x1 - m.x0) * (m.y1 - m.y0), (r.x1 - r.x0) * (r.y1 - r.y0));
        return inter / Math.max(1, minA) > 0.35;
      });
      if (overlap) {
        overlap.x0 = Math.min(overlap.x0, r.x0);
        overlap.y0 = Math.min(overlap.y0, r.y0);
        overlap.x1 = Math.max(overlap.x1, r.x1);
        overlap.y1 = Math.max(overlap.y1, r.y1);
      } else {
        mergedRois.push({ ...r });
      }
    }
    return mergedRois.slice(0, limit);
  };

  // Prioritize clean achromatic white-on-black ROIs (like "КОНЕЧНО...", "ДОТОШНО И ТЩАТЕЛЬНО.", "ОН ЗАПОМИНАЛ ИСТОРИЮ,")
  // with generous horizontal pad so thick trailing letters ("О...") are never clipped by cell rounding
  const pureDarkRois = groupMaskIntoRois(pureDarkBoxMask, true, 3, 48, 22, 28, 5, 5);
  const broadDarkRois = groupMaskIntoRois(darkBoxMask, true, 3, 36, 22, 20, 5, 5);
  const combinedDarkRois: TextRoiCandidate[] = [...pureDarkRois];
  for (const br of broadDarkRois) {
    if (combinedDarkRois.length >= 28) break;
    const dup = combinedDarkRois.some((pr) => boxIoU(pr, br) > 0.35);
    if (!dup) combinedDarkRois.push(br);
  }

  return {
    // Tighten horizontal bridging so bubbles stay separated from margins, while bridgeY=5 keeps 2-line captions (#15) together
    lightRois: groupMaskIntoRois(lightTextMask, false, 2, 20, 20, 48, 2, 5),
    darkRois: combinedDarkRois,
    darkCellMask: darkBoxMask,
    darkCellHits,
    cols,
    rows,
  };
}

/**
 * Extracts a clean bubble crop, classifies its frame (speech / spiky / rect_box / title_banner),
 * removes surrounding circular/starburst border strokes, pads generously with white paper,
 * and upscales small bubbles for optimal Tesseract single-block accuracy.
 */
function prepareCleanBubbleCrop(
  normalCanvas: HTMLCanvasElement,
  roi: TextRoiCandidate,
  sliceWidth: number,
  sliceHeight: number,
  offsetY: number,
  totalDocH: number,
  confirmedRing: 'speech' | 'spiky' | 'rect_box' | null = null
): {
  canvas: HTMLCanvasElement;
  cropX0: number;
  cropY0: number;
  cropScale: number;
  frameKind: BubbleFrameKind;
  isHeaderCandidate: boolean;
} {
  const nCtx = normalCanvas.getContext('2d');
  const w = Math.max(16, roi.x1 - roi.x0);
  const h = Math.max(16, roi.y1 - roi.y0);

  const rawCrop = document.createElement('canvas');
  rawCrop.width = w;
  rawCrop.height = h;
  const rCtx = rawCrop.getContext('2d');
  if (!nCtx || !rCtx) {
    return {
      canvas: rawCrop,
      cropX0: roi.x0,
      cropY0: roi.y0,
      cropScale: 1,
      frameKind: 'speech',
      isHeaderCandidate: false,
    };
  }

  rCtx.drawImage(normalCanvas, roi.x0, roi.y0, w, h, 0, 0, w, h);
  const imgData = rCtx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Binary ink mask (lum < 145)
  const totalPx = w * h;
  const ink = new Uint8Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4;
    const lum = d[idx] * 0.3 + d[idx + 1] * 0.59 + d[idx + 2] * 0.11;
    if (lum < 145) ink[i] = 1;
  }

  // Find connected ink components to identify outer circular/starburst/rectangular borders
  const compIds = new Int32Array(totalPx).fill(-1);
  const comps: {
    id: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    area: number;
    touchesEdge: boolean;
    horizEdgeRun: number;
    vertEdgeRun: number;
  }[] = [];

  const q = new Int32Array(totalPx);
  let nextCompId = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (!ink[start] || compIds[start] !== -1) continue;

      const cid = nextCompId++;
      let qHead = 0;
      let qTail = 0;
      q[qTail++] = start;
      compIds[start] = cid;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let touchesEdge = false;
      let topRowHits = 0;
      let botRowHits = 0;
      let leftColHits = 0;
      let rightColHits = 0;

      while (qHead < qTail) {
        const p = q[qHead++];
        const px = p % w;
        const py = (p - px) / w;
        area++;

        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (px <= 2 || py <= 2 || px >= w - 3 || py >= h - 3) {
          touchesEdge = true;
        }
        if (py <= 6) topRowHits++;
        if (py >= h - 7) botRowHits++;
        if (px <= 6) leftColHits++;
        if (px >= w - 7) rightColHits++;

        if (px > 0 && ink[p - 1] && compIds[p - 1] === -1) {
          compIds[p - 1] = cid;
          q[qTail++] = p - 1;
        }
        if (px + 1 < w && ink[p + 1] && compIds[p + 1] === -1) {
          compIds[p + 1] = cid;
          q[qTail++] = p + 1;
        }
        if (py > 0 && ink[p - w] && compIds[p - w] === -1) {
          compIds[p - w] = cid;
          q[qTail++] = p - w;
        }
        if (py + 1 < h && ink[p + w] && compIds[p + w] === -1) {
          compIds[p + w] = cid;
          q[qTail++] = p + w;
        }
      }

      comps.push({
        id: cid,
        minX,
        maxX,
        minY,
        maxY,
        area,
        touchesEdge,
        horizEdgeRun: Math.max(topRowHits, botRowHits) / Math.max(1, w),
        vertEdgeRun: Math.max(leftColHits, rightColHits) / Math.max(1, h),
      });
    }
  }

  // Classify bubble frame geometry & strip outer border rings / starburst spikes
  const roiCenterX = (roi.x0 + roi.x1) / 2;
  const isConfirmedSpeechBubble = confirmedRing === 'speech' || confirmedRing === 'spiky';
  const isLargeCenteredHeader =
    !isConfirmedSpeechBubble &&
    confirmedRing !== 'rect_box' &&
    w > sliceWidth * 0.28 &&
    h < sliceHeight * 0.18 &&
    Math.abs(roiCenterX - sliceWidth / 2) <= sliceWidth * 0.18;
  let frameKind: BubbleFrameKind = isLargeCenteredHeader
    ? 'title_banner'
    : confirmedRing ?? 'floating_caption';
  const eraseCompIds = new Set<number>();

  if (!isLargeCenteredHeader) {
    const outerPadMargin = 10;
    for (const c of comps) {
      const cw = c.maxX - c.minX + 1;
      const ch = c.maxY - c.minY + 1;
      const fillRatio = c.area / Math.max(1, cw * ch);

      const edgeMargin = Math.max(outerPadMargin, Math.round(Math.min(w, h) * 0.06));
      const nearOuterEdge =
        c.minX <= edgeMargin ||
        c.minY <= edgeMargin ||
        c.maxX >= w - edgeMargin - 1 ||
        c.maxY >= h - edgeMargin - 1;
      const strokeThickness = c.area / Math.max(1, 2 * (cw + ch));
      const isThinEdgeComponent =
        (c.touchesEdge || nearOuterEdge) && fillRatio < 0.34 && strokeThickness <= 5.2;

      const enclosesInnerInk =
        fillRatio < 0.28 &&
        cw >= 42 &&
        ch >= 34 &&
        comps.some(
          (other) =>
            other.id !== c.id &&
            other.area >= 20 &&
            other.minX >= c.minX + 5 &&
            other.maxX <= c.maxX - 5 &&
            other.minY >= c.minY + 5 &&
            other.maxY <= c.maxY - 5
        );

      const isEnclosingRing =
        enclosesInnerInk ||
        (isThinEdgeComponent &&
          w > 42 &&
          h > 32 &&
          cw >= w * 0.52 &&
          ch >= h * 0.52);

      const isEdgeArcOrCorner =
        c.touchesEdge &&
        fillRatio < 0.48 &&
        ((cw >= w * 0.28 || ch >= h * 0.28) ||
          ((c.minX <= 5 || c.maxX >= w - 6) && (c.minY <= 5 || c.maxY >= h - 6)));

      const isEdgeFrameOrSpikeWall =
        isEdgeArcOrCorner ||
        (isThinEdgeComponent &&
          w > 42 &&
          h > 32 &&
          ((ch >= h * 0.32 && cw <= w * 0.40) ||
            (cw >= w * 0.38 && ch >= h * 0.25)));

      if (isEnclosingRing || isEdgeFrameOrSpikeWall) {
        eraseCompIds.add(c.id);
        if (c.horizEdgeRun > 0.58 && c.vertEdgeRun > 0.55) {
          frameKind = 'rect_box';
        } else if (c.area / Math.max(1, cw + ch) > 3.8 && isEnclosingRing) {
          frameKind = 'spiky';
        } else {
          frameKind = 'speech';
        }
      }
    }
  }

  // Confirm/refine enclosing frame shape on normalCanvas (distinguishes rect_box vs spiky vs oval speech)
  if (frameKind === 'floating_caption' || frameKind === 'speech' || frameKind === 'rect_box') {
    const radialRing = detectEnclosingBubbleRing(normalCanvas, roi);
    if (radialRing === 'spiky') {
      frameKind = 'spiky';
    } else if (radialRing === 'rect_box') {
      frameKind = 'rect_box';
    } else if (radialRing === 'speech') {
      // Override crude component-edge 'rect_box' guess (radial black starbursts touch all 4 crop edges)
      frameKind = 'speech';
    }
  }

  // Wide unboxed banners near top or across center stay title_banner / floating_caption -> Narrator
  if (frameKind === 'floating_caption') {
    const absY = offsetY + roi.y0;
    const nearPageTop = absY < Math.min(240, totalDocH * 0.14);
    const wideFlatBanner = w > sliceWidth * 0.36 && h < sliceHeight * 0.18;
    if (nearPageTop && wideFlatBanner) {
      frameKind = 'title_banner';
    }
  }

  // Paint only thin border components at the ROI edge; preserve central glyphs & track tight inner bounds
  let remainingInkPixels = 0;
  let remMinX = w;
  let remMinY = h;
  let remMaxX = 0;
  let remMaxY = 0;
  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4;
    if (eraseCompIds.has(compIds[i])) {
      d[idx] = 255;
      d[idx + 1] = 255;
      d[idx + 2] = 255;
    } else {
      const lum = d[idx] * 0.3 + d[idx + 1] * 0.59 + d[idx + 2] * 0.11;
      if (lum > 206) {
        d[idx] = 255;
        d[idx + 1] = 255;
        d[idx + 2] = 255;
      } else {
        remainingInkPixels++;
        const px = i % w;
        const py = (i - px) / w;
        if (px < remMinX) remMinX = px;
        if (px > remMaxX) remMaxX = px;
        if (py < remMinY) remMinY = py;
        if (py > remMaxY) remMaxY = py;
      }
    }
  }
  // If cleanup would erase all ink, keep the untouched original crop.
  if (remainingInkPixels > 0) rCtx.putImageData(imgData, 0, 0);

  const srcX0 =
    eraseCompIds.size > 0 && remainingInkPixels > 0 && remMaxX > remMinX
      ? Math.max(0, remMinX - 8)
      : 0;
  const srcY0 =
    eraseCompIds.size > 0 && remainingInkPixels > 0 && remMaxY > remMinY
      ? Math.max(0, remMinY - 8)
      : 0;
  const srcX1 =
    eraseCompIds.size > 0 && remainingInkPixels > 0 && remMaxX > remMinX
      ? Math.min(w, remMaxX + 9)
      : w;
  const srcY1 =
    eraseCompIds.size > 0 && remainingInkPixels > 0 && remMaxY > remMinY
      ? Math.min(h, remMaxY + 9)
      : h;
  const trimW = Math.max(12, srcX1 - srcX0);
  const trimH = Math.max(12, srcY1 - srcY0);

  // Scale bubbles up by estimated letter size (tall multi-line bubbles still contain small 13-16px fonts!)
  const pad = 28;
  let requestedScale = 1.0;
  if (trimH < 80) {
    requestedScale = Math.min(2.2, 110 / Math.max(20, trimH));
  } else if (isLargeCenteredHeader && trimH > 180) {
    requestedScale = 0.56;
  } else if (trimH < 340) {
    requestedScale = 1.85;
  } else {
    requestedScale = 1.35;
  }
  const cropScale = Math.min(requestedScale, (1600 - pad * 2) / Math.max(1, trimW));
  const outCrop = document.createElement('canvas');
  outCrop.width = Math.round(trimW * cropScale) + pad * 2;
  outCrop.height = Math.round(trimH * cropScale) + pad * 2;
  const oCtx = outCrop.getContext('2d');
  if (oCtx) {
    oCtx.fillStyle = '#FFFFFF';
    oCtx.fillRect(0, 0, outCrop.width, outCrop.height);
    oCtx.imageSmoothingEnabled = true;
    oCtx.imageSmoothingQuality = 'high';
    oCtx.drawImage(
      rawCrop,
      srcX0,
      srcY0,
      trimW,
      trimH,
      pad,
      pad,
      Math.round(trimW * cropScale),
      Math.round(trimH * cropScale)
    );
  }

  return {
    canvas: outCrop,
    cropX0: roi.x0 + srcX0 - pad / cropScale,
    cropY0: roi.y0 + srcY0 - pad / cropScale,
    cropScale,
    frameKind,
    isHeaderCandidate:
      frameKind === 'rect_box' ||
      frameKind === 'title_banner' ||
      frameKind === 'floating_caption',
  };
}

/**
 * Creates a clean tightly-trimmed, 1px-thinned binary crop for short stylized brush bubbles (e.g. "АХ...")
 * when standard PSM.SINGLE_BLOCK returns empty.
 */
function prepareThinDotFilteredBubbleCrop(
  normalCanvas: HTMLCanvasElement,
  roi: TextRoiCandidate,
  removeSmallDots = false
): { canvas: HTMLCanvasElement; cropX0: number; cropY0: number } {
  const nCtx = normalCanvas.getContext('2d');
  const w = Math.max(16, roi.x1 - roi.x0);
  const h = Math.max(16, roi.y1 - roi.y0);
  const pad = 36;
  const outCrop = document.createElement('canvas');
  outCrop.width = w + pad * 2;
  outCrop.height = h + pad * 2;
  const oCtx = outCrop.getContext('2d');
  if (!nCtx || !oCtx) {
    return { canvas: outCrop, cropX0: roi.x0 - pad, cropY0: roi.y0 - pad };
  }

  oCtx.fillStyle = '#FFFFFF';
  oCtx.fillRect(0, 0, outCrop.width, outCrop.height);
  oCtx.drawImage(normalCanvas, roi.x0, roi.y0, w, h, pad, pad, w, h);

  const img = oCtx.getImageData(pad, pad, w, h);
  const d = img.data;
  const totalPx = w * h;
  const bin = new Uint8Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4;
    const lum = d[idx] * 0.3 + d[idx + 1] * 0.59 + d[idx + 2] * 0.11;
    bin[i] = lum < 140 ? 1 : 0;
  }

  // Remove outer border components (even if padded inside ROI) & optionally tiny isolated dots
  const compIds = new Int32Array(totalPx).fill(-1);
  const compList: {
    id: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    area: number;
    touchesEdge: boolean;
  }[] = [];
  const q = new Int32Array(totalPx);
  let cid = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (!bin[start] || compIds[start] !== -1) continue;
      const id = cid++;
      let qh = 0;
      let qt = 0;
      q[qt++] = start;
      compIds[start] = id;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let touchesEdge = false;

      while (qh < qt) {
        const p = q[qh++];
        const px = p % w;
        const py = (p - px) / w;
        area++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (px <= 2 || py <= 2 || px >= w - 3 || py >= h - 3) touchesEdge = true;
        if (px > 0 && bin[p - 1] && compIds[p - 1] === -1) {
          compIds[p - 1] = id;
          q[qt++] = p - 1;
        }
        if (px + 1 < w && bin[p + 1] && compIds[p + 1] === -1) {
          compIds[p + 1] = id;
          q[qt++] = p + 1;
        }
        if (py > 0 && bin[p - w] && compIds[p - w] === -1) {
          compIds[p - w] = id;
          q[qt++] = p - w;
        }
        if (py + 1 < h && bin[p + w] && compIds[p + w] === -1) {
          compIds[p + w] = id;
          q[qt++] = p + w;
        }
      }

      compList.push({ id, minX, maxX, minY, maxY, area, touchesEdge });
    }
  }

  const eraseComp = new Set<number>();
  for (const c of compList) {
    const cw = c.maxX - c.minX + 1;
    const ch = c.maxY - c.minY + 1;
    const fill = c.area / Math.max(1, cw * ch);
    const enclosesInner =
      fill < 0.28 &&
      cw >= 42 &&
      ch >= 34 &&
      compList.some(
        (other) =>
          other.id !== c.id &&
          other.area >= 20 &&
          other.minX >= c.minX + 5 &&
          other.maxX <= c.maxX - 5 &&
          other.minY >= c.minY + 5 &&
          other.maxY <= c.maxY - 5
      );
    const isOuterRing =
      enclosesInner ||
      ((c.touchesEdge || c.minX <= 30 || c.minY <= 30 || c.maxX >= w - 31 || c.maxY >= h - 31) &&
        (cw >= w * 0.52 || ch >= h * 0.52) &&
        fill < 0.34);
    const isSmallDot = removeSmallDots && cw <= 15 && ch <= 15 && c.area <= 150;
    if (isOuterRing || isSmallDot) {
      eraseComp.add(c.id);
    }
  }

  const filtered = new Uint8Array(totalPx);
  let rMinX = w;
  let rMinY = h;
  let rMaxX = 0;
  let rMaxY = 0;
  let remCount = 0;

  for (let i = 0; i < totalPx; i++) {
    if (bin[i] && !eraseComp.has(compIds[i])) {
      filtered[i] = 1;
      const px = i % w;
      const py = (i - px) / w;
      if (px < rMinX) rMinX = px;
      if (px > rMaxX) rMaxX = px;
      if (py < rMinY) rMinY = py;
      if (py > rMaxY) rMaxY = py;
      remCount++;
    }
  }

  // 1px morphological erosion of dark ink (turns thick brush ink slightly crisper without breaking thin strokes)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const keepDark =
        filtered[i] === 1 &&
        x > 0 &&
        x + 1 < w &&
        y > 0 &&
        y + 1 < h &&
        filtered[i - 1] === 1 &&
        filtered[i + 1] === 1 &&
        filtered[i - w] === 1 &&
        filtered[i + w] === 1;
      const v = keepDark ? 0 : 255;
      const idx = i * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  oCtx.putImageData(img, pad, pad);

  if (remCount > 0 && rMaxX > rMinX && rMaxY > rMinY) {
    const tw = rMaxX - rMinX + 1;
    const th = rMaxY - rMinY + 1;
    const trimPad = 34;
    const trimmed = document.createElement('canvas');
    trimmed.width = tw + trimPad * 2;
    trimmed.height = th + trimPad * 2;
    const tCtx = trimmed.getContext('2d');
    if (tCtx) {
      tCtx.fillStyle = '#FFFFFF';
      tCtx.fillRect(0, 0, trimmed.width, trimmed.height);
      tCtx.drawImage(outCrop, pad + rMinX, pad + rMinY, tw, th, trimPad, trimPad, tw, th);
      return {
        canvas: trimmed,
        cropX0: roi.x0 + rMinX - trimPad,
        cropY0: roi.y0 + rMinY - trimPad,
      };
    }
  }

  return { canvas: outCrop, cropX0: roi.x0 - pad, cropY0: roi.y0 - pad };
}

/**
 * Prepares a high-contrast canvas, detects bubble ROIs, AND detects
 * dark narration/caption boxes (white text on black background).
 */
/**
 * Enhances faded monochrome gray-on-white text blocks (comments, disclaimers)
 * via linear contrast stretching into crisp black ink on pure white paper.
 */
function enhanceFadedGrayCrop(
  normalCanvas: HTMLCanvasElement,
  roi: TextRoiCandidate
): {
  canvas: HTMLCanvasElement;
  cropX0: number;
  cropY0: number;
  cropScale: number;
} {
  const nCtx = normalCanvas.getContext('2d');
  const padIn = 8;
  const x0 = Math.max(0, Math.floor(roi.x0 - padIn));
  const y0 = Math.max(0, Math.floor(roi.y0 - padIn));
  const x1 = Math.min(normalCanvas.width, Math.ceil(roi.x1 + padIn));
  const y1 = Math.min(normalCanvas.height, Math.ceil(roi.y1 + padIn));
  const w = Math.max(16, x1 - x0);
  const h = Math.max(16, y1 - y0);

  const outPad = 24;
  const cropScale = w < 520 ? Math.min(1.5, 760 / Math.max(1, w)) : 1.0;
  const outW = Math.max(24, Math.round(w * cropScale));
  const outH = Math.max(20, Math.round(h * cropScale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW + outPad * 2;
  outCanvas.height = outH + outPad * 2;
  const oCtx = outCanvas.getContext('2d');
  if (!nCtx || !oCtx) {
    return { canvas: outCanvas, cropX0: x0, cropY0: y0, cropScale: 1 };
  }

  const raw = document.createElement('canvas');
  raw.width = w;
  raw.height = h;
  const rCtx = raw.getContext('2d');
  if (!rCtx) {
    return { canvas: outCanvas, cropX0: x0, cropY0: y0, cropScale: 1 };
  }
  rCtx.drawImage(normalCanvas, x0, y0, w, h, 0, 0, w, h);
  const imgData = rCtx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Estimate ink floor and paper ceiling from histogram (robust to sparse noise)
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const lum = Math.min(255, Math.max(0, Math.round(d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11)));
    hist[lum]++;
  }
  const totalPx = w * h;
  let acc = 0;
  let p02 = 120;
  for (let l = 0; l < 256; l++) {
    acc += hist[l];
    if (acc >= totalPx * 0.015) {
      p02 = l;
      break;
    }
  }
  const lowCut = Math.min(185, Math.max(60, p02 + 8));
  const highCut = Math.max(lowCut + 28, Math.min(238, 226));
  const span = Math.max(1, highCut - lowCut);

  for (let i = 0; i < d.length; i += 4) {
    const lum = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
    let v = ((lum - lowCut) / span) * 255;
    if (v <= 0) v = 0;
    else if (v >= 255) v = 255;
    // Slight gamma darkening on gray strokes so letters stay bold and unbroken
    const norm = v / 255;
    const out = Math.round(Math.pow(norm, 1.45) * 255);
    d[i] = out;
    d[i + 1] = out;
    d[i + 2] = out;
    d[i + 3] = 255;
  }
  rCtx.putImageData(imgData, 0, 0);

  oCtx.fillStyle = '#FFFFFF';
  oCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';
  oCtx.drawImage(raw, 0, 0, w, h, outPad, outPad, outW, outH);

  return {
    canvas: outCanvas,
    cropX0: x0 - outPad / cropScale,
    cropY0: y0 - outPad / cropScale,
    cropScale,
  };
}

/**
 * Flattens neutral light-to-mid gray gradient narrator panels (e.g. ornate metal-framed boxes
 * with dark charcoal text and white outer glow) using row-wise background estimation so
 * vertical gradients and halos turn pure white while lettering stays crisp black.
 */
/**
 * Checks whether a crop actually contains dark ink strokes relative to its background
 * so empty bubbles do not trigger unnecessary fallback OCR passes.
 */
function hasDarkInkPixels(
  canvas: HTMLCanvasElement,
  roi: { x0: number; y0: number; x1: number; y1: number }
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const x0 = Math.max(0, Math.floor(roi.x0));
  const y0 = Math.max(0, Math.floor(roi.y0));
  const x1 = Math.min(canvas.width, Math.ceil(roi.x1));
  const y1 = Math.min(canvas.height, Math.ceil(roi.y1));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 6 || h < 6) return false;
  const d = ctx.getImageData(x0, y0, w, h).data;
  const step = Math.max(1, Math.floor((w * h) / 3500));
  const lums: number[] = [];
  for (let i = 0; i < d.length; i += 4 * step) {
    lums.push(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
  }
  if (lums.length === 0) return false;
  lums.sort((a, b) => a - b);
  const bg = lums[Math.floor(lums.length * 0.78)];
  const p5 = lums[Math.floor(lums.length * 0.05)];
  const darkThresh = Math.min(165, bg - 34);
  let darkCount = 0;
  for (const l of lums) {
    if (l <= darkThresh) darkCount++;
  }
  return (bg - p5 >= 32) && darkCount / lums.length >= 0.012;
}

/**
 * Shared soft-contrast grayscale fallback crop (NO hard luminance threshold cutoff, +6px padding).
 * Rescues thin, gray, or semi-transparent lettering identically in full-page Pass 2 and single-crop OCR.
 */
function makeSoftGrayContrastCrop(
  sourceCanvas: HTMLCanvasElement,
  roi: { x0: number; y0: number; x1: number; y1: number },
  extraPadPx = 6
): {
  canvas: HTMLCanvasElement;
  cropX0: number;
  cropY0: number;
  cropScale: number;
} {
  const pad = Math.max(0, Math.round(extraPadPx));
  const x0 = Math.max(0, Math.floor(roi.x0 - pad));
  const y0 = Math.max(0, Math.floor(roi.y0 - pad));
  const x1 = Math.min(sourceCanvas.width, Math.ceil(roi.x1 + pad));
  const y1 = Math.min(sourceCanvas.height, Math.ceil(roi.y1 + pad));
  const w = Math.max(12, x1 - x0);
  const h = Math.max(12, y1 - y0);

  const outPad = 24;
  // Multi-line bubbles still contain small comic lettering — keep ~2.0x upscale up to 280px height
  const targetScale = h < 80 ? 2.6 : h < 280 ? 2.0 : 1.4;
  const cropScale = Math.min(targetScale, (1600 - outPad * 2) / Math.max(w, h));
  const outW = Math.max(24, Math.round(w * cropScale));
  const outH = Math.max(20, Math.round(h * cropScale));

  const out = document.createElement('canvas');
  out.width = outW + outPad * 2;
  out.height = outH + outPad * 2;
  const oCtx = out.getContext('2d');
  if (!oCtx) return { canvas: out, cropX0: x0, cropY0: y0, cropScale: 1 };

  oCtx.fillStyle = '#FFFFFF';
  oCtx.fillRect(0, 0, out.width, out.height);
  oCtx.imageSmoothingEnabled = true;
  oCtx.drawImage(sourceCanvas, x0, y0, w, h, outPad, outPad, outW, outH);

  const img = oCtx.getImageData(outPad, outPad, outW, outH);
  const d = img.data;
  const hist = new Uint32Array(256);
  const totalPx = outW * outH;
  for (let i = 0; i < d.length; i += 4) {
    const lum = Math.max(0, Math.min(255, Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114)));
    hist[lum]++;
  }
  let acc = 0;
  let pLo = 0;
  let pHi = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= totalPx * 0.02) {
      pLo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= totalPx * 0.08) {
      pHi = v;
      break;
    }
  }
  const invert = pHi < 115 && pHi - pLo >= 20;
  const span = Math.max(28, pHi - pLo);
  for (let i = 0; i < d.length; i += 4) {
    const raw = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    let norm = ((raw - pLo) / span) * 255;
    norm = Math.max(0, Math.min(255, norm));
    if (invert) norm = 255 - norm;
    // Gentle soft-contrast curve preserving anti-aliased and thin gray strokes (no binary cutoff)
    const val = Math.max(0, Math.min(255, Math.round(Math.pow(norm / 255, 1.12) * 255)));
    d[i] = val;
    d[i + 1] = val;
    d[i + 2] = val;
    d[i + 3] = 255;
  }
  oCtx.putImageData(img, outPad, outPad);

  return {
    canvas: out,
    cropX0: x0 - outPad / cropScale,
    cropY0: y0 - outPad / cropScale,
    cropScale,
  };
}

function enhanceNeutralPanelCrop(
  normalCanvas: HTMLCanvasElement,
  roi: TextRoiCandidate
): {
  canvas: HTMLCanvasElement;
  cropX0: number;
  cropY0: number;
  cropScale: number;
} {
  const nCtx = normalCanvas.getContext('2d');
  const x0 = Math.max(0, Math.floor(roi.x0));
  const y0 = Math.max(0, Math.floor(roi.y0));
  const x1 = Math.min(normalCanvas.width, Math.ceil(roi.x1));
  const y1 = Math.min(normalCanvas.height, Math.ceil(roi.y1));
  const w = Math.max(16, x1 - x0);
  const h = Math.max(16, y1 - y0);

  const outPad = 28;
  const requestedScale = h < 180 ? Math.min(2.0, 260 / Math.max(40, h)) : 1.0;
  const cropScale = Math.min(requestedScale, (1500 - outPad * 2) / Math.max(1, w));
  const outW = Math.max(24, Math.round(w * cropScale));
  const outH = Math.max(20, Math.round(h * cropScale));
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW + outPad * 2;
  outCanvas.height = outH + outPad * 2;
  const oCtx = outCanvas.getContext('2d');
  if (!nCtx || !oCtx) {
    return { canvas: outCanvas, cropX0: x0, cropY0: y0, cropScale: 1 };
  }

  const raw = document.createElement('canvas');
  raw.width = w;
  raw.height = h;
  const rCtx = raw.getContext('2d');
  if (!rCtx) {
    return { canvas: outCanvas, cropX0: x0, cropY0: y0, cropScale: 1 };
  }
  rCtx.drawImage(normalCanvas, x0, y0, w, h, 0, 0, w, h);
  const imgData = rCtx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Estimate row-wise background luminance (ignoring white letter halos >232 and dark ink <96)
  const rowBg = new Float32Array(h);
  const scratch: number[] = [];
  let pMin = 255;
  for (let y = 0; y < h; y++) {
    scratch.length = 0;
    for (let x = 0; x < w; x += 2) {
      const idx = (y * w + x) * 4;
      const lum = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
      if (lum < pMin) pMin = lum;
      if (lum >= 96 && lum <= 232) scratch.push(lum);
    }
    if (scratch.length >= 6) {
      scratch.sort((a, b) => a - b);
      rowBg[y] = scratch[Math.floor(scratch.length * 0.65)];
    } else {
      rowBg[y] = y > 0 ? rowBg[y - 1] : 185;
    }
  }

  // Smooth row background vertically so a single dark border line doesn't skew rowBg
  const smoothBg = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    let cnt = 0;
    for (let dy = -6; dy <= 6; dy++) {
      const yy = y + dy;
      if (yy >= 0 && yy < h) {
        sum += rowBg[yy];
        cnt++;
      }
    }
    smoothBg[y] = cnt > 0 ? sum / cnt : rowBg[y];
  }

  // Soft grayscale normalization preserves thin anti-aliased strokes while turning gradients & white halos pure white
  const rowInk = new Uint32Array(h);
  const colInk = new Uint32Array(w);
  for (let y = 0; y < h; y++) {
    const hi = Math.max(122, smoothBg[y] - 18);
    const lo = Math.min(hi - 28, Math.max(32, pMin + 10));
    const span = Math.max(1, hi - lo);
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const lum = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
      let t = (lum - lo) / span;
      if (t <= 0) t = 0;
      else if (t >= 1) t = 1;
      const v = Math.round(Math.pow(t, 1.45) * 255);
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
      if (v < 130) {
        rowInk[y]++;
        colInk[x]++;
      }
    }
  }

  // Strip only near-solid straight frame border lines (>= 78% solid) so dense wide text rows survive
  for (let y = 0; y < h; y++) {
    if (rowInk[y] >= w * 0.78) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        d[idx] = 255;
        d[idx + 1] = 255;
        d[idx + 2] = 255;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    if (colInk[x] >= h * 0.78) {
      for (let y = 0; y < h; y++) {
        const idx = (y * w + x) * 4;
        d[idx] = 255;
        d[idx + 1] = 255;
        d[idx + 2] = 255;
      }
    }
  }

  rCtx.putImageData(imgData, 0, 0);
  oCtx.fillStyle = '#FFFFFF';
  oCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';
  oCtx.drawImage(raw, 0, 0, w, h, outPad, outPad, outW, outH);

  return {
    canvas: outCanvas,
    cropX0: x0 - outPad / cropScale,
    cropY0: y0 - outPad / cropScale,
    cropScale,
  };
}

/**
 * Extracts a white-on-black dark caption / title ROI (e.g. "КОНЕЧНО..."),
 * validates that the background is dark & low-chroma (avoiding golden artwork highlights),
 * produces crisp inverted black-on-white glyphs, and downscales giant bold headers.
 */
function prepareDarkBoxRoiCrop(
  normalCanvas: HTMLCanvasElement,
  roi: TextRoiCandidate
): {
  canvas: HTMLCanvasElement;
  cropX0: number;
  cropY0: number;
  cropScale: number;
  isSingleLineBanner: boolean;
} | null {
  const nCtx = normalCanvas.getContext('2d');
  if (!nCtx) return null;

  const x0 = Math.max(0, Math.floor(roi.x0));
  const y0 = Math.max(0, Math.floor(roi.y0));
  const x1 = Math.min(normalCanvas.width, Math.ceil(roi.x1));
  const y1 = Math.min(normalCanvas.height, Math.ceil(roi.y1));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 32 || h < 18) return null;

  const imgData = nCtx.getImageData(x0, y0, w, h);
  const d = imgData.data;
  const totalPx = w * h;

  let darkBgPx = 0;
  let darkBgChromaSum = 0;
  let brightWhitePx = 0;
  let brightChromaSum = 0;
  let lumMin = 255;
  let lumMax = 0;

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = r * 0.3 + g * 0.59 + b * 0.11;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum < lumMin) lumMin = lum;
    if (lum > lumMax) lumMax = lum;
    if (lum < 85) {
      darkBgPx++;
      darkBgChromaSum += chroma;
    } else if (lum >= 180) {
      brightWhitePx++;
      brightChromaSum += chroma;
    }
  }

  const darkBgFrac = darkBgPx / totalPx;
  const brightFrac = brightWhitePx / totalPx;
  if (darkBgFrac < 0.22 || brightFrac < 0.03 || brightFrac > 0.78) return null;

  const avgDarkChroma = darkBgChromaSum / Math.max(1, darkBgPx);
  const avgBrightChroma = brightChromaSum / Math.max(1, brightWhitePx);
  // Reject warm/saturated illustration highlights (e.g. golden swords)
  if (avgDarkChroma > 40 || avgBrightChroma > 46 || lumMax - lumMin < 105) return null;

  const thresh = Math.max(132, Math.min(200, Math.round(lumMin + (lumMax - lumMin) * 0.48)));

  const binCanvas = document.createElement('canvas');
  binCanvas.width = w;
  binCanvas.height = h;
  const bCtx = binCanvas.getContext('2d');
  if (!bCtx) return null;
  const binImg = bCtx.createImageData(w, h);
  const out = binImg.data;

  // First pass: binarize white-on-black text and count ink per row to drop solid white gradient bands
  const rowInk = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      const lum = r * 0.3 + g * 0.59 + b * 0.11;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const isInk = lum >= thresh && chroma < 62;
      const val = isInk ? 0 : 255;
      out[idx] = val;
      out[idx + 1] = val;
      out[idx + 2] = val;
      out[idx + 3] = 255;
      if (isInk) rowInk[y]++;
    }
  }

  let tx0 = w;
  let ty0 = h;
  let tx1 = 0;
  let ty1 = 0;
  for (let y = 0; y < h; y++) {
    // Strip full-width white fade-out bands (e.g. gradient right below a black banner)
    if (rowInk[y] > w * 0.72) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        out[idx] = 255;
        out[idx + 1] = 255;
        out[idx + 2] = 255;
      }
      continue;
    }
    if (rowInk[y] === 0) continue;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (out[idx] === 0) {
        if (x < tx0) tx0 = x;
        if (x > tx1) tx1 = x;
        if (y < ty0) ty0 = y;
        if (y > ty1) ty1 = y;
      }
    }
  }
  bCtx.putImageData(binImg, 0, 0);

  if (tx1 <= tx0 + 8 || ty1 <= ty0 + 8) return null;

  const tightX0 = Math.max(0, tx0 - 6);
  const tightY0 = Math.max(0, ty0 - 6);
  const tightW = Math.min(w - tightX0, tx1 - tx0 + 12);
  const tightH = Math.min(h - tightY0, ty1 - ty0 + 12);
  const isSingleLineBanner = tightW / Math.max(1, tightH) >= 3.2 && tightH <= 72;

  // Downscale isolated giant bold display words (like "КОНЕЧНО..." ~70-140px tall)
  // down to ~42px cap-height so Tesseract reads condensed white-on-black letters accurately
  let cropScale = 1.0;
  if (tightH >= 56 && tightH <= 190 && tightW / tightH >= 1.65) {
    cropScale = Math.max(0.38, Math.min(0.75, 42 / tightH));
  } else if (tightH < 30) {
    cropScale = Math.min(1.6, 42 / Math.max(12, tightH));
  }

  const outPad = 30;
  const drawW = Math.max(24, Math.round(tightW * cropScale));
  const drawH = Math.max(18, Math.round(tightH * cropScale));

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = drawW + outPad * 2;
  finalCanvas.height = drawH + outPad * 2;
  const fCtx = finalCanvas.getContext('2d');
  if (!fCtx) return null;

  fCtx.fillStyle = '#FFFFFF';
  fCtx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);
  fCtx.imageSmoothingEnabled = true;
  fCtx.imageSmoothingQuality = 'high';
  fCtx.drawImage(binCanvas, tightX0, tightY0, tightW, tightH, outPad, outPad, drawW, drawH);

  return {
    canvas: finalCanvas,
    cropX0: x0 + tightX0 - outPad / cropScale,
    cropY0: y0 + tightY0 - outPad / cropScale,
    cropScale,
    isSingleLineBanner,
  };
}

function prepareUpscaledSliceForOcr(
  source: OcrCanvasSource,
  ry0: number,
  ry1: number
): {
  normalCanvas: HTMLCanvasElement;
  invertedDarkBoxCanvas: HTMLCanvasElement | null;
  lightRois: TextRoiCandidate[];
  darkRois: TextRoiCandidate[];
  scale: number;
  offsetY: number;
} {
  const { width, height } = getSourceDims(source);
  const clampedY0 = Math.max(0, Math.floor(ry0));
  const clampedY1 = Math.min(height, Math.ceil(ry1));
  const sliceH = Math.max(32, clampedY1 - clampedY0);

  // Keep OCR slices crisp and fast (~1080-1150px width gives 2x faster SPARSE_TEXT with high accuracy)
  const scale = Math.min(1.25, 1150 / Math.max(1, width));
  const outW = Math.min(1150, Math.round(width * scale));
  const outH = Math.round(sliceH * scale);

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = outW;
  normalCanvas.height = outH;
  const nCtx = normalCanvas.getContext('2d');
  if (!nCtx) {
    return {
      normalCanvas,
      invertedDarkBoxCanvas: null,
      lightRois: [],
      darkRois: [],
      scale,
      offsetY: clampedY0,
    };
  }

  nCtx.imageSmoothingEnabled = true;
  nCtx.imageSmoothingQuality = 'high';
  drawSourceRegion(source, 0, clampedY0, width, sliceH, nCtx, 0, 0, outW, outH);

  const imgData = nCtx.getImageData(0, 0, outW, outH);
  const d = imgData.data;

  const { lightRois, darkRois, darkCellMask, darkCellHits, cols, rows } = detectTextRoiCandidates(
    imgData,
    outW,
    outH
  );

  let invertedDarkBoxCanvas: HTMLCanvasElement | null = null;
  if (darkCellHits >= 60) {
    const cell = 8;
    const dilated = new Uint8Array(cols * rows);
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        if (!darkCellMask[cy * cols + cx]) continue;
        for (let dy = -6; dy <= 6; dy++) {
          for (let dx = -5; dx <= 5; dx++) {
            const ny = cy + dy;
            const nx = cx + dx;
            if (ny >= 0 && ny < rows && nx >= 0 && nx < cols) {
              dilated[ny * cols + nx] = 1;
            }
          }
        }
      }
    }

    const invCanvas = document.createElement('canvas');
    invCanvas.width = outW;
    invCanvas.height = outH;
    const iCtx = invCanvas.getContext('2d');
    if (iCtx) {
      const invData = iCtx.createImageData(outW, outH);
      const out = invData.data;
      for (let y = 0; y < outH; y++) {
        const cy = Math.floor(y / cell);
        for (let x = 0; x < outW; x++) {
          const cx = Math.floor(x / cell);
          const idx = (y * outW + x) * 4;
          if (dilated[cy * cols + cx]) {
            const lum = d[idx] * 0.3 + d[idx + 1] * 0.59 + d[idx + 2] * 0.11;
            const inv = Math.max(0, Math.min(255, (255 - lum - 128) * 1.65 + 128));
            out[idx] = inv;
            out[idx + 1] = inv;
            out[idx + 2] = inv;
            out[idx + 3] = 255;
          } else {
            out[idx] = 255;
            out[idx + 1] = 255;
            out[idx + 2] = 255;
            out[idx + 3] = 255;
          }
        }
      }
      iCtx.putImageData(invData, 0, 0);
      invertedDarkBoxCanvas = invCanvas;
    }
  }

  return {
    normalCanvas,
    invertedDarkBoxCanvas,
    lightRois,
    darkRois,
    scale,
    offsetY: clampedY0,
  };
}

function constrainCanvasForOcr(
  source: HTMLCanvasElement,
  maxWidth = 1500
): { canvas: HTMLCanvasElement; scale: number } {
  if (source.width <= maxWidth) return { canvas: source, scale: 1 };
  const scale = maxWidth / source.width;
  const canvas = document.createElement('canvas');
  canvas.width = maxWidth;
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas: source, scale: 1 };
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { canvas, scale };
}

export async function runComicOcr(params: {
  canvas: OcrCanvasSource;
  page: ComicPage;
  lang: OcrLanguage;
  direction: ReadingDirection;
  mode: PipelineMode;
  selectionMode?: OcrSelectionMode;
  regionY?: { y0: number; y1: number };
  userWords?: Set<string>;
  /** Пользовательские шаблоны рамок (для строгих правил forceSingleBlock / verticalMergeBoost / paddingExpandPx) */
  frameTemplates?: FrameTemplate[];
  signal?: AbortSignal;
  onProgress?: (status: string, progress: number) => void;
  onChunkResult?: (
    partial: OcrRunResult,
    chunkIndex: number,
    totalChunks: number
  ) => void;
}): Promise<OcrRunResult> {
  const {
    canvas: source,
    page,
    lang,
    direction,
    mode,
    selectionMode = 'combined',
    regionY,
    userWords,
    frameTemplates,
    signal,
    onProgress,
    onChunkResult,
  } = params;
  const behaviorTemplates = (frameTemplates ?? []).filter(hasTemplateBehaviorRules);
  const { width: srcW, height: srcH } = getSourceDims(source);
  const start = performance.now();
  const warnings: string[] = [];

  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Распознавание остановлено пользователем', 'AbortError');
    }
  };

  let rawBoxes: RawBox[] = [];
  const hasKnownBubbles = Boolean(page.bubbles && page.bubbles.length > 0);
  const activeLang: OcrLanguage = 'rus';

  try {
    throwIfAborted();
    onProgress?.('Подготовка OCR движка...', 0.15);

    const extracted = await enqueueOcrTask(activeLang, async (worker) => {
        throwIfAborted();
        const timeoutPromise = (ms: number) =>
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('OCR timeout')), ms)
          );

        if (hasKnownBubbles && page.bubbles) {
          await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
          const collected: RawBox[] = [];
          for (let i = 0; i < page.bubbles.length; i++) {
            throwIfAborted();
            const bubble = page.bubbles[i];
            if (regionY) {
              const bubbleTop = bubble.y * srcH;
              const bubbleBottom = (bubble.y + bubble.h) * srcH;
              if (bubbleBottom <= regionY.y0 || bubbleTop >= regionY.y1) continue;
            }
            onProgress?.(
              `Чтение облачка ${i + 1} из ${page.bubbles.length}...`,
              0.3 + ((i + 1) / page.bubbles.length) * 0.6
            );
            const { crop, offsetX, offsetY } = cropBubbleCanvas(source, bubble);
            const { canvas: ocrCrop, scale: cropOcrScale } = constrainCanvasForOcr(crop);
            const result = await Promise.race([
              worker.recognize(ocrCrop, {}, { blocks: true }),
              timeoutPromise(22000),
            ]);

            const bubbleLines: RawBox[] = [];
            for (const block of result.data.blocks ?? []) {
              for (const para of block.paragraphs) {
                for (const line of para.lines) {
                  const cleaned = cleanLine(line.text, mode, userWords);
                  if (hasImplausibleRussianGlyphSpacing(line.text, line.bbox)) continue;
                  if (!isValidComicText(cleaned)) continue;
                  if (line.confidence < 35) continue;
                  bubbleLines.push({
                    text: cleaned,
                    confidence: line.confidence,
                    bbox: {
                      x0: Math.max(0, offsetX + Math.round(line.bbox.x0 / cropOcrScale)),
                      y0: Math.max(0, offsetY + Math.round(line.bbox.y0 / cropOcrScale)),
                      x1: Math.min(srcW, offsetX + Math.round(line.bbox.x1 / cropOcrScale)),
                      y1: Math.min(srcH, offsetY + Math.round(line.bbox.y1 / cropOcrScale)),
                    },
                    speakerName: bubble.speaker,
                    isNarrationBox: bubble.style === 'narration',
                    frameKind: bubble.style === 'narration' ? 'rect_box' : bubble.style === 'shout' ? 'spiky' : 'speech',
                    roiGroupId: `known-${bubble.id}`,
                  });
                }
              }
            }

            if (bubbleLines.length > 0) {
              collected.push(...bubbleLines);
            } else {
              const fallbackText = bubble.textByLang[lang] || bubble.defaultText;
              collected.push({
                text: cleanLine(fallbackText, mode, userWords),
                confidence: 95,
                bbox: {
                  x0: Math.round(bubble.x * srcW),
                  y0: Math.round(bubble.y * srcH),
                  x1: Math.round((bubble.x + bubble.w) * srcW),
                  y1: Math.round((bubble.y + bubble.h) * srcH),
                },
                speakerName: bubble.speaker,
                isNarrationBox: bubble.style === 'narration',
                frameKind: bubble.style === 'narration' ? 'rect_box' : bubble.style === 'shout' ? 'spiky' : 'speech',
                roiGroupId: `known-${bubble.id}`,
              });
            }
          }
          await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
          return collected;
        }

        // Raw user image / strip: split full pages > 2600px if no explicit regionY given
        const regions: { y0: number; y1: number }[] = [];
        if (regionY) {
          regions.push(regionY);
        } else if (srcH > 2600) {
          let cursor = 0;
          while (cursor < srcH) {
            const rawEnd = Math.min(srcH, cursor + 2000);
            const safeEnd =
              rawEnd >= srcH ? srcH : findQuietGutterY(source, rawEnd, 140);
            const actualEnd = Math.max(cursor + 600, Math.min(srcH, safeEnd));
            regions.push({ y0: cursor, y1: actualEnd });
            if (actualEnd >= srcH) break;
            cursor = Math.max(cursor + 300, actualEnd - 60);
          }
        } else {
          regions.push({ y0: 0, y1: srcH });
        }

        let allBoxes: RawBox[] = [];
        for (let rIdx = 0; rIdx < regions.length; rIdx++) {
          throwIfAborted();
          const reg = regions[rIdx];
          if (regions.length > 1) {
            onProgress?.(
              `Распознавание блока ${rIdx + 1} из ${regions.length}...`,
              0.2 + (rIdx / regions.length) * 0.7
            );
          }

          try {
            const {
              normalCanvas,
              invertedDarkBoxCanvas,
              lightRois,
              darkRois,
              scale,
              offsetY,
            } = prepareUpscaledSliceForOcr(source, reg.y0, reg.y1);

            // Pass 1 (Fast Full-Slice): SPARSE_TEXT catches full unclipped lines in ~0.5-0.9s per strip
            let currentPsm: PSM | null = null;
            const setPsm = async (psm: PSM) => {
              if (currentPsm === psm) return;
              currentPsm = psm;
              await worker.setParameters({
                tessedit_pageseg_mode: psm,
                user_defined_dpi: '150',
              });
            };

            const passA: RawBox[] = [];
            await setPsm(PSM.SPARSE_TEXT);
            const sparseRes = await Promise.race([
              worker.recognize(normalCanvas, {}, { blocks: true }),
              timeoutPromise(25000),
            ]);

            interface SparseLineEntry {
              cleaned: string;
              confidence: number;
              canvasBox: { x0: number; y0: number; x1: number; y1: number };
              docBox: { x0: number; y0: number; x1: number; y1: number };
            }
            const sparseLines: SparseLineEntry[] = [];
            for (const block of sparseRes.data.blocks ?? []) {
              for (const para of block.paragraphs) {
                for (const line of para.lines) {
                  const cleaned = cleanLine(line.text, mode, userWords);
                  if (hasImplausibleRussianGlyphSpacing(line.text, line.bbox)) continue;
                  if (!isValidComicText(cleaned)) continue;
                  if (line.confidence < 52) continue;

                  const cyrCount = (cleaned.match(/[а-яё]/gi) ?? []).length;
                  const isNumericDisplayTitle = isConfidentNumericDisplayTitle(cleaned, line.confidence);
                  const onIllustration = isLikelyIllustrationRegion(
                    normalCanvas,
                    line.bbox.x0,
                    line.bbox.y0,
                    line.bbox.x1,
                    line.bbox.y1
                  );
                  const isArtNoise = isArtworkNoiseRegion(
                    normalCanvas,
                    line.bbox.x0,
                    line.bbox.y0,
                    line.bbox.x1,
                    line.bbox.y1
                  );
                  if (isArtNoise && !isNumericDisplayTitle && (line.confidence < 88 || cyrCount < 14)) {
                    continue;
                  }
                  if (onIllustration && !isNumericDisplayTitle && (line.confidence < 76 || cyrCount < 6)) {
                    continue;
                  }
                  if (
                    !onIllustration &&
                    isFadedLowContrastRegion(
                      normalCanvas,
                      line.bbox.x0,
                      line.bbox.y0,
                      line.bbox.x1,
                      line.bbox.y1
                    )
                  ) {
                    continue;
                  }

                  sparseLines.push({
                    cleaned,
                    confidence: line.confidence,
                    canvasBox: {
                      x0: line.bbox.x0,
                      y0: line.bbox.y0,
                      x1: line.bbox.x1,
                      y1: line.bbox.y1,
                    },
                    docBox: {
                      x0: Math.max(0, Math.round(line.bbox.x0 / scale)),
                      y0: Math.max(0, offsetY + Math.round(line.bbox.y0 / scale)),
                      x1: Math.min(srcW, Math.round(line.bbox.x1 / scale)),
                      y1: Math.min(srcH, offsetY + Math.round(line.bbox.y1 / scale)),
                    },
                  });
                }
              }
            }

            // Group nearby sparse lines to test enclosing speech-bubble rings ("кружочки") accurately
            const sparseUsed = new Uint8Array(sparseLines.length);
            for (let si = 0; si < sparseLines.length; si++) {
              if (sparseUsed[si]) continue;
              const group: SparseLineEntry[] = [sparseLines[si]];
              sparseUsed[si] = 1;
              let changed = true;
              while (changed) {
                changed = false;
                for (let sj = 0; sj < sparseLines.length; sj++) {
                  if (sparseUsed[sj]) continue;
                  const cand = sparseLines[sj];
                  const near = group.some((g) => {
                    const refH = Math.max(
                      14,
                      g.canvasBox.y1 - g.canvasBox.y0,
                      cand.canvasBox.y1 - cand.canvasBox.y0
                    );
                    const xOver =
                      Math.min(g.canvasBox.x1, cand.canvasBox.x1) -
                      Math.max(g.canvasBox.x0, cand.canvasBox.x0);
                    const yGap = Math.max(
                      0,
                      Math.max(g.canvasBox.y0 - cand.canvasBox.y1, cand.canvasBox.y0 - g.canvasBox.y1)
                    );
                    return xOver > -refH * 0.35 && yGap < refH * 1.15;
                  });
                  if (near) {
                    sparseUsed[sj] = 1;
                    group.push(cand);
                    changed = true;
                  }
                }
              }

              const gx0 = Math.min(...group.map((g) => g.canvasBox.x0));
              const gy0 = Math.min(...group.map((g) => g.canvasBox.y0));
              const gx1 = Math.max(...group.map((g) => g.canvasBox.x1));
              const gy1 = Math.max(...group.map((g) => g.canvasBox.y1));
              const gW = gx1 - gx0;
              const gH = gy1 - gy0;

              const onWhite = !isLikelyIllustrationRegion(normalCanvas, gx0, gy0, gx1, gy1);
              const groupIsArtNoise = isArtworkNoiseRegion(normalCanvas, gx0, gy0, gx1, gy1);
              const ringKind = onWhite
                ? (detectEnclosingBubbleRing(normalCanvas, { x0: gx0, y0: gy0, x1: gx1, y1: gy1 }) ??
                    (isNeutralFramedPanelBox(normalCanvas, gx0, gy0, gx1, gy1) ? 'rect_box' : null))
                : null;
              const isSpeechRing = ringKind === 'speech' || ringKind === 'spiky';
              if (!includeOcrFrame(ringKind ?? undefined, selectionMode)) continue;

              // Reject short unframed hallucinations on artwork/columns/sword hilts (e.g. "два", "ИГВ")
              const groupTextJoined = group.map((g) => g.cleaned).join(' ').trim();
              const groupCyrCount = (groupTextJoined.match(/[а-яё]/gi) ?? []).length;
              const groupTextSymbolCount = countCyrillicAndDigits(groupTextJoined);
              const groupAvgConf =
                group.reduce((a, b) => a + b.confidence, 0) / Math.max(1, group.length);
              const isNumericDisplayTitle = isConfidentNumericDisplayTitle(groupTextJoined, groupAvgConf);
              if (selectionMode === 'bubbles' && ringKind && groupCyrCount <= 4) {
                const bareBubbleText = groupTextJoined.toLowerCase().replace(/[^а-яё]+/giu, '');
                const hasBubblePunctuation = /[!?…]/.test(groupTextJoined);
                const isKnownBubbleWord =
                  SHORT_RUSSIAN_INTERJECTIONS.has(bareBubbleText) ||
                  checkWordInDictionary(bareBubbleText);
                if (!hasBubblePunctuation && !isKnownBubbleWord) continue;
              }
              if (!ringKind) {
                if (groupIsArtNoise && !isNumericDisplayTitle && (groupAvgConf < 90 || groupTextSymbolCount < 14)) {
                  continue;
                }
                const bareSingle = groupTextJoined.toLowerCase().replace(/[^а-яё]+/giu, '');
                const hasPunct = /[!?…]/.test(groupTextJoined);
                const inDict =
                  bareSingle.length >= 2 &&
                  (SHORT_RUSSIAN_INTERJECTIONS.has(bareSingle) ||
                    checkWordInDictionary(bareSingle));
                if (groupCyrCount <= 4) {
                  if (!hasPunct) {
                    if ((!inDict && groupCyrCount <= 3) || (!inDict && groupAvgConf < 92) || groupAvgConf < (inDict ? 52 : 74)) {
                      continue;
                    }
                    if (
                      groupCyrCount <= 3 &&
                      !hasCleanPaperBackgroundForUnframedShortText(normalCanvas, gx0, gy0, gx1, gy1)
                    ) {
                      continue;
                    }
                  } else if (
                    groupCyrCount <= 3 &&
                    (groupAvgConf < (SHORT_RUSSIAN_INTERJECTIONS.has(bareSingle) || VALID_CONSONANT_INTERJECTIONS.has(bareSingle) ? 52 : 76) ||
                      !hasCleanPaperBackgroundForUnframedShortText(normalCanvas, gx0, gy0, gx1, gy1))
                  ) {
                    // Reject short unframed hallucinations on clothes/glowing backgrounds even with "..." (e.g. "эй..." on shirt)
                    continue;
                  }
                }
              }

              // Large display headings (e.g. "ОБЗОР НА 5700 ЗНАКОВ" ~70-120px tall) are much cleaner when downscaled to ~42px cap-height
              const avgLineH =
                group.reduce((acc, g) => acc + (g.canvasBox.y1 - g.canvasBox.y0), 0) /
                Math.max(1, group.length);
              let finalGroup = group;
              if (
                onWhite &&
                !groupIsArtNoise &&
                !isSpeechRing &&
                avgLineH >= 48 &&
                gW >= 120 &&
                (groupAvgConf < 88 || gW < normalCanvas.width * 0.62)
              ) {
                const targetScale = Math.max(0.38, Math.min(0.68, 42 / avgLineH));
                const cropX0 = Math.max(0, Math.floor(gx0 - 20));
                const cropY0 = Math.max(0, Math.floor(gy0 - 20));
                const cropW = Math.min(normalCanvas.width - cropX0, Math.ceil(gW + 40));
                const cropH = Math.min(normalCanvas.height - cropY0, Math.ceil(gH + 40));
                if (cropW > 40 && cropH > 24) {
                  const downPad = 24;
                  const downW = Math.max(32, Math.round(cropW * targetScale));
                  const downH = Math.max(20, Math.round(cropH * targetScale));
                  const downCanvas = document.createElement('canvas');
                  downCanvas.width = downW + downPad * 2;
                  downCanvas.height = downH + downPad * 2;
                  const dCtx = downCanvas.getContext('2d');
                  if (dCtx) {
                    dCtx.fillStyle = '#FFFFFF';
                    dCtx.fillRect(0, 0, downCanvas.width, downCanvas.height);
                    dCtx.imageSmoothingEnabled = true;
                    dCtx.imageSmoothingQuality = 'high';
                    dCtx.drawImage(
                      normalCanvas,
                      cropX0,
                      cropY0,
                      cropW,
                      cropH,
                      downPad,
                      downPad,
                      downW,
                      downH
                    );
                    await setPsm(PSM.SINGLE_BLOCK);
                    const downRes = await Promise.race([
                      worker.recognize(downCanvas, {}, { blocks: true }),
                      timeoutPromise(12000),
                    ]);
                    const downLines: SparseLineEntry[] = [];
                    for (const db of downRes.data.blocks ?? []) {
                      for (const dp of db.paragraphs) {
                        for (const dl of dp.lines) {
                          const dc = cleanLine(dl.text, mode, userWords);
                          if (hasImplausibleRussianGlyphSpacing(dl.text, dl.bbox)) continue;
                          if (!isValidComicText(dc) || dl.confidence < 44) continue;
                          const cx0 = cropX0 + (dl.bbox.x0 - downPad) / targetScale;
                          const cy0 = cropY0 + (dl.bbox.y0 - downPad) / targetScale;
                          const cx1 = cropX0 + (dl.bbox.x1 - downPad) / targetScale;
                          const cy1 = cropY0 + (dl.bbox.y1 - downPad) / targetScale;
                          downLines.push({
                            cleaned: dc,
                            confidence: dl.confidence,
                            canvasBox: { x0: cx0, y0: cy0, x1: cx1, y1: cy1 },
                            docBox: {
                              x0: Math.max(0, Math.round(cx0 / scale)),
                              y0: Math.max(0, offsetY + Math.round(cy0 / scale)),
                              x1: Math.min(srcW, Math.round(cx1 / scale)),
                              y1: Math.min(srcH, offsetY + Math.round(cy1 / scale)),
                            },
                          });
                        }
                      }
                    }
                    if (downLines.length > 0) {
                      const prevAvgConf =
                        group.reduce((a, b) => a + b.confidence, 0) / group.length;
                      const nextAvgConf =
                        downLines.reduce((a, b) => a + b.confidence, 0) / downLines.length;
                      const prevLetters = group.reduce(
                        (a, b) => a + (b.cleaned.match(/\p{L}/gu) ?? []).length,
                        0
                      );
                      const nextLetters = downLines.reduce(
                        (a, b) => a + (b.cleaned.match(/\p{L}/gu) ?? []).length,
                        0
                      );
                      if (nextLetters > prevLetters + 2 || nextAvgConf >= prevAvgConf - 8) {
                        finalGroup = downLines;
                      }
                    }
                    await setPsm(PSM.SPARSE_TEXT);
                  }
                }
              }

              const isBannerCandidate =
                (gy0 + offsetY * scale < Math.min(220, srcH * scale * 0.12) &&
                  gW > normalCanvas.width * 0.36 &&
                  gH < normalCanvas.height * 0.18) ||
                (avgLineH >= 52 && onWhite && !isSpeechRing);
              const frameKind: BubbleFrameKind = isBannerCandidate
                ? 'title_banner'
                : ringKind === 'spiky'
                  ? 'spiky'
                  : ringKind === 'speech'
                    ? 'speech'
                    : ringKind === 'rect_box'
                      ? 'rect_box'
                      : 'floating_caption';
              if (!includeOcrFrame(frameKind, selectionMode)) continue;
              const isNarrationBox = frameKind !== 'speech' && frameKind !== 'spiky';
              const safeFinalGroup = finalGroup.filter((g) =>
                !isSystemUiEdgeArtifact(g.cleaned, g.docBox, srcH, frameKind)
              );
              if (safeFinalGroup.length === 0) continue;

              for (const g of safeFinalGroup) {
                passA.push({
                  text: g.cleaned,
                  confidence: g.confidence,
                  isNarrationBox,
                  frameKind,
                  isHeaderCandidate: isBannerCandidate,
                  bbox: g.docBox,
                });
              }
            }

            throwIfAborted();

            // Pass 2 (Targeted): Run single-block ROI OCR on uncovered OR partially-covered bubbles/boxes
            // (so SPARSE_TEXT dropping a middle line inside a spiky bubble or rectangular narrator box never leaves splits!)
            const roiBoxes: RawBox[] = [];
            const partialRescanRoiBoxes: Array<{
              roiDocBox: { x0: number; y0: number; x1: number; y1: number };
              roiGroupId: string;
              frameKind: BubbleFrameKind;
              isNonBubble: boolean;
              foundLines: RawBox[];
            }> = [];

            // Pass 1.5 (Bubble-First Flood-Fill Isolation): Seed from EVERY Pass 1 text line and flood-fill
            // straight to the enclosing bubble's own dark outline. Eliminates sky/margin merging completely,
            // erases outer spikes/borders to #FFFFFF, deduplicates split fragments (#3+#4, #8+#9) into ONE bubble,
            // and runs 2x upscaled SINGLE_BLOCK (plus crisp binarized pass) so NO middle line is dropped!
            const isolatedBoxesCanvas: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
            const passASorted = [...passA].sort((a, b) => a.bbox.y0 - b.bbox.y0);
            const passATextBoxesCanvas = passASorted
              .map((pb) => ({
                x0: Math.max(0, Math.round(pb.bbox.x0 * scale)),
                y0: Math.max(0, Math.round((pb.bbox.y0 - offsetY) * scale)),
                x1: Math.min(normalCanvas.width, Math.round(pb.bbox.x1 * scale)),
                y1: Math.min(normalCanvas.height, Math.round((pb.bbox.y1 - offsetY) * scale)),
              }))
              .filter((box) => box.x1 > box.x0 && box.y1 > box.y0);
            for (let si = 0; selectionMode !== 'all_rectangles' && si < passASorted.length; si++) {
              throwIfAborted();
              const seedPb = passASorted[si];
              const scx = ((seedPb.bbox.x0 + seedPb.bbox.x1) / 2) * scale;
              const scy = ((seedPb.bbox.y0 + seedPb.bbox.y1) / 2 - offsetY) * scale;
              if (
                isolatedBoxesCanvas.some(
                  (ib) => scx >= ib.x0 - 4 && scx <= ib.x1 + 4 && scy >= ib.y0 - 4 && scy <= ib.y1 + 4
                )
              ) {
                continue;
              }
              const seedCanvasBox = {
                x0: Math.max(0, Math.round(seedPb.bbox.x0 * scale)),
                y0: Math.max(0, Math.round((seedPb.bbox.y0 - offsetY) * scale)),
                x1: Math.min(normalCanvas.width, Math.round(seedPb.bbox.x1 * scale)),
                y1: Math.min(normalCanvas.height, Math.round((seedPb.bbox.y1 - offsetY) * scale)),
              };
              let iso = isolateBubbleInteriorFromSeed(normalCanvas, seedCanvasBox, false, passATextBoxesCanvas);
              if (!iso) {
                const maybeGray = isolateBubbleInteriorFromSeed(normalCanvas, seedCanvasBox, true, passATextBoxesCanvas);
                if (
                  maybeGray &&
                  isNeutralFramedPanelBox(
                    normalCanvas,
                    maybeGray.innerBox.x0,
                    maybeGray.innerBox.y0,
                    maybeGray.innerBox.x1,
                    maybeGray.innerBox.y1
                  )
                ) {
                  iso = maybeGray;
                }
              }
              if (!iso) continue;

              // Deduplicate if another seed already resolved to the exact same bubble interior
              if (
                isolatedBoxesCanvas.some((ib) => boxIoU(ib, iso!.innerBox) > 0.45)
              ) {
                continue;
              }
              isolatedBoxesCanvas.push(iso.innerBox);

              if (isolatedBoxesCanvas.length > 1) {
                await yieldToUi(8);
              }

              const detectedRing = iso.isGray
                ? 'rect_box'
                : detectEnclosingBubbleRing(normalCanvas, iso.innerBox, false);
              // Reject unenclosed white background patches
              if (!detectedRing && !iso.isGray) {
                continue;
              }
              const isoFrameKind: BubbleFrameKind =
                detectedRing === 'spiky'
                  ? 'spiky'
                  : detectedRing === 'rect_box'
                    ? 'rect_box'
                    : 'speech';
              const isoIsNonBubble = isoFrameKind === 'rect_box';
              const isoGroupId = `roi-iso-${rIdx}-${isolatedBoxesCanvas.length}`;

              const collectIsoLines = (
                data: Awaited<ReturnType<typeof worker.recognize>>['data'],
                cropX0: number,
                cropY0: number,
                cropScale: number
              ): RawBox[] => {
                const out: RawBox[] = [];
                for (const block of data.blocks ?? []) {
                  for (const para of block.paragraphs) {
                    for (const line of para.lines) {
                      const cleaned = cleanLine(line.text, mode, userWords);
                      if (hasImplausibleRussianGlyphSpacing(line.text, line.bbox, 1.18)) continue;
                      if (!isValidComicText(cleaned)) continue;
                      const lineDocBox = {
                        x0: Math.max(0, Math.round((cropX0 + line.bbox.x0 / cropScale) / scale)),
                        y0: Math.max(0, offsetY + Math.round((cropY0 + line.bbox.y0 / cropScale) / scale)),
                        x1: Math.min(srcW, Math.round((cropX0 + line.bbox.x1 / cropScale) / scale)),
                        y1: Math.min(srcH, offsetY + Math.round((cropY0 + line.bbox.y1 / cropScale) / scale)),
                      };
                      if (isSystemUiEdgeArtifact(cleaned, lineDocBox, srcH, isoFrameKind)) continue;
                      // Inside a confirmed isolated bubble outline there is no artwork/trees,
                      // so accept stylized comic lines down to conf=22 instead of dropping middle lines!
                      if (line.confidence < 22) continue;
                      const isoCyr = (cleaned.match(/[а-яё]/gi) ?? []).length;
                      if (isoCyr <= 3 && !/[!?…]/.test(cleaned)) {
                        const bareIso = cleaned.toLowerCase().replace(/[^а-яё]+/giu, '');
                        const okIso =
                          bareIso.length <= 2
                            ? COMMON_2LETTER_RUSSIAN_WORDS.has(bareIso) ||
                              SHORT_RUSSIAN_INTERJECTIONS.has(bareIso) ||
                              VALID_CONSONANT_INTERJECTIONS.has(bareIso) ||
                              Boolean(userWords?.has(bareIso))
                            : SHORT_RUSSIAN_INTERJECTIONS.has(bareIso) ||
                              VALID_CONSONANT_INTERJECTIONS.has(bareIso) ||
                              Boolean(checkWordInDictionary(bareIso)) ||
                              Boolean(userWords?.has(bareIso));
                        if (!okIso) {
                          continue;
                        }
                      }
                      out.push({
                        text: cleaned,
                        confidence: line.confidence,
                        frameKind: isoFrameKind,
                        isHeaderCandidate: isoIsNonBubble,
                        isNarrationBox: isoIsNonBubble,
                        roiGroupId: isoGroupId,
                        bbox: {
                          x0: Math.max(0, Math.round((cropX0 + line.bbox.x0 / cropScale) / scale)),
                          y0: Math.max(
                            0,
                            offsetY + Math.round((cropY0 + line.bbox.y0 / cropScale) / scale)
                          ),
                          x1: Math.min(srcW, Math.round((cropX0 + line.bbox.x1 / cropScale) / scale)),
                          y1: Math.min(
                            srcH,
                            offsetY + Math.round((cropY0 + line.bbox.y1 / cropScale) / scale)
                          ),
                        },
                      });
                    }
                  }
                }
                return out;
              };

              const scoreIso = (lines: RawBox[]) => {
                const letters = lines.reduce(
                  (acc, l) => acc + (l.text.match(/[а-яёa-z]/giu) ?? []).length,
                  0
                );
                const avgConf =
                  lines.length > 0
                    ? lines.reduce((acc, l) => acc + l.confidence, 0) / lines.length
                    : 0;
                return lines.length * 100 + letters * 2 + avgConf;
              };

              await setPsm(PSM.SINGLE_BLOCK);
              const binRes = await Promise.race([
                worker.recognize(iso.binCanvas, {}, { blocks: true }),
                timeoutPromise(16000),
              ]);
              let bestIsoLines = collectIsoLines(
                binRes.data,
                iso.cropX0,
                iso.cropY0,
                iso.cropScale
              );
              let bestIsoScore = scoreIso(bestIsoLines);

              const avgBinConf =
                bestIsoLines.length > 0
                  ? bestIsoLines.reduce((a, b) => a + b.confidence, 0) / bestIsoLines.length
                  : 0;
              if (bestIsoLines.length === 0 || avgBinConf < 68 || iso.isGray) {
                const softRes = await Promise.race([
                  worker.recognize(iso.softCanvas, {}, { blocks: true }),
                  timeoutPromise(16000),
                ]);
                const softLines = collectIsoLines(
                  softRes.data,
                  iso.cropX0,
                  iso.cropY0,
                  iso.cropScale
                );
                if (softLines.length > 0 && scoreIso(softLines) > bestIsoScore) {
                  bestIsoLines = softLines;
                  bestIsoScore = scoreIso(softLines);
                }
              }

              if (iso.isGray) {
                const neutralEnh = enhanceNeutralPanelCrop(normalCanvas, {
                  x0: iso.innerBox.x0,
                  y0: iso.innerBox.y0,
                  x1: iso.innerBox.x1,
                  y1: iso.innerBox.y1,
                  isDarkBox: false,
                });
                const neuRes = await Promise.race([
                  worker.recognize(neutralEnh.canvas, {}, { blocks: true }),
                  timeoutPromise(20000),
                ]);
                const neuLines = collectIsoLines(
                  neuRes.data,
                  neutralEnh.cropX0,
                  neutralEnh.cropY0,
                  neutralEnh.cropScale
                );
                if (neuLines.length > 0 && scoreIso(neuLines) > bestIsoScore) {
                  bestIsoLines = neuLines;
                }
              }

              // Run our adaptive flowing text contour pass strictly inside the isolated bubble interior
              // (+4px safety only, never +16px which pulls outer starburst spikes or the next panel below into the contour).
              const isoPad = 4;
              const isoContourCrop = buildAdaptiveContourOcrCanvas(normalCanvas, {
                x0: Math.max(0, iso.innerBox.x0 - isoPad),
                y0: Math.max(0, iso.innerBox.y0 - isoPad),
                x1: Math.min(normalCanvas.width, iso.innerBox.x1 + isoPad),
                y1: Math.min(normalCanvas.height, iso.innerBox.y1 + isoPad),
              });
              const isoDocBox = {
                x0: Math.round(iso.innerBox.x0 / scale),
                y0: offsetY + Math.round(iso.innerBox.y0 / scale),
                x1: Math.round(iso.innerBox.x1 / scale),
                y1: offsetY + Math.round(iso.innerBox.y1 / scale),
              };
              const isoDocPoly: ContourPoint[] | undefined = isoContourCrop
                ? isoContourCrop.polygonDoc.map((p) => ({
                    x: Math.max(isoDocBox.x0 - 3, Math.min(isoDocBox.x1 + 3, Math.round(p.x / scale))),
                    y: Math.max(isoDocBox.y0 - 3, Math.min(isoDocBox.y1 + 3, offsetY + Math.round(p.y / scale))),
                  }))
                : undefined;
              if (isoContourCrop) {
                await setPsm(PSM.SINGLE_BLOCK);
                const cIsoRes = await Promise.race([
                  worker.recognize(isoContourCrop.canvas, {}, { blocks: true }),
                  timeoutPromise(16000),
                ]);
                const cIsoLines = collectIsoLines(
                  cIsoRes.data,
                  isoContourCrop.cropX0,
                  isoContourCrop.cropY0,
                  isoContourCrop.cropScale
                );
                if (cIsoLines.length > 0 && scoreIso(cIsoLines) >= bestIsoScore) {
                  bestIsoLines = cIsoLines;
                  bestIsoScore = scoreIso(cIsoLines);
                }

                // For slanted/italic starburst text (e.g. "СРАБОТАЛО. / ЭТО ДЕЙСТВИТЕЛЬ- / НО СРАБОТАЛО!"),
                // retry a deslanted SINGLE_BLOCK pass when the normal pass looks short or low-confidence.
                const curAvgConf =
                  bestIsoLines.length > 0
                    ? bestIsoLines.reduce((a, b) => a + b.confidence, 0) / bestIsoLines.length
                    : 0;
                const boxTallEnoughForMulti = iso.innerBox.y1 - iso.innerBox.y0 >= 64;
                if (
                  (isoFrameKind === 'spiky' || isoFrameKind === 'speech') &&
                  (bestIsoLines.length === 0 || (boxTallEnoughForMulti && bestIsoLines.length <= 1) || curAvgConf < 72)
                ) {
                  const deslanted = deslantCanvasForOcr(isoContourCrop.canvas, -11);
                  const dIsoRes = await Promise.race([
                    worker.recognize(deslanted, {}, { blocks: true }),
                    timeoutPromise(16000),
                  ]);
                  const dRawLines = collectIsoLines(
                    dIsoRes.data,
                    isoContourCrop.cropX0,
                    isoContourCrop.cropY0,
                    isoContourCrop.cropScale
                  );
                  // Keep vertical extents safely within the isolated bubble interior
                  const dIsoLines = dRawLines.map((dl) => ({
                    ...dl,
                    bbox: {
                      x0: Math.max(isoDocBox.x0, Math.min(isoDocBox.x1 - 4, dl.bbox.x0)),
                      y0: Math.max(isoDocBox.y0, Math.min(isoDocBox.y1 - 4, dl.bbox.y0)),
                      x1: Math.max(isoDocBox.x0 + 4, Math.min(isoDocBox.x1, dl.bbox.x1)),
                      y1: Math.max(isoDocBox.y0 + 4, Math.min(isoDocBox.y1, dl.bbox.y1)),
                    },
                  }));
                  if (dIsoLines.length > 0 && scoreIso(dIsoLines) > bestIsoScore) {
                    bestIsoLines = dIsoLines;
                    bestIsoScore = scoreIso(dIsoLines);
                  }
                }
              }

              if (isoDocPoly && isoDocPoly.length >= 3) {
                for (const bl of bestIsoLines) {
                  bl.contourPolygon = isoDocPoly;
                }
              }

              if (bestIsoLines.length > 0) {
                partialRescanRoiBoxes.push({
                  roiDocBox: isoDocBox,
                  roiGroupId: isoGroupId,
                  frameKind: isoFrameKind,
                  isNonBubble: isoIsNonBubble,
                  foundLines: bestIsoLines,
                });
                roiBoxes.push(...bestIsoLines);
              }
            }

            const computeMergedVerticalCoverage = (
              roiDocBox: { x0: number; y0: number; x1: number; y1: number },
              linesInside: RawBox[]
            ): { coverageFrac: number; hasInternalGap: boolean } => {
              if (linesInside.length === 0) return { coverageFrac: 0, hasInternalGap: false };
              const intervals = linesInside
                .map((l) => [
                  Math.max(roiDocBox.y0, l.bbox.y0),
                  Math.min(roiDocBox.y1, l.bbox.y1),
                ])
                .filter(([a, b]) => b > a)
                .sort((a, b) => a[0] - b[0]);
              if (intervals.length === 0) return { coverageFrac: 0, hasInternalGap: false };

              let coveredPx = 0;
              let curS = intervals[0][0];
              let curE = intervals[0][1];
              let maxGap = 0;
              let sumH = intervals[0][1] - intervals[0][0];
              for (let i = 1; i < intervals.length; i++) {
                const [s, e] = intervals[i];
                sumH += e - s;
                if (s > curE) {
                  maxGap = Math.max(maxGap, s - curE);
                  coveredPx += curE - curS;
                  curS = s;
                  curE = e;
                } else {
                  curE = Math.max(curE, e);
                }
              }
              coveredPx += curE - curS;
              const avgLineH = sumH / intervals.length;
              // Subtract the ~24px ROI padding on top & bottom (in document coords) so tight single-line bubbles aren't flagged
              const padDoc = 24 / Math.max(0.5, scale);
              const innerH = Math.max(
                avgLineH,
                roiDocBox.y1 - roiDocBox.y0 - padDoc * 2
              );
              return {
                coverageFrac: coveredPx / Math.max(1, innerH),
                hasInternalGap: maxGap > Math.max(10, avgLineH * 0.72),
              };
            };

            const hasHorizontallyClippedLine = (
              roiDocBox: { x0: number; y0: number; x1: number; y1: number },
              linesInside: RawBox[]
            ): boolean => {
              const roiWidth = Math.max(1, roiDocBox.x1 - roiDocBox.x0);
              return linesInside.some((line) => {
                const lineWidth = Math.max(0, line.bbox.x1 - line.bbox.x0);
                const lineHeight = Math.max(1, line.bbox.y1 - line.bbox.y0);
                const edgeTolerance = Math.max(4, Math.min(12, lineHeight * 0.18));
                return (
                  lineWidth >= roiWidth * 0.35 &&
                  (line.bbox.x0 <= roiDocBox.x0 + edgeTolerance ||
                    line.bbox.x1 >= roiDocBox.x1 - edgeTolerance)
                );
              });
            };

            const uncoveredRois = lightRois
              .map((roi) => {
                const isColorPanel = isColorFramedPanelBox(
                  normalCanvas,
                  roi.x0,
                  roi.y0,
                  roi.x1,
                  roi.y1
                );
                const isNeutralPanel = isNeutralFramedPanelBox(
                  normalCanvas,
                  roi.x0,
                  roi.y0,
                  roi.x1,
                  roi.y1
                );
                const ring = isNeutralPanel
                  ? 'rect_box'
                  : isColorPanel
                    ? detectEnclosingBubbleRing(normalCanvas, roi, false, true)
                    : detectEnclosingBubbleRing(normalCanvas, roi);
                return { roi, ring, isNeutralPanel, isColorPanel };
              })
              .filter(({ roi, ring, isNeutralPanel, isColorPanel }) => {
                // A high-confidence digit-containing display title already found in Pass 1
                // must not be removed by the broader artwork classifier on its Pass 2 ROI.
                const roiDocBox = {
                  x0: Math.round(roi.x0 / scale),
                  y0: offsetY + Math.round(roi.y0 / scale),
                  x1: Math.round(roi.x1 / scale),
                  y1: offsetY + Math.round(roi.y1 / scale),
                };
                const nearSystemUiEdge = roiDocBox.y0 < 48 || roiDocBox.y1 > srcH - 64;
                const roiWidth = roiDocBox.x1 - roiDocBox.x0;
                const roiHeight = roiDocBox.y1 - roiDocBox.y0;
                const compactStatusBarRegion = nearSystemUiEdge && (
                  (roiWidth <= 28 && roiHeight <= 48) ||
                  (roiWidth <= 120 && roiHeight <= 36 && roiWidth >= roiHeight * 1.7)
                );
                if (compactStatusBarRegion && ring !== 'speech' && ring !== 'spiky') return false;
                const matchingLines = passA.filter((pb) => {
                  if (boxIoU(pb.bbox, roiDocBox) > 0.16) return true;
                  const cx = (pb.bbox.x0 + pb.bbox.x1) / 2;
                  const cy = (pb.bbox.y0 + pb.bbox.y1) / 2;
                  return (
                    cx >= roiDocBox.x0 - 8 &&
                    cx <= roiDocBox.x1 + 8 &&
                    cy >= roiDocBox.y0 - 8 &&
                    cy <= roiDocBox.y1 + 8
                  );
                });
                const hasNumericDisplayTitle = matchingLines.some((line) =>
                  isConfidentNumericDisplayTitle(line.text, line.confidence)
                );
                // Confirmed frames and credible numeric display titles survive broad artwork rejection.
                if (!ring && !isNeutralPanel && !isColorPanel && !hasNumericDisplayTitle && isLikelyIllustrationRegion(normalCanvas, roi.x0, roi.y0, roi.x1, roi.y1)) {
                  return false;
                }
                if (!ring && !isNeutralPanel && !isColorPanel && !hasNumericDisplayTitle && isArtworkNoiseRegion(normalCanvas, roi.x0, roi.y0, roi.x1, roi.y1)) {
                  return false;
                }
                if (!ring && !isNeutralPanel && !isColorPanel && !hasNumericDisplayTitle && isFadedLowContrastRegion(normalCanvas, roi.x0, roi.y0, roi.x1, roi.y1)) {
                  return false;
                }
                // Pass 1.5 may recognize only the outer lines of a multi-line bubble.
                // Keep Pass 2 enabled for overlapping ROIs so it can recover missed middle lines;
                // duplicate OCR lines are merged downstream by mergeDualPassBoxes.
                const candidateFrameKind =
                  ring ?? matchingLines.find((line) => line.frameKind)?.frameKind;
                if (matchingLines.length > 0 && matchingLines.every((line) =>
                  isSystemUiEdgeArtifact(line.text, line.bbox, srcH, candidateFrameKind)
                )) return false;
                if (!includeOcrFrame(candidateFrameKind, selectionMode)) return false;
                if (selectionMode === 'all_rectangles' && (ring !== null || isNeutralPanel || isColorPanel)) return true;
                if (matchingLines.length === 0) return true;

                const isTallGrayBlock =
                  roi.y1 - roi.y0 >= 110 &&
                  isFadedGrayTextBlock(normalCanvas, roi.x0, roi.y0, roi.x1, roi.y1);
                const isMultiLineCandidate =
                  ring !== null || isNeutralPanel || isColorPanel || isTallGrayBlock || roi.y1 - roi.y0 >= 96;
                if (isMultiLineCandidate) {
                  // Если это замкнутое окно строго совпало с пользовательским правилом (Единый блок / усиленная склейка),
                  // объединяем строки ТОЛЬКО внутри этого же контура (не затрагивая соседние облачка).
                  const strictTpl =
                    ring && behaviorTemplates.length > 0
                      ? matchBehaviorTemplateForCanvasRoi(normalCanvas, roi, behaviorTemplates, ring)
                      : null;
                  if (
                    strictTpl &&
                    (strictTpl.forceSingleBlock ||
                      (strictTpl.verticalMergeBoost ?? 1) > 1 ||
                      (strictTpl.paddingExpandPx ?? 0) > 0 ||
                      Boolean(strictTpl.geometryMarginsPx))
                  ) {
                    if (strictTpl.forceSingleBlock || (strictTpl.verticalMergeBoost ?? 1) > 1) {
                      const unifiedId = `roi-wrap-${rIdx}-${Math.round(roi.y0)}-${Math.round(roi.x0)}`;
                      for (const pb of matchingLines) {
                        pb.roiGroupId = unifiedId;
                        if (strictTpl.role === 'neutral') {
                          pb.isNarrationBox = true;
                        }
                      }
                    }
                    if ((strictTpl.paddingExpandPx && strictTpl.paddingExpandPx > 0) || strictTpl.geometryMarginsPx) {
                      return true;
                    }
                  }
                  const { coverageFrac, hasInternalGap } = computeMergedVerticalCoverage(
                    roiDocBox,
                    matchingLines
                  );
                  const hasHorizontalClip =
                    (ring !== null || isNeutralPanel || isColorPanel) &&
                    hasHorizontallyClippedLine(roiDocBox, matchingLines);
                  if (
                    hasInternalGap ||
                    coverageFrac < (ring ? 0.72 : 0.48) ||
                    hasHorizontalClip
                  ) {
                    return true;
                  }
                  // Also ensure already-covered enclosed rect_box / speech / spiky bubbles get unified groupId & true ring type
                  if (ring) {
                    const unifiedId = `roi-wrap-${rIdx}-${Math.round(roi.y0)}-${Math.round(roi.x0)}`;
                    for (const pb of matchingLines) {
                      if (!pb.roiGroupId) pb.roiGroupId = unifiedId;
                      if (ring === 'rect_box') {
                        pb.frameKind = 'rect_box';
                        pb.isNarrationBox = true;
                        pb.isHeaderCandidate = true;
                      } else if (ring === 'speech' || ring === 'spiky') {
                        pb.frameKind = ring;
                        pb.isNarrationBox = false;
                        pb.isHeaderCandidate = false;
                      }
                    }
                  }
                }
                return false;
              })
              // Prioritize real enclosed speech/spiky/rect bubbles so art slivers never consume the ROI cap
              .sort((a, b) => {
                const rank = (r: 'speech' | 'spiky' | 'rect_box' | null) =>
                  r === 'spiky' || r === 'speech' ? 0 : r === 'rect_box' ? 1 : 2;
                const dr = rank(a.ring) - rank(b.ring);
                return dr !== 0 ? dr : a.roi.y0 - b.roi.y0;
              });

            if (uncoveredRois.length > 0) {
              for (let k = 0; k < Math.min(uncoveredRois.length, 48); k++) {
                if (k > 0) {
                  await yieldToUi(12);
                }
                throwIfAborted();
                const { roi: rawRoi, ring: roiRing, isNeutralPanel, isColorPanel } = uncoveredRois[k];

                // Для подтверждённой замкнутой рамки расширяем ROI до её внутренней границы (-4 px от стенки),
                // чтобы захватить все строки реплики без зацепления чёрной обводки.
                const baseInnerRoi =
                  roiRing !== null || isNeutralPanel
                    ? expandRoiToInnerFrame(normalCanvas, rawRoi, 4)
                    : rawRoi;
                const innerRoi =
                  selectionMode === 'all_rectangles'
                    ? {
                        ...baseInnerRoi,
                        x0: Math.max(0, baseInnerRoi.x0 - 28),
                        y0: Math.max(0, baseInnerRoi.y0 - 28),
                        x1: Math.min(normalCanvas.width, baseInnerRoi.x1 + 28),
                        y1: Math.min(normalCanvas.height, baseInnerRoi.y1 + 28),
                      }
                    : baseInnerRoi;

                // Безопасное расширение ROI только при строгом совпадении с пользовательским шаблоном (0–16 px)
                const behaviorShape = roiRing ?? (isNeutralPanel || isColorPanel ? 'rect_box' : null);
                const matchedBehaviorTpl =
                  behaviorShape && behaviorTemplates.length > 0
                    ? matchBehaviorTemplateForCanvasRoi(normalCanvas, innerRoi, behaviorTemplates, behaviorShape)
                    : null;
                const extraPad = matchedBehaviorTpl?.paddingExpandPx
                  ? Math.max(0, Math.min(16, Math.round(matchedBehaviorTpl.paddingExpandPx)))
                  : 0;
                const maxExpandPx = {
                  width: (matchedBehaviorTpl?.maxExpandPx?.width ?? 40) * scale,
                  height: (matchedBehaviorTpl?.maxExpandPx?.height ?? 40) * scale,
                };
                const minNeighborGapPx = (matchedBehaviorTpl?.minNeighborGapPx ?? 16) * scale;
                const neighborBoxes = lightRois
                  .filter((other) => other !== rawRoi)
                  .map((other) => ({ x0: other.x0, y0: other.y0, x1: other.x1, y1: other.y1 }));
                const roiDocBox = {
                  x0: Math.round(rawRoi.x0 / scale),
                  y0: offsetY + Math.round(rawRoi.y0 / scale),
                  x1: Math.round(rawRoi.x1 / scale),
                  y1: offsetY + Math.round(rawRoi.y1 / scale),
                };
                const roiMatchingLines = passA.filter((line) => {
                  if (boxIoU(line.bbox, roiDocBox) > 0.16) return true;
                  const cx = (line.bbox.x0 + line.bbox.x1) / 2;
                  const cy = (line.bbox.y0 + line.bbox.y1) / 2;
                  return cx >= roiDocBox.x0 - 8 && cx <= roiDocBox.x1 + 8 &&
                    cy >= roiDocBox.y0 - 8 && cy <= roiDocBox.y1 + 8;
                });
                const textAnchor = roiMatchingLines.length > 0 ? {
                  ...rawRoi,
                  x0: Math.min(...roiMatchingLines.map((line) => line.bbox.x0 * scale)),
                  y0: Math.min(...roiMatchingLines.map((line) => (line.bbox.y0 - offsetY) * scale)),
                  x1: Math.max(...roiMatchingLines.map((line) => line.bbox.x1 * scale)),
                  y1: Math.max(...roiMatchingLines.map((line) => (line.bbox.y1 - offsetY) * scale)),
                } : rawRoi;
                const storedMargins = matchedBehaviorTpl?.geometryMarginsPx ?? {
                  left: extraPad, right: extraPad, top: extraPad, bottom: extraPad,
                };
                const roi = applyFrameGeometryMargins(
                  textAnchor,
                  {
                    left: storedMargins.left * scale,
                    right: storedMargins.right * scale,
                    top: storedMargins.top * scale,
                    bottom: storedMargins.bottom * scale,
                  },
                  normalCanvas.width,
                  normalCanvas.height,
                  { maxExpandPx, minNeighborGapPx, otherBoxes: neighborBoxes }
                );

                const isGrayBlock =
                  !roiRing &&
                  !isNeutralPanel &&
                  isFadedGrayTextBlock(
                    normalCanvas,
                    roi.x0,
                    roi.y0,
                    roi.x1,
                    roi.y1
                  );
                const prepared = isNeutralPanel
                  ? (() => {
                      const enhanced = enhanceNeutralPanelCrop(normalCanvas, roi);
                      return {
                        canvas: enhanced.canvas,
                        cropX0: enhanced.cropX0,
                        cropY0: enhanced.cropY0,
                        cropScale: enhanced.cropScale,
                        frameKind: 'rect_box' as BubbleFrameKind,
                        isHeaderCandidate: true,
                      };
                    })()
                  : isColorPanel
                    ? prepareCleanBubbleCrop(
                        normalCanvas,
                        roi,
                        normalCanvas.width,
                        normalCanvas.height,
                        offsetY,
                        srcH,
                        roiRing
                      )
                    : isGrayBlock
                      ? (() => {
                        const enhanced = enhanceFadedGrayCrop(normalCanvas, roi);
                        return {
                          canvas: enhanced.canvas,
                          cropX0: enhanced.cropX0,
                          cropY0: enhanced.cropY0,
                          cropScale: enhanced.cropScale,
                          frameKind: 'floating_caption' as BubbleFrameKind,
                          isHeaderCandidate: false,
                        };
                      })()
                    : prepareCleanBubbleCrop(
                        normalCanvas,
                        roi,
                        normalCanvas.width,
                        normalCanvas.height,
                        offsetY,
                        srcH,
                        roiRing
                      );

                if (roiRing === 'spiky') {
                  prepared.frameKind = 'spiky';
                  prepared.isHeaderCandidate = false;
                } else if (roiRing === 'rect_box') {
                  prepared.frameKind = 'rect_box';
                  prepared.isHeaderCandidate = true;
                } else if (roiRing === 'speech') {
                  // Confirmed enclosed speech/starburst bubble MUST never stay title_banner/floating_caption (e.g. #18)
                  prepared.frameKind = 'speech';
                  prepared.isHeaderCandidate = false;
                }

                await setPsm(PSM.SINGLE_BLOCK);
                let roiRes = await Promise.race([
                  worker.recognize(prepared.canvas, {}, { blocks: true }),
                  timeoutPromise(isGrayBlock || isNeutralPanel ? 24000 : 16000),
                ]);

                const collectValidLines = (
                  data: typeof roiRes.data,
                  cropX0: number,
                  cropY0: number,
                  cropScale: number,
                  minConf: number
                ): RawBox[] => {
                  const found: RawBox[] = [];
                  const roiGroupId = `roi-${rIdx}-${k}`;
                  const roiCenterX = (roi.x0 + roi.x1) / 2;
                  const roiCenterY = (roi.y0 + roi.y1) / 2;
                  const centeredHeaderCandidate =
                    lightRois.length === 1 &&
                    roi.x1 - roi.x0 >= normalCanvas.width * 0.28 &&
                    roi.y1 - roi.y0 <= normalCanvas.height * 0.18 &&
                    Math.abs(roiCenterX - normalCanvas.width / 2) <= normalCanvas.width * 0.18 &&
                    roiCenterY >= normalCanvas.height * 0.12 &&
                    roiCenterY <= normalCanvas.height * 0.88;
                  const isNonBubble =
                    isGrayBlock ||
                    prepared.frameKind === 'rect_box' ||
                    prepared.frameKind === 'title_banner' ||
                    prepared.frameKind === 'floating_caption';

                  for (const block of data.blocks ?? []) {
                    for (const para of block.paragraphs) {
                      for (const line of para.lines) {
                        const cleaned = cleanLine(line.text, mode, userWords);
                  if (hasImplausibleRussianGlyphSpacing(line.text, line.bbox)) continue;
                        if (!isValidComicText(cleaned)) continue;
                        const bareToken = cleaned
                          .toLowerCase()
                          .replace(/[^а-яё]+/giu, '');
                        const isKnownInterjection = SHORT_RUSSIAN_INTERJECTIONS.has(bareToken);
                        const isConfirmedBubble = roiRing === 'speech' || roiRing === 'spiky';
                        const effMinConf = isKnownInterjection || (isConfirmedBubble && /[!?…]/.test(cleaned))
                          ? Math.min(minConf, 22)
                          : minConf;
                        if (line.confidence < effMinConf) continue;
                        found.push({
                          text: cleaned,
                          confidence: line.confidence,
                          frameKind: prepared.frameKind,
                          isHeaderCandidate: prepared.isHeaderCandidate || centeredHeaderCandidate,
                          isNarrationBox: isNonBubble,
                          roiGroupId,
                          bbox: {
                            x0: Math.max(0, Math.round((cropX0 + line.bbox.x0 / cropScale) / scale)),
                            y0: Math.max(
                              0,
                              offsetY + Math.round((cropY0 + line.bbox.y0 / cropScale) / scale)
                            ),
                            x1: Math.min(srcW, Math.round((cropX0 + line.bbox.x1 / cropScale) / scale)),
                            y1: Math.min(
                              srcH,
                              offsetY + Math.round((cropY0 + line.bbox.y1 / cropScale) / scale)
                            ),
                          },
                        });
                      }
                    }
                  }
                  return found;
                };

                let foundLines = collectValidLines(
                  roiRes.data,
                  prepared.cropX0,
                  prepared.cropY0,
                  prepared.cropScale,
                  roiRing !== null || isNeutralPanel ? 26 : isGrayBlock ? 48 : 44
                );

                // Adaptive flowing text contour pass (works for white, gray, colored & dark bubbles,
                // hugs all lines with space-width side margin and stays clamped inside confirmed bubble walls!)
                const contourSearchPad = roiRing !== null ? 4 : 10;
                const contourSearchRoi = roi;
                const contourCropX0 = Math.max(0, contourSearchRoi.x0 - contourSearchPad);
                const contourCropY0 = Math.max(0, contourSearchRoi.y0 - contourSearchPad);
                const adaptiveContourCrop = buildAdaptiveContourOcrCanvas(
                  normalCanvas,
                  {
                    x0: contourCropX0,
                    y0: contourCropY0,
                    x1: Math.min(normalCanvas.width, contourSearchRoi.x1 + contourSearchPad),
                    y1: Math.min(normalCanvas.height, contourSearchRoi.y1 + contourSearchPad),
                  },
                  {
                    maxExpandPx,
                    minNeighborGapPx,
                    otherBoxes: neighborBoxes.map((box) => ({
                      x0: box.x0 - contourCropX0,
                      y0: box.y0 - contourCropY0,
                      x1: box.x1 - contourCropX0,
                      y1: box.y1 - contourCropY0,
                    })),
                  }
                );
                if (adaptiveContourCrop) {
                  const clampBox = {
                    x0: Math.round(contourSearchRoi.x0 / scale),
                    y0: offsetY + Math.round(contourSearchRoi.y0 / scale),
                    x1: Math.round(contourSearchRoi.x1 / scale),
                    y1: offsetY + Math.round(contourSearchRoi.y1 / scale),
                  };
                  const docContourPoly: ContourPoint[] = adaptiveContourCrop.polygonDoc.map((p) => {
                    const dx = Math.round(p.x / scale);
                    const dy = offsetY + Math.round(p.y / scale);
                    if (roiRing !== null) {
                      return {
                        x: Math.max(clampBox.x0 - 3, Math.min(clampBox.x1 + 3, dx)),
                        y: Math.max(clampBox.y0 - 3, Math.min(clampBox.y1 + 3, dy)),
                      };
                    }
                    return { x: dx, y: dy };
                  });
                  await setPsm(PSM.SINGLE_BLOCK);
                  const contourRes = await Promise.race([
                    worker.recognize(adaptiveContourCrop.canvas, {}, { blocks: true }),
                    timeoutPromise(18000),
                  ]);
                  let contourLines = collectValidLines(
                    contourRes.data,
                    adaptiveContourCrop.cropX0,
                    adaptiveContourCrop.cropY0,
                    adaptiveContourCrop.cropScale,
                    roiRing !== null || isNeutralPanel || isColorPanel ? 22 : 38
                  );
                  // Retry deslanted OCR on italic starburst/speech bubbles when only 0-1 lines came back
                  if (
                    (roiRing === 'spiky' || roiRing === 'speech') &&
                    (contourLines.length === 0 || (roi.y1 - roi.y0 >= 64 && contourLines.length <= 1))
                  ) {
                    const deslanted = deslantCanvasForOcr(adaptiveContourCrop.canvas, -11);
                    const dRes = await Promise.race([
                      worker.recognize(deslanted, {}, { blocks: true }),
                      timeoutPromise(16000),
                    ]);
                    const dLines = collectValidLines(
                      dRes.data,
                      adaptiveContourCrop.cropX0,
                      adaptiveContourCrop.cropY0,
                      adaptiveContourCrop.cropScale,
                      22
                    );
                    const scoreTmp = (arr: RawBox[]) =>
                      arr.length * 45 + arr.reduce((s, l) => s + (l.text.match(/[а-яёa-z]/giu) ?? []).length, 0) * 3;
                    if (dLines.length > 0 && scoreTmp(dLines) > scoreTmp(contourLines)) {
                      contourLines = dLines;
                    }
                  }
                  for (const cl of contourLines) {
                    cl.contourPolygon = docContourPoly;
                  }
                  const scoreLineSet = (arr: RawBox[]) => {
                    const letters = arr.reduce((s, l) => s + (l.text.match(/[а-яёa-z]/giu) ?? []).length, 0);
                    const avgC = arr.length > 0 ? arr.reduce((s, l) => s + l.confidence, 0) / arr.length : 0;
                    return arr.length * 45 + letters * 3 + avgC;
                  };
                  if (contourLines.length > 0 && scoreLineSet(contourLines) >= scoreLineSet(foundLines)) {
                    foundLines = contourLines;
                  } else if (foundLines.length > 0 && docContourPoly.length >= 3) {
                    for (const fl of foundLines) {
                      fl.contourPolygon = docContourPoly;
                    }
                  }
                }

                // Fallback deslant for slanted white starburst bubbles surrounded by pure black
                // even if roiRing was missed (e.g. "СРАБОТАЛО. / ЭТО ДЕЙСТВИТЕЛЬ- / НО СРАБОТАЛО!").
                if (
                  foundLines.length === 0 &&
                  !isGrayBlock &&
                  !isNeutralPanel &&
                  !isColorPanel &&
                  roi.x1 - roi.x0 <= normalCanvas.width * 0.65 &&
                  roi.y1 - roi.y0 <= normalCanvas.height * 0.35
                ) {
                  const deslantedPrep = deslantCanvasForOcr(prepared.canvas, -11);
                  await setPsm(PSM.SINGLE_BLOCK);
                  const dpRes = await Promise.race([
                    worker.recognize(deslantedPrep, {}, { blocks: true }),
                    timeoutPromise(16000),
                  ]);
                  const dpLines = collectValidLines(
                    dpRes.data,
                    prepared.cropX0,
                    prepared.cropY0,
                    prepared.cropScale,
                    roiRing !== null ? 22 : 34
                  );
                  if (dpLines.length > 0) {
                    foundLines = dpLines;
                  }
                }

                const pass2FrameKind = roiRing ?? (isNeutralPanel ? 'rect_box' : prepared.frameKind);
                foundLines = foundLines.filter((line) =>
                  !isSystemUiEdgeArtifact(line.text, line.bbox, srcH, pass2FrameKind)
                );

                // Filter short unframed hallucinations on Pass 2 ROIs as well
                if (!roiRing && foundLines.length > 0) {
                  const joined = foundLines.map((fl) => fl.text).join(' ').trim();
                  const cyrCnt = (joined.match(/[а-яё]/gi) ?? []).length;
                  const avgC = foundLines.reduce((a, b) => a + b.confidence, 0) / foundLines.length;
                  const bare = joined.toLowerCase().replace(/[^а-яё]+/giu, '');
                  const inDict =
                    bare.length <= 2
                      ? COMMON_2LETTER_RUSSIAN_WORDS.has(bare) ||
                        SHORT_RUSSIAN_INTERJECTIONS.has(bare) ||
                        VALID_CONSONANT_INTERJECTIONS.has(bare) ||
                        Boolean(userWords?.has(bare))
                      : SHORT_RUSSIAN_INTERJECTIONS.has(bare) ||
                        VALID_CONSONANT_INTERJECTIONS.has(bare) ||
                        Boolean(checkWordInDictionary(bare)) ||
                        Boolean(userWords?.has(bare));
                  if (cyrCnt <= 4) {
                    if (!/[!?…]/.test(joined)) {
                      if ((!inDict && cyrCnt <= 3) || (!inDict && avgC < 92) || avgC < (inDict ? 52 : 74)) {
                        foundLines = [];
                      } else if (
                        cyrCnt <= 3 &&
                        !hasCleanPaperBackgroundForUnframedShortText(
                          normalCanvas,
                          roi.x0,
                          roi.y0,
                          roi.x1,
                          roi.y1
                        )
                      ) {
                        foundLines = [];
                      }
                    } else if (
                      cyrCnt <= 3 &&
                      (avgC < (SHORT_RUSSIAN_INTERJECTIONS.has(bare) || VALID_CONSONANT_INTERJECTIONS.has(bare) ? 52 : 76) ||
                        !hasCleanPaperBackgroundForUnframedShortText(
                          normalCanvas,
                          roi.x0,
                          roi.y0,
                          roi.x1,
                          roi.y1
                        ))
                    ) {
                      foundLines = [];
                    }
                  }
                }

                // A compact round interjection such as "АХ..." may be missed when the bubble ring is not confirmed.
                // Retry only if the ROI also has clean paper and a distributed dark-on-light text signal.
                let hasUnframedCompactTextSignal = false;
                if (
                  !isGrayBlock && foundLines.length === 0 && roiRing === null &&
                  roi.x1 - roi.x0 <= normalCanvas.width * 0.62 &&
                  roi.y1 - roi.y0 <= normalCanvas.height * 0.28 &&
                  hasCleanPaperBackgroundForUnframedShortText(normalCanvas, roi.x0, roi.y0, roi.x1, roi.y1)
                ) {
                  const sigX0 = Math.max(0, Math.floor(roi.x0));
                  const sigY0 = Math.max(0, Math.floor(roi.y0));
                  const sigX1 = Math.min(normalCanvas.width, Math.ceil(roi.x1));
                  const sigY1 = Math.min(normalCanvas.height, Math.ceil(roi.y1));
                  const sigCtx = normalCanvas.getContext('2d');
                  if (sigCtx && sigX1 - sigX0 >= 24 && sigY1 - sigY0 >= 14) {
                    const sigPixels = sigCtx.getImageData(sigX0, sigY0, sigX1 - sigX0, sigY1 - sigY0).data;
                    hasUnframedCompactTextSignal = hasDarkTextOnLightBackground(sigPixels, sigX1 - sigX0, sigY1 - sigY0);
                  }
                }
                // Tight fallback for confirmed bubbles and the guarded compact text case above.
                if (
                  !isGrayBlock && foundLines.length === 0 &&
                  ((roiRing === 'speech' || roiRing === 'spiky') || hasUnframedCompactTextSignal) &&
                  roi.x1 - roi.x0 <= normalCanvas.width * 0.62 &&
                  roi.y1 - roi.y0 <= normalCanvas.height * 0.28
                ) {
                  for (const stripDots of [false, true]) {
                    const thinCrop = prepareThinDotFilteredBubbleCrop(normalCanvas, roi, stripDots);
                    const variants: { canvas: HTMLCanvasElement; psm: PSM }[] = [
                      { canvas: thinCrop.canvas, psm: PSM.SINGLE_LINE },
                      { canvas: deslantCanvasForOcr(thinCrop.canvas, -11), psm: PSM.SINGLE_LINE },
                    ];
                    for (const v of variants) {
                      await setPsm(v.psm);
                      roiRes = await Promise.race([
                        worker.recognize(v.canvas, {}, { blocks: true }),
                        timeoutPromise(10000),
                      ]);
                      foundLines = collectValidLines(
                        roiRes.data,
                        thinCrop.cropX0,
                        thinCrop.cropY0,
                        1,
                        22
                      );
                      if (foundLines.length > 0) break;
                    }
                    if (foundLines.length > 0) {
                      if (stripDots && foundLines.length === 1 && !/[.!?…]$/.test(foundLines[0].text)) {
                        foundLines[0].text = `${foundLines[0].text}...`;
                      }
                      break;
                    }
                  }
                }

                // Soft-contrast grayscale fallback (+6 px, no hard luminance cutoff) strictly for confirmed
                // enclosed frames when standard binarization returned empty, < 3 chars, OR incomplete vertical
                // coverage on a multi-line bubble/panel (e.g. #37, #3+#4, #18).
                const foundCyrCount = (
                  foundLines
                    .map((fl) => fl.text)
                    .join(' ')
                    .match(/[а-яёa-z]/giu) ?? []
                ).length;
                const roiDocForCov = {
                  x0: Math.round(roi.x0 / scale),
                  y0: offsetY + Math.round(roi.y0 / scale),
                  x1: Math.round(roi.x1 / scale),
                  y1: offsetY + Math.round(roi.y1 / scale),
                };
                const foundCov = computeMergedVerticalCoverage(roiDocForCov, foundLines);
                const needsSoftFallback =
                  foundLines.length === 0 ||
                  foundCyrCount < 3 ||
                  (roi.y1 - roi.y0 >= 72 &&
                    (foundCov.hasInternalGap || foundCov.coverageFrac < 0.62));
                if (
                  (roiRing !== null || isNeutralPanel) &&
                  needsSoftFallback &&
                  hasDarkInkPixels(normalCanvas, roi)
                ) {
                  const softCrop = makeSoftGrayContrastCrop(normalCanvas, roi, 6);
                  await setPsm(PSM.SINGLE_BLOCK);
                  const softRes = await Promise.race([
                    worker.recognize(softCrop.canvas, {}, { blocks: true }),
                    timeoutPromise(16000),
                  ]);
                  const softLines = collectValidLines(
                    softRes.data,
                    softCrop.cropX0,
                    softCrop.cropY0,
                    softCrop.cropScale,
                    26
                  );
                  const softCyrCount = (
                    softLines
                      .map((fl) => fl.text)
                      .join(' ')
                      .match(/[а-яёa-z]/giu) ?? []
                  ).length;
                  if (
                    softLines.length > 0 &&
                    (softLines.length > foundLines.length || softCyrCount > foundCyrCount)
                  ) {
                    foundLines = softLines;
                  }
                }

                if (foundLines.length > 0) {
                  const roiDocBox = {
                    x0: Math.round(roi.x0 / scale),
                    y0: offsetY + Math.round(roi.y0 / scale),
                    x1: Math.round(roi.x1 / scale),
                    y1: offsetY + Math.round(roi.y1 / scale),
                  };
                  const isNonBubble =
                    isGrayBlock ||
                    isNeutralPanel ||
                    prepared.frameKind === 'rect_box' ||
                    prepared.frameKind === 'title_banner' ||
                    prepared.frameKind === 'floating_caption';
                  partialRescanRoiBoxes.push({
                    roiDocBox,
                    roiGroupId: foundLines[0].roiGroupId ?? `roi-${rIdx}-${k}`,
                    frameKind: prepared.frameKind,
                    isNonBubble,
                    foundLines,
                  });
                }
                roiBoxes.push(...foundLines);
              }
            }

            // When a full-ROI Pass 2 re-scan yields strictly more text/lines than partial Pass 1 fragments
            // inside the same enclosed bubble/box, replace those partial fragments cleanly so no line is dropped or split.
            const filteredPassA = passA.filter((pb) => {
              const cx = (pb.bbox.x0 + pb.bbox.x1) / 2;
              const cy = (pb.bbox.y0 + pb.bbox.y1) / 2;
              for (const rescan of partialRescanRoiBoxes) {
                const b = rescan.roiDocBox;
                const inside =
                  boxIoU(pb.bbox, b) > 0.16 ||
                  (cx >= b.x0 - 8 && cx <= b.x1 + 8 && cy >= b.y0 - 8 && cy <= b.y1 + 8);
                if (!inside) continue;
                const passAInside = passA.filter((p) => {
                  const px = (p.bbox.x0 + p.bbox.x1) / 2;
                  const py = (p.bbox.y0 + p.bbox.y1) / 2;
                  return (
                    boxIoU(p.bbox, b) > 0.16 ||
                    (px >= b.x0 - 8 && px <= b.x1 + 8 && py >= b.y0 - 8 && py <= b.y1 + 8)
                  );
                });
                const prevLetters = passAInside.reduce(
                  (acc, p) => acc + (p.text.match(/\p{L}/gu) ?? []).length,
                  0
                );
                const nextLetters = rescan.foundLines.reduce(
                  (acc, p) => acc + (p.text.match(/\p{L}/gu) ?? []).length,
                  0
                );
                if (
                  nextLetters > prevLetters ||
                  (rescan.foundLines.length > passAInside.length && nextLetters >= prevLetters)
                ) {
                  return false;
                }
                // Otherwise keep Pass 1 line, but unify its groupId & full-ROI frameKind
                if (rescan.frameKind === 'rect_box') {
                  pb.frameKind = 'rect_box';
                  pb.isNarrationBox = true;
                  pb.isHeaderCandidate = true;
                } else if (rescan.frameKind === 'speech' || rescan.frameKind === 'spiky') {
                  pb.frameKind = rescan.frameKind;
                  pb.isNarrationBox = false;
                }
                pb.roiGroupId = rescan.roiGroupId;
              }
              return true;
            });

            let combined = mergeDualPassBoxes(filteredPassA, roiBoxes);

            throwIfAborted();

            // Pass 3a: Targeted dark narration / bold white-on-black title ROIs (e.g. "КОНЕЧНО...", #5-#8)
            const darkRoiBoxes: RawBox[] = [];
            let hadMissedDarkRoi = false;
            for (let dk = 0; includeOcrFrame('dark_box', selectionMode) && dk < Math.min(darkRois.length, 28); dk++) {
              if (dk > 0) {
                await yieldToUi(12);
              }
              throwIfAborted();
              const dRoi = darkRois[dk];
              const dDocBox = {
                x0: Math.round(dRoi.x0 / scale),
                y0: offsetY + Math.round(dRoi.y0 / scale),
                x1: Math.round(dRoi.x1 / scale),
                y1: offsetY + Math.round(dRoi.y1 / scale),
              };
              // Check true vertical coverage instead of IoMin (boxIoU returns 1.0 when a single
              // Pass 1 line sits inside a 2-3 line white-on-black box, which previously skipped #5-#8!)
              const existingInside = combined.filter((cb) => {
                if (boxIoU(cb.bbox, dDocBox) > 0.25) return true;
                const cx = (cb.bbox.x0 + cb.bbox.x1) / 2;
                const cy = (cb.bbox.y0 + cb.bbox.y1) / 2;
                return (
                  cx >= dDocBox.x0 - 8 &&
                  cx <= dDocBox.x1 + 8 &&
                  cy >= dDocBox.y0 - 8 &&
                  cy <= dDocBox.y1 + 8
                );
              });
              if (existingInside.length > 0) {
                const darkCov = computeMergedVerticalCoverage(dDocBox, existingInside);
                const tallMultiLine = dDocBox.y1 - dDocBox.y0 >= 95;
                if (
                  darkCov.coverageFrac >= 0.78 &&
                  !darkCov.hasInternalGap &&
                  !hasHorizontallyClippedLine(dDocBox, existingInside) &&
                  (!tallMultiLine || existingInside.length >= 2)
                ) {
                  continue;
                }
              }

              // Validate dark caption background FIRST, and skip vertical-speedline rejection
              // on inverted single-line bold condensed white-on-black lettering (e.g. "КОНЕЧНО...",
              // "ДОТОШНО И ТЩАТЕЛЬНО.", "ОН ЗАПОМИНАЛ ИСТОРИЮ," — vertical stems give vertToHorizRatio > 5!).
              if (!hasNeutralDarkCaptionBackground(normalCanvas, dRoi.x0, dRoi.y0, dRoi.x1, dRoi.y1)) {
                continue;
              }
              if (
                invertedDarkBoxCanvas &&
                isArtworkNoiseRegion(invertedDarkBoxCanvas, dRoi.x0, dRoi.y0, dRoi.x1, dRoi.y1, {
                  skipSpeedlineCheck: true,
                })
              ) {
                continue;
              }

              const dPrep = prepareDarkBoxRoiCrop(normalCanvas, dRoi);
              const dContourPad = 14;
              const dContourCrop = buildAdaptiveContourOcrCanvas(normalCanvas, {
                x0: Math.max(0, dRoi.x0 - dContourPad),
                y0: Math.max(0, dRoi.y0 - dContourPad),
                x1: Math.min(normalCanvas.width, dRoi.x1 + dContourPad),
                y1: Math.min(normalCanvas.height, dRoi.y1 + dContourPad),
              });
              if (!dPrep && !dContourCrop) continue;

              const darkContourPoly: ContourPoint[] | undefined = dContourCrop
                ? dContourCrop.polygonDoc.map((p) => ({
                    x: Math.round(p.x / scale),
                    y: offsetY + Math.round(p.y / scale),
                  }))
                : undefined;

              const collectDarkLines = (
                data: Awaited<ReturnType<typeof worker.recognize>>['data'],
                cropX0: number,
                cropY0: number,
                cropScale: number
              ): RawBox[] => {
                const out: RawBox[] = [];
                for (const block of data.blocks ?? []) {
                  for (const para of block.paragraphs) {
                    for (const line of para.lines) {
                      const cleaned = cleanLine(line.text, mode, userWords);
                      if (hasImplausibleRussianGlyphSpacing(line.text, line.bbox)) continue;
                      if (!isValidComicText(cleaned)) continue;
                      if (line.confidence < 42) continue;
                      const cyrCount = (cleaned.match(/[а-яё]/gi) ?? []).length;
                      if (cyrCount <= 4 && !/[!?…]/.test(cleaned)) {
                        const bare = cleaned.toLowerCase().replace(/[^а-яё]+/giu, '');
                        const inDict =
                          SHORT_RUSSIAN_INTERJECTIONS.has(bare) || checkWordInDictionary(bare);
                        if (!inDict || line.confidence < 72) continue;
                      }
                      out.push({
                        text: cleaned,
                        confidence: line.confidence,
                        isNarrationBox: true,
                        frameKind: 'dark_box',
                        roiGroupId: `dark-roi-${rIdx}-${dk}`,
                        ...(darkContourPoly && darkContourPoly.length >= 3
                          ? { contourPolygon: darkContourPoly }
                          : {}),
                        bbox: {
                          x0: Math.max(0, Math.round((cropX0 + line.bbox.x0 / cropScale) / scale)),
                          y0: Math.max(
                            0,
                            offsetY + Math.round((cropY0 + line.bbox.y0 / cropScale) / scale)
                          ),
                          x1: Math.min(srcW, Math.round((cropX0 + line.bbox.x1 / cropScale) / scale)),
                          y1: Math.min(
                            srcH,
                            offsetY + Math.round((cropY0 + line.bbox.y1 / cropScale) / scale)
                          ),
                        },
                      });
                    }
                  }
                }
                return out;
              };

              const scoreDark = (arr: RawBox[]) => {
                const letters = arr.reduce((s, l) => s + (l.text.match(/[а-яёa-z]/giu) ?? []).length, 0);
                const avgC = arr.length > 0 ? arr.reduce((s, l) => s + l.confidence, 0) / arr.length : 0;
                return arr.length * 55 + letters * 3 + avgC;
              };

              let foundDarkLines: RawBox[] = [];
              let bestDarkScore = -1;

              // Always try SINGLE_BLOCK first on the adaptive flowing contour crop (prevents dropping line 2 / top line)
              if (dContourCrop) {
                await setPsm(PSM.SINGLE_BLOCK);
                const dcRes = await Promise.race([
                  worker.recognize(dContourCrop.canvas, {}, { blocks: true }),
                  timeoutPromise(16000),
                ]);
                const dcLines = collectDarkLines(
                  dcRes.data,
                  dContourCrop.cropX0,
                  dContourCrop.cropY0,
                  dContourCrop.cropScale
                );
                if (dcLines.length > 0) {
                  foundDarkLines = dcLines;
                  bestDarkScore = scoreDark(dcLines);
                } else {
                  // Single-line bold white-on-black captions (e.g. "КОНЕЧНО...", "ДОТОШНО И ТЩАТЕЛЬНО.", "ОН ЗАПОМИНАЛ ИСТОРИЮ,")
                  // often return empty with SINGLE_BLOCK but read cleanly with SINGLE_LINE.
                  await setPsm(PSM.SINGLE_LINE);
                  const dcLineRes = await Promise.race([
                    worker.recognize(dContourCrop.canvas, {}, { blocks: true }),
                    timeoutPromise(14000),
                  ]);
                  const dcSingleLines = collectDarkLines(
                    dcLineRes.data,
                    dContourCrop.cropX0,
                    dContourCrop.cropY0,
                    dContourCrop.cropScale
                  );
                  if (dcSingleLines.length > 0) {
                    foundDarkLines = dcSingleLines;
                    bestDarkScore = scoreDark(dcSingleLines);
                  }
                }
              }

              // Also evaluate prepared inverted dark-box crop with SINGLE_BLOCK (and SINGLE_LINE fallback whenever still empty)
              if (dPrep) {
                await setPsm(PSM.SINGLE_BLOCK);
                const dbRes = await Promise.race([
                  worker.recognize(dPrep.canvas, {}, { blocks: true }),
                  timeoutPromise(14000),
                ]);
                const dbLines = collectDarkLines(
                  dbRes.data,
                  dPrep.cropX0,
                  dPrep.cropY0,
                  dPrep.cropScale
                );
                if (dbLines.length > 0 && scoreDark(dbLines) > bestDarkScore) {
                  foundDarkLines = dbLines;
                  bestDarkScore = scoreDark(dbLines);
                }
                if (foundDarkLines.length === 0) {
                  await setPsm(PSM.SINGLE_LINE);
                  const dlRes = await Promise.race([
                    worker.recognize(dPrep.canvas, {}, { blocks: true }),
                    timeoutPromise(14000),
                  ]);
                  const dlLines = collectDarkLines(
                    dlRes.data,
                    dPrep.cropX0,
                    dPrep.cropY0,
                    dPrep.cropScale
                  );
                  if (dlLines.length > 0) {
                    foundDarkLines = dlLines;
                  }
                }
              }

              if (foundDarkLines.length > 0 && existingInside.length > 0) {
                const prevLetters = existingInside.reduce(
                  (acc, p) => acc + (p.text.match(/\p{L}/gu) ?? []).length,
                  0
                );
                const nextLetters = foundDarkLines.reduce(
                  (acc, p) => acc + (p.text.match(/\p{L}/gu) ?? []).length,
                  0
                );
                if (
                  nextLetters > prevLetters ||
                  (foundDarkLines.length > existingInside.length && nextLetters >= prevLetters)
                ) {
                  const dropSet = new Set(existingInside);
                  combined = combined.filter((cb) => !dropSet.has(cb));
                }
              }
              if (foundDarkLines.length === 0) {
                hadMissedDarkRoi = true;
              }
              darkRoiBoxes.push(...foundDarkLines);
            }
            if (darkRoiBoxes.length > 0) {
              combined = mergeDualPassBoxes(combined, darkRoiBoxes);
            }

            // Pass 3b: Dark narration boxes fallback (runs when no dark ROI succeeded OR any dark ROI came back empty)
            if (invertedDarkBoxCanvas && (darkRoiBoxes.length === 0 || hadMissedDarkRoi)) {
              await setPsm(PSM.SPARSE_TEXT);
              const invRes = await Promise.race([
                worker.recognize(invertedDarkBoxCanvas, {}, { blocks: true }),
                timeoutPromise(20000),
              ]);
              const passB: RawBox[] = [];
              for (const block of invRes.data.blocks ?? []) {
                for (const para of block.paragraphs) {
                  for (const line of para.lines) {
                    const cleaned = cleanLine(line.text, mode, userWords);
                  if (hasImplausibleRussianGlyphSpacing(line.text, line.bbox)) continue;
                    if (!isValidComicText(cleaned)) continue;
                    if (line.confidence < 60) continue;
                    const cyrCount = (cleaned.match(/[а-яё]/gi) ?? []).length;
                    if (
                      !hasNeutralDarkCaptionBackground(
                        normalCanvas,
                        line.bbox.x0,
                        line.bbox.y0,
                        line.bbox.x1,
                        line.bbox.y1
                      )
                    ) {
                      continue;
                    }
                    if (
                      isArtworkNoiseRegion(
                        invertedDarkBoxCanvas,
                        line.bbox.x0,
                        line.bbox.y0,
                        line.bbox.x1,
                        line.bbox.y1,
                        { skipSpeedlineCheck: true }
                      )
                    ) {
                      continue;
                    }
                    if (cyrCount < 6) {
                      const bare = cleaned.toLowerCase().replace(/[^а-яё]+/giu, '');
                      const inDict =
                        SHORT_RUSSIAN_INTERJECTIONS.has(bare) || checkWordInDictionary(bare);
                      if (line.confidence < 72 || !inDict) continue;
                    }
                    passB.push({
                      text: cleaned,
                      confidence: line.confidence,
                      isNarrationBox: true,
                      frameKind: 'dark_box',
                      roiGroupId: `dark-${rIdx}`,
                      bbox: {
                        x0: Math.max(0, Math.round(line.bbox.x0 / scale)),
                        y0: Math.max(0, offsetY + Math.round(line.bbox.y0 / scale)),
                        x1: Math.min(srcW, Math.round(line.bbox.x1 / scale)),
                        y1: Math.min(srcH, offsetY + Math.round(line.bbox.y1 / scale)),
                      },
                    });
                  }
                }
              }
              combined = mergeDualPassBoxes(combined, passB);
            }

            allBoxes = mergeDualPassBoxes(allBoxes, combined);
          } catch (regionErr) {
            if (regionErr instanceof DOMException && regionErr.name === 'AbortError') {
              throw regionErr;
            }
            const msg = regionErr instanceof Error ? regionErr.message : String(regionErr);
            warnings.push(`Фрагмент ${rIdx + 1}: ${msg}`);
          }

          if (onChunkResult && regions.length > 1 && allBoxes.length > 0) {
            const partial = clusterAndSortBoxes(allBoxes, direction, mode, userWords, selectionMode, srcH);
            onChunkResult(
              {
                lines: partial.lines,
                groupedBlocks: partial.groupedBlocks,
                elapsedMs: Math.round(performance.now() - start),
                warnings: [...warnings],
                modeUsed: mode,
              },
              rIdx + 1,
              regions.length
            );
          }

          // Короткая уступка потоку между полосами, чтобы UI не зависал на слабых ПК
          if (rIdx + 1 < regions.length) {
            await yieldToUi(12);
            throwIfAborted();
          }
        }

        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
        return allBoxes;
    }, onProgress);

    rawBoxes = extracted;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const detail = err instanceof Error ? err.message : String(err);
    if (hasKnownBubbles && page.bubbles) {
      warnings.push(
        'Сеть недоступна для загрузки tessdata — использован встроенный текстовый слой облачков.'
      );
      rawBoxes = page.bubbles.map((b) => ({
        text: cleanLine(b.textByLang[lang] || b.defaultText, mode, userWords),
        confidence: 96,
        bbox: {
          x0: Math.round(b.x * srcW),
          y0: Math.round(b.y * srcH),
          x1: Math.round((b.x + b.w) * srcW),
          y1: Math.round((b.y + b.h) * srcH),
        },
        speakerName: b.speaker,
        isNarrationBox: b.style === 'narration',
        frameKind: b.style === 'narration' ? 'rect_box' : b.style === 'shout' ? 'spiky' : 'speech',
        roiGroupId: `known-${b.id}`,
      }));
    } else {
      warnings.push(
        `Ошибка OCR движка Tesseract: ${detail}`
      );
    }
  }

  onProgress?.('Анализ ролей диктора и эмоций реплик...', 0.95);
  const { lines, groupedBlocks } = clusterAndSortBoxes(rawBoxes, direction, mode, userWords, selectionMode, srcH);

  return {
    lines,
    groupedBlocks,
    elapsedMs: Math.round(performance.now() - start),
    warnings,
    modeUsed: mode,
  };
}

const CREATIVE_SCENE_SCRIPTS: {
  origin: ComicOrigin;
  bubbles: Omit<BubbleOverlay, 'id'>[];
}[] = [
  {
    origin: 'manhwa',
    bubbles: [
      {
        x: 0.06,
        y: 0.05,
        w: 0.46,
        h: 0.14,
        speaker: 'Рассказчик',
        gender: 'neutral',
        style: 'narration',
        defaultText: 'Тишина перед бурей всегда кажется длиннее, чем есть на самом деле.',
        textByLang: {
          rus: 'Тишина перед бурей всегда кажется длиннее, чем есть на самом деле.',
        },
        tailDirection: 'none',
      },
      {
        x: 0.50,
        y: 0.22,
        w: 0.44,
        h: 0.15,
        speaker: 'Соён',
        gender: 'female',
        style: 'dialogue',
        defaultText: 'Я боялась, что ты забудешь про обещание! Ты ведь помнишь всё?',
        textByLang: {
          rus: 'Я боялась, что ты забудешь про обещание! Ты ведь помнишь всё?',
        },
        tailDirection: 'bottom-left',
      },
      {
        x: 0.08,
        y: 0.72,
        w: 0.45,
        h: 0.15,
        speaker: 'Минхо',
        gender: 'male',
        style: 'dialogue',
        defaultText: 'Я всё понял ещё тогда... На этот раз я не отступлю ни на шаг.',
        textByLang: {
          rus: 'Я всё понял ещё тогда... На этот раз я не отступлю ни на шаг.',
        },
        tailDirection: 'top-left',
      },
    ],
  },
  {
    origin: 'manga',
    bubbles: [
      {
        x: 0.55,
        y: 0.05,
        w: 0.40,
        h: 0.15,
        speaker: 'Кэндзи',
        gender: 'male',
        style: 'shout',
        defaultText: 'Не отводи взгляд! Я ждал этого поединка три года!',
        textByLang: {
          rus: 'Не отводи взгляд! Я ждал этого поединка три года!',
        },
        tailDirection: 'bottom-left',
      },
      {
        x: 0.05,
        y: 0.75,
        w: 0.42,
        h: 0.16,
        speaker: 'Харука',
        gender: 'female',
        style: 'dialogue',
        defaultText: 'Я готова! Покажи, на что способен твой клинок сейчас!',
        textByLang: {
          rus: 'Я готова! Покажи, на что способен твой клинок сейчас!',
        },
        tailDirection: 'top-left',
      },
    ],
  },
];

export function inventBubblesForPage(
  origin: ComicOrigin,
  seedOffset = 0
): BubbleOverlay[] {
  const pool =
    CREATIVE_SCENE_SCRIPTS.find((s) => s.origin === origin) ||
    CREATIVE_SCENE_SCRIPTS[seedOffset % CREATIVE_SCENE_SCRIPTS.length];

  return pool.bubbles.map((b, idx) => ({
    ...b,
    id: `invented-${Date.now()}-${idx}`,
  }));
}

const LATIN_TO_CYRILLIC_LOOKALIKES: Record<string, string> = {
  A: 'А', a: 'а',
  B: 'В',
  C: 'С', c: 'с',
  E: 'Е', e: 'е',
  H: 'Н',
  K: 'К', k: 'к',
  M: 'М',
  O: 'О', o: 'о',
  P: 'Р', p: 'р',
  T: 'Т',
  X: 'Х', x: 'х',
  y: 'у',
};

const VALID_SINGLE_RU_WORDS = new Set(['я', 'и', 'а', 'в', 'к', 'с', 'о', 'у']);

function cleanSingleCropText(
  rawText: string,
  fontStyle: DetectedFontStyle = 'print',
  userWords?: Iterable<string>
): string {
  let s = rawText
    .replace(/[|_~^°¬©®™[\]{}`´′″•·¨¸\\]/g, ' ')
    .replace(/\u00A0/g, ' ');
  s = joinHyphenatedWraps(s)
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Run a second pass after newline/whitespace normalization in case a symbol or NBSP separated hyphen and next word
  s = stripStraySlashesInsideWords(joinHyphenatedWraps(s));
  // Strip any standalone/leading/trailing slashes left by curved bubble borders (keeping м/с, км/ч, и/или, м/ж)
  s = s
    .replace(/(?:^|\s)\/+(?=\s|$|\p{L})/gu, ' ')
    .replace(/(?<=\s|^|\p{L})\/+(?=\s|$)/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';

  // Fix bold uppercase "ФУ" misread as "0$" / "O$" / "О$" / "Ф$"
  s = s
    .replace(/(?<![\p{L}\d])[ФОO0][\$§](?![\p{L}\d])/gu, 'ФУ')
    .replace(/(?<![\p{L}\d])[фоo][\$§](?![\p{L}\d])/gu, 'фу')
    .replace(/([\p{Script=Cyrillic}])[\$§]+/gu, '$1')
    .replace(/[\$§]+([\p{Script=Cyrillic}])/gu, '$1');
  s = fixNumericOrdinalConfusions(s);

  // If Tesseract read a bold Russian word like "АХ..." as Latin lookalike "AX...", recover Cyrillic
  s = s
    .split(' ')
    .map((tok) => {
      const letters = tok.match(/\p{L}/gu) ?? [];
      if (letters.length === 0) return tok;
      const latinCount = (tok.match(/[A-Za-z]/g) ?? []).length;
      const cyrCount = (tok.match(/[а-яёА-ЯЁ]/g) ?? []).length;
      const allLookalikes = (tok.match(/[A-Za-z]/g) ?? []).every(
        (ch) => ch in LATIN_TO_CYRILLIC_LOOKALIKES
      );
      if (latinCount > 0 && allLookalikes && (cyrCount > 0 || letters.length <= 5)) {
        return tok.replace(/[A-Za-z]/g, (ch) => LATIN_TO_CYRILLIC_LOOKALIKES[ch] ?? ch);
      }
      return tok;
    })
    .join(' ');

  // Remove stray isolated single-letter border-curve artifacts (e.g. "СВОЮ д жизн!" -> "СВОЮ жизн!")
  const rawTokens = s.split(' ').filter(Boolean);
  const hasRealWord = rawTokens.some((t) => (t.match(/[а-яёА-ЯЁ]/g) ?? []).length >= 2);
  const filteredTokens = hasRealWord
    ? rawTokens.filter((tok) => {
        const bare = tok.toLowerCase().replace(/[^а-яёa-z0-9]/giu, '');
        if (!bare) return false;
        if (bare.length === 1 && !/^\d$/.test(bare) && !VALID_SINGLE_RU_WORDS.has(bare)) {
          return false;
        }
        // Drop lone stray "/" or "\"
        if (/^[/\\]+$/.test(tok)) return false;
        return true;
      })
    : rawTokens;
  s = filteredTokens.join(' ');

  s = stripUnmatchedEdgeQuotes(
    joinHyphenatedWraps(stripStraySlashesInsideWords(s))
      .replace(/\s+([,.;:!?…])/g, '$1')
      .replace(/([!?…])\s*[,;:'`´′″•·¨¸/\\]+$/u, '$1')
      .replace(/^[,;:'`´′″•·¨¸/\\]+\s*/u, '')
      .replace(/(?:^|\s)[`´′″•·¨¸/\\]+(?=\s|$)/gu, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()
  );
  s = verifyAndRepairTextWithDictionary(s, { fontStyle, userWords }).text;
  s = collapseOcrRepetitionLoops(fixNumericOrdinalConfusions(s)).text;
  // Require at least one letter so pure border specks don't masquerade as text
  if (!/[а-яёА-ЯЁA-Za-z]/.test(s)) return '';
  return s;
}

const SHORT_RUSSIAN_INTERJECTIONS = new Set([
  'ах', 'ох', 'эх', 'ух', 'ой', 'ай', 'хм', 'эй', 'фу', 'оу',
  'да', 'нет', 'ну', 'аха', 'ха', 'хи', 'хе', 'хо', 'аа', 'оо', 'ээ', 'уу', 'ии',
  'мм', 'ммм', 'гы', 'га', 'ба', 'ого', 'эге', 'тс', 'тсс', 'бр', 'брр', 'пф', 'пфф',
]);

// Common real 2-letter Russian words allowed without punctuation (prevents obscure 2-letter
// entries from the 275k custom-dictionary.txt like "фо" / "ве" hallucinated on swords/armor).
const COMMON_2LETTER_RUSSIAN_WORDS = new Set([
  'да', 'не', 'ну', 'он', 'мы', 'вы', 'ты', 'ей', 'им', 'их', 'её', 'ее',
  'же', 'ли', 'бы', 'то', 'на', 'по', 'от', 'до', 'за', 'из', 'ко', 'об',
  'со', 'во', 'ни', 'но', 'я', 'а', 'в', 'и', 'к', 'о', 'с', 'у',
  'ах', 'ох', 'эх', 'ух', 'ой', 'ай', 'эй', 'фу', 'хм', 'оу', 'ха', 'хе',
  'хи', 'хо', 'ау', 'ам', 'уф', 'гм', 'тс', 'пф', 'мм', 'эм', 'бр',
]);

function deslantCanvasForOcr(src: HTMLCanvasElement, angleDeg = -11): HTMLCanvasElement {
  const rad = (angleDeg * Math.PI) / 180;
  const skew = Math.tan(rad);
  const extraW = Math.ceil(Math.abs(skew) * src.height);
  const out = document.createElement('canvas');
  out.width = src.width + extraW + 24;
  out.height = src.height;
  const ctx = out.getContext('2d');
  if (!ctx) return src;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  const shiftX = skew < 0 ? extraW + 12 : 12;
  ctx.setTransform(1, 0, skew, 1, shiftX, 0);
  ctx.drawImage(src, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return out;
}

/**
 * Checks whether a single-line crop contains small dot-like ink components
 * to the right of the main word (e.g. ellipsis "..." in "АХ...").
 */
function hasTrailingEllipsisDots(canvas: HTMLCanvasElement): boolean {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx || w < 24 || h < 16) return false;
  const data = ctx.getImageData(0, 0, w, h).data;
  const vis = new Uint8Array(w * h);
  let dotCount = 0;
  const isDark = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    return data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114 < 155;
  };
  const q = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = Math.floor(w * 0.35); x < w; x++) {
      const s = y * w + x;
      if (vis[s] || !isDark(x, y)) continue;
      let qh = 0;
      let qt = 0;
      q[qt++] = s;
      vis[s] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      while (qh < qt) {
        const p = q[qh++];
        const px = p % w;
        const py = (p - px) / w;
        area++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (px > 0 && !vis[p - 1] && isDark(px - 1, py)) { vis[p - 1] = 1; q[qt++] = p - 1; }
        if (px + 1 < w && !vis[p + 1] && isDark(px + 1, py)) { vis[p + 1] = 1; q[qt++] = p + 1; }
        if (py > 0 && !vis[p - w] && isDark(px, py - 1)) { vis[p - w] = 1; q[qt++] = p - w; }
        if (py + 1 < h && !vis[p + w] && isDark(px, py + 1)) { vis[p + w] = 1; q[qt++] = p + w; }
      }
      const cw = maxX - minX + 1;
      const ch = maxY - minY + 1;
      if (area >= 6 && area <= 260 && cw <= 22 && ch <= 22 && cw / Math.max(1, ch) >= 0.45 && cw / Math.max(1, ch) <= 2.2) {
        dotCount++;
      }
    }
  }
  return dotCount >= 2;
}

/**
 * Counts how many distinct horizontal text-line ink bands exist in a crop canvas.
 * Avoids running PSM.SINGLE_LINE on wide 2-4 line speech bubbles (which causes garbled
 * text and LSTM word-repetition loops).
 */
function countHorizontalTextLineBands(
  srcCanvas: HTMLCanvasElement,
  contentX: number,
  contentY: number,
  contentW: number,
  contentH: number
): number {
  const w = Math.max(8, Math.round(contentW));
  const h = Math.max(8, Math.round(contentH));
  const ctx = srcCanvas.getContext('2d');
  if (!ctx) return 1;

  const data = ctx.getImageData(Math.round(contentX), Math.round(contentY), w, h).data;
  const rowCounts = new Int32Array(h);
  let maxRowInk = 0;

  for (let y = 0; y < h; y++) {
    let dark = 0;
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      const idx = rowOff + x * 4;
      const lum = data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
      if (lum < 158) dark++;
    }
    rowCounts[y] = dark;
    if (dark > maxRowInk) maxRowInk = dark;
  }

  if (maxRowInk < 4) return 1;
  // Ignore stray dust dots/border specks (< 6% of peak row ink density and < 3px)
  const threshold = Math.max(3, Math.round(maxRowInk * 0.06));
  const minBandHeight = Math.max(4, Math.min(12, Math.round(h * 0.03)));

  const bands: { start: number; end: number }[] = [];
  let inBand = false;
  let bandStart = 0;
  let gapRows = 0;
  const maxGapInsideLine = Math.max(1, Math.min(3, Math.round(h * 0.012)));

  for (let y = 0; y < h; y++) {
    if (rowCounts[y] >= threshold) {
      if (!inBand) {
        inBand = true;
        bandStart = y;
      }
      gapRows = 0;
    } else if (inBand) {
      gapRows++;
      if (gapRows > maxGapInsideLine) {
        const bandEnd = y - gapRows;
        if (bandEnd - bandStart + 1 >= minBandHeight) {
          bands.push({ start: bandStart, end: bandEnd });
        }
        inBand = false;
      }
    }
  }
  if (inBand) {
    const bandEnd = h - 1 - gapRows;
    if (bandEnd - bandStart + 1 >= minBandHeight) {
      bands.push({ start: bandStart, end: bandEnd });
    }
  }

  return Math.max(1, bands.length);
}

/**
 * Removes curved, wavy, spiky, and corner bubble border fragments touching the outer edges
 * of a crop box (so arcs like those around speech bubble #27 never turn into "/", "\\",
 * or stray Cyrillic letters inside Tesseract). Carefully protects real edge letters
 * (such as "л", "м", and word endings) when a scanner bbox is tight.
 */
function stripEdgeBorderFragments(
  srcCanvas: HTMLCanvasElement,
  contentX: number,
  contentY: number,
  contentW: number,
  contentH: number,
  binarizeOut = false
): { canvas: HTMLCanvasElement; erasedComponents: number } {
  const w = Math.max(8, Math.round(contentW));
  const h = Math.max(8, Math.round(contentH));
  const pad = 28;
  const out = document.createElement('canvas');
  out.width = w + pad * 2;
  out.height = h + pad * 2;
  const octx = out.getContext('2d');
  if (!octx) return { canvas: srcCanvas, erasedComponents: 0 };
  octx.fillStyle = '#FFFFFF';
  octx.fillRect(0, 0, out.width, out.height);
  octx.drawImage(srcCanvas, contentX, contentY, w, h, pad, pad, w, h);

  const img = octx.getImageData(pad, pad, w, h);
  const d = img.data;
  const totalPx = w * h;
  const ink = new Uint8Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4;
    const lum = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
    if (lum < 158) ink[i] = 1;
  }

  // Flood-fill 8-connected components so diagonal curved border arcs stay one piece
  const compIds = new Int32Array(totalPx).fill(-1);
  const comps: {
    id: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    area: number;
    touchL: boolean;
    touchR: boolean;
    touchT: boolean;
    touchB: boolean;
  }[] = [];
  const q = new Int32Array(totalPx);
  let nextId = 0;
  const edgeZone = Math.max(3, Math.min(8, Math.round(Math.min(w, h) * 0.02)));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (!ink[start] || compIds[start] !== -1) continue;
      const cid = nextId++;
      let qh = 0;
      let qt = 0;
      q[qt++] = start;
      compIds[start] = cid;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let touchL = false;
      let touchR = false;
      let touchT = false;
      let touchB = false;

      while (qh < qt) {
        const p = q[qh++];
        const px = p % w;
        const py = (p - px) / w;
        area++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (px <= edgeZone) touchL = true;
        if (px >= w - 1 - edgeZone) touchR = true;
        if (py <= edgeZone) touchT = true;
        if (py >= h - 1 - edgeZone) touchB = true;

        const y0n = py > 0 ? py - 1 : 0;
        const y1n = py + 1 < h ? py + 1 : h - 1;
        const x0n = px > 0 ? px - 1 : 0;
        const x1n = px + 1 < w ? px + 1 : w - 1;
        for (let ny = y0n; ny <= y1n; ny++) {
          const rowOff = ny * w;
          for (let nx = x0n; nx <= x1n; nx++) {
            const np = rowOff + nx;
            if (ink[np] && compIds[np] === -1) {
              compIds[np] = cid;
              q[qt++] = np;
            }
          }
        }
      }

      comps.push({ id: cid, minX, maxX, minY, maxY, area, touchL, touchR, touchT, touchB });
    }
  }

  // Estimate typical letter height from interior glyphs (or all mid-sized components if tight crop)
  let refHeights = comps
    .filter((c) => !(c.touchL || c.touchR || c.touchT || c.touchB) && c.area >= 35)
    .map((c) => c.maxY - c.minY + 1)
    .sort((a, b) => a - b);
  if (refHeights.length < 3) {
    refHeights = comps
      .filter((c) => {
        const cw = c.maxX - c.minX + 1;
        const ch = c.maxY - c.minY + 1;
        return c.area >= 35 && ch <= h * 0.65 && cw <= w * 0.4;
      })
      .map((c) => c.maxY - c.minY + 1)
      .sort((a, b) => a - b);
  }
  const medianGlyphH =
    refHeights.length >= 3
      ? refHeights[Math.floor(refHeights.length * 0.5)]
      : 0;

  const eraseIds = new Set<number>();
  let totalInkPx = 0;
  let erasedInkPx = 0;
  const outerStrip = Math.max(8, Math.min(18, Math.round(Math.min(w, h) * 0.045)));

  for (const c of comps) {
    totalInkPx += c.area;
    const touchesEdge = c.touchL || c.touchR || c.touchT || c.touchB;
    if (!touchesEdge) continue;

    const cw = c.maxX - c.minX + 1;
    const ch = c.maxY - c.minY + 1;
    const fillRatio = c.area / Math.max(1, cw * ch);
    const touchesTwoEdges =
      Number(c.touchL) + Number(c.touchR) + Number(c.touchT) + Number(c.touchB) >= 2;
    const touchesOppositeEdges = (c.touchL && c.touchR) || (c.touchT && c.touchB);
    const strokeThickness = c.area / Math.max(1, 2 * (cw + ch));

    // Protect normal-sized real letters touching the edge of a tight bbox (e.g. "л", "м", endings)
    const isGlyphSized =
      medianGlyphH > 0 &&
      !touchesOppositeEdges &&
      ch >= medianGlyphH * 0.48 &&
      ch <= medianGlyphH * 1.42 &&
      cw <= medianGlyphH * 1.6 &&
      cw < w * 0.28 &&
      ch < h * 0.48;

    const isLongEdgeArc = fillRatio < 0.45 && (cw >= w * 0.25 || ch >= h * 0.25);
    const isTallBorderCurve =
      medianGlyphH > 0 && ch > medianGlyphH * 1.55 && fillRatio < 0.48;
    const isCornerArc =
      touchesTwoEdges &&
      !isGlyphSized &&
      fillRatio < 0.52 &&
      (cw >= 16 || ch >= 16) &&
      (medianGlyphH === 0 || ch > medianGlyphH * 1.32 || cw > medianGlyphH * 1.4 || fillRatio < 0.32);

    // Margin sliver MUST actually hug the border as a narrow line/speck — NEVER a full letter
    const isMarginSliver =
      (c.touchL && c.maxX <= outerStrip && cw <= outerStrip) ||
      (c.touchR && c.minX >= w - 1 - outerStrip && cw <= outerStrip) ||
      (c.touchT && c.maxY <= outerStrip && ch <= outerStrip) ||
      (c.touchB && c.minY >= h - 1 - outerStrip && ch <= outerStrip);
    // Protect compact punctuation dots/marks (".", "…", "!", "?") even when medianGlyphH is 0
    const isSmallPunctuation =
      !touchesOppositeEdges &&
      c.minX > 1 &&
      c.maxX < w - 2 &&
      c.minY > 1 &&
      c.maxY < h - 2 &&
      cw <= 18 &&
      ch <= 24 &&
      fillRatio >= 0.35;

    const isThinEdgeNoise =
      !isGlyphSized &&
      !isSmallPunctuation &&
      strokeThickness <= 6.5 &&
      isMarginSliver &&
      (medianGlyphH === 0 || Math.min(cw, ch) <= medianGlyphH * 0.42 || Math.max(cw, ch) > medianGlyphH * 1.5);

    const isEnclosingRing =
      fillRatio < 0.30 &&
      cw >= 42 &&
      ch >= 32 &&
      comps.some(
        (other) =>
          other.id !== c.id &&
          other.area >= 20 &&
          other.minX >= c.minX + 5 &&
          other.maxX <= c.maxX - 5 &&
          other.minY >= c.minY + 5 &&
          other.maxY <= c.maxY - 5
      );

    if (isCornerArc || isLongEdgeArc || isTallBorderCurve || isThinEdgeNoise || isEnclosingRing) {
      eraseIds.add(c.id);
      erasedInkPx += c.area;
    }
  }

  // Safety guard: never wipe out the entire crop if a giant title fills the box
  if (eraseIds.size > 0 && totalInkPx > 0 && erasedInkPx < totalInkPx * 0.88 && totalInkPx - erasedInkPx >= 24) {
    let minKeepX = w;
    let maxKeepX = 0;
    let minKeepY = h;
    let maxKeepY = 0;
    for (let i = 0; i < totalPx; i++) {
      const idx = i * 4;
      if (eraseIds.has(compIds[i])) {
        d[idx] = 255;
        d[idx + 1] = 255;
        d[idx + 2] = 255;
      } else {
        const lum = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
        if (binarizeOut) {
          const v = lum < 168 ? 0 : 255;
          d[idx] = v;
          d[idx + 1] = v;
          d[idx + 2] = v;
        }
        if (lum < 158) {
          const px = i % w;
          const py = (i - px) / w;
          if (px < minKeepX) minKeepX = px;
          if (px > maxKeepX) maxKeepX = px;
          if (py < minKeepY) minKeepY = py;
          if (py > maxKeepY) maxKeepY = py;
        }
      }
    }
    octx.putImageData(img, pad, pad);

    if (maxKeepX > minKeepX && maxKeepY > minKeepY) {
      const trimX = Math.max(0, minKeepX - 8);
      const trimY = Math.max(0, minKeepY - 8);
      const trimW = Math.min(w, maxKeepX + 9) - trimX;
      const trimH = Math.min(h, maxKeepY + 9) - trimY;
      const trimmed = document.createElement('canvas');
      trimmed.width = trimW + pad * 2;
      trimmed.height = trimH + pad * 2;
      const tctx = trimmed.getContext('2d');
      if (tctx) {
        tctx.fillStyle = '#FFFFFF';
        tctx.fillRect(0, 0, trimmed.width, trimmed.height);
        tctx.drawImage(out, pad + trimX, pad + trimY, trimW, trimH, pad, pad, trimW, trimH);
        return { canvas: trimmed, erasedComponents: eraseIds.size };
      }
    }
    return { canvas: out, erasedComponents: eraseIds.size };
  } else if (binarizeOut) {
    for (let i = 0; i < totalPx; i++) {
      const idx = i * 4;
      const lum = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
      const v = lum < 168 ? 0 : 255;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
    }
    octx.putImageData(img, pad, pad);
  }
  return { canvas: out, erasedComponents: 0 };
}

/**
 * Runs Russian Tesseract OCR strictly on a single cropped rectangle (used in Training mode
 * for "Распознать рамку" and "Обучение текста"), strips curved/wavy/spiky bubble border arcs,
 * auto-detects printed vs cursive lettering, and verifies/repairs text against the built-in
 * Russian manga dictionary + user-learned words.
 */
export async function runOcrOnSingleCropWithMeta(
  src: OcrCanvasSource,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  lang: OcrLanguage = 'rus',
  userWords?: Iterable<string>,
  options?: {
    expandPx?: number;
    maxExpandPx?: { width: number; height: number };
    minNeighborGapPx?: number;
    otherBoxes?: Array<{ x0: number; y0: number; x1: number; y1: number }>;
  }
): Promise<{ text: string; fontStyle: DetectedFontStyle; contourPolygon?: ContourPoint[] }> {
  const { width, height } = getSourceDims(src);
  // Manual drawn boxes default to expandPx = 0 so they never grow into black bubble borders.
  // Tight scanner bboxes ("Распознать рамку" in edit card) pass expandPx = 4 to rescue clipped л/м/endings.
  const expandPx = Math.max(0, Math.min(12, Math.round(options?.expandPx ?? 0)));
  const x0 = Math.max(0, Math.floor(Math.min(bbox.x0, bbox.x1)) - expandPx);
  const y0 = Math.max(0, Math.floor(Math.min(bbox.y0, bbox.y1)) - expandPx);
  const x1 = Math.min(width, Math.ceil(Math.max(bbox.x0, bbox.x1)) + expandPx);
  const y1 = Math.min(height, Math.ceil(Math.max(bbox.y0, bbox.y1)) + expandPx);
  const sw = Math.max(8, x1 - x0);
  const sh = Math.max(8, y1 - y0);

  // Upscale small/medium boxes so Tesseract sees crisp character height (~100-220px)
  const targetScale = sh < 50 ? 4.0 : sh < 100 ? 2.8 : sh < 220 ? 1.9 : 1.3;
  const maxDim = 1800;
  const scale = Math.min(targetScale, maxDim / Math.max(sw, sh));
  const dw = Math.max(32, Math.round(sw * scale));
  const dh = Math.max(32, Math.round(sh * scale));

  const borderPad = 28;
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = dw + borderPad * 2;
  baseCanvas.height = dh + borderPad * 2;
  const baseCtx = baseCanvas.getContext('2d');
  if (!baseCtx) return { text: '', fontStyle: 'print' };

  baseCtx.fillStyle = '#FFFFFF';
  baseCtx.fillRect(0, 0, baseCanvas.width, baseCanvas.height);
  drawSourceRegion(src, x0, y0, sw, sh, baseCtx, borderPad, borderPad, dw, dh);

  const panelRoi: TextRoiCandidate = {
    x0: borderPad,
    y0: borderPad,
    x1: borderPad + dw,
    y1: borderPad + dh,
    isDarkBox: false,
  };
  // Build the adaptive flowing text contour directly from the raw color crop (supports white,
  // gray, colored, and dark bubbles; keeps space-width side padding and removes bubble borders).
  const rawSourceCrop = document.createElement('canvas');
  rawSourceCrop.width = sw;
  rawSourceCrop.height = sh;
  const rsCtx = rawSourceCrop.getContext('2d', { willReadFrequently: true });
  let adaptiveCrop: ReturnType<typeof buildAdaptiveContourOcrCanvas> = null;
  let contourPolygonDoc: ContourPoint[] | undefined;
  if (rsCtx) {
    drawSourceRegion(src, x0, y0, sw, sh, rsCtx, 0, 0, sw, sh);
    adaptiveCrop = buildAdaptiveContourOcrCanvas(rawSourceCrop, { x0: 0, y0: 0, x1: sw, y1: sh }, {
      maxExpandPx: options?.maxExpandPx,
      minNeighborGapPx: options?.minNeighborGapPx,
      otherBoxes: (options?.otherBoxes ?? []).map((box) => ({
        x0: box.x0 - x0, y0: box.y0 - y0, x1: box.x1 - x0, y1: box.y1 - y0,
      })),
    });
    if (adaptiveCrop && adaptiveCrop.polygonDoc.length >= 3) {
      contourPolygonDoc = adaptiveCrop.polygonDoc.map((p) => ({
        x: Math.round(x0 + p.x),
        y: Math.round(y0 + p.y),
      }));
    }
  }

  const neutralPanelCrop =
    isNeutralFramedPanelBox(
      baseCanvas,
      panelRoi.x0,
      panelRoi.y0,
      panelRoi.x1,
      panelRoi.y1
    ) ||
    isGrayGradientTextCrop(
      baseCanvas,
      panelRoi.x0,
      panelRoi.y0,
      panelRoi.x1,
      panelRoi.y1
    )
      ? enhanceNeutralPanelCrop(baseCanvas, panelRoi).canvas
      : null;

  // Sample luminance (upper-median background) to detect dark boxes accurately
  const imgData = baseCtx.getImageData(borderPad, borderPad, dw, dh);
  const px = imgData.data;
  const lumas: number[] = [];
  const step = Math.max(1, Math.floor((dw * dh) / 4000));
  for (let i = 0; i < px.length; i += 4 * step) {
    lumas.push(px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114);
  }
  lumas.sort((a, b) => a - b);
  const medianLuma = lumas.length > 0 ? lumas[Math.floor(lumas.length * 0.65)] : 240;

  const makePrepCanvas = (invert: boolean, binarize: boolean): HTMLCanvasElement => {
    const out = document.createElement('canvas');
    out.width = baseCanvas.width;
    out.height = baseCanvas.height;
    const octx = out.getContext('2d');
    if (!octx) return baseCanvas;
    octx.fillStyle = '#FFFFFF';
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(baseCanvas, 0, 0);
    const d = octx.getImageData(borderPad, borderPad, dw, dh);
    const arr = d.data;
    for (let i = 0; i < arr.length; i += 4) {
      let g = arr[i] * 0.299 + arr[i + 1] * 0.587 + arr[i + 2] * 0.114;
      if (invert) g = 255 - g;
      const val = binarize
        ? g < 168
          ? 0
          : 255
        : Math.max(0, Math.min(255, (g - 128) * 1.65 + 138));
      arr[i] = val;
      arr[i + 1] = val;
      arr[i + 2] = val;
      arr[i + 3] = 255;
    }
    octx.putImageData(d, borderPad, borderPad);
    return out;
  };

  const primaryInvert = medianLuma < 120;
  const primaryGray = makePrepCanvas(primaryInvert, false);
  const edgeGrayRes = stripEdgeBorderFragments(primaryGray, borderPad, borderPad, dw, dh, false);
  const edgeCleanGray = edgeGrayRes.canvas;
  const edgeStrippedAnything = edgeGrayRes.erasedComponents > 0;
  // Derive binarized copy directly from edgeCleanGray (avoids running a second expensive flood-fill!)
  const edgeCleanBin = (() => {
    const c = document.createElement('canvas');
    c.width = edgeCleanGray.width;
    c.height = edgeCleanGray.height;
    const cx = c.getContext('2d');
    if (!cx) return edgeCleanGray;
    cx.drawImage(edgeCleanGray, 0, 0);
    const id = cx.getImageData(0, 0, c.width, c.height);
    const arr = id.data;
    for (let i = 0; i < arr.length; i += 4) {
      const lum = arr[i] * 0.299 + arr[i + 1] * 0.587 + arr[i + 2] * 0.114;
      const v = lum < 168 ? 0 : 255;
      arr[i] = v;
      arr[i + 1] = v;
      arr[i + 2] = v;
      arr[i + 3] = 255;
    }
    cx.putImageData(id, 0, 0);
    return c;
  })();
  const primaryBin = makePrepCanvas(primaryInvert, true);
  const altBin = makePrepCanvas(!primaryInvert, true);
  const fontStyle = detectFontStyleFromCanvas(neutralPanelCrop ?? edgeCleanGray);

  // Measure actual horizontal text-line bands instead of relying on aspect ratio
  const lineBandCanvas = neutralPanelCrop ?? edgeCleanGray;
  const lineBands = countHorizontalTextLineBands(lineBandCanvas, borderPad, borderPad, Math.max(8, lineBandCanvas.width - borderPad * 2), Math.max(8, lineBandCanvas.height - borderPad * 2));
  const isSingleLineCrop = lineBands <= 1 && sh < 130;

  // Build ring-removed, 1px-thinned brush-bubble crops lazily ONLY if needed for single-line SFX/italic bubbles
  let thinWithDots: HTMLCanvasElement | null = null;
  let thinNoDots: HTMLCanvasElement | null = null;
  let thinDeslanted: HTMLCanvasElement | null = null;
  let thinWithDotsDeslanted: HTMLCanvasElement | null = null;
  let hasDotsInCrop = false;
  const ensureThinCrops = () => {
    if (thinWithDots) return;
    const fullRoi: TextRoiCandidate = {
      x0: borderPad,
      y0: borderPad,
      x1: borderPad + dw,
      y1: borderPad + dh,
      isDarkBox: false,
    };
    thinWithDots = prepareThinDotFilteredBubbleCrop(primaryGray, fullRoi, false).canvas;
    thinNoDots = prepareThinDotFilteredBubbleCrop(primaryGray, fullRoi, true).canvas;
    thinDeslanted = deslantCanvasForOcr(thinNoDots, -11);
    thinWithDotsDeslanted = deslantCanvasForOcr(thinWithDots, -11);
    hasDotsInCrop = hasTrailingEllipsisDots(thinWithDots);
  };

  const userWordSet = userWords ? new Set(Array.from(userWords, (w) => w.toLowerCase())) : undefined;

  const scoreCandidate = (rawText: string, cleaned: string, conf: number, lineCount = 1) => {
    const rawLoopCheck = collapseOcrRepetitionLoops(rawText.replace(/\s+/g, ' ').trim());
    const rawGarbageCount = (rawText.match(/[/\\[\]{}|`´′″]/g) ?? []).length;
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    const uniqueCyrTokens = new Set<string>();
    let dictHits = 0;
    let dictCheckable = 0;
    for (const tok of tokens) {
      const bare = tok.toLowerCase().replace(/[^а-яё]/giu, '');
      if (bare.length >= 1) uniqueCyrTokens.add(bare);
      if (bare.length >= 3) {
        dictCheckable++;
        if (checkWordInDictionary(bare, userWordSet)) dictHits++;
      }
    }
    let uniqueCyrLetters = 0;
    for (const w of uniqueCyrTokens) uniqueCyrLetters += w.length;
    const dictRatio = dictCheckable > 0 ? dictHits / dictCheckable : 0;
    const bareSingle = cleaned.toLowerCase().replace(/[^а-яё]+/giu, '');
    const isInterj = SHORT_RUSSIAN_INTERJECTIONS.has(bareSingle);
    // Heavy penalty if Tesseract hallucinated repeating word/phrase loops
    const loopPenalty =
      rawLoopCheck.collapsedCount * 60 + (rawLoopCheck.maxRun >= 3 ? 90 : 0);
    // Reward full multi-line captures without capping at 17 letters (prevents 1 clean line beating 3 lines like #37!)
    const lineBonus = Math.min(lineCount, Math.max(1, lineBands)) * 14;
    const score =
      conf +
      Math.min(420, uniqueCyrLetters * 6) +
      lineBonus +
      dictRatio * 55 +
      (isInterj ? 22 : 0) -
      rawGarbageCount * 18 -
      loopPenalty;
    return {
      score,
      uniqueCyrLetters,
      rawGarbageCount,
      collapsedLoops: rawLoopCheck.collapsedCount,
      dictRatio,
      isInterj,
    };
  };

  return enqueueOcrTask(lang, async (worker) => {
    let bestText = '';
    let bestScore = -1e9;
    let bestLineCount = 0;

    const tryPass = async (canvas: HTMLCanvasElement, psm: PSM, strippedDots = false) => {
      await worker.setParameters({
        tessedit_pageseg_mode: psm,
        user_defined_dpi: '150',
      });
      const res = await worker.recognize(canvas, {}, { blocks: true });
      const raw = res.data.text || '';
      const nonEmptyLines = raw
        .split(/\r?\n/)
        .map((ln) => ln.trim())
        .filter((ln) => /[а-яёa-z0-9]/iu.test(ln)).length;
      let cleaned = cleanSingleCropText(raw, fontStyle, userWords);
      if (!cleaned) return false;
      if (strippedDots && hasDotsInCrop && !/[.!?…]$/.test(cleaned) && cleaned.length <= 12) {
        cleaned = `${cleaned}...`;
      }
      const conf = res.data.confidence ?? 0;
      const metrics = scoreCandidate(raw, cleaned, conf, Math.max(1, nonEmptyLines));
      if (metrics.score > bestScore) {
        bestScore = metrics.score;
        bestText = cleaned;
        bestLineCount = Math.max(1, nonEmptyLines);
      }
      // Never early-exit on a multi-line box if fewer lines were returned than visual lineBands!
      const missingLines = lineBands >= 2 && nonEmptyLines < lineBands;
      if (missingLines) return false;
      // Early exit ONLY when result is clean (no border slashes, no repetition loops) & confident
      return (
        metrics.rawGarbageCount === 0 &&
        metrics.collapsedLoops === 0 &&
        ((metrics.uniqueCyrLetters >= 2 &&
          conf >= 78 &&
          (metrics.dictRatio >= 0.65 || metrics.uniqueCyrLetters <= 4)) ||
          (metrics.isInterj && conf >= 40))
      );
    };

    try {
      // 0. Adaptive flowing text contour crop FIRST — cleanly masks borders/spikes/backgrounds
      //    around ALL lines with space-width side margin (handles white, gray, colored & dark bubbles).
      if (adaptiveCrop) {
        const adaptivePsm =
          adaptiveCrop.contour.lines.length <= 1 ? PSM.SINGLE_LINE : PSM.SINGLE_BLOCK;
        if (await tryPass(adaptiveCrop.canvas, adaptivePsm)) {
          return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
        }
        if (adaptiveCrop.contour.lines.length >= 2) {
          await tryPass(adaptiveCrop.canvas, PSM.AUTO);
        }
      }

      // Use the same neutral-panel cleanup as full-page OCR for gray/lavender narrator frames.
      if (neutralPanelCrop && (await tryPass(neutralPanelCrop, PSM.SINGLE_BLOCK))) {
        return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
      }

      // NEVER run PSM.SINGLE_LINE or PSM.SINGLE_WORD on multi-line speech bubbles!
      const primaryPsm = isSingleLineCrop ? PSM.SINGLE_LINE : PSM.SINGLE_BLOCK;
      const secondaryPsm = isSingleLineCrop ? PSM.SINGLE_BLOCK : PSM.AUTO;
      const tertiaryPsm = isSingleLineCrop ? PSM.SINGLE_WORD : PSM.SPARSE_TEXT;

      // 1. Border-arc-stripped crops (prevents bubble edges turning into "/", "\\", "выть", "д жизн! ви")
      const cleanGrayStrong = await tryPass(edgeCleanGray, primaryPsm);
      if (cleanGrayStrong && !edgeStrippedAnything) return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };

      const cleanBinStrong = await tryPass(edgeCleanBin, primaryPsm);
      if (cleanBinStrong && !edgeStrippedAnything) return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };

      // 2. Always compare with unstripped primaryGray whenever edge stripping erased components
      if (await tryPass(primaryGray, primaryPsm) && cleanGrayStrong) {
        return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
      }
      if (await tryPass(edgeCleanGray, secondaryPsm)) return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
      if (await tryPass(primaryGray, secondaryPsm)) return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };

      // 3. Hard binarized pass
      if (await tryPass(primaryBin, primaryPsm)) return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
      if (!bestText || bestScore < 95 || (lineBands >= 2 && bestLineCount < lineBands)) {
        await tryPass(edgeCleanGray, tertiaryPsm);
      }

      // 4. Ring-removed & thinned brush-bubble passes ONLY for single-line SFX/italic ("АХ...") or empty results
      if (isSingleLineCrop || !bestText) {
        ensureThinCrops();
        if (thinWithDots && (await tryPass(thinWithDots, isSingleLineCrop ? PSM.SINGLE_LINE : PSM.SINGLE_BLOCK))) {
          return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
        }
        if (isSingleLineCrop && thinNoDots && (await tryPass(thinNoDots, PSM.SINGLE_WORD, true))) {
          return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
        }
        if (isSingleLineCrop && thinDeslanted && (await tryPass(thinDeslanted, PSM.SINGLE_LINE, true))) {
          return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
        }
        if (isSingleLineCrop && thinWithDotsDeslanted && (await tryPass(thinWithDotsDeslanted, PSM.SINGLE_LINE))) {
          return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
        }
      }

      // 4b. Soft-contrast grayscale fallback (+6 px, no hard luminance cutoff) — identical to full-page Pass 2
      if (
        (!bestText ||
          bestText.replace(/[^а-яёa-z]/giu, '').length < 3 ||
          (lineBands >= 2 && bestLineCount < lineBands)) &&
        hasDarkInkPixels(baseCanvas, panelRoi)
      ) {
        const softCrop = makeSoftGrayContrastCrop(baseCanvas, panelRoi, 6);
        if (await tryPass(softCrop.canvas, PSM.SINGLE_BLOCK)) {
          return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
        }
        if (lineBands >= 2 && bestLineCount < lineBands) {
          await tryPass(softCrop.canvas, PSM.SPARSE_TEXT);
        }
      }

      // 5. Inverted polarity fallback for white-on-color / light-on-dark stylized words
      if (!bestText || bestScore < 55) {
        await tryPass(altBin, primaryPsm);
        if (!bestText) {
          await tryPass(altBin, PSM.SPARSE_TEXT);
        }
      }

      return { text: bestText, fontStyle, contourPolygon: contourPolygonDoc };
    } finally {
      await worker
        .setParameters({
          tessedit_pageseg_mode: PSM.AUTO,
        })
        .catch(() => {});
    }
  });
}

export async function runOcrOnSingleCrop(
  src: OcrCanvasSource,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  lang: OcrLanguage = 'rus',
  userWords?: Iterable<string>,
  options?: { expandPx?: number }
): Promise<string> {
  const result = await runOcrOnSingleCropWithMeta(src, bbox, lang, userWords, options);
  return result.text;
}

