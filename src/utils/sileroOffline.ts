import type { EmotionTone } from './voiceAi';

export type SileroSpeakerId = 'aidar' | 'baya' | 'kseniya' | 'eugene' | 'xenia';

export interface SileroProgressInfo {
  voiceId: string;
  percent: number;
  loadedMb: number;
  totalMb: number;
}

interface OrtTensor {
  data: Float32Array;
  dims: readonly number[];
}

interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>;
  release?: () => Promise<void>;
}

interface OrtModule {
  env: {
    allowLocalModels?: boolean;
    wasm: {
      wasmPaths: string;
      numThreads: number;
      simd: boolean;
    };
  };
  Tensor: new (
    type: 'int64' | 'float32',
    data: BigInt64Array | Float32Array | number[],
    dims?: number[]
  ) => unknown;
  InferenceSession: {
    create(
      buffer: ArrayBuffer,
      options?: {
        executionProviders?: string[];
        graphOptimizationLevel?: string;
      }
    ): Promise<OrtSession>;
  };
}

const SILERO_SAMPLE_RATE = 48000;
const SILERO_SPEAKER_IDS: Record<SileroSpeakerId, bigint> = {
  aidar: 0n,
  baya: 1n,
  kseniya: 2n,
  eugene: 3n,
  xenia: 4n,
};
const UNK_NGRAM_ID = 126521;

const SILERO_SYMBOLS = [
  '_',
  '~',
  '|',
  '!',
  '+',
  ',',
  '-',
  '.',
  ':',
  ';',
  '?',
  'а',
  'б',
  'в',
  'г',
  'д',
  'е',
  'ж',
  'з',
  'и',
  'й',
  'к',
  'л',
  'м',
  'н',
  'о',
  'п',
  'р',
  'с',
  'т',
  'у',
  'ф',
  'х',
  'ц',
  'ч',
  'ш',
  'щ',
  'ъ',
  'ы',
  'ь',
  'э',
  'ю',
  'я',
  'ё',
  '–',
  '…',
  ' ',
] as const;

const SYMBOL_TO_ID: Record<string, number> = Object.fromEntries(
  SILERO_SYMBOLS.map((ch, idx) => [ch, idx])
);

const SOS_ID = SYMBOL_TO_ID['|']; // 2
const EOS_ID = SYMBOL_TO_ID['~']; // 1

const VOWELS = new Set(['а', 'е', 'ё', 'и', 'о', 'у', 'ы', 'э', 'ю', 'я']);

type SileroModelFilename =
  | 'ngram_core.onnx'
  | 'acoustic_v5_ru.onnx'
  | 'vocoder_v5_ru.onnx'
  | 'ngrams.json'
  | 'exceptions.json';

interface SileroBundle {
  ngramSession: OrtSession;
  acousticSession: OrtSession;
  vocoderSession: OrtSession;
  ngramDict: Record<string, number>;
  exceptions: Record<string, [number, number]>;
}

let ortInstance: OrtModule | null = null;
let bundlePromise: Promise<SileroBundle> | null = null;
let loadedBundle: SileroBundle | null = null;

export type SileroSynthesisPriority = 'high' | 'low';

interface QueuedSynthJob {
  cacheKey: string;
  priority: SileroSynthesisPriority;
  run: () => Promise<ArrayBuffer>;
  resolve: (buf: ArrayBuffer) => void;
  reject: (err: unknown) => void;
  cancelled: () => boolean;
}

const inFlightSyntheses = new Map<string, Promise<ArrayBuffer>>();
const wavMemoryCache = new Map<string, ArrayBuffer>();
const synthQueue: QueuedSynthJob[] = [];
let synthRunning = false;

function pumpSynthQueue(): void {
  if (synthRunning) return;
  let nextIdx = synthQueue.findIndex((j) => j.priority === 'high');
  if (nextIdx === -1 && synthQueue.length > 0) nextIdx = 0;
  if (nextIdx === -1) return;

  const job = synthQueue.splice(nextIdx, 1)[0];
  if (job.cancelled()) {
    job.reject(new DOMException('Aborted', 'AbortError'));
    pumpSynthQueue();
    return;
  }

  synthRunning = true;
  job
    .run()
    .then(job.resolve, job.reject)
    .finally(() => {
      synthRunning = false;
      pumpSynthQueue();
    });
}

function enqueueSynthesis(job: QueuedSynthJob): void {
  if (job.priority === 'high') {
    const firstLowIdx = synthQueue.findIndex((j) => j.priority === 'low');
    if (firstLowIdx === -1) synthQueue.push(job);
    else synthQueue.splice(firstLowIdx, 0, job);
  } else {
    synthQueue.push(job);
  }
  pumpSynthQueue();
}

async function getOrt(): Promise<OrtModule> {
  if (ortInstance) return ortInstance;
  const ortEntryUrl: string = '/ort/ort.wasm.min.mjs';
  const mod = (await import(/* @vite-ignore */ ortEntryUrl)) as OrtModule;
  mod.env.wasm.wasmPaths = '/ort/';
  mod.env.wasm.numThreads = 1;
  mod.env.wasm.simd = true;
  ortInstance = mod;
  return mod;
}

async function readOpfsFile(filename: SileroModelFilename): Promise<Blob | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    return null;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('silero', { create: true });
    const handle = await dir.getFileHandle(filename);
    return await handle.getFile();
  } catch {
    return null;
  }
}

async function writeOpfsFile(
  filename: SileroModelFilename,
  blob: Blob
): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    return;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('silero', { create: true });
    const handle = await dir.getFileHandle(filename, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
  } catch {
    // Ignore OPFS quota / private-mode restrictions; HTTP cache still works
  }
}

export async function clearSileroOpfsCache(): Promise<void> {
  if (loadedBundle) {
    void loadedBundle.ngramSession.release?.().catch(() => {});
    void loadedBundle.acousticSession.release?.().catch(() => {});
    void loadedBundle.vocoderSession.release?.().catch(() => {});
    loadedBundle = null;
  }
  bundlePromise = null;
  wavMemoryCache.clear();

  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    return;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('silero');
    await (
      dir as unknown as { remove: (opts: { recursive: boolean }) => Promise<void> }
    ).remove({ recursive: true });
  } catch {
    // ignore
  }
}

async function fetchSileroAsset(
  filename: SileroModelFilename,
  minExpectedBytes: number,
  signal?: AbortSignal,
  onChunkProgress?: (loadedInFile: number, fileTotal: number) => void
): Promise<Blob> {
  const cached = await readOpfsFile(filename);
  if (cached && cached.size >= minExpectedBytes) {
    onChunkProgress?.(cached.size, cached.size);
    return cached;
  }

  if (filename.endsWith('.json')) {
    const resp = await fetch(`/api/silero-model/${filename}`, { signal });
    if (!resp.ok) {
      throw new Error(
        `Не удалось загрузить словарь Silero (${filename}, HTTP ${resp.status})`
      );
    }
    const blob = await resp.blob();
    await writeOpfsFile(filename, blob);
    onChunkProgress?.(blob.size, blob.size);
    return blob;
  }

  const metaResp = await fetch(`/api/silero-model/${filename}/meta`, { signal });
  if (!metaResp.ok) {
    throw new Error(
      `Не удалось загрузить метаданные Silero (${filename}, HTTP ${metaResp.status})`
    );
  }
  const meta = (await metaResp.json()) as {
    totalBytes: number;
    chunkSize: number;
  };
  const totalBytes = meta.totalBytes;
  const chunkSize = Math.min(
    8 * 1024 * 1024,
    Math.max(1024 * 1024, meta.chunkSize || 8 * 1024 * 1024)
  );

  const parts: Uint8Array[] = [];
  let loaded = 0;

  while (loaded < totalBytes) {
    const length = Math.min(chunkSize, totalBytes - loaded);
    const chunkResp = await fetch(
      `/api/silero-model/${filename}?offset=${loaded}&length=${length}`,
      { signal }
    );
    if (!chunkResp.ok) {
      throw new Error(
        `Не удалось загрузить модель Silero (${filename}, HTTP ${chunkResp.status})`
      );
    }

    const reader = chunkResp.body?.getReader();
    if (!reader) {
      const buf = new Uint8Array(await chunkResp.arrayBuffer());
      parts.push(buf);
      loaded += buf.length;
      onChunkProgress?.(loaded, totalBytes);
      continue;
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        parts.push(value);
        loaded += value.length;
        onChunkProgress?.(loaded, totalBytes);
      }
    }
  }

  const blob = new Blob(parts as BlobPart[], { type: 'application/octet-stream' });
  await writeOpfsFile(filename, blob);
  return blob;
}

async function ensureSileroBundle(
  onProgress?: (info: SileroProgressInfo) => void
): Promise<SileroBundle> {
  if (loadedBundle) return loadedBundle;
  if (bundlePromise) return bundlePromise;

  const task = (async () => {
    const approxTotal = 96.3 * 1024 * 1024;
    const loadedByFile: Record<string, number> = {};
    const totalByFile: Record<string, number> = {
      'ngrams.json': 2.3 * 1024 * 1024,
      'exceptions.json': 0.62 * 1024 * 1024,
      'ngram_core.onnx': 7.9 * 1024 * 1024,
      'acoustic_v5_ru.onnx': 30.0 * 1024 * 1024,
      'vocoder_v5_ru.onnx': 55.6 * 1024 * 1024,
    };

    const emitProgress = (file: SileroModelFilename, fileLoaded: number, fileTotal: number) => {
      loadedByFile[file] = fileLoaded;
      totalByFile[file] = Math.max(fileLoaded, fileTotal);
      if (!onProgress) return;
      const sumLoaded = Object.values(loadedByFile).reduce((a, b) => a + b, 0);
      const sumTotal = Math.max(
        approxTotal,
        Object.values(totalByFile).reduce((a, b) => a + b, 0)
      );
      onProgress({
        voiceId: 'Silero v5 RU',
        percent: Math.min(100, Math.round((sumLoaded / sumTotal) * 100)),
        loadedMb: +(sumLoaded / (1024 * 1024)).toFixed(1),
        totalMb: +(sumTotal / (1024 * 1024)).toFixed(1),
      });
    };

    const [ort, ngramsBlob, exceptionsBlob, ngramOnnxBlob, acousticBlob, vocoderBlob] =
      await Promise.all([
        getOrt(),
        fetchSileroAsset('ngrams.json', 100_000, undefined, (l, t) =>
          emitProgress('ngrams.json', l, t)
        ),
        fetchSileroAsset('exceptions.json', 50_000, undefined, (l, t) =>
          emitProgress('exceptions.json', l, t)
        ),
        fetchSileroAsset('ngram_core.onnx', 1_000_000, undefined, (l, t) =>
          emitProgress('ngram_core.onnx', l, t)
        ),
        fetchSileroAsset('acoustic_v5_ru.onnx', 5_000_000, undefined, (l, t) =>
          emitProgress('acoustic_v5_ru.onnx', l, t)
        ),
        fetchSileroAsset('vocoder_v5_ru.onnx', 10_000_000, undefined, (l, t) =>
          emitProgress('vocoder_v5_ru.onnx', l, t)
        ),
      ]);

    const [ngramsText, exceptionsText, ngramBuf, acousticBuf, vocoderBuf] =
      await Promise.all([
        ngramsBlob.text(),
        exceptionsBlob.text(),
        ngramOnnxBlob.arrayBuffer(),
        acousticBlob.arrayBuffer(),
        vocoderBlob.arrayBuffer(),
      ]);

    const ngramDict = JSON.parse(ngramsText) as Record<string, number>;
    const exceptions = JSON.parse(exceptionsText) as Record<string, [number, number]>;

    const sessionOpts = {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    };

    const [ngramSession, acousticSession, vocoderSession] = await Promise.all([
      ort.InferenceSession.create(ngramBuf, sessionOpts),
      ort.InferenceSession.create(acousticBuf, sessionOpts),
      ort.InferenceSession.create(vocoderBuf, sessionOpts),
    ]);

    const bundle: SileroBundle = {
      ngramSession,
      acousticSession,
      vocoderSession,
      ngramDict,
      exceptions,
    };
    loadedBundle = bundle;
    return bundle;
  })().finally(() => {
    bundlePromise = null;
  });

  bundlePromise = task;
  return task;
}

export async function warmUpSilero(
  onProgress?: (info: SileroProgressInfo) => void
): Promise<void> {
  await ensureSileroBundle(onProgress);
}

// ---------- Russian Text Normalization (Abbreviations + Numbers + Stray Latin) ----------

const RU_ABBR: Record<string, string> = {
  'ул.': 'улица',
  'пр.': 'проспект',
  'пер.': 'переулок',
  'пл.': 'площадь',
  'наб.': 'набережная',
  'бул.': 'бульвар',
  'ш.': 'шоссе',
  'туп.': 'тупик',
  'д.': 'дом',
  'корп.': 'корпус',
  'кв.': 'квартира',
  'оф.': 'офис',
  'эт.': 'этаж',
  'под.': 'подъезд',
  'с.': 'село',
  'дер.': 'деревня',
  'пос.': 'посёлок',
  'р.': 'река',
  'оз.': 'озеро',
  'обл.': 'область',
  'р-н': 'район',
  'ст.': 'станция',
  'т.д.': 'так далее',
  'т.е.': 'то есть',
  'т.к.': 'так как',
  'т.н.': 'так называемый',
  'др.': 'другой',
  'им.': 'имени',
  'гг.': 'годы',
  'г.г.': 'годы',
  'в.': 'век',
  'вв.': 'века',
  'рис.': 'рисунок',
  'табл.': 'таблица',
  'руб.': 'рублей',
  'коп.': 'копеек',
  'шт.': 'штук',
  'кг.': 'килограмм',
  'гр.': 'грамм',
  'мл.': 'миллилитров',
  'л.': 'литров',
  'км.': 'километров',
  'мм.': 'миллиметров',
  'ч.': 'часов',
  'мин.': 'минут',
  'сек.': 'секунд',
};

const RU_ABBR_KEYS = Object.keys(RU_ABBR).sort((a, b) => b.length - a.length);
const RU_ABBR_RE = new RegExp(
  `(^|\\s)(${RU_ABBR_KEYS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=\\s|$|[,!?;:])`,
  'gi'
);

function expandRussianAbbreviations(input: string): string {
  let out = input
    .replace(/(^|\s)(стр\.)(?=\s*\d)/gi, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Страница' : 'страница')
    )
    .replace(/(^|\s)(стр\.)/gi, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Строение' : 'строение')
    )
    .replace(/(^|\s)(г\.)(?=\s*[А-ЯЁ])/g, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Город' : 'город')
    )
    .replace(/(^|\s)(г\.)/gi, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Год' : 'год')
    )
    .replace(/(^|\s)(м\.)(?=\s*[А-ЯЁ])/g, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Метро' : 'метро')
    )
    .replace(/(^|\s)(м\.)/gi, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Метров' : 'метров')
    )
    .replace(/(\d\s)(см\.)/gi, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Сантиметров' : 'сантиметров')
    )
    .replace(/(^|\s)(см\.)/gi, (_, sp, m) =>
      sp + (m[0] === m[0].toUpperCase() ? 'Смотри' : 'смотри')
    );

  out = out.replace(RU_ABBR_RE, (_, sp: string, tok: string) => {
    const val = RU_ABBR[tok.toLowerCase()] || tok;
    const cased = tok[0] === tok[0].toUpperCase() ? val[0].toUpperCase() + val.slice(1) : val;
    return sp + cased;
  });

  return out;
}

const ONES_M = [
  'ноль',
  'один',
  'два',
  'три',
  'четыре',
  'пять',
  'шесть',
  'семь',
  'восемь',
  'девять',
];
const ONES_F = [
  'ноль',
  'одна',
  'две',
  'три',
  'четыре',
  'пять',
  'шесть',
  'семь',
  'восемь',
  'девять',
];
const TEENS = [
  'десять',
  'одиннадцать',
  'двенадцать',
  'тринадцать',
  'четырнадцать',
  'пятнадцать',
  'шестнадцать',
  'семнадцать',
  'восемнадцать',
  'девятнадцать',
];
const TENS = [
  '',
  '',
  'двадцать',
  'тридцать',
  'сорок',
  'пятьдесят',
  'шестьдесят',
  'семьдесят',
  'восемьдесят',
  'девяносто',
];
const HUNDREDS = [
  '',
  'сто',
  'двести',
  'триста',
  'четыреста',
  'пятьсот',
  'шестьсот',
  'семьсот',
  'восемьсот',
  'девятьсот',
];

function pluralForm(n: number, one: string, few: string, many: string): string {
  const n100 = n % 100;
  const n10 = n % 10;
  if (n100 >= 11 && n100 <= 19) return many;
  if (n10 === 1) return one;
  if (n10 >= 2 && n10 <= 4) return few;
  return many;
}

function triadToWords(n: number, feminine: boolean): string[] {
  const words: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) words.push(HUNDREDS[h]);
  if (rem >= 10 && rem <= 19) {
    words.push(TEENS[rem - 10]);
  } else {
    const t = Math.floor(rem / 10);
    const o = rem % 10;
    if (t > 1) words.push(TENS[t]);
    if (o > 0) words.push((feminine ? ONES_F : ONES_M)[o]);
  }
  return words;
}

function intToRussianWords(num: number): string {
  if (!Number.isFinite(num) || num < 0) return String(num);
  const n = Math.floor(num);
  if (n === 0) return 'ноль';
  if (n > 999_999_999_999) {
    return String(n)
      .split('')
      .map((d) => ONES_M[Number(d)] || d)
      .join(' ');
  }

  const parts: string[] = [];
  const billions = Math.floor(n / 1_000_000_000);
  const millions = Math.floor((n % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;

  if (billions > 0) {
    parts.push(...triadToWords(billions, false));
    parts.push(pluralForm(billions, 'миллиард', 'миллиарда', 'миллиардов'));
  }
  if (millions > 0) {
    parts.push(...triadToWords(millions, false));
    parts.push(pluralForm(millions, 'миллион', 'миллиона', 'миллионов'));
  }
  if (thousands > 0) {
    parts.push(...triadToWords(thousands, true));
    parts.push(pluralForm(thousands, 'тысяча', 'тысячи', 'тысяч'));
  }
  if (rest > 0) {
    parts.push(...triadToWords(rest, false));
  }
  return parts.join(' ');
}

function expandRussianNumbers(input: string): string {
  let out = input
    // Time expressions like 14:30 -> "14 30"
    .replace(/\b(\d{1,2}):(\d{2})\b/g, '$1 $2')
    // Numeric minus sign (not hyphenated range)
    .replace(/(^|[^\d.,\p{L}])-(?=\d)/gu, '$1минус ');

  // OCR can split thousands with spaces or preserve comma/dot thousands groups.
  out = out.replace(/(?<![\p{L}\d])\d{1,3}(?:[ \u00a0]\d{3})+(?![\p{L}\d])/gu, (token) =>
    intToRussianWords(Number(token.replace(/[ \u00a0]/g, '')))
  );
  out = out.replace(/(?<![\p{L}\d])\d{1,3}(?:[.,]\d{3})+(?![\p{L}\d])/gu, (token) =>
    intToRussianWords(Number(token.replace(/[.,]/g, '')))
  );

  out = out.replace(/(?<![\p{L}\d])\d+(?:[.,]\d+)?(?![\p{L}\d])/gu, (token) => {
    const decimalSeparator = Math.max(token.lastIndexOf(','), token.lastIndexOf('.'));
    if (decimalSeparator >= 0) {
      const whole = token.slice(0, decimalSeparator);
      const fraction = token.slice(decimalSeparator + 1);
      const wholeWords = intToRussianWords(Number(whole));
      const fractionWords = fraction
        .split('')
        .map((digit) => ONES_M[Number(digit)] ?? digit)
        .join(' ');
      return wholeWords + ' целых ' + fractionWords;
    }
    return intToRussianWords(Number(token));
  });

  return out;
}

const LATIN_DIGRAPHS: [RegExp, string][] = [
  [/sh/gi, 'ш'],
  [/ch/gi, 'ч'],
  [/th/gi, 'т'],
  [/ph/gi, 'ф'],
  [/qu/gi, 'кв'],
  [/oo/gi, 'у'],
  [/ee/gi, 'и'],
  [/ya/gi, 'я'],
  [/yu/gi, 'ю'],
  [/yo/gi, 'ё'],
];

const LATIN_CHAR_MAP: Record<string, string> = {
  a: 'а',
  b: 'б',
  c: 'к',
  d: 'д',
  e: 'е',
  f: 'ф',
  g: 'г',
  h: 'х',
  i: 'и',
  j: 'дж',
  k: 'к',
  l: 'л',
  m: 'м',
  n: 'н',
  o: 'о',
  p: 'п',
  q: 'к',
  r: 'р',
  s: 'с',
  t: 'т',
  u: 'у',
  v: 'в',
  w: 'в',
  x: 'кс',
  y: 'й',
  z: 'з',
};

function translitStrayLatin(text: string): string {
  return text.replace(/[A-Za-z]+/g, (word) => {
    const low = word.toLowerCase();
    if (low === 'ok') return 'окей';
    if (low === 'wow') return 'вау';
    if (low === 'vip') return 'вип';
    let s = low;
    for (const [rx, rep] of LATIN_DIGRAPHS) {
      s = s.replace(rx, rep);
    }
    let out = '';
    for (const ch of s) {
      out += LATIN_CHAR_MAP[ch] ?? ch;
    }
    return out;
  });
}

function applyRussianPronunciationFixes(text: string): string {
  return (
    text
      // Normalize OCR glitches and hyphenated/stressed forms of "наконец-то"
      .replace(/\bна\s*кон[её]ц[\s\-–—]+(?:100|сто|то)\b/giu, 'након+ец-то')
      .replace(/\bнаконец[\s\-–—]+(?:100|сто|то)\b/giu, 'након+ец-то')
      .replace(/\bнаконец\b/giu, 'након+ец')
      // Common Russian -то particles that TTS often splits or mis-stresses
      .replace(/\bчто[\s\-–—]+то\b/giu, 'чт+о-то')
      .replace(/\bкто[\s\-–—]+то\b/giu, 'кт+о-то')
      .replace(/\bгде[\s\-–—]+то\b/giu, 'гд+е-то')
      .replace(/\bкак[\s\-–—]+то\b/giu, 'к+ак-то')
      .replace(/\bкогда[\s\-–—]+то\b/giu, 'когд+а-то')
      .replace(/\bпочему[\s\-–—]+то\b/giu, 'почем+у-то')
      .replace(/\bоткуда[\s\-–—]+то\b/giu, 'отк+уда-то')
      .replace(/\bкуда[\s\-–—]+то\b/giu, 'куд+а-то')
      .replace(/\bкакой[\s\-–—]+то\b/giu, 'как+ой-то')
      .replace(/\bкакая[\s\-–—]+то\b/giu, 'как+ая-то')
      .replace(/\bкакое[\s\-–—]+то\b/giu, 'как+ое-то')
      .replace(/\bкакие[\s\-–—]+то\b/giu, 'как+ие-то')
      // Frequently mis-stressed everyday comic words
      .replace(/\bконечно\b/giu, 'кон+ечно')
      .replace(/\bпожалуйста\b/giu, 'пож+алуйста')
      .replace(/\bвсегда\b/giu, 'всегд+а')
      .replace(/\bникогда\b/giu, 'никогд+а')
  );
}

function normalizeTextForSilero(raw: string): string {
  const pre = raw
    .replace(/—/g, '–')
    .replace(/\.\.\./g, '…')
    .replace(/!{2,}/g, '!')
    .replace(/\?{2,}/g, '?')
    .replace(/(?<![1-9])[\$§]+/g, '')
    .replace(/[ \t]{3,}/g, '  ')
    .trim();

  const abbr = expandRussianAbbreviations(pre);
  const nums = expandRussianNumbers(abbr);
  const cyr = translitStrayLatin(nums);
  const fixed = applyRussianPronunciationFixes(cyr.toLowerCase());
  return fixed.replace(/[ \t]{3,}/g, '  ').trim();
}

// ---------- ONNX Stress & Yo Accentor (1:1 port of ngram_accentor.py) ----------

function softmaxRows(logits: Float32Array, rows: number, cols: number): Float32Array[] {
  const out: Float32Array[] = new Array(rows);
  for (let r = 0; r < rows; r++) {
    const base = r * cols;
    let maxV = -Infinity;
    for (let c = 0; c < cols; c++) {
      const v = logits[base + c];
      if (v > maxV) maxV = v;
    }
    const row = new Float32Array(cols);
    let sum = 0;
    for (let c = 0; c < cols; c++) {
      const e = Math.exp(logits[base + c] - maxV);
      row[c] = e;
      sum += e;
    }
    if (sum > 0) {
      for (let c = 0; c < cols; c++) row[c] /= sum;
    }
    out[r] = row;
  }
  return out;
}

function argmax(row: Float32Array): number {
  let bestIdx = 0;
  let bestVal = row[0] ?? -Infinity;
  for (let i = 1; i < row.length; i++) {
    if (row[i] > bestVal) {
      bestVal = row[i];
      bestIdx = i;
    }
  }
  return bestIdx;
}

function featurizeWords(
  words: string[],
  ngramDict: Record<string, number>
): { ind: BigInt64Array; offs: BigInt64Array } {
  const ids: number[] = [];
  const offs: number[] = [0];
  let total = 0;

  for (const w of words) {
    const s = `<${w}>`;
    let hitCount = 0;
    for (const n of [1, 2, 3, 4]) {
      for (let i = 0; i <= s.length - n; i++) {
        const g = s.slice(i, i + n);
        const id = ngramDict[g];
        if (id !== undefined) {
          ids.push(id);
          hitCount++;
        }
      }
    }
    if (hitCount === 0) {
      ids.push(UNK_NGRAM_ID);
      hitCount = 1;
    }
    total += hitCount;
    offs.push(total);
  }

  return {
    ind: BigInt64Array.from(ids.map((x) => BigInt(x))),
    offs: BigInt64Array.from(offs.slice(0, -1).map((x) => BigInt(x))),
  };
}

function tokenizeForAccentor(sentence: string): {
  tokens: string[];
  modelInputs: string[];
  predictionMask: boolean[];
} {
  const tokens: string[] = [];
  const modelInputs: string[] = [];
  const predictionMask: boolean[] = [];

  for (const word of sentence.split(/([\s.,!?;:<>=()/\\«»„“”'"…–—]+)/)) {
    const parts = word.split('-');
    let curTokens: string[];
    let curMask: boolean[];
    if (parts.length === 1) {
      curTokens = parts;
      curMask = [true];
    } else {
      const lastLower = parts[parts.length - 1].toLowerCase();
      const unaccentedParticle =
        lastLower === 'то' ||
        lastLower === 'либо' ||
        lastLower === 'нибудь' ||
        lastLower === 'ка' ||
        lastLower === 'таки';
      curTokens = [...parts.slice(0, -1).map((p) => `${p}-`), parts[parts.length - 1]];
      curMask = [...parts.slice(0, -1).map(() => true), !unaccentedParticle];
    }

    const curClean = curTokens.map((t) => t.toLowerCase().replace(/[^а-яё+]/g, ''));
    for (let i = 0; i < curTokens.length; i++) {
      tokens.push(curTokens[i]);
      modelInputs.push(curClean[i]);
      predictionMask.push(curClean[i].length > 0 && curMask[i]);
    }
  }

  return { tokens, modelInputs, predictionMask };
}

function applyCharCase(ch: string, lowerRef: string): string {
  return lowerRef === lowerRef.toLowerCase() ? ch : ch.toUpperCase();
}

function accentuateExceptionWord(
  excStress: number,
  excYo: number,
  rawWord: string,
  haveStress: boolean
): string {
  if (haveStress) {
    const userPos: number[] = [];
    for (let i = 0; i < rawWord.length; i++) {
      if (rawWord[i] === '+') userPos.push(i);
    }
    let out = rawWord.replace(/\+/g, '');
    if (excYo !== -1 && userPos.includes(excYo + 1) && excYo < out.length) {
      out =
        out.slice(0, excYo) +
        applyCharCase('ё', out[excYo]) +
        out.slice(excYo + 1);
    }
    for (const p of userPos) {
      out = out.slice(0, p) + '+' + out.slice(p);
    }
    return out;
  }

  let out = rawWord;
  if (excYo !== -1 && excYo < out.length) {
    out =
      out.slice(0, excYo) +
      applyCharCase('ё', out[excYo]) +
      out.slice(excYo + 1);
  }
  return out.slice(0, excStress) + '+' + out.slice(excStress);
}

async function applyRussianStress(
  sentence: string,
  bundle: SileroBundle
): Promise<string> {
  const { tokens, modelInputs, predictionMask } = tokenizeForAccentor(sentence);
  if (tokens.length === 0) return sentence;

  const ort = await getOrt();
  const { ind, offs } = featurizeWords(modelInputs, bundle.ngramDict);
  const outputs = await bundle.ngramSession.run({
    ind: new ort.Tensor('int64', ind, [ind.length]),
    offsets: new ort.Tensor('int64', offs, [offs.length]),
  });

  const sTensor = outputs.stress_logits;
  const yTensor = outputs.yo_logits;
  const rows = modelInputs.length;
  const sCols = sTensor.dims[1] || Math.floor(sTensor.data.length / Math.max(1, rows));
  const yCols = yTensor.dims[1] || Math.floor(yTensor.data.length / Math.max(1, rows));

  const sProbs = softmaxRows(sTensor.data, rows, sCols);
  const yProbs = softmaxRows(yTensor.data, rows, yCols);

  const accented: string[] = [];

  for (let wi = 0; wi < tokens.length; wi++) {
    let rawWord = tokens[wi];
    const cleanWord = modelInputs[wi];
    const need = predictionMask[wi];
    const rawLower = rawWord.toLowerCase();

    if (!need) {
      accented.push(rawWord);
      continue;
    }

    const haveStress = rawLower.includes('+');
    const haveYo = rawLower.includes('ё');

    if (haveStress && haveYo) {
      accented.push(rawWord);
      continue;
    }

    if (!haveStress && haveYo) {
      const yoPositions: number[] = [];
      for (let i = 0; i < rawLower.length; i++) {
        if (rawLower[i] === 'ё') yoPositions.push(i);
      }
      for (let i = 0; i < yoPositions.length; i++) {
        const p = yoPositions[i] + i;
        rawWord = rawWord.slice(0, p) + '+' + rawWord.slice(p);
      }
      accented.push(rawWord);
      continue;
    }

    const exc = bundle.exceptions[cleanWord];
    if (exc) {
      accented.push(accentuateExceptionWord(exc[0], exc[1], rawWord, haveStress));
      continue;
    }

    const sPred = argmax(sProbs[wi]);
    const yPred = argmax(yProbs[wi]);
    const setStress = !haveStress && sProbs[wi][sPred] > 0.5;
    const setYo = yProbs[wi][yPred] > 0.5;

    const vowelIds: number[] = [];
    const yeIds: number[] = [];
    for (let i = 0; i < rawLower.length; i++) {
      if (VOWELS.has(rawLower[i])) vowelIds.push(i);
      if (rawLower[i] === 'е') yeIds.push(i);
    }

    if (vowelIds.length === 0) {
      accented.push(rawWord);
      continue;
    }

    let sPos: number[] = [];
    if (haveStress) {
      const splitParts = rawLower.split('+');
      for (let i = 0; i < splitParts.length; i++) {
        let vc = 0;
        for (const ch of splitParts[i]) {
          if (VOWELS.has(ch)) vc++;
        }
        if (vc < vowelIds.length) sPos.push(vowelIds[vc]);
      }
    } else if (sPred < vowelIds.length) {
      sPos = [vowelIds[sPred]];
    }

    if (yPred > 0 && yPred - 1 < yeIds.length) {
      const yPos = yeIds[yPred - 1];
      if (sPos.includes(yPos) && setYo && rawLower[yPos] === 'е') {
        rawWord =
          rawWord.slice(0, yPos) +
          applyCharCase('ё', rawWord[yPos]) +
          rawWord.slice(yPos + 1);
      }
    }

    let applyStress = setStress;
    if (vowelIds.length === 1) {
      sPos = [vowelIds[0]];
      applyStress = true;
    }

    if (!haveStress && applyStress) {
      for (let i = 0; i < sPos.length; i++) {
        const p = sPos[i] + i;
        rawWord = rawWord.slice(0, p) + '+' + rawWord.slice(p);
      }
    }

    accented.push(rawWord);
  }

  return accented.join('');
}

function tokenizeStressedText(stressed: string): number[] {
  const lower = stressed.toLowerCase().replace(/—/g, '–');
  const ids: number[] = [SOS_ID];
  for (const ch of lower) {
    const id = SYMBOL_TO_ID[ch];
    if (id !== undefined) {
      ids.push(id);
    }
  }
  ids.push(EOS_ID);
  return ids;
}

// ---------- Exact Float64 48kHz RealISTFT (n_fft=2400, hop=600, win=2400) ----------
// Mixed-radix Cooley-Tukey decomposition N = 75 * 32 matching torch.fft.irfft(norm="backward")

const N_FFT = 2400;
const N_BINS = 1201; // N_FFT / 2 + 1
const HOP_LEN = 600;
const WIN_LEN = 2400;
const ISTFT_PAD = (WIN_LEN - HOP_LEN) / 2; // 900
const N1 = 75;
const N2 = 32;

const HANN_WINDOW = new Float64Array(WIN_LEN);
for (let i = 0; i < WIN_LEN; i++) {
  HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / WIN_LEN));
}

// Precompute twiddle tables for exact mixed-radix 75 = 3 * 5 * 5 IDFT
const C5_COS = new Float64Array(25);
const C5_SIN = new Float64Array(25);
for (let i = 0; i < 5; i++) {
  for (let j = 0; j < 5; j++) {
    const ang = (2 * Math.PI * i * j) / 5;
    C5_COS[i * 5 + j] = Math.cos(ang);
    C5_SIN[i * 5 + j] = Math.sin(ang);
  }
}

const TW25_COS = new Float64Array(25);
const TW25_SIN = new Float64Array(25);
for (let v = 0; v < 5; v++) {
  for (let s = 0; s < 5; s++) {
    const ang = (2 * Math.PI * v * s) / 25;
    TW25_COS[v * 5 + s] = Math.cos(ang);
    TW25_SIN[v * 5 + s] = Math.sin(ang);
  }
}

const TW75_COS = new Float64Array(3 * 25);
const TW75_SIN = new Float64Array(3 * 25);
for (let r = 0; r < 3; r++) {
  for (let m = 0; m < 25; m++) {
    const ang = (2 * Math.PI * r * m) / 75;
    TW75_COS[r * 25 + m] = Math.cos(ang);
    TW75_SIN[r * 25 + m] = Math.sin(ang);
  }
}

const W3_1_RE = Math.cos((2 * Math.PI) / 3);
const W3_1_IM = Math.sin((2 * Math.PI) / 3);
const W3_2_RE = Math.cos((4 * Math.PI) / 3);
const W3_2_IM = Math.sin((4 * Math.PI) / 3);

// Precompute outer twiddle factors exp(+i * 2*pi * k2 * n1 / 2400)
const TW_COS = new Float64Array(N1 * N2);
const TW_SIN = new Float64Array(N1 * N2);
for (let n1 = 0; n1 < N1; n1++) {
  for (let k2 = 0; k2 < N2; k2++) {
    const ang = (2 * Math.PI * k2 * n1) / N_FFT;
    TW_COS[n1 * N2 + k2] = Math.cos(ang);
    TW_SIN[n1 * N2 + k2] = Math.sin(ang);
  }
}

// Bit-reversal table & twiddles for 32-point radix-2 IFFT
const BITREV_32 = new Uint8Array(N2);
for (let i = 0; i < N2; i++) {
  let x = i;
  let r = 0;
  for (let b = 0; b < 5; b++) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  BITREV_32[i] = r;
}

const FFT32_COS = new Float64Array(N2);
const FFT32_SIN = new Float64Array(N2);
for (let i = 0; i < N2; i++) {
  const ang = (2 * Math.PI * i) / N2;
  FFT32_COS[i] = Math.cos(ang);
  FFT32_SIN[i] = Math.sin(ang);
}

// Reusable scratch buffers for zero-allocation frame ISTFT
const fullRe = new Float64Array(N_FFT);
const fullIm = new Float64Array(N_FFT);
const midRe = new Float64Array(N1 * N2);
const midIm = new Float64Array(N1 * N2);
const dft5Re = new Float64Array(25);
const dft5Im = new Float64Array(25);
const dft25Re = new Float64Array(75);
const dft25Im = new Float64Array(75);
const buf32Re = new Float64Array(N2);
const buf32Im = new Float64Array(N2);
const frameOut = new Float64Array(WIN_LEN);

function computeIrfftFrame2400(
  mag: Float32Array,
  x: Float32Array,
  y: Float32Array,
  t: number,
  T: number
): void {
  // Build Hermitian-symmetric 2400-bin complex spectrum: spec = mag * (x + iy)
  fullRe[0] = mag[t] * x[t];
  fullIm[0] = mag[t] * y[t];
  const nyqIdx = 1200 * T + t;
  fullRe[1200] = mag[nyqIdx] * x[nyqIdx];
  fullIm[1200] = mag[nyqIdx] * y[nyqIdx];

  for (let k = 1; k < 1200; k++) {
    const idx = k * T + t;
    const m = mag[idx];
    const sr = m * x[idx];
    const si = m * y[idx];
    fullRe[k] = sr;
    fullIm[k] = si;
    fullRe[N_FFT - k] = sr;
    fullIm[N_FFT - k] = -si;
  }

  // Stage 1: for each k2 in 0..31, exact mixed-radix 75 = 3 x 5 x 5 IDFT over k = k2 + 32*k1
  for (let k2 = 0; k2 < N2; k2++) {
    // Three 25-point IDFTs (for r = 0, 1, 2), each factored as 5 x 5
    for (let r = 0; r < 3; r++) {
      // Inner 5-point IDFTs over u in 0..4 for each v in 0..4
      for (let v = 0; v < 5; v++) {
        const kBase = k2 + N2 * (3 * v + r);
        const r0 = fullRe[kBase];
        const i0 = fullIm[kBase];
        const r1 = fullRe[kBase + N2 * 15];
        const i1 = fullIm[kBase + N2 * 15];
        const r2 = fullRe[kBase + N2 * 30];
        const i2 = fullIm[kBase + N2 * 30];
        const r3 = fullRe[kBase + N2 * 45];
        const i3 = fullIm[kBase + N2 * 45];
        const r4 = fullRe[kBase + N2 * 60];
        const i4 = fullIm[kBase + N2 * 60];

        const dftOff = v * 5;
        for (let s = 0; s < 5; s++) {
          const c1 = C5_COS[s * 5 + 1];
          const sn1 = C5_SIN[s * 5 + 1];
          const c2 = C5_COS[s * 5 + 2];
          const sn2 = C5_SIN[s * 5 + 2];
          const c3 = C5_COS[s * 5 + 3];
          const sn3 = C5_SIN[s * 5 + 3];
          const c4 = C5_COS[s * 5 + 4];
          const sn4 = C5_SIN[s * 5 + 4];

          const sr =
            r0 +
            (r1 * c1 - i1 * sn1) +
            (r2 * c2 - i2 * sn2) +
            (r3 * c3 - i3 * sn3) +
            (r4 * c4 - i4 * sn4);
          const si =
            i0 +
            (r1 * sn1 + i1 * c1) +
            (r2 * sn2 + i2 * c2) +
            (r3 * sn3 + i3 * c3) +
            (r4 * sn4 + i4 * c4);

          // Multiply by twiddle exp(+i * 2*pi * v * s / 25)
          const tc = TW25_COS[dftOff + s];
          const ts = TW25_SIN[dftOff + s];
          dft5Re[dftOff + s] = sr * tc - si * ts;
          dft5Im[dftOff + s] = sr * ts + si * tc;
        }
      }

      // Outer 5-point IDFT over v in 0..4 for each s in 0..4 -> m = s + 5*w
      const out25Off = r * 25;
      for (let s = 0; s < 5; s++) {
        const a0r = dft5Re[s];
        const a0i = dft5Im[s];
        const a1r = dft5Re[5 + s];
        const a1i = dft5Im[5 + s];
        const a2r = dft5Re[10 + s];
        const a2i = dft5Im[10 + s];
        const a3r = dft5Re[15 + s];
        const a3i = dft5Im[15 + s];
        const a4r = dft5Re[20 + s];
        const a4i = dft5Im[20 + s];

        for (let w = 0; w < 5; w++) {
          const c1 = C5_COS[w * 5 + 1];
          const sn1 = C5_SIN[w * 5 + 1];
          const c2 = C5_COS[w * 5 + 2];
          const sn2 = C5_SIN[w * 5 + 2];
          const c3 = C5_COS[w * 5 + 3];
          const sn3 = C5_SIN[w * 5 + 3];
          const c4 = C5_COS[w * 5 + 4];
          const sn4 = C5_SIN[w * 5 + 4];

          const sr =
            a0r +
            (a1r * c1 - a1i * sn1) +
            (a2r * c2 - a2i * sn2) +
            (a3r * c3 - a3i * sn3) +
            (a4r * c4 - a4i * sn4);
          const si =
            a0i +
            (a1r * sn1 + a1i * c1) +
            (a2r * sn2 + a2i * c2) +
            (a3r * sn3 + a3i * c3) +
            (a4r * sn4 + a4i * c4);

          const m = s + 5 * w;
          const twIdx = out25Off + m;
          const tc = TW75_COS[twIdx];
          const ts = TW75_SIN[twIdx];
          dft25Re[twIdx] = sr * tc - si * ts;
          dft25Im[twIdx] = sr * ts + si * tc;
        }
      }
    }

    // Final 3-point combine over r in 0..2 for each m in 0..24 -> n1 = m + 25*p
    for (let m = 0; m < 25; m++) {
      const z0r = dft25Re[m];
      const z0i = dft25Im[m];
      const z1r = dft25Re[25 + m];
      const z1i = dft25Im[25 + m];
      const z2r = dft25Re[50 + m];
      const z2i = dft25Im[50 + m];

      // p = 0
      {
        const sumRe = z0r + z1r + z2r;
        const sumIm = z0i + z1i + z2i;
        const twIdx = m * N2 + k2;
        const tc = TW_COS[twIdx];
        const ts = TW_SIN[twIdx];
        midRe[twIdx] = sumRe * tc - sumIm * ts;
        midIm[twIdx] = sumRe * ts + sumIm * tc;
      }
      // p = 1
      {
        const sumRe = z0r + (z1r * W3_1_RE - z1i * W3_1_IM) + (z2r * W3_2_RE - z2i * W3_2_IM);
        const sumIm = z0i + (z1r * W3_1_IM + z1i * W3_1_RE) + (z2r * W3_2_IM + z2i * W3_2_RE);
        const twIdx = (m + 25) * N2 + k2;
        const tc = TW_COS[twIdx];
        const ts = TW_SIN[twIdx];
        midRe[twIdx] = sumRe * tc - sumIm * ts;
        midIm[twIdx] = sumRe * ts + sumIm * tc;
      }
      // p = 2
      {
        const sumRe = z0r + (z1r * W3_2_RE - z1i * W3_2_IM) + (z2r * W3_1_RE - z2i * W3_1_IM);
        const sumIm = z0i + (z1r * W3_2_IM + z1i * W3_2_RE) + (z2r * W3_1_IM + z2i * W3_1_RE);
        const twIdx = (m + 50) * N2 + k2;
        const tc = TW_COS[twIdx];
        const ts = TW_SIN[twIdx];
        midRe[twIdx] = sumRe * tc - sumIm * ts;
        midIm[twIdx] = sumRe * ts + sumIm * tc;
      }
    }
  }

  // Stage 2: for each n1 in 0..74, 32-point radix-2 IFFT -> frameOut[n1 + 75*n2]
  const invN = 1 / N_FFT;
  for (let n1 = 0; n1 < N1; n1++) {
    const rowOff = n1 * N2;
    for (let i = 0; i < N2; i++) {
      const rev = BITREV_32[i];
      buf32Re[i] = midRe[rowOff + rev];
      buf32Im[i] = midIm[rowOff + rev];
    }

    for (let size = 2; size <= N2; size <<= 1) {
      const half = size >> 1;
      const step = N2 / size;
      for (let start = 0; start < N2; start += size) {
        for (let j = 0; j < half; j++) {
          const wIdx = j * step;
          const wc = FFT32_COS[wIdx];
          const ws = FFT32_SIN[wIdx];
          const even = start + j;
          const odd = even + half;
          const tr = buf32Re[odd] * wc - buf32Im[odd] * ws;
          const ti = buf32Re[odd] * ws + buf32Im[odd] * wc;
          buf32Re[odd] = buf32Re[even] - tr;
          buf32Im[odd] = buf32Im[even] - ti;
          buf32Re[even] += tr;
          buf32Im[even] += ti;
        }
      }
    }

    for (let n2 = 0; n2 < N2; n2++) {
      frameOut[n1 + N1 * n2] = buf32Re[n2] * invN;
    }
  }
}

export function realIstft48k(
  mag: Float32Array,
  x: Float32Array,
  y: Float32Array,
  numFrames: number
): Float32Array {
  if (numFrames <= 0) return new Float32Array(0);

  const outputSize = (numFrames - 1) * HOP_LEN + WIN_LEN;
  const signalAcc = new Float64Array(outputSize);
  const envAcc = new Float64Array(outputSize);

  for (let t = 0; t < numFrames; t++) {
    computeIrfftFrame2400(mag, x, y, t, numFrames);
    const base = t * HOP_LEN;
    for (let i = 0; i < WIN_LEN; i++) {
      const w = HANN_WINDOW[i];
      signalAcc[base + i] += frameOut[i] * w;
      envAcc[base + i] += w * w;
    }
  }

  const outLen = Math.max(0, outputSize - 2 * ISTFT_PAD);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = i + ISTFT_PAD;
    const env = envAcc[srcIdx];
    out[i] = env > 1e-8 ? signalAcc[srcIdx] / env : 0;
  }
  return out;
}

// ---------- Expressive Segmentation & PCM Mastering ----------

interface ExpressiveSegment {
  text: string;
  pauseAfterMs: number;
  isEllipsis: boolean;
  isExclaim: boolean;
  isQuestion: boolean;
}

function splitIntoExpressiveSegments(
  text: string,
  expressiveMode: boolean
): ExpressiveSegment[] {
  if (!expressiveMode || text.length < 28) {
    return [
      {
        text: text.replace(/\.\.\.|…/g, ',').trim(),
        pauseAfterMs: 0,
        isEllipsis: text.includes('...') || text.includes('…'),
        isExclaim: text.endsWith('!'),
        isQuestion: text.endsWith('?'),
      },
    ];
  }

  const rawParts = text
    .split(/(?<=[.!?…]+)\s+|(?<=\s[—–])\s+|(?<=,)\s+(?=.{22,})/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawParts.length <= 1) {
    return [
      {
        text: text.replace(/\.\.\.|…/g, ',').trim(),
        pauseAfterMs: 0,
        isEllipsis: text.includes('...') || text.includes('…'),
        isExclaim: text.endsWith('!'),
        isQuestion: text.endsWith('?'),
      },
    ];
  }

  return rawParts.map((part, idx) => {
    const isLast = idx === rawParts.length - 1;
    const isEllipsis = part.includes('...') || part.includes('…');
    const isExclaim = part.endsWith('!');
    const isQuestion = part.endsWith('?');
    const isDashOrComma =
      part.endsWith('—') || part.endsWith('–') || part.endsWith(',');

    const cleaned = part
      .replace(/\.\.\.|…/g, '')
      .replace(/\s*[—–]$/g, '')
      .trim();

    let pauseAfterMs = 0;
    if (!isLast) {
      if (isEllipsis) pauseAfterMs = 310;
      else if (isQuestion || isExclaim) pauseAfterMs = 220;
      else if (isDashOrComma) pauseAfterMs = 135;
      else pauseAfterMs = 230;
    }

    return {
      text: cleaned || part,
      pauseAfterMs,
      isEllipsis,
      isExclaim,
      isQuestion,
    };
  });
}

function trimAndFadeSegment(samples: Float32Array, sampleRate: number): Float32Array {
  const threshold = 0.002;
  let start = 0;
  let end = samples.length - 1;
  while (start < end && Math.abs(samples[start]) < threshold) start++;
  while (end > start && Math.abs(samples[end]) < threshold) end--;

  const padBefore = Math.min(start, Math.round(sampleRate * 0.015));
  const padAfter = Math.min(samples.length - 1 - end, Math.round(sampleRate * 0.028));
  const slice = samples.slice(start - padBefore, end + 1 + padAfter);

  const fadeInLen = Math.min(slice.length, Math.round(sampleRate * 0.006));
  const fadeOutLen = Math.min(slice.length, Math.round(sampleRate * 0.014));
  for (let i = 0; i < fadeInLen; i++) {
    slice[i] *= i / fadeInLen;
  }
  for (let i = 0; i < fadeOutLen; i++) {
    const idx = slice.length - 1 - i;
    slice[idx] *= i / fadeOutLen;
  }
  return slice;
}

function createRoomToneGap(sampleCount: number): Float32Array {
  const gap = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    gap[i] = (Math.random() * 2 - 1) * 0.00045;
  }
  return gap;
}

function concatFloat32(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function pcmToWavBuffer(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numChannels = 1;
  const headerLen = 44;
  const buffer = new ArrayBuffer(samples.length * 2 + headerLen);
  const view = new DataView(buffer);

  view.setUint32(0, 0x46464952, true); // RIFF
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(8, 0x45564157, true); // WAVE
  view.setUint32(12, 0x20746d66, true); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2 * numChannels, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x61746164, true); // data
  view.setUint32(40, samples.length * 2, true);

  let offset = headerLen;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 32768 : s * 32767, true);
    offset += 2;
  }
  return buffer;
}

function buildProsodyArrays(params: {
  tokenIds: number[];
  speed: number;
  pitchFactor: number;
  expressiveness: number;
  emotion: EmotionTone;
  expressiveMode: boolean;
  seg: ExpressiveSegment;
}): { dursRate: Float32Array; pitchCoefs: Float32Array } {
  const {
    tokenIds,
    speed,
    pitchFactor,
    expressiveness,
    emotion,
    expressiveMode,
    seg,
  } = params;
  const n = tokenIds.length;

  let rateMult = 1.0;
  let pitchOffset = 0.0;
  const exprBoost = Math.max(0.4, Math.min(1.8, (expressiveness - 0.5) * 3.5 + 0.5));

  if (expressiveMode) {
    if (emotion === 'intense' || seg.isExclaim) {
      rateMult = 1 + 0.045 * exprBoost;
      pitchOffset = 0.03 * exprBoost;
    } else if (emotion === 'question' || seg.isQuestion) {
      rateMult = 1 + 0.01 * exprBoost;
      pitchOffset = 0.024 * exprBoost;
    } else if (emotion === 'suspense' || seg.isEllipsis) {
      rateMult = 1 - 0.075 * exprBoost;
      pitchOffset = -0.02 * exprBoost;
    } else if (emotion === 'narration') {
      rateMult = 0.96;
      pitchOffset = -0.015;
    }
  }

  const finalRate = Math.max(0.65, Math.min(1.55, speed * rateMult));
  const basePitch = Math.max(0.72, Math.min(1.32, pitchFactor + pitchOffset));

  const dursRate = new Float32Array(n).fill(finalRate);
  const pitchCoefs = new Float32Array(n).fill(basePitch);

  // Add subtle natural upward questioning inflection on the final tokens when expressive
  if (expressiveMode && (emotion === 'question' || seg.isQuestion) && n > 6) {
    const tailLen = Math.min(6, n - 2);
    for (let i = 0; i < tailLen; i++) {
      const idx = n - 2 - i;
      const ramp = ((tailLen - i) / tailLen) * 0.045 * exprBoost;
      pitchCoefs[idx] = Math.min(1.34, basePitch + ramp);
    }
  }

  return { dursRate, pitchCoefs };
}

function waitForAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); }
    );
  });
}

export async function synthesizeOfflineSileroWav(params: {
  speaker?: SileroSpeakerId;
  text: string;
  emotion: EmotionTone;
  expressiveMode: boolean;
  speed?: number;
  pitchFactor?: number;
  expressiveness?: number;
  pauseMs?: number;
  priority?: SileroSynthesisPriority;
  signal?: AbortSignal;
  onDownloadProgress?: (info: SileroProgressInfo) => void;
}): Promise<ArrayBuffer> {
  const {
    speaker = 'xenia',
    text,
    emotion,
    expressiveMode,
    speed = 1.0,
    pitchFactor = 1.0,
    expressiveness = 0.74,
    pauseMs = 180,
    priority = 'high',
    signal,
    onDownloadProgress,
  } = params;

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const normalized = normalizeTextForSilero(text);
  const cacheKey = `${speaker}:${emotion}:${expressiveMode ? 1 : 0}:${speed.toFixed(2)}:${pitchFactor.toFixed(2)}:${expressiveness.toFixed(2)}:${pauseMs}:${normalized}`;

  const memCached = wavMemoryCache.get(cacheKey);
  if (memCached) return memCached.slice(0);

  const existingTask = inFlightSyntheses.get(cacheKey);
  if (existingTask) {
    if (priority === 'high') {
      const idx = synthQueue.findIndex((j) => j.cacheKey === cacheKey);
      if (idx !== -1 && synthQueue[idx].priority !== 'high') {
        const [promoted] = synthQueue.splice(idx, 1);
        promoted.priority = 'high';
        const firstLowIdx = synthQueue.findIndex((j) => j.priority === 'low');
        if (firstLowIdx === -1) synthQueue.push(promoted);
        else synthQueue.splice(firstLowIdx, 0, promoted);
      }
    }
    const res = await waitForAbort(existingTask, signal);
    return res.slice(0);
  }

  const runSynthesis = async (): Promise<ArrayBuffer> => {
    const [ort, bundle] = await Promise.all([
      getOrt(),
      ensureSileroBundle(onDownloadProgress),
    ]);

    const segments = splitIntoExpressiveSegments(normalized, expressiveMode);
    const pcmChunks: Float32Array[] = [];
    const pauseFactor = Math.max(0.4, Math.min(2.6, pauseMs / 180));

    for (const seg of segments) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const stressed = await applyRussianStress(seg.text, bundle);
      const tokenIds = tokenizeStressedText(stressed);
      if (tokenIds.length <= 2) continue;

      const { dursRate, pitchCoefs } = buildProsodyArrays({
        tokenIds,
        speed,
        pitchFactor,
        expressiveness,
        emotion,
        expressiveMode,
        seg,
      });

      const n = tokenIds.length;
      const acousticOut = await bundle.acousticSession.run({
        sequence: new ort.Tensor(
          'int64',
          BigInt64Array.from(tokenIds.map((id) => BigInt(id))),
          [1, n]
        ),
        speaker_ids: new ort.Tensor(
          'int64',
          BigInt64Array.from([SILERO_SPEAKER_IDS[speaker]]),
          [1]
        ),
        durs_rate: new ort.Tensor('float32', dursRate, [1, n]),
        pitch_coefs: new ort.Tensor('float32', pitchCoefs, [1, n]),
      });

      const mel = acousticOut.mel;
      if (!mel || mel.dims.length < 3 || mel.dims[2] === 0) continue;

      const vocoderOut = await bundle.vocoderSession.run({
        mel: new ort.Tensor('float32', mel.data, [mel.dims[0], mel.dims[1], mel.dims[2]]),
      });

      const mag = vocoderOut.mag;
      const x = vocoderOut.x;
      const y = vocoderOut.y;
      if (!mag || !x || !y) continue;

      const numFrames = mag.dims[2] || Math.floor(mag.data.length / N_BINS);
      const rawAudio = realIstft48k(mag.data, x.data, y.data, numFrames);
      const shaped = trimAndFadeSegment(rawAudio, SILERO_SAMPLE_RATE);
      pcmChunks.push(shaped);

      if (seg.pauseAfterMs > 0) {
        const gapSamples = Math.round(
          ((seg.pauseAfterMs * pauseFactor) / 1000) * SILERO_SAMPLE_RATE
        );
        pcmChunks.push(createRoomToneGap(gapSamples));
      }
    }

    const finalPcm =
      pcmChunks.length > 0 ? concatFloat32(pcmChunks) : new Float32Array(4800);
    const wav = pcmToWavBuffer(finalPcm, SILERO_SAMPLE_RATE);

    if (wavMemoryCache.size >= 300) {
      const oldest = wavMemoryCache.keys().next().value;
      if (oldest) wavMemoryCache.delete(oldest);
    }
    wavMemoryCache.set(cacheKey, wav);
    return wav.slice(0);
  };

  const task = new Promise<ArrayBuffer>((resolve, reject) => {
    enqueueSynthesis({
      cacheKey,
      priority,
      run: runSynthesis,
      resolve,
      reject,
      cancelled: () => Boolean(signal?.aborted),
    });
  }).finally(() => {
    inFlightSyntheses.delete(cacheKey);
  });

  inFlightSyntheses.set(cacheKey, task);
  return waitForAbort(task, signal);
}
