import type { PipelineMode } from '../types/manga';

export type SpeakerGender = 'female' | 'male' | 'neutral';
export type EmotionTone = 'calm' | 'intense' | 'question' | 'suspense' | 'narration';
export type BubbleFrameKind =
  | 'speech'
  | 'spiky'
  | 'rect_box'
  | 'dark_box'
  | 'title_banner'
  | 'floating_caption';

export interface VoiceAnalysis {
  gender: SpeakerGender;
  emotion: EmotionTone;
  confidence: number;
  reason: string;
}

const LEGACY_FEMALE = new Set([
  'сказала',
  'подумала',
  'сделала',
  'ответила',
  'спросила',
  'улыбнулась',
  'посмотрела',
  'решила',
  'прошептала',
  'крикнула',
  'была',
]);

const LEGACY_MALE = new Set([
  'сказал',
  'подумал',
  'сделал',
  'ответил',
  'спросил',
  'улыбнулся',
  'посмотрел',
  'решил',
  'прошептал',
  'крикнул',
  'был',
]);

// Strong 1st/2nd-person & character lexical markers for Russian comic dialogue
const FEMALE_STRONG = [
  'сказала', 'подумала', 'сделала', 'ответила', 'спросила', 'улыбнулась',
  'посмотрела', 'решила', 'прошептала', 'крикнула', 'была', 'думала',
  'знала', 'хотела', 'устала', 'ждала', 'могла', 'смогла', 'поняла',
  'увидела', 'забыла', 'осталась', 'пришла', 'ушла', 'боялась', 'надеялась',
  'готова', 'уверена', 'рада', 'должна', 'согласна', 'виновата', 'жива',
  'сама', 'одна', 'моя', 'девочка', 'девушка', 'подруга', 'госпожа',
];

const FEMALE_VERB_ENDING_RE = /(?:лась|ала|яла|ила|ела|ыла|ула|шла|рла|зла|жла|кла|бла|вла|гла|пла|дла|мла|нла|сла|фла|хла|чла|щла)$/u;

const MALE_STRONG = [
  'сказал', 'подумал', 'сделал', 'ответил', 'спросил', 'улыбнулся',
  'посмотрел', 'решил', 'прошептал', 'крикнул', 'был', 'думал',
  'знал', 'хотел', 'устал', 'ждал', 'мог', 'смог', 'понял',
  'увидел', 'забыл', 'остался', 'пришёл', 'пришел', 'ушёл', 'ушел',
  'опоздал', 'проиграл', 'оставил', 'готов', 'уверен', 'рад', 'должен',
  'согласен', 'виноват', 'жив', 'сам', 'один', 'парень', 'наставник',
  'старейшина', 'господин', 'клинок', 'фланг',
];

const FEMALE_NAMES = [
  'соён', 'харука', 'юэ', 'линь', 'сакура', 'аой', 'юна', 'мина', 'хина',
  'анна', 'мария', 'елена', 'алиса', 'катя',
];

const MALE_NAMES = [
  'минхо', 'кэндзи', 'сюань', 'наставник', 'такаси', 'рэн', 'чон', 'джун',
  'иван', 'алексей', 'дмитрий', 'артём', 'максим',
];

const HEADER_START_RE =
  /^(глава|пролог|эпилог|том|часть|акт|сцена|интерлюдия|экстра|бонус|конец|продолжение|день|ночь|утро|вечер|спустя|позже|тем временем|в это время|между тем|ранее|накануне|локация|место|система|уведомление|после пролога|предисловие|финал)\b/i;

const TIME_MARKER_RE =
  /^(\d{1,2}:\d{2}\b|\d+\s+(?:лет|года|год|месяц(?:а|ев)?|недел[яиь]|дн(?:ей|я)|день|час(?:а|ов)?|минут(?:ы)?|секунд(?:ы)?)\s+(?:спустя|назад|позже|ранее|до)\b|#?\d+\s*[-–.]\s*)/i;

const NARRATION_CUES = [
  'сектор', 'глава', 'пролог', 'эпилог', 'спустя', 'назад', 'тем временем',
  'в тот день', 'однажды', 'в это время', 'до отключения', 'раз в сто лет',
  'после пролога', 'уведомление', 'системное сообщение', 'продолжение следует',
  'конец главы', 'часть ', 'том ',
];

const FIRST_SECOND_PERSON_RE =
  /(^|\s)(я|мне|меня|мной|мною|мой|моя|моё|мое|мои|мы|нам|нас|наш|наша|ты|тебе|тебя|тобой|тобою|твой|твоя|вы|вам|вас|ваш|ваша|привет|эй|слушай|постой|прости|извини|спасибо|пожалуйста|помоги|стой|убирайся|молчи|скажи|ответь|смотри|подожди)(?=\s|$|[.,!?;:])/i;

const FIRST_PERSON_PRONOUN_RE =
  /(^|\s)(я|мне|меня|мной|мною|мой|моя|моё|мое|мои)(?=\s|$|[.,!?;:])/i;

const THIRD_PERSON_PROSE_RE =
  /(^|\s)(он|она|они|его|её|их|история|легенда|прошло|прошёл|прошла|наступила|наступил|случилось|казалось|находился|находилась|жил|жила|существовал|существовала|оставался|оставалась)(?=\s|$|[.,!?;:])/i;

const SUSPENSE_WORDS = [
  'тихо', 'шёпот', 'шепот', 'тёмн', 'темн', 'туман', 'тень', 'дрожит',
  'бойся', 'осторож', 'тишина', 'тайна', 'поздно', 'смотри вниз',
];

const INTENSE_WORDS = [
  'стой', 'не двигайся', 'быстрее', 'убирайся', 'проиграл', 'окончен',
  'сейчас', 'немедленно', 'атакует', 'удар', 'прорвём', 'берегись',
];

function detectEmotion(text: string, isNarration: boolean): EmotionTone {
  const lower = text.toLowerCase();
  if (isNarration && !text.includes('!')) {
    return 'narration';
  }
  if (
    HEADER_START_RE.test(text.trim()) ||
    TIME_MARKER_RE.test(text.trim()) ||
    NARRATION_CUES.some((c) => lower.includes(c))
  ) {
    return 'narration';
  }
  if (text.includes('!') || INTENSE_WORDS.some((w) => lower.includes(w))) {
    return 'intense';
  }
  if (text.includes('...') || text.includes('…') || SUSPENSE_WORDS.some((w) => lower.includes(w))) {
    return 'suspense';
  }
  if (text.includes('?')) {
    return 'question';
  }
  return 'calm';
}

export function analyzeDialogueLine(params: {
  text: string;
  mode: PipelineMode;
  speakerName?: string;
  previousGender?: SpeakerGender;
  isNarrationBox?: boolean;
  frameKind?: BubbleFrameKind;
  isHeaderCandidate?: boolean;
}): VoiceAnalysis {
  const {
    text,
    mode,
    speakerName,
    previousGender,
    isNarrationBox = false,
    frameKind = 'speech',
    isHeaderCandidate = false,
  } = params;

  const trimmed = text.trim();
  const cleanLower = text
    .toLowerCase()
    .replace(/[.,!?:;"'()«»…—–-]/g, ' ')
    .trim();
  const words = cleanLower.split(/\s+/).filter(Boolean);
  const hasFirstPersonPronoun = FIRST_PERSON_PRONOUN_RE.test(cleanLower);

  if (mode === 'legacy') {
    if (
      isNarrationBox ||
      frameKind === 'rect_box' ||
      frameKind === 'dark_box' ||
      frameKind === 'title_banner' ||
      frameKind === 'floating_caption' ||
      isHeaderCandidate
    ) {
      return {
        gender: 'neutral',
        emotion: 'narration',
        confidence: 92,
        reason: 'Текст вне облачка (рассказчик)',
      };
    }
    const hasF = words.some((w) =>
      LEGACY_FEMALE.has(w) ||
      FEMALE_STRONG.includes(w) ||
      FEMALE_NAMES.includes(w) ||
      (w.length >= 6 && FEMALE_VERB_ENDING_RE.test(w))
    );
    const hasM =
      words.some((w) => LEGACY_MALE.has(w) || MALE_STRONG.includes(w)) ||
      (hasFirstPersonPronoun && words.some((w) => w.endsWith('л') || w.endsWith('лся')));
    const gender: SpeakerGender = hasF && !hasM ? 'female' : 'male';
    return {
      gender,
      emotion: 'calm',
      confidence: 42,
      reason: hasF ? 'Наследие C++: глагол жен. рода' : 'Наследие C++: голос по умолчанию',
    };
  }

  const isExplicitNarrationFrame =
    isNarrationBox ||
    frameKind === 'rect_box' ||
    frameKind === 'dark_box' ||
    frameKind === 'title_banner' ||
    frameKind === 'floating_caption' ||
    isHeaderCandidate;

  const emotion = detectEmotion(text, isExplicitNarrationFrame);
  const hasPersonalSpeech =
    FIRST_SECOND_PERSON_RE.test(cleanLower) || /[«"„]/.test(trimmed);
  const hasThirdPersonProse = THIRD_PERSON_PROSE_RE.test(cleanLower);
  const isCharacterBubble =
    !isExplicitNarrationFrame && (frameKind === 'speech' || frameKind === 'spiky');

  // 1. Explicit speaker name clue if annotated
  if (speakerName) {
    const sLower = speakerName.toLowerCase();
    if (sLower.includes('рассказчик') || sLower.includes('автор') || sLower.includes('система')) {
      return {
        gender: 'neutral',
        emotion: 'narration',
        confidence: 95,
        reason: 'Авторский текст / рассказчик',
      };
    }
    if (FEMALE_NAMES.some((n) => sLower.includes(n))) {
      return {
        gender: 'female',
        emotion,
        confidence: 94,
        reason: `персонаж ${speakerName}`,
      };
    }
    if (MALE_NAMES.some((n) => sLower.includes(n))) {
      return {
        gender: 'male',
        emotion,
        confidence: 94,
        reason: `персонаж ${speakerName}`,
      };
    }
  }

  // 2. Chapter titles, prologues, timestamps, system captions -> ALWAYS Narrator
  if (
    HEADER_START_RE.test(trimmed) ||
    TIME_MARKER_RE.test(trimmed) ||
    NARRATION_CUES.some((c) => cleanLower.includes(c))
  ) {
    return {
      gender: 'neutral',
      emotion: 'narration',
      confidence: 95,
      reason: 'Заголовок / временная метка (рассказчик)',
    };
  }

  // 3. Any text outside a speech bubble is read by the narrator, including first-person captions.
  if (isExplicitNarrationFrame || !isCharacterBubble) {
    const frameReason =
      frameKind === 'dark_box'
        ? 'Тёмная плашка повествования (рассказчик)'
        : frameKind === 'rect_box'
          ? 'Прямоугольная рамка автора (рассказчик)'
          : frameKind === 'title_banner' || isHeaderCandidate
            ? 'Заголовок / подпись сцены (рассказчик)'
            : 'Текст вне облачка (рассказчик)';
    return {
      gender: 'neutral',
      emotion: 'narration',
      confidence: 92,
      reason: frameReason,
    };
  }

  // 4. Narrative 3rd-person prose without 1st/2nd person dialogue markers -> Narrator
  if (!isCharacterBubble && !hasPersonalSpeech && hasThirdPersonProse && !trimmed.includes('?')) {
    return {
      gender: 'neutral',
      emotion: 'narration',
      confidence: 86,
      reason: 'Повествование от 3-го лица (рассказчик)',
    };
  }

  // 5. Morphological & 1st/2nd person verb/adjective cues for character speech
  let femaleScore = 0;
  let maleScore = 0;
  const reasons: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = i > 0 ? words[i - 1] : '';

    if (FEMALE_STRONG.includes(w) || FEMALE_NAMES.includes(w) ||
      (w.length >= 6 && FEMALE_VERB_ENDING_RE.test(w))) {
      const weight = hasFirstPersonPronoun ? 3.5 : prev === 'я' ? 3.5 : prev === 'ты' ? 1.0 : 2.1;
      femaleScore += weight;
      reasons.push(`маркер «${w}»`);
    }
    if (MALE_STRONG.includes(w)) {
      const weight = hasFirstPersonPronoun ? 3.5 : prev === 'я' ? 3.5 : prev === 'ты' ? 1.0 : 2.0;
      maleScore += weight;
      reasons.push(`маркер «${w}»`);
    }

    // Morphological heuristic scans the whole first-person phrase, not only the word after "я".
    if (hasFirstPersonPronoun && w.length >= 4) {
      if (w.endsWith('лась') || w.endsWith('ла')) {
        femaleScore += 2.8;
        reasons.push(`1-е лицо ж.р. «${w}»`);
      } else if (w.endsWith('лся') || w.endsWith('л')) {
        maleScore += 2.6;
        reasons.push(`1-е лицо м.р. «${w}»`);
      }
    }

    // Japanese / Korean / English hints
    if (['彼女', '私', 'あたし', '언니', '누나', 'she', 'her'].includes(w)) {
      femaleScore += 2.0;
    }
    if (['俺', '僕', 'お前', '형', '오빠', 'he', 'him'].includes(w)) {
      maleScore += 2.0;
    }
  }

  // 6. Only infer female from an explicit previous male->female turn change.
  if (isCharacterBubble && femaleScore === 0 && maleScore === 0 &&
    previousGender === 'male' && !hasFirstPersonPronoun) {
    femaleScore += 1.2;
    reasons.push('чередование после мужской реплики');
  }

  // 7. A character with no gender markers defaults to male; narration stays neutral.
  if (femaleScore === 0 && maleScore === 0) {
    return {
      gender: isCharacterBubble ? 'male' : 'neutral',
      emotion: isCharacterBubble ? emotion : 'narration',
      confidence: 70,
      reason: isCharacterBubble
        ? 'Нет женских маркеров — мужской голос по умолчанию'
        : 'Описание / заголовок (рассказчик)',
    };
  }

  const gender: SpeakerGender = femaleScore > maleScore ? 'female' : 'male';
  const delta = Math.abs(femaleScore - maleScore);
  const confidence = Math.min(98, Math.round(64 + delta * 11));

  return {
    gender,
    emotion,
    confidence,
    reason: reasons.slice(0, 2).join(', ') || 'Контекстный анализ реплики',
  };
}

const KEEP_HYPHEN_RIGHT_PARTICLES = new Set([
  'то', 'либо', 'нибудь', 'таки', 'ка', 'тка', 'с', 'де', 'ста',
]);

const KEEP_HYPHEN_PO_SUFFIXES = new Set([
  'моему', 'твоему', 'нашему', 'вашему', 'своему',
  'русски', 'английски', 'японски', 'корейски', 'китайски', 'немецки', 'французски',
  'прежнему', 'новому', 'старому', 'другому', 'настоящему', 'свойски',
  'тихоньку', 'немногу', 'нескольку', 'видимому', 'любому', 'всякому',
  'хорошему', 'плохому', 'доброму', 'честному', 'секрету', 'волчьи', 'человечески',
  'мужски', 'женски', 'детски', 'королевски', 'дружески', 'зверски', 'братски',
]);

const KEEP_HYPHEN_EXACT_PAIRS = new Set([
  'из-за', 'из-под', 'во-первых', 'во-вторых', 'во-третьих', 'в-четвертых', 'в-четвёртых',
  'мало-помалу', 'все-таки', 'всё-таки', 'точь-в-точь', 'как-никак', 'так-так', 'ну-ну',
  'кое-кто', 'кое-что', 'кое-где', 'кое-как', 'кое-когда', 'кое-куда', 'кое-какой',
  'давным-давно', 'крест-накрест', 'едва-едва', 'чуть-чуть', 'еле-еле',
  'пол-литра', 'пол-часа', 'пол-года', 'пол-дня', 'пол-ночи', 'пол-мира', 'пол-жизни',
  'куда-то', 'кто-то', 'что-то', 'где-то', 'как-то', 'когда-то', 'почему-то', 'зачем-то',
  'какой-то', 'какая-то', 'какое-то', 'какие-то', 'чей-то', 'чья-то', 'чьё-то',
  'наконец-то', 'просто-напросто',
]);

function shouldKeepHyphenBetween(left: string, right: string): boolean {
  const l = left.toLowerCase();
  const r = right.toLowerCase();
  if (!l || !r) return false;
  if (KEEP_HYPHEN_EXACT_PAIRS.has(`${l}-${r}`)) return true;
  if (KEEP_HYPHEN_RIGHT_PARTICLES.has(r)) return true;
  if (l === 'кое' || l === 'из' || l === 'пол') return true;
  if (l === 'по' && KEEP_HYPHEN_PO_SUFFIXES.has(r)) return true;
  if (l === r && l.length >= 2) return true;
  return false;
}

const WRAP_DASH_CLASS = '[-‐‑‒–—―−\\u00AD\\uFE63\\uFF0D]';
const WRAP_PREV_RE = new RegExp(`(\\p{L}+)${WRAP_DASH_CLASS}+$`, 'u');
const WRAP_INLINE_RE = new RegExp(
  `(\\p{L}+)${WRAP_DASH_CLASS}+\\s+(\\p{L}+)`,
  'gu'
);

/**
 * Joins two consecutive OCR lines when the first ends with a word-wrap hyphen
 * (e.g. "НЕЗНАКОМЫЙ ПО-" + "ТОЛОК" -> "НЕЗНАКОМЫЙ ПОТОЛОК"), while preserving
 * real Russian hyphenated words like "кто-то", "всё-таки", "по-моему".
 */
export function joinBrokenLinePair(prevLine: string, nextLine: string): string {
  const prev = prevLine.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  const next = nextLine.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!prev) return next;
  if (!next) return prev;

  // Match a trailing wrap hyphen/dash glued directly to a letter (never " — " or " - " dialogue dashes)
  const prevMatch = prev.match(WRAP_PREV_RE);
  const nextMatch = next.match(/^(\p{L}+)/u);
  if (prevMatch && nextMatch) {
    const leftWord = prevMatch[1];
    const rightWord = nextMatch[1];
    const strippedPrev = prev.slice(0, prev.length - prevMatch[0].length) + leftWord;
    if (shouldKeepHyphenBetween(leftWord, rightWord)) {
      return `${strippedPrev}-${next}`;
    }
    return `${strippedPrev}${next}`;
  }
  return `${prev} ${next}`;
}

/**
 * Joins wrapped hyphenated words inside text both across newlines ("по-\nтолок")
 * and when OCR already flattened a line break into any whitespace ("ПЛЕ- ВАТЬ", "ПЛЕ-\u00A0ВАТЬ").
 * Preserves dialogue dashes ("МИРЕ — МНЕ") and genuine Russian hyphenated words ("наконец-то", "кто-то").
 */
export function joinHyphenatedWraps(text: string): string {
  if (!text) return text;
  // Remove invisible zero-width chars and soft hyphens inside words
  let out = text
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/(\p{L})\u00AD+(\p{L})/gu, '$1$2');
  // Join explicit line-break hyphens ("по-\nтолок" -> "потолок")
  // and inline flattened line-wrap hyphens ("ПЛЕ- ВАТЬ" -> "ПЛЕВАТЬ"),
  // handling non-breaking spaces (\u00A0) and glued dashes, while never touching " — ".
  out = out.replace(WRAP_INLINE_RE, (_full, left: string, right: string) => {
    if (shouldKeepHyphenBetween(left, right)) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });
  return out;
}

/**
 * Replaces hyphens inside comic scream, stutter, or laughter chains
 * (e.g. "А-А-А", "А-А-А-", "А-ХА-А-А-", "ХА-ХА-ХА", "ДА-А-А", "НЕ-ЕТ")
 * with double spaces ("а  а  а", "а  ха  а  а") so TTS spaces out each syllable smoothly.
 * Genuine Russian hyphenated words like "наконец-то", "кто-то", "всё-таки", "по-моему" stay intact.
 */
export function expandVocalScreamDashes(text: string): string {
  if (!text) return text;
  return text.replace(
    /(?<!\p{L})((?:\p{L}{1,3}[-‐‑‒–—−]+)+\p{L}{1,3})[-‐‑‒–—−]*(?!\p{L})/gu,
    (fullMatch, core: string) => {
      const parts = core.split(/[-‐‑‒–—−]+/).filter(Boolean);
      if (parts.length < 2) return fullMatch;
      // Preserve real 2-part Russian hyphenated words (e.g. "наконец-то", "кто-то", "из-за")
      if (parts.length === 2 && shouldKeepHyphenBetween(parts[0], parts[1])) {
        return fullMatch;
      }
      // Preserve genuine 3-part Russian hyphenated compounds like "точь-в-точь"
      const lowerCore = parts.map((p) => p.toLowerCase()).join('-');
      if (KEEP_HYPHEN_EXACT_PAIRS.has(lowerCore)) {
        return fullMatch;
      }
      // Scream / laugh / stutter chain -> double-spaced pauses for expressive TTS
      return parts.join('  ');
    }
  );
}


