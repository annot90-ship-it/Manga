import type { PipelineMode } from '../types/manga';
import { getGenderRulesDb } from './genderRulesStore';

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

// Nouns/adjectives ending in -ла/-ала/-ила/-ела/-ыла that are NOT 1st-person feminine verbs
const NOT_SPEAKER_FEM_NOUNS = new Set([
  'сила', 'школа', 'стрела', 'пчела', 'пила', 'зола', 'скала', 'хвала',
  'дела', 'тела', 'зеркала', 'крыла', 'стекла', 'села', 'мала', 'цела',
  'бела', 'милая', 'мгла', 'игла', 'юла', 'смола', 'удила', 'свекла',
  'свёкла', 'чернила', 'правила', 'перила', 'белила', 'могила', 'вилла',
  'горилла', 'акула', 'скула', 'капсула', 'формула', 'гранула', 'фабула',
]);

// Preceding words that indicate the following verb/adjective describes someone ELSE (2nd or 3rd person)
const THIRD_PERSON_FEM_SUBJECTS = new Set([
  'она', 'её', 'ее', 'эта', 'та', 'сама', 'сестра', 'сестрёнка', 'сестренка',
  'мать', 'мама', 'матушка', 'жена', 'дочь', 'дочка', 'девушка', 'девочка',
  'девчонка', 'женщина', 'подруга', 'принцесса', 'королева', 'императрица',
  'герцогиня', 'леди', 'госпожа', 'ведьма', 'святая', 'служанка', 'героиня',
  'злодейка', 'тётя', 'тетя', 'бабушка', 'невеста', 'супруга', 'ты', 'вы',
  'не', 'уж', 'точно', 'будто', 'словно', 'вроде',
]);

const THIRD_PERSON_MALE_SUBJECTS = new Set([
  'он', 'его', 'этот', 'тот', 'брат', 'братец', 'отец', 'папа', 'батя',
  'муж', 'супруг', 'сын', 'парень', 'мужчина', 'мужик', 'мальчик', 'юноша',
  'друг', 'наставник', 'учитель', 'мастер', 'старейшина', 'старик', 'дед',
  'король', 'принц', 'император', 'герцог', 'лорд', 'господин', 'рыцарь',
  'герой', 'злодей', 'воин', 'враг', 'он-то', 'ты', 'вы',
]);

// Strong modifiers immediately before a verb/adjective that indicate the subject is NOT the speaker
const NON_SPEAKER_STRICT_SUBJECTS = new Set([
  'она', 'он', 'ты', 'вы', 'эта', 'этот', 'та', 'тот', 'кто', 'который', 'которая',
  'сестра', 'сестрёнка', 'сестренка', 'мать', 'мама', 'матушка', 'жена', 'супруга',
  'дочь', 'дочка', 'девушка', 'девочка', 'девчонка', 'женщина', 'подруга',
  'принцесса', 'королева', 'императрица', 'герцогиня', 'леди', 'госпожа',
  'ведьма', 'святая', 'служанка', 'героиня', 'злодейка', 'тётя', 'тетя',
  'бабушка', 'невеста', 'брат', 'братец', 'отец', 'папа', 'батя', 'муж',
  'сын', 'парень', 'мужчина', 'мужик', 'мальчик', 'юноша', 'друг', 'наставник',
  'учитель', 'мастер', 'старейшина', 'старик', 'дед', 'король', 'принц',
  'император', 'герцог', 'лорд', 'господин', 'рыцарь', 'герой', 'злодей', 'воин',
  'враг', 'его', 'её', 'ее', 'твой', 'твоя', 'ваш', 'ваша', 'их',
]);

// Skip negation / adverb particles when looking back for the real grammatical subject
const SKIP_MODIFIERS = new Set([
  'не', 'уже', 'ещё', 'еще', 'всё', 'все', 'тоже', 'также', 'же', 'ли', 'бы',
  'просто', 'очень', 'совсем', 'только', 'даже', 'ведь', 'вдруг', 'сразу',
  'сама', 'сам', 'точно', 'буквально', 'наконец', 'снова', 'опять', 'всегда',
  'никогда', 'действительно', 'наверное', 'пожалуй', 'чуть', 'едва', 'так',
  'здесь', 'тут', 'там', 'теперь', 'сейчас', 'потом', 'раньше', 'вчера', 'сегодня',
  'была', 'был', 'стала', 'стал', 'оказалась', 'оказался', 'казалась', 'казался',
]);

function getEffectivePrevSubject(words: string[], index: number): string {
  for (let j = index - 1; j >= 0 && j >= index - 3; j--) {
    const candidate = words[j];
    if (SKIP_MODIFIERS.has(candidate)) continue;
    return candidate;
  }
  return '';
}

function isPhraseMatch(cleanText: string, phrase: string): boolean {
  const norm = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return false;
  const paddedText = ` ${cleanText} `;
  return paddedText.includes(` ${norm} `);
}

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

// Subject "я" explicitly acting as the speaker (unlike "моя сестра пришла")
const FIRST_PERSON_SUBJECT_YA_RE = /(^|\s)я(?=\s|$|[.,!?;:])/i;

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
    isNarrationBox = false,
    frameKind = 'speech',
    isHeaderCandidate = false,
  } = params;

  const rules = getGenderRulesDb();
  const maleVerbs = new Set(rules.male.selfVerbs);
  const maleAdj = new Set(rules.male.selfAdjectives);
  const femaleVerbs = new Set(rules.female.selfVerbs);
  const femaleAdj = new Set(rules.female.selfAdjectives);
  const allFemaleNames = new Set(rules.female.names);
  const allMaleNames = new Set(rules.male.names);

  const trimmed = text.trim();
  const cleanLower = text
    .toLowerCase()
    .replace(/[.,!?:;"'()«»…—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleanLower.split(' ').filter(Boolean);
  const hasYaSubject = FIRST_PERSON_SUBJECT_YA_RE.test(cleanLower);
  const hasFirstPersonPronoun = FIRST_PERSON_PRONOUN_RE.test(cleanLower);

  const isExplicitNarrationFrame =
    isNarrationBox ||
    frameKind === 'rect_box' ||
    frameKind === 'dark_box' ||
    frameKind === 'title_banner' ||
    frameKind === 'floating_caption' ||
    isHeaderCandidate;

  if (mode === 'legacy') {
    if (isExplicitNarrationFrame) {
      return {
        gender: 'neutral',
        emotion: 'narration',
        confidence: 92,
        reason: 'Текст вне облачка (рассказчик)',
      };
    }
    let legacyF = false;
    let legacyM = false;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (NOT_SPEAKER_FEM_NOUNS.has(w)) continue;
      const prevSubj = getEffectivePrevSubject(words, i);
      if (NON_SPEAKER_STRICT_SUBJECTS.has(prevSubj)) continue;
      if (femaleVerbs.has(w) || femaleAdj.has(w)) legacyF = true;
      if (maleVerbs.has(w) || maleAdj.has(w)) legacyM = true;
    }
    const gender: SpeakerGender = legacyF && !legacyM ? 'female' : 'male';
    return {
      gender,
      emotion: 'calm',
      confidence: 55,
      reason:
        gender === 'female'
          ? 'Женский справочник: глагол/прил. 1-го лица'
          : 'Мужской голос по умолчанию',
    };
  }

  const emotion = detectEmotion(text, isExplicitNarrationFrame);
  const hasPersonalSpeech =
    FIRST_SECOND_PERSON_RE.test(cleanLower) || /[«"„]/.test(trimmed);
  const hasThirdPersonProse = THIRD_PERSON_PROSE_RE.test(cleanLower);
  const isCharacterBubble =
    !isExplicitNarrationFrame && (frameKind === 'speech' || frameKind === 'spiky');

  // 1. Explicit speaker name clue if annotated (checked against dual male/female name catalogs)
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
    if (rules.female.names.some((n) => sLower.includes(n))) {
      return {
        gender: 'female',
        emotion,
        confidence: 94,
        reason: `персонаж ${speakerName} (жен. справочник)`,
      };
    }
    if (rules.male.names.some((n) => sLower.includes(n))) {
      return {
        gender: 'male',
        emotion,
        confidence: 94,
        reason: `персонаж ${speakerName} (муж. справочник)`,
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

  // 5. Evaluate dual Russian Male & Female reference catalogs (no double counting, no blind turn-flip)
  let femaleScore = 0;
  let maleScore = 0;
  const femaleReasons: string[] = [];
  const maleReasons: string[] = [];

  // 5a. Explicit self-identity phrases ("я принцесса", "я девушка", "я брат", "я парень")
  for (const phrase of rules.female.selfIdentities) {
    if (isPhraseMatch(cleanLower, phrase)) {
      femaleScore += 4.5;
      femaleReasons.push(`жен. самоидентификация «${phrase}»`);
      break;
    }
  }
  for (const phrase of rules.male.selfIdentities) {
    if (isPhraseMatch(cleanLower, phrase)) {
      maleScore += 4.5;
      maleReasons.push(`муж. самоидентификация «${phrase}»`);
      break;
    }
  }

  // 5b. Custom user phrases from each catalog
  for (const phrase of rules.female.phrases) {
    if (isPhraseMatch(cleanLower, phrase)) {
      femaleScore += 3.0;
      femaleReasons.push(`жен. фраза «${phrase}»`);
    }
  }
  for (const phrase of rules.male.phrases) {
    if (isPhraseMatch(cleanLower, phrase)) {
      maleScore += 3.0;
      maleReasons.push(`муж. фраза «${phrase}»`);
    }
  }

  // 5c. Single-pass per-word verb / short-adjective check with 2nd/3rd-person subject guard
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length < 3) continue;

    // Never confuse mentioned character names inside dialogue ("Анна ушла") with the speaker
    if (allFemaleNames.has(w) || allMaleNames.has(w)) continue;

    const prevSubj = getEffectivePrevSubject(words, i);
    const isAboutOther =
      NON_SPEAKER_STRICT_SUBJECTS.has(prevSubj) ||
      allFemaleNames.has(prevSubj) ||
      allMaleNames.has(prevSubj);

    // Also skip if immediately preceded by a known 3rd-person fem/male noun/pronoun
    const isDirectFemThird = THIRD_PERSON_FEM_SUBJECTS.has(prevSubj);
    const isDirectMaleThird = THIRD_PERSON_MALE_SUBJECTS.has(prevSubj);
    const isDirectlyAboutYa = prevSubj === 'я';

    let matchedWord = false;

    if (!isAboutOther && !isDirectFemThird && !NOT_SPEAKER_FEM_NOUNS.has(w)) {
      if (femaleVerbs.has(w) || femaleAdj.has(w)) {
        // Require stronger evidence when there is no "я" subject in the line
        const weight = isDirectlyAboutYa ? 4.0 : hasYaSubject ? 3.2 : hasFirstPersonPronoun ? 1.8 : 2.1;
        femaleScore += weight;
        femaleReasons.push(`жен. справочник «${w}»`);
        matchedWord = true;
      }
    }

    if (!matchedWord && !isAboutOther && !isDirectMaleThird) {
      if (maleVerbs.has(w) || maleAdj.has(w)) {
        const weight = isDirectlyAboutYa ? 4.0 : hasYaSubject ? 3.2 : hasFirstPersonPronoun ? 1.8 : 2.1;
        maleScore += weight;
        maleReasons.push(`муж. справочник «${w}»`);
        matchedWord = true;
      }
    }

    // Fallback morphology ONLY if word wasn't already matched AND line explicitly has "я"
    // AND the word is NOT attached to a 2nd/3rd-person subject or a feminine noun.
    if (!matchedWord && hasYaSubject && !isAboutOther && w.length >= 4) {
      if (!NOT_SPEAKER_FEM_NOUNS.has(w) && (w.endsWith('лась') || w.endsWith('ла'))) {
        femaleScore += 2.4;
        femaleReasons.push(`1-е лицо ж.р. «${w}»`);
      } else if (w.endsWith('лся') || w.endsWith('л')) {
        maleScore += 2.4;
        maleReasons.push(`1-е лицо м.р. «${w}»`);
      }
    }

    // Foreign first-person pronoun cues
    if (['私', 'あたし'].includes(w)) {
      femaleScore += 2.5;
      femaleReasons.push(`маркер «${w}»`);
    }
    if (['俺', '僕'].includes(w)) {
      maleScore += 2.5;
      maleReasons.push(`маркер «${w}»`);
    }
  }

  // 6. Strict rule: ONLY switch to female when femaleScore clearly beats maleScore (>= 2.0).
  //    In all uncertain, neutral, or 3rd-person cases -> ALWAYS default to male!
  if (femaleScore > maleScore && femaleScore >= 2.0) {
    const delta = femaleScore - maleScore;
    const confidence = Math.min(98, Math.round(66 + delta * 9));
    return {
      gender: 'female',
      emotion,
      confidence,
      reason: femaleReasons.slice(0, 2).join(', ') || 'Женский справочник',
    };
  }

  if (maleScore > 0) {
    const delta = Math.max(0, maleScore - femaleScore);
    const confidence = Math.min(98, Math.round(68 + delta * 9));
    return {
      gender: 'male',
      emotion,
      confidence,
      reason: maleReasons.slice(0, 2).join(', ') || 'Мужской справочник',
    };
  }

  return {
    gender: 'male',
    emotion,
    confidence: 75,
    reason: 'Не определено точно — мужской голос по умолчанию',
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

const REPEATABLE_INTERJECTIONS = new Set([
  'а', 'о', 'э', 'у', 'и', 'ы', 'ха', 'хе', 'хи', 'хо', 'аха', 'эхе', 'ихи', 'ого',
  'ох', 'ах', 'эх', 'ух', 'ой', 'ай', 'мм', 'ммм', 'гм', 'хм', 'тс', 'тсс', 'бр',
  'да', 'нет', 'ну', 'стой', 'эй', 'фу', 'га', 'гы', 'бу', 'мяу', 'гав', 'тик', 'так',
  'тук', 'кап', 'топ', 'хлоп', 'бум', 'бах', 'бац',
]);

function normalizeLoopToken(tok: string): string {
  return tok.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function isSameOrNearLoopToken(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  // Simple edit-distance <= 1 check catches OCR stutter loops like "ПРИВЕТ ПРИВЕГ ПРИВЕТ"
  let i = 0;
  let j = 0;
  let diffs = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      diffs++;
      if (diffs > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  return diffs + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Collapses OCR hallucination loops (e.g. a word repeated 2-10x, near-duplicate OCR stutter loops,
 * or a 2-8 word phrase repeated 2+ times consecutively) while preserving natural Russian laughter,
 * stutters, and brief emphatic repeats like "Нет, нет!" or "Ха ха ха".
 */
export function collapseOcrRepetitionLoops(raw: string): {
  text: string;
  collapsedCount: number;
  maxRun: number;
} {
  if (!raw || !raw.trim()) return { text: raw, collapsedCount: 0, maxRun: 1 };
  let tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return { text: raw.trim(), collapsedCount: 0, maxRun: 1 };

  let collapsedCount = 0;
  let maxRun = 1;

  // Pass 1: Collapse consecutive identical or near-identical words (loops like "слово слово слово...")
  const dedupWords: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const normCur = normalizeLoopToken(tokens[i]);
    if (!normCur) {
      dedupWords.push(tokens[i]);
      i++;
      continue;
    }
    let j = i + 1;
    while (j < tokens.length && isSameOrNearLoopToken(normCur, normalizeLoopToken(tokens[j]))) {
      j++;
    }
    const runLen = j - i;
    if (runLen > maxRun) maxRun = runLen;

    const isRepeatableSound = REPEATABLE_INTERJECTIONS.has(normCur);
    const hasPunct = /[!?…,.;:]/.test(tokens[i]) || (j > i + 1 && /[!?…,.;:]/.test(tokens[i + 1]));

    if (isRepeatableSound) {
      // Allow up to 3 natural sounds ("ха ха ха", "да, да, да!"), collapse extreme OCR loops (4+)
      const keep = Math.min(runLen, 3);
      for (let k = 0; k < keep; k++) dedupWords.push(tokens[i + k]);
      if (runLen > keep) {
        const lastPunct = tokens[j - 1].match(/[!?….,;:]+$/u)?.[0] ?? '';
        const lastKept = dedupWords[dedupWords.length - 1];
        if (lastPunct && !/[!?….,;:]+$/u.test(lastKept)) {
          dedupWords[dedupWords.length - 1] = `${lastKept}${lastPunct}`;
        }
        collapsedCount += runLen - keep;
      }
    } else if (runLen >= 3) {
      // Any regular word repeated 3+ times consecutively is an OCR loop -> keep 1 (preserve trailing punct)
      const first = tokens[i];
      const last = tokens[j - 1];
      const lastPunct = last.match(/[!?….,;:]+$/u)?.[0] ?? '';
      const firstClean = first.replace(/[!?….,;:]+$/u, '');
      dedupWords.push(lastPunct ? `${firstClean}${lastPunct}` : first);
      collapsedCount += runLen - 1;
    } else if (runLen === 2 && normCur.length >= 3 && (!hasPunct || normCur.length >= 5)) {
      // Non-interjection word repeated back-to-back (e.g. "жизнь жизнь", "слово, слово") -> keep 1
      const first = tokens[i].replace(/[!?….,;:]+$/u, '');
      const lastPunct = tokens[j - 1].match(/[!?….,;:]+$/u)?.[0] ?? '';
      dedupWords.push(lastPunct ? `${first}${lastPunct}` : tokens[i]);
      collapsedCount += 1;
    } else {
      for (let k = 0; k < runLen; k++) dedupWords.push(tokens[i + k]);
    }
    i = j;
  }
  tokens = dedupWords;

  // Pass 2: Collapse consecutive repeated multi-word n-grams (2 to 8 words, e.g. "быть может быть может")
  for (let n = Math.min(8, Math.floor(tokens.length / 2)); n >= 2; n--) {
    let changed = true;
    while (changed) {
      changed = false;
      const norms = tokens.map(normalizeLoopToken);
      for (let start = 0; start + n * 2 <= tokens.length; start++) {
        const firstSlice = norms.slice(start, start + n);
        if (firstSlice.some((w) => !w)) continue;
        let repeats = 1;
        while (start + (repeats + 1) * n <= tokens.length) {
          let allMatch = true;
          for (let k = 0; k < n; k++) {
            if (norms[start + repeats * n + k] !== firstSlice[k]) {
              allMatch = false;
              break;
            }
          }
          if (!allMatch) break;
          repeats++;
        }
        if (repeats >= 2) {
          // Keep the first copy (carry over trailing punctuation from last copy if missing)
          const lastTok = tokens[start + repeats * n - 1];
          const lastPunct = lastTok.match(/[!?….,;:]+$/u)?.[0] ?? '';
          const keptEndTok = tokens[start + n - 1];
          if (lastPunct && !/[!?….,;:]+$/u.test(keptEndTok)) {
            tokens[start + n - 1] = `${keptEndTok}${lastPunct}`;
          }
          tokens.splice(start + n, (repeats - 1) * n);
          collapsedCount += (repeats - 1) * n;
          if (repeats > maxRun) maxRun = repeats;
          changed = true;
          break;
        }
      }
    }
  }

  return {
    text: tokens.join(' '),
    collapsedCount,
    maxRun,
  };
}



